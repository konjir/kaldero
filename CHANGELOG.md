# Template changelog

This file and `TEMPLATE_VERSION` record the version of the template this repository was made from. They are not the app's own changelog.

To bring a later version of the template into an app: read the template's current copy of this file from the version in `TEMPLATE_VERSION` onward, copy over what you want, and then set `TEMPLATE_VERSION` to the version you copied from. Each entry names the files it touched, so that a change can be taken on its own.

Entries marked **Data** change stored data or the sync format, and say what an existing app must do.

## 0.1.0

The first version.

- **Workspace.** Nx monorepo on Bun, strict TypeScript run as written, Oxlint with layer and runtime boundaries. Projects are grouped by runtime: `apps/browser`, `apps/electron`, `apps/vscode`, `apps/cli`, `libs/isomorphic`, `libs/browser`, `libs/server`, each with its own compiler settings, lint rules and agent instructions. `nx.json`, `tsconfig.base.json`, `.oxlintrc.json`, `tools/lint`, and the `tsconfig.json`, `.oxlintrc.json` and `AGENTS.md` in each runtime folder.
- **Core.** Ports, a contract suite per port, and memory adapters that pass them. The highest port is the `Device`, which a shell starts in one line on its platform's storage. `libs/isomorphic/core`, `libs/isomorphic/contracts`, `libs/isomorphic/adapters-memory`, `libs/isomorphic/adapters-standard`.
- **The app's own libraries.** One per layer, named after the app, so that everything else is shared: `libs/isomorphic/starter-core`, `libs/isomorphic/starter-storage`, `libs/isomorphic/starter-client-api`, `libs/isomorphic/starter-memory`, `libs/browser/starter-ui`.
- **Storage.** Migrations, change log and view tables over a `SqlDriver` port; SQLite WebAssembly on OPFS for browsers, `node:sqlite` for Node and Electron; blob stores. `libs/isomorphic/storage-sqlite`, `libs/browser/adapters-web`, `libs/server/adapters-node`.
- **Sync.** Replicate, fold and the composed operations, with six variation points and an encryption codec. Remote format 1. `libs/isomorphic/sync`.
- **Shells.** A static web app that works offline, an Electron app and a VS Code extension with the same UI, and a command line with a command for every method of the client API. `libs/browser/ui`, `libs/server/cli`, `libs/isomorphic/client-api`, `apps/browser/starter`, `apps/electron/starter`, `apps/vscode/starter`, `apps/cli/starter`.
- **Sharing.** Every shell of an app on one machine keeps the same data. One copy holds it and serves the others over a local socket, and another takes over when it goes. The `Sharing` port, `share` in `libs/isomorphic/client-api`, `socketSharing` and `appDataFolder` in `libs/server/adapters-node`.
- **Generators.** `port`, `adapter`, `feature`, `migration`, `shell`. `tools/workspace-plugin`. `docs/generators.md` lists each one's options, and what it makes and changes.
- **Agent files.** `AGENTS.md`, `CLAUDE.md`, `.claude/skills`.
