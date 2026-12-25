import { afterEach, describe, expect, it, vi } from "vitest";
import {
  compareListing,
  describeFailure,
  hasExtension,
  isHidden,
  latestBuilds,
  listedFor,
  listedForWebsite,
  looksLikeExtensionRepo,
  pickIcon,
  stillFailing,
  syncCatalog,
  type App,
  type Catalog,
  type Release,
} from "../src/catalog";
import { displayAddress, humanize, monogram, readmeExcerpt, versionFromTag, webAddress } from "../src/format";
import { GitHubError, type TreeEntry } from "../src/github";
import { detectDevice, detectPlatform, type Platform } from "../src/platforms";
import { chosenWebsite, settingsFromForm, typedAddress, type Settings } from "../src/settings";

const blob = (path: string, size = 1000): TreeEntry => ({ path, type: "blob", sha: `sha:${path}`, size });

describe("detectPlatform", () => {
  it.each<[string, Platform]>([
    ["pocket-atlas-1.3.7.apk", "android"],
    ["tide-clock.apk", "android"],
    ["pocket-atlas-extension-1.3.7.zip", "extension"],
    ["tab-tally-0.1.17-chrome.zip", "extension"],
    ["Thing-1.0.0-arm64.dmg", "macos"],
    ["thing-darwin-arm64.tar.gz", "macos"],
    ["thing-macos.zip", "macos"],
    ["Thing.ipa", "ios"],
    ["thing-setup.exe", "windows"],
    ["thing-win-x64.zip", "windows"],
    ["thing.AppImage", "linux"],
    ["thing-0.1.0.vsix", "vscode"],
    ["thing.xpi", "extension"],
    ["checksums.txt", "other"],
    ["thing.dmg.sha256", "other"],
    ["latest-mac.yml", "other"],
    ["twin-peaks.zip", "other"],
  ])("%s -> %s", (file, platform) => {
    expect(detectPlatform(file)).toBe(platform);
  });

  it("treats a bare zip as an extension only in an extension repo", () => {
    expect(detectPlatform("margin-notes-0.5.1.zip")).toBe("other");
    expect(detectPlatform("margin-notes-0.5.1.zip", true)).toBe("extension");
  });
});

