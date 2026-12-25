import { config } from "../store.config";
import { humanize, readmeExcerpt, versionFromTag, webAddress } from "./format";
import { GitHub, GitHubError, type RepoNode, type TreeEntry } from "./github";
import { detectPlatform, isAuxiliary, PLATFORM_LABEL, PLATFORM_ORDER, type Platform } from "./platforms";
import { chosenWebsite, loadSettings, settingFor, type Settings } from "./settings";

export interface Asset {
  /** GitHub node id; used to ask for a fresh download URL. */
  id: string;
  name: string;
  size: number;
  downloads: number;
  platform: Platform;
}

export interface Release {
  tag: string;
  version: string;
  title: string | null;
  publishedAt: string;
  prerelease: boolean;
  notesHtml: string;
  url: string;
  assets: Asset[];
}

export interface App {
  repo: string;
  name: string;
  description: string | null;
  isPrivate: boolean;
  isArchived: boolean;
  repoUrl: string;
  /** The website to open: the owner's choice on the Settings page, else GitHub's link. */
  homepageUrl: string | null;
  /** The last push to the repo. Orders the projects that have no releases. */
  pushedAt: string | null;
  /** Commit the icon and README were read from; null until a scan succeeds. */
  scannedOid: string | null;
  icon: { path: string; sha: string } | null;
  isExtensionRepo: boolean;
  readmeExcerpt: string | null;
  /** Newest first. Only releases that have files. Empty when the project is listed for its website. */
  releases: Release[];
}

/** One line per repo the owner has, listed or not, for the Settings page. */
export interface RepoSummary {
  name: string;
  isPrivate: boolean;
  /** GitHub's website link, when it is a web address. */
  website: string | null;
  /** Hidden by the topic or by store.config.ts, which the Settings page can't undo. */
  hiddenBySetup: boolean;
}

export interface Catalog {
  /** Raised whenever this shape or the icon rules change, so every repo is looked at again. */
  version: 3;
  owner: string;
  syncedAt: string;
  apps: App[];
  repos: RepoSummary[];
}

/** What went wrong the last time a check of GitHub failed. */
export interface SyncFailure {
  at: string;
  reason: string;
  /** GitHub refused the token, so only a new token will fix it. */
  tokenRejected: boolean;
}

const KV_KEY = "catalog";
const FAILURE_KEY = "sync-failure";
/** Repo scans cost a request each; the rest wait for the next sync. */
const MAX_SCANS_PER_SYNC = 20;

export async function loadCatalog(env: Env): Promise<Catalog | null> {
  const catalog = await env.CATALOG.get<Catalog>(KV_KEY, "json");
  return catalog?.version === 3 ? catalog : null;
}

/**
 * Reads every repo from GitHub and stores the result. A failure is written
 * down before it is thrown, so the home page can say the list is out of date.
 * Settings that were saved a moment ago are passed in, because KV can take a
 * while to hand back what was just written.
 */
export async function syncCatalog(env: Env, justSaved?: Settings): Promise<Catalog> {
  try {
    return await readAndStore(env, justSaved);
  } catch (error) {
    const failure = describeFailure(error);
    console.error(JSON.stringify({ event: "sync_failed", error: String(error) }));
    try {
      await env.CATALOG.put(FAILURE_KEY, JSON.stringify(failure));
    } catch {
      // The failure itself is what matters; it is thrown below.
    }
    throw error;
  }
}

export function describeFailure(error: unknown, now = new Date()): SyncFailure {
  const at = now.toISOString();
  if (error instanceof GitHubError) {
    return { at, reason: error.message, tokenRejected: error.status === 401 };
  }
  return {
    at,
    reason: "The store hit an unexpected error. The Worker's logs have the details.",
    tokenRejected: false,
  };
}

/** A recorded failure counts only until a later check succeeds. */
export function stillFailing(failure: SyncFailure | null, catalog: Pick<Catalog, "syncedAt">): boolean {
  return failure !== null && failure.at > catalog.syncedAt;
}

