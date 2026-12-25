/** "pocket-atlas" -> "Pocket Atlas" */
export function humanize(repo: string): string {
  return repo
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/** "ext-v0.1.17" -> "0.1.17"; falls back to the tag itself. */
export function versionFromTag(tag: string): string {
  const match = /(\d+(?:\.\d+)*(?:[-+][0-9A-Za-z.-]+)?)$/.exec(tag);
  return match?.[1] ?? tag;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(iso));
}

export function relativeTime(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return "just now";
  const steps: [number, string][] = [
    [60, "minute"],
    [24, "hour"],
    [7, "day"],
    [4.35, "week"],
    [12, "month"],
    [Infinity, "year"],
  ];
  let value = seconds / 60;
  for (const [size, unit] of steps) {
    if (value < size) {
      const rounded = Math.max(1, Math.floor(value));
      return `${rounded} ${unit}${rounded === 1 ? "" : "s"} ago`;
    }
    value /= size;
  }
  return formatDate(iso);
}

/** Stable small hash, used to give each app its own tile colour. */
/** The address when it is an http(s) one, so it is safe to use as a link. */
export function webAddress(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/** A web address as people say it: no scheme and no trailing slash. */
export function displayAddress(address: string): string {
  try {
    const url = new URL(address);
    return (url.host + url.pathname).replace(/\/$/, "");
  } catch {
    return address;
  }
}

export function hueIndex(text: string, buckets = 12): number {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return hash % buckets;
}

/** Safe to use inside a CSS class name. */
export function cssSlug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "-");
}

/** Up to two initials for apps without an icon. */
export function monogram(name: string): string {
  const words = name.split(/\s+/).filter((w) => /[a-z0-9]/i.test(w));
  const significant = words.length > 2 ? words.filter((w) => !/^(the|a|an)$/i.test(w)) : words;
  return significant
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join("");
}

/**
 * First paragraph of prose in a README, with markdown stripped. Used as the
 * description for repos that have none set on GitHub.
 */
export function readmeExcerpt(markdown: string, maxLength = 180): string | null {
  const blocks = markdown
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/```[\s\S]*?```/g, "")
    .split(/\n\s*\n/);

  for (const block of blocks) {
    const text = block.trim();
    if (!text) continue;
    if (/^(#|<|!\[|\[!\[|\||>|[-*+] |\d+\. |---|===)/.test(text)) continue;
    // A setext heading: one line of text underlined with = or -.
    if (/\n\s*(=+|-+)\s*$/.test(text)) continue;

    const plain = text
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]+>/g, "")
      .replace(/[*_`]+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (plain.length < 20) continue;

    if (plain.length <= maxLength) return plain;
    const firstSentence = /^.{20,}?[.!?](?=\s)/.exec(plain)?.[0];
    if (firstSentence && firstSentence.length <= maxLength) return firstSentence;
    return plain.slice(0, maxLength).replace(/\s+\S*$/, "") + "…";
  }
  return null;
}
