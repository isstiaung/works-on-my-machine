import type { Child } from "hono/jsx";
import { config } from "../store.config";
import {
  findApp,
  hasBuilds,
  hasExtension,
  latestBuilds,
  listedFor,
  type App,
  type Asset,
  type Catalog,
  type LatestBuild,
  type RepoSummary,
  type SyncFailure,
} from "./catalog";
import {
  cssSlug,
  displayAddress,
  formatBytes,
  formatDate,
  hueIndex,
  monogram,
  relativeTime,
} from "./format";
import {
  actionVerb,
  installableOn,
  installSteps,
  PLATFORM_LABEL,
  type Device,
} from "./platforms";
import { fieldName, settingFor, type InvalidAddress, type Settings } from "./settings";

const appPath = (app: App) => `/apps/${encodeURIComponent(app.repo)}`;
const downloadPath = (asset: Asset) => `/download/${encodeURIComponent(asset.id)}`;
const transitionName = (app: App) => `vt-${cssSlug(app.repo)}`;

/** Lets an app's icon travel between the grid and its own page. */
export function transitionCss(apps: App[]): string {
  return apps
    .map((app) => `.${transitionName(app)}{view-transition-name:${transitionName(app)}}`)
    .join("");
}

/**
 * Styles for a page shown to someone who has not signed in. The stylesheet
 * and font sit behind the same sign-in, so that page carries its own.
 */
const STANDALONE_CSS = `
:root{color-scheme:light dark;--page:#f1f2f6;--ink:#15172b;--muted:#5b5e78}
@media (prefers-color-scheme:dark){:root{--page:#0f1120;--ink:#ecedf6;--muted:#a3a6bf}}
*{box-sizing:border-box}
body{margin:0;padding:0 clamp(1.25rem,4vw,3rem) 4rem;background:var(--page);color:var(--ink);font-family:ui-rounded,system-ui,sans-serif;font-size:1.0625rem;line-height:1.5;-webkit-font-smoothing:antialiased}
.message{max-width:36rem;margin-inline:auto;padding-block:clamp(2rem,8vw,5rem)}
.message h1{margin:0;font-size:clamp(2.125rem,7vw,3.5rem);font-weight:750;letter-spacing:-0.04em;line-height:1}
.message p{margin:1rem 0 1.5rem;color:var(--muted);font-size:1.125rem}
`;

export function Layout(props: {
  title: string;
  nonce: string;
  css?: string;
  /** Carry the styles in the page itself; see STANDALONE_CSS. */
  standalone?: boolean;
  children: Child;
}) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="robots" content="noindex, nofollow" />
        <meta name="theme-color" content="#f1f2f6" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#0f1120" media="(prefers-color-scheme: dark)" />
        <title>{props.title}</title>
        <meta name="description" content={config.description} />
        <meta name="application-name" content={config.title} />
        <meta name="apple-mobile-web-app-title" content={config.shortName} />
        <meta name="mobile-web-app-capable" content="yes" />
        <link rel="manifest" href="/pwa/manifest.webmanifest" />
        <link rel="apple-touch-icon" href="/pwa/apple-touch-icon.png" />
        {props.standalone ? (
          <style nonce={props.nonce} dangerouslySetInnerHTML={{ __html: STANDALONE_CSS }} />
        ) : (
          <>
            <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
            <link rel="preload" href="/fonts/bricolage-grotesque.woff2" as="font" type="font/woff2" crossorigin="" />
            <link rel="stylesheet" href="/styles.css" />
          </>
        )}
        {props.css ? <style nonce={props.nonce} dangerouslySetInnerHTML={{ __html: props.css }} /> : null}
      </head>
      <body>{props.children}</body>
    </html>
  );
}

function AppIcon({ app }: { app: App }) {
  if (app.icon) {
    return (
      <img
        class={`icon ${transitionName(app)}`}
        src={`/icons/${encodeURIComponent(app.repo)}?v=${app.icon.sha.slice(0, 12)}`}
        alt=""
        width="256"
        height="256"
        decoding="async"
      />
    );
  }
  return (
    <span class={`icon icon-fallback ${transitionName(app)}`} aria-hidden="true">
      {monogram(app.name)}
    </span>
  );
}

