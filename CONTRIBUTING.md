# Contributing

Bug reports and small, focused changes are welcome.

## Reporting a bug

Open an issue with the bug report form. Say what you did, what you expected
and what happened. Leave out anything private: your hostname, your Access
details, your token, and the names of private repos.

For a security problem, don't open an issue; see [SECURITY.md](SECURITY.md).

## Sending a change

1. Fork the repo and make a branch.
2. Run `npm install`, then `npm run dev` to try your change locally.
3. Run `npm run check`. It must pass.
4. Open a pull request against `main` and say what the change does and why.

Changes reach `main` only through a pull request, and the check runs on each
one.

## Things to keep

- No client-side JavaScript. The pages are rendered on the server.
- Nothing personal in the repo: no real hostnames, account ids or repo names
  in code, tests or docs. Use made-up names.
- The token stays read-only. A change that needs a broader GitHub permission
  needs a very good reason.
- Add a test when you change how files are sorted by platform, how icons are
  picked, or what gets listed.
