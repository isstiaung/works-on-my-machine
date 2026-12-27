# Works On My Machine

A private app store for everything you have built. It reads the releases on
your GitHub repos and puts them on one page, behind a sign-in, so you can
install your own apps and extensions on any of your devices.

Any repo you own that has a release with a file attached shows up by itself,
private repos included. So does a repo with a website link in its About box.
You upload nothing here.

https://github.com/user-attachments/assets/34073cb5-1e7c-40b5-9b79-f605ed22bc6d

The store filled with made-up apps: the home page, what a visitor without the
sign-in sees, one app's page on a Mac and on an Android phone, a browser
extension, an older version with its release notes, and a new release
arriving by itself. The video has no sound.

## What you get

- One page listing every repo of yours that publishes builds, newest first.
- A page per app with the build that fits the device you are on (an `.apk` on
  Android, a `.dmg` on a Mac, a browser extension zip, and so on), install
  steps, and the full version history with release notes.
- Your websites next to your apps: a repo with no builds but a website link
  gets a card that opens the site.
- Downloads that come straight from GitHub through a link that lasts under an
  hour, so private builds stay private.
- A notice above the list when GitHub can't be read, for example because the
  token has expired.
- A page you can add to your phone's home screen.

## What it won't do

- It is not public. Every request must pass Cloudflare Access, and the Worker
  checks the sign-in itself as well. With the Access settings missing it
  refuses everything.
- It lists a repo only for a release with a file attached or for the website
  link in its About box. Forks and archived repos need a release.
- It reads the repos owned by the token's account, not those of
  organisations.
- It doesn't build, sign or notarise anything. An iPhone still can't install
  an `.ipa` from a web page.
- It reads the newest 30 releases of a repo and the first 20 files of each.

## Run your own

You need a Cloudflare account with a domain on it, a GitHub account, and
Node.js 22 or newer.

1. **Get the code.** Fork this repo, clone your fork, and run `npm install`.
2. **Create a GitHub token.** Make a fine-grained personal access token with
   access to all repositories and two read-only permissions: **Contents** and
   **Metadata**. The store needs nothing broader, so don't give it more.
3. **Put the page behind Cloudflare Access.** In Zero Trust, add a self-hosted
   application for the hostname you want (say `apps.example.com`) with a
   policy that allows only you. Copy its Application Audience (AUD) tag.
4. **Fill in the three values.** Copy `.dev.vars.example` to `.dev.vars` and
   add the token, your Access team name (the first part of
   `<team>.cloudflareaccess.com`) and the AUD tag. Git ignores that file.
5. **Deploy.** The first time, pass the values and your hostname:

   ```sh
   npm run deploy -- --secrets-file .dev.vars --domain apps.example.com
   ```

   Cloudflare keeps both, so afterwards `npm run deploy` is enough.

`npm run deploy` only ships the main branch as it is on GitHub. It refuses
another branch, uncommitted changes, or a main that GitHub doesn't have yet.

### Installing it on a phone

On Android, open the page in Chrome and choose **Install app**. On an iPhone,
use Share, then **Add to Home Screen**.

Phones fetch the app's name and icon without your sign-in, so the files under
`/pwa/` must be public. Add a second Access application for
`apps.example.com/pwa` with a Bypass policy for everyone. Nothing else is
served from that path.

## Choosing what's listed

The **Settings** page, linked from the home page, covers most of it: hide a
repo, type the website a project should open, or drop a website and keep the
builds. Those choices are saved in the store's own storage (Workers KV), so
no repo name or address ends up in your fork's code.

The rest is decided in each app's own repo:

- **Hide a repo:** give it the GitHub topic `appstore-hide`. This also works
  before the store has ever run.
- **Set the icon:** add `.appstore/icon.png` to the repo. Otherwise the store
  looks in the usual places (an Expo `icon.png`, an extension's `icon128.png`,
  a favicon).
- **List a website:** fill in the Website field of the repo's About box on
  GitHub, or type an address on the Settings page, which wins over GitHub's.
  A repo that also has builds shows the link on its own page.
- **Set the description:** it is the repo's description on GitHub, or failing
  that the first paragraph of its README.

`store.config.ts` holds the page title and optional per-repo overrides. If
your fork is public, remember that a repo name written in that file is public
too.

## Work on it

```sh
npm run dev      # local server; skips the Access check, which can't run on localhost
npm run check    # types, type check and tests
```

The Worker in `src/` renders every page on the server with no client-side
JavaScript. A scheduled run every 30 minutes, and the **Check for new
releases** button, read GitHub and store the catalog in Workers KV.

See [CONTRIBUTING.md](CONTRIBUTING.md) to send a change and
[SECURITY.md](SECURITY.md) to report a vulnerability.

## Licence

MIT; see [LICENSE](LICENSE). The typeface is Bricolage Grotesque, under the
SIL Open Font License; see [NOTICE](NOTICE).