/** The one build worth a button on the grid: the newest that fits this device. */
function primaryBuild(builds: LatestBuild[], device: Device): LatestBuild | undefined {
  for (const platform of installableOn(device)) {
    const build = builds.find((candidate) => candidate.platform === platform);
    if (build) return build;
  }
  return undefined;
}

function RefreshForm({ syncedAt }: { syncedAt: string }) {
  return (
    <form class="refresh" method="post" action="/refresh">
      <p>
        Checked GitHub <time datetime={syncedAt}>{relativeTime(syncedAt)}</time>
      </p>
      <button class="button quiet" type="submit">
        Check for new releases
      </button>
      <a href="/settings">Settings</a>
    </form>
  );
}

/** Says the list is out of date, why, and what fixes it. */
function FailureNotice({ failure, syncedAt }: { failure: SyncFailure; syncedAt: string }) {
  return (
    <section class="notice" aria-labelledby="notice-title">
      <h2 id="notice-title">Couldn't check GitHub</h2>
      <p>
        {failure.reason}{" "}
        {failure.tokenRejected ? "Make a new token and save it as the GITHUB_TOKEN secret. " : null}
        This list is from <time datetime={syncedAt}>{relativeTime(syncedAt)}</time>.
      </p>
    </section>
  );
}

type CardHeading = "h2" | "h3";

export function HomePage(props: {
  catalog: Catalog;
  device: Device;
  nonce: string;
  failure?: SyncFailure | null;
}) {
  const { catalog, device } = props;
  const apps = catalog.apps.filter(hasBuilds);
  const websites = catalog.apps.filter((app) => !hasBuilds(app));
  // The two lists get a heading each only when both are there to tell apart.
  const sectioned = apps.length > 0 && websites.length > 0;
  const heading: CardHeading = sectioned ? "h3" : "h2";
  return (
    <Layout title={config.title} nonce={props.nonce} css={transitionCss(catalog.apps)}>
      <header class="masthead">
        <h1>{config.title}</h1>
        <RefreshForm syncedAt={catalog.syncedAt} />
      </header>
      <main>
        {props.failure ? <FailureNotice failure={props.failure} syncedAt={catalog.syncedAt} /> : null}
        {catalog.apps.length === 0 ? (
          <div class="empty">
            <h2>Nothing to list yet</h2>
            <p>
              Publish a GitHub release with a build attached, or give a repo a website link in its
              About box, then check for new releases.
            </p>
          </div>
        ) : null}
        {apps.length > 0 ? (
          <section class="shelf" aria-labelledby={sectioned ? "apps" : undefined}>
            {sectioned ? <h2 id="apps">{apps.some(hasExtension) ? "Apps and extensions" : "Apps"}</h2> : null}
            <ul class="grid">
              {apps.map((app) => (
                <AppCard app={app} device={device} heading={heading} />
              ))}
            </ul>
          </section>
        ) : null}
        {websites.length > 0 ? (
          <section class="shelf" aria-labelledby={sectioned ? "websites" : undefined}>
            {sectioned ? <h2 id="websites">Websites</h2> : null}
            <ul class="grid">
              {websites.map((app) => (
                <WebsiteCard app={app} heading={heading} />
              ))}
            </ul>
          </section>
        ) : null}
      </main>
    </Layout>
  );
}

function CardTitle({ app, heading: Heading }: { app: App; heading: CardHeading }) {
  return (
    <Heading class="card-title">
      <a class="card-link" href={appPath(app)}>
        {app.name}
      </a>
    </Heading>
  );
}

/** A project with no builds: the card opens its page, the button its website. */
function WebsiteCard({ app, heading }: { app: App; heading: CardHeading }) {
  const website = app.homepageUrl!;
  return (
    <li class="card">
      <div class={`tile hue-${hueIndex(app.repo)}`}>
        <AppIcon app={app} />
      </div>
      <div class="card-body">
        <CardTitle app={app} heading={heading} />
        {app.description ? <p class="card-desc">{app.description}</p> : null}
      </div>
      <div class="card-foot">
        <p class="card-meta address">{displayAddress(website)}</p>
        <a class="button" href={website} rel="noreferrer" aria-label={`Open the ${app.name} website`}>
          Open
        </a>
      </div>
    </li>
  );
}

