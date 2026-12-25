export interface AppOverride {
  /** Display name. Defaults to the repo name in title case. */
  name?: string;
  /** Defaults to the repo description, then the README's first paragraph. */
  description?: string;
  /** Path of an icon inside the repo. Defaults to the best match found. */
  icon?: string;
}

export interface StoreConfig {
  /** The heading on the page and the browser tab. */
  title: string;
  /** The label under the icon once the page is installed on a phone. Keep it short. */
  shortName: string;
  /** One line about the page, for the browser and the phone's install prompt. */
  description: string;
  /** A repo with this GitHub topic stays out of the store. */
  hideTopic: string;
  /**
   * Repos to hide by name. If this file is public, prefer the topic: a name
   * written here tells everyone the repo exists.
   */
  hiddenRepos: string[];
  /** Per-repo tweaks, keyed by repo name. The same caution applies. */
  apps: Record<string, AppOverride>;
}

export const config: StoreConfig = {
  title: "Works On My Machine",
  shortName: "My apps",
  description: "Every app and extension I have built, ready to install.",
  hideTopic: "appstore-hide",
  hiddenRepos: [],
  apps: {
    // "pocket-atlas": { name: "Pocket Atlas", icon: "apps/extension/icons/icon128.png" },
  },
};