/** The last failed check, unless the catalog has been read again since. */
export async function loadFailure(env: Env, catalog: Catalog): Promise<SyncFailure | null> {
  const failure = await env.CATALOG.get<SyncFailure>(FAILURE_KEY, "json");
  return stillFailing(failure, catalog) ? failure : null;
}

async function readAndStore(env: Env, justSaved?: Settings): Promise<Catalog> {
  const started = Date.now();
  const github = new GitHub(env.GITHUB_TOKEN);
  const [previous, settings, { owner, repos }] = await Promise.all([
    loadCatalog(env),
    justSaved ?? loadSettings(env),
    github.ownedRepos(),
  ]);

  const hidden = new Set(config.hiddenRepos.map((name) => name.toLowerCase()));
  const previousByRepo = new Map(previous?.apps.map((app) => [app.repo, app]));

  type Pending = { app: App; repo: RepoNode; headOid: string | null };
  const pending: Pending[] = [];
  const summaries: RepoSummary[] = [];

  for (const repo of repos) {
    const fromGitHub = webAddress(repo.homepageUrl);
    const hiddenBySetup = isHidden(repo, hidden, config.hideTopic);
    summaries.push({ name: repo.name, isPrivate: repo.isPrivate, website: fromGitHub, hiddenBySetup });
    const setting = settingFor(settings, repo.name);
    if (hiddenBySetup || setting.hidden) continue;
    const withFiles = repo.releases.nodes.filter(
      (release) => !release.isDraft && release.releaseAssets.nodes.length > 0,
    );
    const website = chosenWebsite(setting, fromGitHub);
    const typedByOwner = typeof setting.website === "string";
    if (withFiles.length === 0 && !listedForWebsite(repo, website, typedByOwner)) continue;

    const before = previousByRepo.get(repo.name);
    const headOid = repo.defaultBranchRef?.target.oid ?? null;
    pending.push({
      repo,
      headOid,
      app: {
        repo: repo.name,
        name: config.apps[repo.name]?.name ?? humanize(repo.name),
        description: config.apps[repo.name]?.description ?? repo.description,
        isPrivate: repo.isPrivate,
        isArchived: repo.isArchived,
        repoUrl: repo.url,
        homepageUrl: website,
        pushedAt: repo.pushedAt,
        // Carry the last scan forward; it is replaced below if the repo moved.
        scannedOid: before?.scannedOid ?? null,
        icon: before?.icon ?? null,
        isExtensionRepo: before?.isExtensionRepo ?? false,
        readmeExcerpt: before?.readmeExcerpt ?? null,
        releases: [],
      },
    });
  }

  // Scan repos whose default branch moved since the last look, or whose
  // icon override in store.config.ts no longer matches what was found.
  const toScan = pending
    .filter(({ app, headOid }) => {
      if (headOid === null) return false;
      const override = config.apps[app.repo]?.icon;
      return app.scannedOid !== headOid || (override !== undefined && app.icon?.path !== override);
    })
    .slice(0, MAX_SCANS_PER_SYNC);

  const scanned = await Promise.all(
    toScan.map(async (item) => {
      try {
        const tree = await github.tree(owner, item.repo.name, item.headOid!);
        item.app.icon = pickIcon(tree, config.apps[item.repo.name]?.icon);
        item.app.isExtensionRepo = looksLikeExtensionRepo(tree);
        item.app.scannedOid = item.headOid;
        return item;
      } catch (error) {
        console.warn(JSON.stringify({ event: "scan_failed", repo: item.repo.name, error: String(error) }));
        return null;
      }
    }),
  );

  const needReadme = scanned.filter((item): item is Pending => item !== null && !item.app.description);
  if (needReadme.length > 0) {
    try {
      const readmes = await github.readmes(owner, needReadme.map((item) => item.repo.name));
      for (const item of needReadme) {
        const text = readmes.get(item.repo.name);
        item.app.readmeExcerpt = text ? readmeExcerpt(text) : null;
      }
    } catch (error) {
      console.warn(JSON.stringify({ event: "readme_failed", error: String(error) }));
    }
  }

  for (const { app, repo } of pending) {
    app.description ??= app.readmeExcerpt;
    app.releases = repo.releases.nodes
      .filter((release) => !release.isDraft && release.releaseAssets.nodes.length > 0)
      .map((release) => ({
        tag: release.tagName,
        version: versionFromTag(release.tagName),
        title: release.name,
        publishedAt: release.publishedAt ?? release.createdAt,
        prerelease: release.isPrerelease,
        notesHtml: release.descriptionHTML ?? "",
        url: release.url,
        assets: release.releaseAssets.nodes.map((asset) => ({
          id: asset.id,
          name: asset.name,
          size: asset.size,
          downloads: asset.downloadCount,
          platform: detectPlatform(asset.name, app.isExtensionRepo),
        })),
      }))
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  }

  const apps = pending.map(({ app }) => app).sort(compareListing);

  summaries.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const catalog: Catalog = {
    version: 3,
    owner,
    syncedAt: new Date().toISOString(),
    apps,
    repos: summaries,
  };
  await env.CATALOG.put(KV_KEY, JSON.stringify(catalog));
  console.log(
    JSON.stringify({
      event: "sync",
      apps: apps.filter(hasBuilds).length,
      websites: apps.filter((app) => !hasBuilds(app)).length,
      scanned: toScan.length,
      ms: Date.now() - started,
    }),
  );
  return catalog;
}

