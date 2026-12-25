# Notes for agents

A Cloudflare Worker that lists the owner's GitHub releases on a private page.
The README explains what it does and how to set it up.

## Commands

- `npm run dev`: local server. It skips the Access check and needs
  `GITHUB_TOKEN` in `.dev.vars`.
- `npm run check`: regenerates binding types, type-checks and runs the tests.
  Run it before saying a change is done.
- `npm run types`: after editing `wrangler.jsonc`.

## Rules

- Changes reach `main` only through a pull request. Don't commit or push
  unless asked.
- Deploy only when asked for that deploy, and only with `npm run deploy`.
  Never run a bare `wrangler deploy`. Afterwards, check the live site.
- Nothing personal in committed files: no hostnames, Cloudflare account,
  team or audience ids, and no real repo names, private or public. Tests and
  examples use made-up names.
- Secrets never go in files, commits, logs or messages. The GitHub token is
  fine-grained and read-only (Contents and Metadata); never widen it and
  never substitute another token.
- No client-side JavaScript and no new runtime dependencies without a reason.
- Every request except `/pwa/` must pass `verifyAccess`. Keep it failing
  closed when the Access settings are missing.

## Layout

- `src/index.tsx`: routes, security headers, the scheduled sync.
- `src/access.ts`: the Cloudflare Access check.
- `src/github.ts`, `src/catalog.ts`: reading GitHub and building the catalog.
- `src/settings.ts`: the owner's choices from the Settings page, kept in KV.
- `src/platforms.ts`, `src/format.ts`: sorting files by platform, display text.
- `src/views.tsx`, `public/styles.css`: the pages.
- `store.config.ts`: title and per-repo overrides.
- `design/`: sources for the icons in `public/pwa/`.
