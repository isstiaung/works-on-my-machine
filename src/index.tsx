import { Hono } from "hono";
import { html } from "hono/html";
import type { Child } from "hono/jsx";
import { config } from "../store.config";
import { verifyAccess } from "./access";
import { findApp, findAsset, loadCatalog, syncCatalog, type Catalog } from "./catalog";
import { GitHub, GitHubError } from "./github";
import { detectDevice } from "./platforms";
import { AppPage, HomePage, MessagePage } from "./views";

type Variables = { nonce: string };
/** The only paths served without a Cloudflare Access sign-in. */
const PUBLIC_PREFIX = "/pwa/";
const app = new Hono<{ Bindings: Env; Variables: Variables }>();

const ICON_TYPES: Record<string, string> = {
  png: "image/png",
  svg: "image/svg+xml",
  webp: "image/webp",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  ico: "image/x-icon",
};

function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

function page(nonce: string, body: Child, status = 200): Response {
  // The pages run no scripts at all. Release notes are HTML from GitHub, so
  // this policy is what keeps them inert even if something slips through.
  const csp = [
    "default-src 'none'",
    "img-src 'self' data: https:",
    `style-src 'self' 'nonce-${nonce}'`,
    "font-src 'self'",
    "manifest-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
  return new Response(html`<!doctype html>${body}`.toString(), {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": csp,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
      // A private page: keep it out of search engines even if it is ever exposed.
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

/** The stored catalog, or a first sync when the store has never run. */
async function getCatalog(env: Env): Promise<Catalog> {
  return (await loadCatalog(env)) ?? (await syncCatalog(env));
}

app.use(async (c, next) => {
  c.set("nonce", newNonce());
  // A phone fetches the install manifest and app icons without the sign-in
  // cookie, so those few files are public. They hold a name and an icon.
  if (new URL(c.req.url).pathname.startsWith(PUBLIC_PREFIX)) return next();
  const access = await verifyAccess(c.req.raw, c.env);
  if (!access.ok) {
    return page(
      c.get("nonce"),
      <MessagePage nonce={c.get("nonce")} heading="Sign-in required" body={access.reason} standalone />,
      403,
    );
  }
  await next();
});

app.get("/pwa/manifest.webmanifest", (c) => {
  const manifest = {
    id: "/",
    name: config.title,
    short_name: config.shortName,
    description: config.description,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f1f2f6",
    theme_color: "#f1f2f6",
    icons: [
      { src: "/pwa/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/pwa/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/pwa/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
  return new Response(JSON.stringify(manifest), {
    headers: {
      "Content-Type": "application/manifest+json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
});

app.get("/", async (c) => {
  const catalog = await getCatalog(c.env);
  const device = detectDevice(c.req.header("User-Agent"));
  return page(c.get("nonce"), <HomePage catalog={catalog} device={device} nonce={c.get("nonce")} />);
});

app.get("/apps/:repo", async (c) => {
  const catalog = await getCatalog(c.env);
  const found = findApp(catalog, c.req.param("repo"));
  if (!found) return c.notFound();
  const device = detectDevice(c.req.header("User-Agent"));
  return page(c.get("nonce"), <AppPage app={found} device={device} nonce={c.get("nonce")} />);
});

app.get("/download/:id", async (c) => {
  const catalog = await getCatalog(c.env);
  // Only files the catalog lists can be fetched with the store's token.
  const asset = findAsset(catalog, c.req.param("id"));
  const url = asset ? await new GitHub(c.env.GITHUB_TOKEN).assetDownloadUrl(asset.id) : null;

  if (!url || !/^https:\/\/[a-z0-9.-]+\.(githubusercontent|github)\.com\//.test(url)) {
    return page(
      c.get("nonce"),
      <MessagePage
        nonce={c.get("nonce")}
        heading="That file is gone"
        body="It is no longer attached to a release on GitHub. Check for new releases to bring the list up to date."
        canRefresh
      />,
      404,
    );
  }
  // GitHub's signed link expires within the hour, so it is never cached.
  return new Response(null, {
    status: 302,
    headers: { Location: url, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
});

app.get("/icons/:repo", async (c) => {
  const catalog = await getCatalog(c.env);
  const found = findApp(catalog, c.req.param("repo"));
  if (!found?.icon || !found.scannedOid) return c.notFound();

  const cache = caches.default;
  const cacheKey = new Request(
    new URL(`/icons/${encodeURIComponent(found.repo)}?sha=${found.icon.sha}`, c.req.url),
  );
  let stored = await cache.match(cacheKey);
  if (!stored) {
    const upstream = await new GitHub(c.env.GITHUB_TOKEN).rawFile(
      catalog.owner,
      found.repo,
      found.icon.path,
      found.scannedOid,
    );
    if (!upstream.ok) {
      await upstream.body?.cancel();
      return c.notFound();
    }
    const extension = found.icon.path.split(".").pop()?.toLowerCase() ?? "";
    stored = new Response(upstream.body, {
      headers: {
        "Content-Type": ICON_TYPES[extension] ?? "application/octet-stream",
        "Cache-Control": "public, max-age=2592000",
      },
    });
    c.executionCtx.waitUntil(cache.put(cacheKey, stored.clone()));
  }

  // The icon's address changes with its content, so browsers can keep it.
  const headers = new Headers(stored.headers);
  headers.set("Cache-Control", "private, max-age=31536000, immutable");
  // An SVG is only ever shown through <img>, but opened directly it must
  // not be able to run anything.
  headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(stored.body, { headers });
});

app.post("/refresh", async (c) => {
  // Refuse cross-site form posts. Browsers say where a request came from in
  // Sec-Fetch-Site; Origin is the fallback for the few that don't send it.
  const site = c.req.header("Sec-Fetch-Site");
  const origin = c.req.header("Origin");
  const sameSite = site
    ? site === "same-origin"
    : !origin || origin === new URL(c.req.url).origin;
  if (!sameSite) {
    return c.text("Cross-site request refused.", 403);
  }
  await syncCatalog(c.env);
  return c.redirect("/", 303);
});

app.notFound(async (c) => {
  if (c.req.method === "GET" || c.req.method === "HEAD") {
    const asset = await c.env.ASSETS.fetch(c.req.raw);
    if (asset.status !== 404) return asset;
    await asset.body?.cancel();
  }
  return page(
    c.get("nonce"),
    <MessagePage
      nonce={c.get("nonce")}
      heading="Nothing here"
      body="This page doesn't exist, or the app no longer has a release with files."
    />,
    404,
  );
});

app.onError((error, c) => {
  console.error(JSON.stringify({ event: "error", path: new URL(c.req.url).pathname, error: String(error) }));
  const nonce = c.get("nonce") ?? newNonce();
  if (error instanceof GitHubError) {
    return page(
      nonce,
      <MessagePage nonce={nonce} heading="Couldn't reach GitHub" body={error.message} canRefresh />,
      502,
    );
  }
  return page(
    nonce,
    <MessagePage
      nonce={nonce}
      heading="Something went wrong"
      body="The store hit an unexpected error. The Worker's logs have the details."
    />,
    500,
  );
});

export default {
  fetch: app.fetch,
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(syncCatalog(env));
  },
} satisfies ExportedHandler<Env>;