/**
 * A repo stays out of the store when it carries the hide topic on GitHub or
 * is listed in store.config.ts. The topic keeps the repo's name out of this
 * project's files, which matters when the repo is private and the store's
 * code is public.
 */
export function isHidden(
  repo: Pick<RepoNode, "name" | "repositoryTopics">,
  hiddenNames: Set<string>,
  hideTopic: string,
): boolean {
  if (hiddenNames.has(repo.name.toLowerCase())) return true;
  return repo.repositoryTopics.nodes.some((node) => node.topic.name === hideTopic);
}

/**
 * A repo without releases is listed when it has a website. A fork carries
 * its parent's link and an archived site has usually been retired, so those
 * two are listed only for their releases, or for an address the owner typed
 * on the Settings page.
 */
export function listedForWebsite(
  repo: Pick<RepoNode, "isFork" | "isArchived">,
  website: string | null,
  typedByOwner = false,
): boolean {
  if (website === null) return false;
  return typedByOwner || (!repo.isFork && !repo.isArchived);
}

export const hasBuilds = (app: Pick<App, "releases">): boolean => app.releases.length > 0;

/** Apps by newest release, then the website-only projects by last push. */
export function compareListing(
  a: Pick<App, "releases" | "pushedAt">,
  b: Pick<App, "releases" | "pushedAt">,
): number {
  if (hasBuilds(a) !== hasBuilds(b)) return hasBuilds(a) ? -1 : 1;
  const when = (app: typeof a) => app.releases[0]?.publishedAt ?? app.pushedAt ?? "";
  return when(b).localeCompare(when(a));
}

export function findApp(catalog: Catalog, repo: string): App | undefined {
  const wanted = repo.toLowerCase();
  return catalog.apps.find((app) => app.repo.toLowerCase() === wanted);
}

export function findAsset(catalog: Catalog, assetId: string): Asset | undefined {
  for (const app of catalog.apps) {
    for (const release of app.releases) {
      const asset = release.assets.find((candidate) => candidate.id === assetId);
      if (asset) return asset;
    }
  }
  return undefined;
}

export interface LatestBuild {
  platform: Platform;
  release: Release;
  /** Usually one file; several when a release ships variants (arm64, x64). */
  assets: Asset[];
}

/**
 * The newest build for each platform. Platforms are looked up separately
 * because a repo can release its Android app and its extension on different
 * tags. Stable releases win over prereleases.
 */
