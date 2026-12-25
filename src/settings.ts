import { webAddress } from "./format";

/** What the owner chose for one repo on the Settings page. */
export interface ProjectSetting {
  /** Keep the repo out of the store. */
  hidden?: true;
  /** An address to use in place of GitHub's link, or null for no website. */
  website?: string | null;
}

/**
 * Choices made on the Settings page, keyed by repo name in lower case. They
 * are kept in KV and not in store.config.ts, so repo names and addresses
 * stay out of the code.
 */
export interface Settings {
  projects: Record<string, ProjectSetting>;
}

const KV_KEY = "settings";

export async function loadSettings(env: Env): Promise<Settings> {
  const stored = await env.CATALOG.get<Settings>(KV_KEY, "json");
  const valid = stored !== null && typeof stored.projects === "object" && stored.projects !== null;
  return valid ? stored : { projects: {} };
}

export async function saveSettings(env: Env, settings: Settings): Promise<void> {
  await env.CATALOG.put(KV_KEY, JSON.stringify(settings));
}

export function settingFor(settings: Settings, repo: string): ProjectSetting {
  return settings.projects[repo.toLowerCase()] ?? {};
}

/** The website to show: the owner's choice when there is one, else GitHub's link. */
export function chosenWebsite(setting: ProjectSetting, fromGitHub: string | null): string | null {
  return setting.website === undefined ? fromGitHub : setting.website;
}

export type SettingField = "hide" | "nosite" | "site";
export const fieldName = (field: SettingField, repo: string): string => `${field}:${repo}`;

/** An address as typed into the form. One without a scheme gets https://. */
export function typedAddress(text: string): string | null {
  const typed = text.trim();
  if (!typed || /\s/.test(typed)) return null;
  const address = webAddress(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);
  if (!address) return null;
  const url = new URL(address);
  // "mailto:me@example.com" would otherwise pass as a host with a password.
  return url.username || url.password ? null : address;
}

export interface InvalidAddress {
  repo: string;
  typed: string;
}

/**
 * Reads the Settings form. Only repos the store knows are read, so a
 * setting for a repo that has since been deleted is dropped on the next save.
 */
export function settingsFromForm(
  read: (name: string) => string | null,
  repos: string[],
): { settings: Settings; invalid: InvalidAddress[] } {
  const projects: Record<string, ProjectSetting> = {};
  const invalid: InvalidAddress[] = [];
  for (const repo of repos) {
    const setting: ProjectSetting = {};
    if (read(fieldName("hide", repo)) !== null) setting.hidden = true;
    const typed = (read(fieldName("site", repo)) ?? "").trim();
    if (read(fieldName("nosite", repo)) !== null) {
      setting.website = null;
    } else if (typed) {
      const address = typedAddress(typed);
      if (address) setting.website = address;
      else invalid.push({ repo, typed });
    }
    if (Object.keys(setting).length > 0) projects[repo.toLowerCase()] = setting;
  }
  return { settings: { projects }, invalid };
}
