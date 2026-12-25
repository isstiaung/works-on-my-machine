import { describe, expect, it } from "vitest";
import { isHidden, latestBuilds, looksLikeExtensionRepo, pickIcon, type App, type Release } from "../src/catalog";
import { humanize, monogram, readmeExcerpt, versionFromTag } from "../src/format";
import type { TreeEntry } from "../src/github";
import { detectDevice, detectPlatform, type Platform } from "../src/platforms";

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