export function latestBuilds(app: App): LatestBuild[] {
  const builds = new Map<Platform, LatestBuild>();
  for (const pass of ["stable", "any"] as const) {
    for (const release of app.releases) {
      if (pass === "stable" && release.prerelease) continue;
      for (const platform of new Set(release.assets.map((asset) => asset.platform))) {
        if (builds.has(platform)) continue;
        builds.set(platform, {
          platform,
          release,
          assets: release.assets.filter((asset) => asset.platform === platform),
        });
      }
    }
  }
  // "Other files" only earns a place when it is a real download and nothing
  // else exists, not when it is a checksum next to an installer.
  const other = builds.get("other");
  if (other) {
    const real = other.assets.filter((asset) => !isAuxiliary(asset.name));
    if (builds.size > 1 || real.length === 0) builds.delete("other");
    else other.assets = real;
  }
  return PLATFORM_ORDER.flatMap((platform) => builds.get(platform) ?? []);
}

/** What a project is listed for, in words: its builds' platforms, then its website. */
export function listedFor(app: App): string[] {
  const builds = latestBuilds(app).map((build) => PLATFORM_LABEL[build.platform]);
  return app.homepageUrl ? [...builds, "Website"] : builds;
}

/** True when any of the project's newest builds is an extension. */
export function hasExtension(app: App): boolean {
  return latestBuilds(app).some((build) => build.platform === "extension" || build.platform === "vscode");
}

/** True when the repo has a directory named like an extension holding a manifest. */
export function looksLikeExtensionRepo(tree: TreeEntry[]): boolean {
  return tree.some(
    (entry) =>
      entry.type === "blob" &&
      /(^|\/)[\w.-]*extension[\w.-]*\/(?:src\/|public\/)?manifest\.json$/i.test(entry.path),
  );
}

const ICON_RULES: [RegExp, number][] = [
  [/^\.appstore\/icon\.(png|svg|webp)$/, 1000],
  [/(^|\/)ic_launcher-playstore\.png$/, 92],
  [/(^|\/)icon\.png$/, 90],
  [/(^|\/)icon[-_]?(1024|512)(x\d+)?\.png$/, 88],
  [/(^|\/)icon[-_]?(256|192|180|128)(x\d+)?\.png$/, 84],
  // An icon folder whose files are named by size alone: icon/128.png.
  [/(^|\/)icons?\/(1024|512)\.png$/, 86],
  [/(^|\/)icons?\/(256|192|180|128)\.png$/, 82],
  [/(^|\/)icon\.(svg|webp)$/, 80],
  [/appicon\.appiconset\/[^/]*(1024|512)[^/]*\.png$/, 78],
  [/mipmap-xxxhdpi\/ic_launcher\.(png|webp)$/, 75],
  [/(^|\/)apple-(touch-)?icon(-precomposed)?\.png$/, 70],
  [/(^|\/)(app[-_]?icon|logo)\.(png|svg|webp)$/, 50],
  [/(^|\/)favicon\.svg$/, 30],
  [/(^|\/)favicon\.png$/, 20],
];

/**
 * Finds the file most likely to be the app's icon. `.appstore/icon.png`
 * always wins; otherwise the usual Expo, Android, extension and web
 * locations are scored, preferring files nearer the repo root.
 */
export function pickIcon(
  tree: TreeEntry[],
  override?: string,
): { path: string; sha: string } | null {
  if (override) {
    const exact = tree.find((entry) => entry.type === "blob" && entry.path === override);
    if (exact) return { path: exact.path, sha: exact.sha };
  }

  let best: { entry: TreeEntry; score: number; depth: number } | null = null;
  for (const entry of tree) {
    if (entry.type !== "blob" || (entry.size ?? 0) > 1_000_000) continue;
    const path = entry.path.toLowerCase();
    if (/(^|\/)(node_modules|vendor|test|tests|__tests__|fixtures|docs|examples?)\//.test(path)) continue;
    const rule = ICON_RULES.find(([pattern]) => pattern.test(path));
    if (!rule) continue;
    const depth = path.split("/").length;
    const score = rule[1];
    if (!best || score > best.score || (score === best.score && depth < best.depth)) {
      best = { entry, score, depth };
    }
  }
  return best ? { path: best.entry.path, sha: best.entry.sha } : null;
}
