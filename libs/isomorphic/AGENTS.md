# Isomorphic libraries

Code in this folder runs anywhere: in a browser, in Node, in Bun and in Electron. So it may use only what all of them have.

- No Node or Bun modules, no Electron and no DOM. `process`, `Buffer`, `window` and `document` don't exist here. Web-standard globals do: `fetch`, `crypto`, `TextEncoder`, `AbortSignal`.
- This folder's `tsconfig.json` and `.oxlintrc.json` hold that line for every library in it. Never add types or lint settings to one library to get past them.
- Code that needs a platform goes behind a port, with its adapter in `libs/browser` or `libs/server`. The `port` and `adapter` generators make both.
- Tests are in each library's `test` folder and run with `bun test`. Import `describe`, `it` and `expect` from `bun:test`.
- A library named `starter-…` is the app's own: its records, tables, API methods and feature tests. The rest are shared by every app and never import an app's library; lint refuses it.
- Libraries are used as source. None has a build of its own.
