// Deploys main exactly as it is on GitHub, and nothing else.
// Extra arguments go to Wrangler: npm run deploy -- --dry-run
import { execFileSync, spawnSync } from "node:child_process";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

function refuse(reason) {
  console.error(`Not deploying: ${reason}`);
  process.exit(1);
}

const branch = git("rev-parse", "--abbrev-ref", "HEAD");
if (branch !== "main") refuse(`you are on "${branch}". Switch to main.`);

if (git("status", "--porcelain") !== "") {
  refuse("there are uncommitted changes. Commit them through a pull request, or stash them.");
}

try {
  git("fetch", "--quiet", "origin", "main");
} catch {
  refuse("could not fetch main from origin.");
}
const local = git("rev-parse", "HEAD");
if (local !== git("rev-parse", "origin/main")) {
  refuse("main here differs from main on GitHub. Pull, or merge your pull request first.");
}

const subject = git("log", "-1", "--format=%s");
const result = spawnSync(
  "npx",
  ["wrangler", "deploy", "--tag", local.slice(0, 12), "--message", subject, ...process.argv.slice(2)],
  { stdio: "inherit" },
);
process.exit(result.status ?? 1);