describe("detectDevice", () => {
  it("reads the common user agents", () => {
    expect(detectDevice("Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/140 Mobile")).toBe("android");
    expect(detectDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Safari")).toBe("ios");
    expect(detectDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari")).toBe("macos");
    expect(detectDevice(undefined)).toBe("unknown");
  });
});

describe("looksLikeExtensionRepo", () => {
  it("spots a manifest inside an extension directory", () => {
    expect(looksLikeExtensionRepo([blob("extension/manifest.json")])).toBe(true);
    expect(looksLikeExtensionRepo([blob("chrome-extension/manifest.json")])).toBe(true);
    expect(looksLikeExtensionRepo([blob("apps/extension/public/manifest.json")])).toBe(true);
  });

  it("ignores a web app manifest", () => {
    expect(looksLikeExtensionRepo([blob("public/manifest.json"), blob("manifest.json")])).toBe(false);
  });
});

describe("isHidden", () => {
  const repo = (name: string, topics: string[] = []) => ({
    name,
    repositoryTopics: { nodes: topics.map((topic) => ({ topic: { name: topic } })) },
  });

  it("hides a repo that carries the topic", () => {
    expect(isHidden(repo("old-builds", ["android", "appstore-hide"]), new Set(), "appstore-hide")).toBe(true);
    expect(isHidden(repo("tide-clock", ["android"]), new Set(), "appstore-hide")).toBe(false);
  });

  it("hides a repo listed by name, whatever the case", () => {
    expect(isHidden(repo("Old-Builds"), new Set(["old-builds"]), "appstore-hide")).toBe(true);
  });
});

describe("websites", () => {
  const plain = { isFork: false, isArchived: false };

  it("lists a repo without releases for its website link", () => {
    expect(listedForWebsite(plain, "https://tide-clock.example/")).toBe(true);
    expect(listedForWebsite(plain, null)).toBe(false);
  });

  it("leaves out forks and archived repos that have only a link", () => {
    expect(listedForWebsite({ ...plain, isFork: true }, "https://upstream.example/")).toBe(false);
    expect(listedForWebsite({ ...plain, isArchived: true }, "https://retired.example/")).toBe(false);
  });

  it("accepts only web addresses as links", () => {
    expect(webAddress(" https://tide-clock.example ")).toBe("https://tide-clock.example/");
    expect(webAddress("http://tide-clock.example/play")).toBe("http://tide-clock.example/play");
    expect(webAddress("javascript:alert(1)")).toBeNull();
    expect(webAddress("tide-clock.example")).toBeNull();
    expect(webAddress("")).toBeNull();
    expect(webAddress(null)).toBeNull();
  });

  it("shows an address without its scheme or trailing slash", () => {
    expect(displayAddress("https://tide-clock.example/")).toBe("tide-clock.example");
    expect(displayAddress("https://example.com/tide-clock/")).toBe("example.com/tide-clock");
  });

  it("puts apps first by newest release, then websites by last push", () => {
    const app = (publishedAt: string) => ({ releases: [{ publishedAt } as Release], pushedAt: "2026-12-30T00:00:00Z" });
    const site = (pushedAt: string | null) => ({ releases: [], pushedAt });
    const sorted = [site("2026-11-01T00:00:00Z"), app("2026-10-01T00:00:00Z"), site("2026-12-01T00:00:00Z"), app("2026-10-09T00:00:00Z")]
      .sort(compareListing)
      .map((item) => item.releases[0]?.publishedAt ?? item.pushedAt);
    expect(sorted).toEqual([
      "2026-10-09T00:00:00Z",
      "2026-10-01T00:00:00Z",
      "2026-12-01T00:00:00Z",
      "2026-11-01T00:00:00Z",
    ]);
  });
});

describe("a failed check of GitHub", () => {
  const at = new Date("2026-12-20T10:30:00Z");

  it("says when the token was rejected", () => {
    const failure = describeFailure(new GitHubError("GitHub rejected the token.", 401), at);
    expect(failure).toEqual({ at: "2026-12-20T10:30:00.000Z", reason: "GitHub rejected the token.", tokenRejected: true });
    expect(describeFailure(new GitHubError("GitHub answered with status 502.", 502), at).tokenRejected).toBe(false);
  });

  it("keeps the details of an unexpected error out of the page", () => {
    expect(describeFailure(new Error("secret detail"), at).reason).not.toContain("secret detail");
  });

  it("counts only until a later check succeeds", () => {
    const failure = describeFailure(new Error("x"), at);
    expect(stillFailing(failure, { syncedAt: "2026-12-20T10:00:00.000Z" })).toBe(true);
    expect(stillFailing(failure, { syncedAt: "2026-12-20T11:00:00.000Z" })).toBe(false);
    expect(stillFailing(null, { syncedAt: "2026-12-20T10:00:00.000Z" })).toBe(false);
  });
});

describe("settings", () => {
  const form = (fields: Record<string, string>) => (name: string) => fields[name] ?? null;

  it("reads hide, no website and a typed address for known repos only", () => {
    const { settings, invalid } = settingsFromForm(
      form({
        "hide:Tide-Clock": "on",
        "site:tab-tally": " tab-tally.example ",
        "nosite:pocket-atlas": "on",
        "site:pocket-atlas": "https://ignored.example",
        "site:margin-notes": "",
        "hide:not-a-repo": "on",
      }),
      ["Tide-Clock", "tab-tally", "pocket-atlas", "margin-notes"],
    );
    expect(invalid).toEqual([]);
    expect(settings.projects).toEqual({
      "tide-clock": { hidden: true },
      "tab-tally": { website: "https://tab-tally.example/" },
      "pocket-atlas": { website: null },
    });
  });

  it("reports an address it cannot use and keeps what was typed", () => {
    const { settings, invalid } = settingsFromForm(form({ "site:tab-tally": "not an address" }), ["tab-tally"]);
    expect(invalid).toEqual([{ repo: "tab-tally", typed: "not an address" }]);
    expect(settings.projects).toEqual({});
  });

  it("accepts only web addresses, adding https:// when it is missing", () => {
    expect(typedAddress("tab-tally.example/app")).toBe("https://tab-tally.example/app");
    expect(typedAddress("http://tab-tally.example")).toBe("http://tab-tally.example/");
    expect(typedAddress("javascript:alert(1)")).toBeNull();
    expect(typedAddress("mailto:me@tab-tally.example")).toBeNull();
    expect(typedAddress("ftp://tab-tally.example")).toBeNull();
    expect(typedAddress("  ")).toBeNull();
  });

  it("prefers the owner's choice over the link on GitHub", () => {
    expect(chosenWebsite({}, "https://github-link.example/")).toBe("https://github-link.example/");
    expect(chosenWebsite({ website: "https://mine.example/" }, "https://github-link.example/")).toBe("https://mine.example/");
    expect(chosenWebsite({ website: null }, "https://github-link.example/")).toBeNull();
    expect(listedForWebsite({ isFork: true, isArchived: false }, "https://mine.example/", true)).toBe(true);
  });
});

describe("a check of GitHub", () => {
  afterEach(() => vi.unstubAllGlobals());

  const repo = (name: string, extra: Record<string, unknown> = {}) => ({
    name,
    description: `About ${name}`,
    isPrivate: false,
    isArchived: false,
    isFork: false,
    pushedAt: "2026-12-01T00:00:00Z",
    url: `https://github.com/example/${name}`,
    homepageUrl: null,
    defaultBranchRef: null,
    repositoryTopics: { nodes: [] },
    releases: { nodes: [] },
    ...extra,
  });
  const release = (tag: string, file: string) => ({
    tagName: tag,
    name: null,
    publishedAt: "2026-12-10T00:00:00Z",
    createdAt: "2026-12-10T00:00:00Z",
    isDraft: false,
    isPrerelease: false,
    descriptionHTML: "",
    url: "",
    releaseAssets: { nodes: [{ id: `id-${file}`, name: file, size: 1, downloadCount: 0 }] },
  });
  const repos = [
    repo("pocket-atlas", { releases: { nodes: [release("v1.0.0", "pocket-atlas.apk")] }, homepageUrl: "https://pocket-atlas.example" }),
    repo("tide-clock", { homepageUrl: "https://tide-clock.example" }),
    repo("tab-tally", { homepageUrl: "https://old.example" }),
    repo("margin-notes"),
    repo("paper-kite", { homepageUrl: "https://paper-kite.example" }),
    repo("score-pad", { homepageUrl: "https://upstream.example", isFork: true }),
    repo("rain-check", { homepageUrl: "https://rain-check.example", repositoryTopics: { nodes: [{ topic: { name: "appstore-hide" } }] } }),
    repo("plant-pal"),
  ];

  /** A stand-in for GitHub and for the store's storage. */
  function setUp(settings: Settings, github: "up" | "down" = "up") {
    const stored = new Map<string, string>([["settings", JSON.stringify(settings)]]);
    const env = {
      GITHUB_TOKEN: "sample",
      CATALOG: {
        get: async (key: string) => (stored.has(key) ? JSON.parse(stored.get(key)!) : null),
        put: async (key: string, value: string) => void stored.set(key, value),
      },
    } as unknown as Env;
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      if (github === "down") return new Response("", { status: 401 });
      const { query } = JSON.parse(init.body) as { query: string };
      if (query.includes("viewer")) {
        return Response.json({
          data: { viewer: { login: "example", repositories: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: repos.map(({ name }) => ({ name })) } } },
        });
      }
      const wanted = [...query.matchAll(/(r\d+): repository\(owner: "example", name: "([^"]+)"\)/g)];
      return Response.json({ data: Object.fromEntries(wanted.map(([, alias, name]) => [alias, repos.find((r) => r.name === name)])) });
    });
    return { env, stored };
  }

  it("lists apps, then websites, and applies the Settings page's choices", async () => {
    const { env } = setUp({
      projects: {
        "tab-tally": { website: "https://tab-tally.example/" },
        "margin-notes": { website: "https://margin-notes.example/" },
        "paper-kite": { hidden: true },
        "pocket-atlas": { website: null },
        "tide-clock": {},
      },
    });
    const catalog = await syncCatalog(env);
    expect(catalog.apps.map((app) => [app.repo, app.homepageUrl, app.releases.length])).toEqual([
      ["pocket-atlas", null, 1],
      ["tide-clock", "https://tide-clock.example/", 0],
      ["tab-tally", "https://tab-tally.example/", 0],
      ["margin-notes", "https://margin-notes.example/", 0],
    ]);
    // Every repo is remembered for the Settings page, listed or not.
    expect(catalog.repos.map((entry) => entry.name)).toEqual([...repos.map((r) => r.name)].sort());
    expect(catalog.repos.find((entry) => entry.name === "rain-check")?.hiddenBySetup).toBe(true);
    expect(catalog.repos.find((entry) => entry.name === "tab-tally")?.website).toBe("https://old.example/");
  });

  it("writes down a failure and leaves the stored list alone", async () => {
    const { env, stored } = setUp({ projects: {} }, "down");
    const before: Catalog = { version: 3, owner: "example", syncedAt: "2026-12-01T00:00:00.000Z", apps: [], repos: [] };
    stored.set("catalog", JSON.stringify(before));
    await expect(syncCatalog(env)).rejects.toThrow("GitHub rejected the token");
    expect(JSON.parse(stored.get("catalog")!)).toEqual(before);
    const failure = JSON.parse(stored.get("sync-failure")!);
    expect(failure.tokenRejected).toBe(true);
    expect(stillFailing(failure, before)).toBe(true);
  });
});