function AppCard({ app, device, heading }: { app: App; device: Device; heading: CardHeading }) {
  const builds = latestBuilds(app);
  const newest = app.releases[0]!;
  const primary = primaryBuild(builds, device);
  const direct = primary?.assets.length === 1 ? primary.assets[0] : undefined;

  return (
    <li class="card">
      <div class={`tile hue-${hueIndex(app.repo)}`}>
        <AppIcon app={app} />
      </div>
      <div class="card-body">
        <CardTitle app={app} heading={heading} />
        {app.description ? <p class="card-desc">{app.description}</p> : null}
        <ul class="badges">
          {builds.map((build) => (
            <li>{PLATFORM_LABEL[build.platform]}</li>
          ))}
          {app.homepageUrl ? <li>Website</li> : null}
        </ul>
      </div>
      <div class="card-foot">
        <p class="card-meta">
          <span class="version">{newest.version}</span>
          <time datetime={newest.publishedAt}>{relativeTime(newest.publishedAt)}</time>
        </p>
        {direct && primary ? (
          <a
            class="button"
            href={downloadPath(direct)}
            aria-label={`${actionVerb(primary.platform, device)} ${app.name} ${primary.release.version} for ${PLATFORM_LABEL[primary.platform]}`}
          >
            {actionVerb(primary.platform, device)}
          </a>
        ) : (
          <a class="button quiet" href={appPath(app)} aria-label={`See downloads for ${app.name}`}>
            See downloads
          </a>
        )}
      </div>
    </li>
  );
}

export function AppPage(props: { app: App; device: Device; nonce: string }) {
  const { app, device } = props;
  const fits = installableOn(device);
  const builds = latestBuilds(app).sort(
    (a, b) => Number(fits.includes(b.platform)) - Number(fits.includes(a.platform)),
  );

  return (
    <Layout title={`${app.name} – ${config.title}`} nonce={props.nonce} css={transitionCss([app])}>
      <nav class="back">
        <a href="/">All apps</a>
      </nav>
      <main class="app">
        <header class="app-head">
          <div class={`tile hue-${hueIndex(app.repo)}`}>
            <AppIcon app={app} />
          </div>
          <div class="app-intro">
            <h1>{app.name}</h1>
            {app.description ? <p class="lede">{app.description}</p> : null}
            <ul class="app-links">
              <li>
                <a href={app.repoUrl} rel="noreferrer">
                  {app.isPrivate ? "Private repo on GitHub" : "Source on GitHub"}
                </a>
              </li>
              {app.isArchived ? <li>Archived</li> : null}
            </ul>
          </div>
        </header>

        {builds.length > 0 ? (
          <section aria-labelledby="latest">
            <h2 id="latest">Latest builds</h2>
            <ul class="builds">
              {builds.map((build) => (
                <BuildRow build={build} device={device} highlighted={fits.includes(build.platform)} />
              ))}
            </ul>
          </section>
        ) : null}

        {app.homepageUrl ? (
          <section aria-labelledby="website">
            <h2 id="website">Website</h2>
            <p class="site">
              <span class="file-name">{displayAddress(app.homepageUrl)}</span>
              <a
                class={builds.length > 0 ? "button quiet" : "button"}
                href={app.homepageUrl}
                rel="noreferrer"
                aria-label={`Open the ${app.name} website`}
              >
                Open
              </a>
            </p>
          </section>
        ) : null}

        {app.releases.length > 0 ? (
          <section aria-labelledby="history">
            <h2 id="history">Version history</h2>
            <div class="history">
              {app.releases.map((release, index) => (
                <details class="release" open={index === 0}>
                  <summary>
                    <span class="release-tag">{release.tag}</span>
                    <time datetime={release.publishedAt}>{formatDate(release.publishedAt)}</time>
                    {release.prerelease ? <span class="flag">Pre-release</span> : null}
                  </summary>
                  <ul class="files">
                    {release.assets.map((asset) => (
                      <li>
                        <a href={downloadPath(asset)}>{asset.name}</a>
                        <span class="file-size">{formatBytes(asset.size)}</span>
                      </li>
                    ))}
                  </ul>
                  {release.notesHtml ? (
                    <div class="notes" dangerouslySetInnerHTML={{ __html: release.notesHtml }} />
                  ) : null}
                </details>
              ))}
            </div>
          </section>
        ) : null}
      </main>
    </Layout>
  );
}

