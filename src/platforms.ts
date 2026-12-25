export type Platform =
  | "android"
  | "ios"
  | "macos"
  | "windows"
  | "linux"
  | "extension"
  | "vscode"
  | "other";

export const PLATFORM_LABEL: Record<Platform, string> = {
  android: "Android",
  ios: "iPhone and iPad",
  macos: "Mac",
  windows: "Windows",
  linux: "Linux",
  extension: "Browser extension",
  vscode: "VS Code extension",
  other: "Other files",
};

/** The order platforms are listed in when no device preference applies. */
export const PLATFORM_ORDER: Platform[] = [
  "macos",
  "android",
  "ios",
  "extension",
  "vscode",
  "windows",
  "linux",
  "other",
];

const hasWord = (name: string, words: string) =>
  new RegExp(`(^|[^a-z])(${words})([^a-z]|$)`).test(name);

/** Checksums, signatures and updater manifests that ride along with a build. */
export function isAuxiliary(fileName: string): boolean {
  const name = fileName.toLowerCase();
  return (
    /\.(sha\d+|sha\d+sum|md5|sig|asc|pem|blockmap|txt|json|ya?ml|xml|map)$/.test(name) ||
    /(^|[^a-z])(checksums?|sha\d+sums?)([^a-z]|$)/.test(name)
  );
}

/**
 * Works out what a release file installs on, from its name. A bare archive
 * with no platform in its name counts as a browser extension when the repo
 * itself is an extension project.
 */
export function detectPlatform(fileName: string, repoIsExtension = false): Platform {
  const name = fileName.toLowerCase();
  if (isAuxiliary(name)) return "other";

  if (/\.(apk|aab)$/.test(name)) return "android";
  if (/\.ipa$/.test(name)) return "ios";
  if (/\.(dmg|pkg)$/.test(name)) return "macos";
  if (/\.(exe|msi|msix)$/.test(name)) return "windows";
  if (/\.(appimage|deb|rpm|flatpak|snap)$/.test(name)) return "linux";
  if (/\.(crx|xpi)$/.test(name)) return "extension";
  if (/\.vsix$/.test(name)) return "vscode";

  if (/\.(zip|tar\.gz|tgz|tar\.xz|tar\.bz2|7z)$/.test(name)) {
    if (hasWord(name, "chrome|chromium|firefox|edge|extension|webext|addon|add-on")) {
      return "extension";
    }
    if (hasWord(name, "mac|macos|darwin|osx")) return "macos";
    if (hasWord(name, "win|windows|win32|win64")) return "windows";
    if (hasWord(name, "linux")) return "linux";
    if (hasWord(name, "android")) return "android";
    if (repoIsExtension) return "extension";
  }
  return "other";
}

export type Device = "android" | "ios" | "macos" | "windows" | "linux" | "unknown";

export function detectDevice(userAgent: string | undefined): Device {
  const ua = (userAgent ?? "").toLowerCase();
  if (ua.includes("android")) return "android";
  if (/iphone|ipad|ipod/.test(ua)) return "ios";
  if (ua.includes("mac os x") || ua.includes("macintosh")) return "macos";
  if (ua.includes("windows")) return "windows";
  if (ua.includes("linux") || ua.includes("cros")) return "linux";
  return "unknown";
}

/** Platforms a device can install, most relevant first. */
export function installableOn(device: Device): Platform[] {
  switch (device) {
    case "android":
      return ["android"];
    case "ios":
      return ["ios"];
    case "macos":
      return ["macos", "extension", "vscode"];
    case "windows":
      return ["windows", "extension", "vscode"];
    case "linux":
      return ["linux", "extension", "vscode"];
    default:
      return [];
  }
}

/** "Install" when the browser hands the file straight to an installer. */
export function actionVerb(platform: Platform, device: Device): "Install" | "Download" {
  return platform === "android" && device === "android" ? "Install" : "Download";
}

export function installSteps(platform: Platform, fileName: string): string | null {
  const name = fileName.toLowerCase();
  switch (platform) {
    case "android":
      return "Open the APK when the download finishes. The first time, Android asks you to allow installs from this browser.";
    case "ios":
      return "An IPA can't be installed straight from the browser. Download it on a Mac, then install it with Apple Configurator or Xcode's Devices window.";
    case "macos":
      return "Open the download and drag the app into Applications. If macOS refuses to open it, go to System Settings, then Privacy & Security, and choose Open Anyway.";
    case "windows":
      return "Run the installer. If SmartScreen appears, choose More info, then Run anyway.";
    case "extension":
      if (name.endsWith(".xpi")) {
        return "In Firefox, open about:addons, choose the gear menu, then Install Add-on From File.";
      }
      if (name.endsWith(".crx")) {
        return "Open chrome://extensions, turn on Developer mode, and drag the file onto the page.";
      }
      return "Unzip the download. Open chrome://extensions, turn on Developer mode, choose Load unpacked and pick the unzipped folder. To update later, replace the folder's contents and press the extension's reload button.";
    case "vscode":
      return "In VS Code, run “Extensions: Install from VSIX” from the command palette and pick the file.";
    default:
      return null;
  }
}