describe("pickIcon", () => {
  it("prefers the full app icon over extension sizes and decoys", () => {
    const tree = [
      blob("chrome-extension/icons/icon128.png"),
      blob("chrome-extension/icons/icon16.png"),
      blob("chrome-extension/icons/icon.svg"),
      blob("mobile/assets/adaptive-icon.png"),
      blob("mobile/assets/splash-icon.png"),
      blob("mobile/assets/favicon.png"),
      blob("mobile/assets/icon.png"),
    ];
    expect(pickIcon(tree)?.path).toBe("mobile/assets/icon.png");
  });

  it("falls back to the largest extension icon", () => {
    const tree = [blob("extension/icons/icon16.png"), blob("extension/icons/icon128.png"), blob("extension/icons/icon48.png")];
    expect(pickIcon(tree)?.path).toBe("extension/icons/icon128.png");
  });

  it("finds an icon folder whose files are named by size alone", () => {
    const tree = [
      blob("apps/extension/public/icon/16.png"),
      blob("apps/extension/public/icon/48.png"),
      blob("apps/extension/public/icon/128.png"),
    ];
    expect(pickIcon(tree)?.path).toBe("apps/extension/public/icon/128.png");
  });

  it("lets .appstore/icon.png and config overrides win", () => {
    const tree = [blob("app/icon.png"), blob(".appstore/icon.png"), blob("art/custom.png")];
    expect(pickIcon(tree)?.path).toBe(".appstore/icon.png");
    expect(pickIcon(tree, "art/custom.png")?.path).toBe("art/custom.png");
  });

  it("returns null when nothing looks like an icon", () => {
    expect(pickIcon([blob("README.md"), blob("node_modules/x/icon.png")])).toBeNull();
  });
});