function BuildRow(props: { build: LatestBuild; device: Device; highlighted: boolean }) {
  const { build, device, highlighted } = props;
  const steps = installSteps(build.platform, build.assets[0]!.name);
  const verb = actionVerb(build.platform, device);
  return (
    <li class="build">
      <div class="build-what">
        <h3>{PLATFORM_LABEL[build.platform]}</h3>
        <p>
          Version {build.release.version}, released{" "}
          <time datetime={build.release.publishedAt}>{formatDate(build.release.publishedAt)}</time>
        </p>
      </div>
      <ul class="build-files">
        {build.assets.map((asset) => (
          <li>
            <span class="file-name">
              {asset.name} <span class="file-size">{formatBytes(asset.size)}</span>
            </span>
            <a
              class={highlighted ? "button" : "button quiet"}
              href={downloadPath(asset)}
              aria-label={`${verb} ${asset.name}`}
            >
              {verb}
            </a>
          </li>
        ))}
      </ul>
      {steps ? (
        <details class="steps">
          <summary>How to install</summary>
          <p>{steps}</p>
        </details>
      ) : null}
    </li>
  );
}

export function MessagePage(props: {
  nonce: string;
  heading: string;
  body: string;
  /** Offer the refresh button, for problems a new sync can fix. */
  canRefresh?: boolean;
  /** For a visitor who has not signed in: no links, and styles carried in the page. */
  standalone?: boolean;
}) {
  return (
    <Layout title={`${props.heading} – ${config.title}`} nonce={props.nonce} standalone={props.standalone}>
      {props.standalone ? null : (
        <nav class="back">
          <a href="/">All apps</a>
        </nav>
      )}
      <main class="message">
        <h1>{props.heading}</h1>
        <p>{props.body}</p>
        {props.canRefresh ? (
          <form method="post" action="/refresh">
            <button class="button" type="submit">
              Check for new releases
            </button>
          </form>
        ) : null}
      </main>
    </Layout>
  );
}

/** How the store treats a repo right now, in a few words. */
function listingStatus(catalog: Catalog, repo: RepoSummary, hiddenByOwner: boolean): string {
  if (repo.hiddenBySetup) return "Hidden by its GitHub topic or the config file";
  if (hiddenByOwner) return "Hidden";
  const app = findApp(catalog, repo.name);
  if (!app) return "Not listed: no builds and no website";
  return `Listed: ${listedFor(app).join(", ")}`;
}

function SettingRow(props: {
  catalog: Catalog;
  repo: RepoSummary;
  settings: Settings;
  /** What was typed, when it could not be saved. */
  typed?: string;
  id: string;
}) {
  const { repo, id } = props;
  const setting = settingFor(props.settings, repo.name);
  const address = props.typed ?? (typeof setting.website === "string" ? setting.website : "");
  return (
    <li class="setting" role="group" aria-labelledby={`${id}-name`}>
      <div class="setting-what">
        <p class="setting-name" id={`${id}-name`}>
          {repo.name}
        </p>
        <p>
          {listingStatus(props.catalog, repo, setting.hidden === true)}
          {repo.isPrivate ? ", private repo" : null}
        </p>
      </div>
      <div class="setting-site">
        <label for={`${id}-site`}>Website address</label>
        <input
          id={`${id}-site`}
          type="text"
          inputmode="url"
          name={fieldName("site", repo.name)}
          value={address}
          autocapitalize="off"
          autocomplete="off"
          spellcheck={false}
          aria-describedby={`${id}-hint`}
          aria-invalid={props.typed === undefined ? undefined : "true"}
        />
        <p class="hint" id={`${id}-hint`}>
          {repo.website
            ? `Leave empty to use the link on GitHub, ${displayAddress(repo.website)}.`
            : "GitHub has no link for this repo."}
        </p>
      </div>
      <div class="setting-checks">
        <label>
          <input type="checkbox" name={fieldName("nosite", repo.name)} checked={setting.website === null} />
          No website
        </label>
        <label>
          <input
            type="checkbox"
            name={fieldName("hide", repo.name)}
            checked={setting.hidden === true || repo.hiddenBySetup}
            disabled={repo.hiddenBySetup}
          />
          Hide
        </label>
      </div>
    </li>
  );
}

