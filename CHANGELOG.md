# Template changelog

This file and `TEMPLATE_VERSION` record the version of the template this repository was made from. They are not the app's own changelog.

To bring a later version of the template into an app: read the template's current copy of this file from the version in `TEMPLATE_VERSION` onward, copy over what you want, and then set `TEMPLATE_VERSION` to the version you copied from. Each entry names the files it touched, so that a change can be taken on its own.

Entries marked **Data** change stored data or the sync format, and say what an existing app must do.

## 0.1.0

The first version.

- **Workspace.** Nx monorepo on Bun, strict TypeScript run as written, Oxlint with layer and runtime boundaries. `nx.json`, `tsconfig.base.json`, `.oxlintrc.json`, `tools/lint`.
- **Core.** Ports, a contract suite per port, and memory adapters that pass them. `packages/core`, `packages/contracts`, `packages/adapters-memory`, `packages/adapters-standard`.
- **Storage.** Migrations, change log and view tables over a `SqlDriver` port; SQLite WebAssembly on OPFS for browsers, `node:sqlite` for Node and Electron; blob stores. `packages/storage-sqlite`, `packages/adapters-web`, `packages/adapters-node`.
- **Sync.** Replicate, fold and the composed operations, with six variation points and an encryption codec. Remote format 1. `packages/sync`.
- **Shells.** A static web app that works offline, and an Electron app with the same UI. `packages/ui`, `packages/client-api`, `apps/web`, `apps/desktop-electron`.
- **Generators.** `port`, `adapter`, `feature`, `migration`, `shell`. `tools/workspace-plugin`.
- **Agent files.** `AGENTS.md`, `CLAUDE.md`, `.claude/skills`.