describe("latestBuilds", () => {
  const release = (tag: string, publishedAt: string, files: [string, Platform][], prerelease = false): Release => ({
    tag,
    version: versionFromTag(tag),
    title: null,
    publishedAt,
    prerelease,
    notesHtml: "",
    url: "",
    assets: files.map(([name, platform]) => ({ id: `${tag}/${name}`, name, size: 1, downloads: 0, platform })),
  });
  const appWith = (releases: Release[]) => ({ releases }) as App;

  it("finds each platform's newest build across separately tagged releases", () => {
    const builds = latestBuilds(
      appWith([
        release("ext-v0.2.0", "2026-12-20", [["x-chrome.zip", "extension"]]),
        release("app-v1.1.0", "2026-12-10", [["x.apk", "android"]]),
        release("ext-v0.1.0", "2026-12-01", [["x-chrome.zip", "extension"]]),
      ]),
    );
    expect(builds.map((b) => [b.platform, b.release.tag])).toEqual([
      ["android", "app-v1.1.0"],
      ["extension", "ext-v0.2.0"],
    ]);
  });

  it("prefers a stable release over a newer prerelease", () => {
    const builds = latestBuilds(
      appWith([
        release("v2.0.0-beta.1", "2026-12-20", [["x.apk", "android"]], true),
        release("v1.0.0", "2026-12-01", [["x.apk", "android"]]),
      ]),
    );
    expect(builds[0]?.release.tag).toBe("v1.0.0");
  });

  it("says what a project is listed for", () => {
    const extension = { ...appWith([release("v1", "2026-12-01", [["tab-tally.zip", "extension"]])]), homepageUrl: null };
    const both = { ...appWith([release("v1", "2026-12-01", [["a.apk", "android"], ["a.dmg", "macos"]])]), homepageUrl: "https://a.example/" };
    const site = { ...appWith([]), homepageUrl: "https://b.example/" };
    expect(listedFor(extension)).toEqual(["Browser extension"]);
    expect(listedFor(both)).toEqual(["Mac", "Android", "Website"]);
    expect(listedFor(site)).toEqual(["Website"]);
    expect(hasExtension(extension)).toBe(true);
    expect(hasExtension(both)).toBe(false);
  });

  it("drops checksum files that sit next to an installer", () => {
    const builds = latestBuilds(
      appWith([release("v1.0.0", "2026-12-01", [["x.dmg", "macos"], ["checksums.txt", "other"]])]),
    );
    expect(builds.map((b) => b.platform)).toEqual(["macos"]);
  });
});

describe("format", () => {
  it("turns repo names and tags into display text", () => {
    expect(humanize("the-paper-kite")).toBe("The Paper Kite");
    expect(versionFromTag("ext-v0.1.17")).toBe("0.1.17");
    expect(versionFromTag("v0.2")).toBe("0.2");
    expect(versionFromTag("v2.0.0-beta.1")).toBe("2.0.0-beta.1");
    expect(versionFromTag("nightly")).toBe("nightly");
    expect(monogram("Tab Tally")).toBe("TT");
    expect(monogram("The Paper Kite")).toBe("PK");
  });

  it("takes a README's first paragraph of prose", () => {
    const readme = [
      "# Pocket Atlas",
      "",
      "[![CI](https://example.com/badge.svg)](https://example.com)",
      "",
      "<p align=\"center\"><img src=\"logo.png\"></p>",
      "",
      "Carry every **map** you [saved](https://example.com) and open them without a signal.",
      "",
      "## Install",
    ].join("\n");
    expect(readmeExcerpt(readme)).toBe("Carry every map you saved and open them without a signal.");
    expect(readmeExcerpt("# Title only\n")).toBeNull();
  });
});
