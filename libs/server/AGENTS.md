# Server libraries

Code in this folder needs Node's own modules (`node:fs`, `node:sqlite`…). In this app that is what Electron's main process and the command line load. Nothing here is a network server: the app has none.

- Node's modules are here. Bun's (`bun:*`, `Bun`) and Electron's are not, so that the same library runs on plain Node and inside Electron.
- Electron brings a Node of its own, older than the one that runs the tests. Use only what Node 24 has.
- This folder's `tsconfig.json` and `.oxlintrc.json` hold that line for every library in it. Never add types or lint settings to one library to get past them.
- Tests are in each library's `test` folder and run with Vitest, on Node.