export function SettingsPage(props: {
  catalog: Catalog;
  settings: Settings;
  nonce: string;
  /** "yes" after a save; "later" when GitHub could not be read afterwards. */
  saved?: "yes" | "later" | null;
  invalid?: InvalidAddress[];
}) {
  const { catalog, settings } = props;
  const invalid = props.invalid ?? [];
  const typed = new Map(invalid.map((entry) => [entry.repo, entry.typed]));
  const ids = new Map(catalog.repos.map((repo, index) => [repo.name, `repo-${index}`]));
  const row = (repo: RepoSummary) => (
    <SettingRow
      catalog={catalog}
      repo={repo}
      settings={settings}
      typed={typed.get(repo.name)}
      id={ids.get(repo.name)!}
    />
  );

  // Listed repos come first, in the order of the home page, then the ones a
  // choice was made for. The rest wait behind a fold.
  const byName = new Map(catalog.repos.map((repo) => [repo.name, repo]));
  const listed = catalog.apps.flatMap((app) => byName.get(app.repo) ?? []);
  const shown = new Set(listed.map((repo) => repo.name));
  const changed = catalog.repos.filter(
    (repo) =>
      !shown.has(repo.name) &&
      (Object.keys(settingFor(settings, repo.name)).length > 0 || typed.has(repo.name)),
  );
  for (const repo of changed) shown.add(repo.name);
  const rest = catalog.repos.filter((repo) => !shown.has(repo.name));

  return (
    <Layout title={`Settings – ${config.title}`} nonce={props.nonce}>
      <nav class="back">
        <a href="/">All apps</a>
      </nav>
      <main class="settings">
        <header class="settings-head">
          <h1>Settings</h1>
          <p class="lede">
            Choose what the store lists and which website each project opens. Your choices are kept in
            the store's own storage, not in its code.
          </p>
        </header>

        {invalid.length > 0 ? (
          <section class="notice" aria-labelledby="notice-title">
            <h2 id="notice-title">Not saved</h2>
            <p>
              {invalid.length === 1 ? "This is not a web address: " : "These are not web addresses: "}
              {invalid.map((entry) => `${entry.typed} (${entry.repo})`).join(", ")}.
            </p>
          </section>
        ) : null}
        {props.saved && invalid.length === 0 ? (
          <p class="saved" role="status">
            {props.saved === "yes"
              ? "Saved. The list is up to date."
              : "Saved. GitHub could not be read just now, so the list changes at the next check that works."}
          </p>
        ) : null}

        <form method="post" action="/settings">
          {listed.length + changed.length > 0 ? (
            <ul class="setting-list">{[...listed, ...changed].map(row)}</ul>
          ) : null}
          <p class="settings-save">
            <button class="button" type="submit">
              Save
            </button>
          </p>
          {rest.length > 0 ? (
            <details class="setting-more" open={listed.length + changed.length === 0}>
              <summary>Repos that are not listed ({rest.length})</summary>
              <ul class="setting-list">{rest.map(row)}</ul>
              <p class="settings-save">
                <button class="button" type="submit">
                  Save
                </button>
              </p>
            </details>
          ) : null}
        </form>
      </main>
    </Layout>
  );
}
