# Browser apps

Each folder here is a web app: a static site that works offline once it has been opened.

- An app is a composition root. `src/compose.ts` is the one place that chooses adapters; the screens and the logic come from `libs`.
- The code runs in a page, so it may use what `libs/browser` may: the DOM, and no Node, Bun or Electron. Config files and tests are the exception.
- Tests are Playwright tests in `test`, run against the built app, served as plain static files. They need `bunx playwright install` once, run in the app's folder.
