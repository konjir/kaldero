# Changelog

What changed in the shared packages and in the app template, by the version they were released at. An app has that version in its `package.json` files, as the version of every `@konjir/*` package.

To bring a later version into an app: change that version, run `bun install` and `bun run check:all`, and read the entries here from the app's old version onward. What an app has from the template as files of its own (its shells, the settings of its runtime folders, `AGENTS.md`) does not change with the version: each entry names the files it touched, so that a change to those can be copied over.

Entries marked **Data** change stored data or the sync format, and say what an existing app must do.

## 0.1.0

The first version.

- **Workspace.** Nx monorepo on Bun, strict TypeScript run as written, Oxlint with layer and runtime boundaries. Projects are grouped by runtime: `apps/browser`, `apps/electron`, `apps/vscode`, `apps/cli`, `libs/isomorphic`, `libs/browser`, `libs/server`, each with its own compiler settings, lint rules and agent instructions. `nx.json`, `tsconfig.base.json`, `.oxlintrc.json`, `tools/lint`, and the `tsconfig.json`, `.oxlintrc.json` and `AGENTS.md` in each runtime folder.
- **Core.** Ports, a contract suite per port, and memory adapters that pass them. The highest port is the `Device`, which a shell starts in one line on its platform's storage. `libs/isomorphic/core`, `libs/isomorphic/contracts`, `libs/isomorphic/adapters-memory`, `libs/isomorphic/adapters-standard`.
- **The app's own libraries.** One per layer, named after the app, so that everything else is shared: `libs/isomorphic/starter-core`, `libs/isomorphic/starter-storage`, `libs/isomorphic/starter-memory`, `libs/browser/starter-ui`.
- **Modules.** Everything an app can do is a method, written once: its description, its input as a zod object, who may call it and what it does. `compose` wires modules to the ports they need, so a missing port is a type error, and checks every call. The UI's typed client and the command line are made from the modules. `method`, `defineModule` and `ApiOf` in `libs/isomorphic/core`; `compose` and `createClient` in `libs/isomorphic/client-api`; `libs/isomorphic/starter-core/src/app/modules.ts`.
- **JSON-RPC.** A call crosses every boundary as a JSON-RPC 2.0 message: Electron IPC, a web view's messages, the socket between shells, a browser's tabs. `answer`, `sendOver` and `connect` in `libs/isomorphic/client-api`.
- **A server.** `apps/server/starter` hosts the app's `serverModules` over HTTP, on Hono: one address that takes JSON-RPC (`httpHost` in `libs/isomorphic/http`), a typed client for it (`overHttp`), sign-in on every call behind the `SignIn` port (`jwtSignIn` in `libs/isomorphic/adapters-jwt`, with a contract suite), settings checked as it starts (`readConfig`), and a log line for each call (`logged`). Its `remote` module keeps files for each person who signs in, and `serverRemoteStore` makes a `RemoteStore` of it, so devices can sync through the app's own server.
- **Published packages.** Every shared library is an `@konjir/*` package, released together at one version with provenance: `bun run pack`, `.github/workflows/publish.yml`, and `docs/releasing.md`.
- **An app is a repository of its own.** `bunx @konjir/workspace-plugin <folder>` makes one from the example app, depending on the shared packages by version. The plugin is published with them, and carries the generators, the lint presets, the compiler settings, the documents and the template. `port` and `adapter` write into the app's own libraries there. This replaces cloning the repository and running `init`.
- **Tools for agents.** `apps/mcp/starter` is an MCP server with a tool for every method of the app's modules, over standard input and output, on the device's data. `libs/server/mcp` makes the tools, on `@modelcontextprotocol/server`, and serves them over HTTP too: the server has them at `/mcp`.
- **Storage.** Migrations, change log and view tables over a `SqlDriver` port; SQLite WebAssembly on OPFS for browsers, `node:sqlite` for Node and Electron; blob stores. `libs/isomorphic/storage-sqlite`, `libs/browser/adapters-web`, `libs/server/adapters-node`.
- **Sync.** Replicate, fold and the composed operations, with six variation points and an encryption codec. Remote format 1. `libs/isomorphic/sync`.
- **Shells.** A static web app that works offline, an Electron app and a VS Code extension with the same UI, and a command line with a command for every method and a flag for every field. `libs/browser/ui`, `libs/server/cli`, `libs/isomorphic/client-api`, `apps/browser/starter`, `apps/electron/starter`, `apps/vscode/starter`, `apps/cli/starter`.
- **Sharing.** Every shell of an app on one machine keeps the same data. One copy holds it and serves the others over a local socket, and another takes over when it goes. The `Sharing` port, `share` in `libs/isomorphic/client-api`, `socketSharing` and `appDataFolder` in `libs/server/adapters-node`.
- **Generators.** `port`, `adapter`, `feature`, `migration`, `shell`. `tools/workspace-plugin`. `docs/generators.md` lists each one's options, and what it makes and changes.
- **Agent files.** `AGENTS.md`, `CLAUDE.md`, `.claude/skills`.
