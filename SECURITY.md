# Security

## Reporting a vulnerability

Please report it privately through GitHub: open the **Security** tab of this
repo and choose **Report a vulnerability**. Don't open a public issue or
pull request for it.

Say what you found, how to reproduce it, and what it lets someone do. You
will get a reply as soon as it has been read.

## What counts

The store holds a GitHub token and serves private builds, so these matter
most:

- reaching any page or download without passing the sign-in
- making the Worker reveal the GitHub token or use it for anything but reading
- downloading a file that is not in the catalog, or from another account
- running script on the page, for example through release notes or an icon

## Scope

Only the latest version on `main` is supported. Problems in your own
Cloudflare Access setup, such as a policy that allows too many people, are
yours to fix, but tell us if the README led you there.
