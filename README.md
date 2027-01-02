# Kaldero

Every agent session on your machine, and one setup for every harness: Claude Code, Codex, GitHub Copilot and OpenCode. `docs/kaldero.md` says what is built. Kaldero is made on the packages in this repository, which the rest of this page is about.

The aim of this project is one architecture for many products, so that two repositories built on it differ only in their business logic. Everything else is shared and written once: where data is kept, how it syncs, how a call crosses a process or a network, the UI shell, the generators, and the lint rules that hold the structure in place. The same logic should run wherever a product needs it (a browser, a desktop app, an editor, a command line, an MCP server, an HTTP server), and each of those should be a few lines that choose parts, so a part can be swapped without touching the logic. The scope is wider than local-first apps: an app that starts on one device should be able to grow a server beside it without changing shape, and a large server should come out as modular and consistent as a small app. The shared parts are meant to become published packages that every product depends on, not code copied into each. What is built so far is the local-first half, described below, an MCP server that gives an agent the app's methods as tools, and the start of the server: the app's server modules over HTTP, with sign-in, and a place there for each person's devices to sync through. The shared libraries are packed as `@konjir/*` packages, released together with provenance (`docs/releasing.md`). An app is a repository of its own that depends on them: one command makes it from the example app here (see "Start a new app"). Records kept on the server are planned.

The shared packages for local-first apps in TypeScript, and an example app of every kind built on them. Make an app from it with one command, and you have one that works offline, keeps each device's data in SQLite, syncs devices through plain files with no server, and runs in the browser, on the desktop, in VS Code and from the command line.

It has structure and no product: no sample domain to delete. Features come from a generator.

## What is in it

- **A core that doesn't know where it runs.** Domain logic in plain TypeScript, behind ports. A contract suite per port says what any adapter must do.
- **Storage.** SQLite everywhere: WebAssembly on OPFS in browsers, `node:sqlite` in Electron and Node. Migrations, an append-only change log, and views rebuilt from it.
- **Sync.** A generic engine that replicates immutable files and merges changes. No entity names, no provider names, six tested variation points, an encryption codec.
- **Four shells on the device, each a few lines.** A static web app that works offline from any file host, an Electron app and a VS Code extension with the same UI, and a command line that has a command for every method of the app's API. A shell chooses where the data is kept, how copies of the app share it and what people use, and the rest is shared code.
- **Tools for agents.** An MCP server with a tool for every method, made from the method's own description and input schema: over standard input and output on the person's machine, and over HTTP on the server.
- **A server, when the app needs one.** The same kind of modules over HTTP, at one address that takes JSON-RPC, with sign-in by token on every call. A method added to a module is served with no route written.
- **One device per machine.** The desktop app, the extension and the command line keep the same data. Whichever starts first holds it and serves the others.
- **Folders by runtime.** `libs/isomorphic`, `libs/browser` and `libs/server` say where a library can run; `apps/browser`, `apps/electron`, `apps/vscode`, `apps/cli`, `apps/mcp` and `apps/server` hold the apps. Each folder carries the compiler settings and lint rules for what is in it. The app's own code is in five libraries named after it, one per layer; everything else is shared, so a second app can sit beside the first.
- **Generators** for features, schema changes, ports, adapters and shells. Their output passes every check before you touch it.
- **Instructions for coding agents**, and lint rules that hold the architecture in place when the instructions are ignored.

Built on Nx, Bun, TypeScript 7, Svelte 5, Vite, Tailwind, shadcn-svelte, Oxlint, Vitest and Playwright. Exact versions are pinned in the `package.json` files.

## Start a new app

You need [Bun](https://bun.sh) 1.5 or later, [Node.js](https://nodejs.org) 24.15 or later, and git.

```sh
bunx @konjir/workspace-plugin my-app --name="Field Notes" --scope=fieldnotes --appId=com.example.fieldnotes
cd my-app
git init --initial-branch=main
bun install
bun run check:all
```

| Option | What it sets | Example |
| --- | --- | --- |
| `--name` | The name people see: window title, page title, installed app | `"Field Notes"` |
| `--scope` | The npm scope of the app's own packages, without the `@` | `fieldnotes` |
| `--appId` | The app's ID, in reverse-DNS form. It names the data folder on people's machines, so it must never change after a release. | `com.example.fieldnotes` |
| `--app` | The app's folder name: `apps/<runtime>/<app>` for its shells and `libs/<runtime>/<app>-<layer>` for its own libraries. Optional: left out, it is the last part of the app ID. | `fieldnotes` |
| `--description` | One line about the app. Optional. | `"Notes from the field."` |
| `--packed` | A folder of packed packages to install the shared packages from. Optional: for a version that is not on npm. | `../monorepo/dist/packages` |

The folder must be new or empty. What is written there is the example app of this repository under your app's name, and nothing else: its own four libraries (`libs/*/<app>-*`), its six shells (`apps/*/<app>`), the settings of each runtime folder, `AGENTS.md` and a README of its own. The shared libraries are not copied. The app depends on them as `@konjir/*` packages, all at one version, and gets the generators, the lint presets, the compiler settings and the documents from `@konjir/workspace-plugin`. So two apps made this way differ only in what is theirs.

The app runs under its own name:

```sh
bun run dev           # in the browser
bun run dev:desktop   # on the desktop
bun run cli help      # from the command line
```

Then add your first feature:

```sh
bunx nx g @konjir/workspace-plugin:feature --name=note --fields=title:string,pinned:boolean
bun run check
```

To take a later version of the shared packages, change their version in the app's `package.json` files, then `bun install` and `bun run check:all`.

### Before the packages are on npm

The command above needs `@konjir/workspace-plugin` to be published. Until it is, or to try a change made here, make the app from this repository:

```sh
bun run pack
node dist/packages/workspace-plugin/dist/create/main.js ../my-app --name="Field Notes" --scope=fieldnotes --appId=com.example.fieldnotes --packed="$PWD/dist/packages"
```

`--packed` writes two settings into the app: `overrides` in its `package.json`, which point each shared package at its packed file, and a line in `bunfig.toml` that keeps the installer from looking for them on npm. They hold paths on this machine. Take both out once the version is published.

## Read next

- `docs/kaldero.md`: the app, what it does to a machine, and what is not built yet
- `AGENTS.md`: the rules of the codebase, on one page
- `docs/architecture.md`: the layers and the reasons for them, and what was left out on purpose
- `docs/sync.md`: how the engine works, what an app passes in, and what is not built yet
- `docs/generators.md`: each generator, its options, and what it makes and changes
- `docs/adding-a-shell.md`: notes on Electrobun and Capacitor
- `docs/releasing.md`: how the packages are built, published together and verified

## Working on this repository

```sh
bun run check:all         # lint, typecheck, tests and build for every project
bun run verify-template   # the proof: see below
```

Browser tests need `bunx playwright install` once, run in `apps/browser/starter`. The VS Code tests fetch the editor once, into `.vscode-test` in your home folder. Set `TEST_BROWSERS` to narrow them, for example `TEST_BROWSERS=chromium,webkit`.

The example app has no feature of its own. `verify-template` stands in for one, and proves the packages as an app will have them. It packs every package, makes an app from the packed plugin in a temporary folder, and there runs every generator, including `feature` for a made-up entity and a later `migration` on it. It runs `check`, creates a record in the browser, in Electron, in VS Code and from the command line and finds it again after a restart, and syncs the entity between two simulated devices through a folder. Then, in a copy of this repository, it runs the two generators that write into the shared libraries. It deletes both folders. CI runs it on macOS and Linux. Nothing here is checked on Windows.

When you change something an app gets, add an entry to `CHANGELOG.md`. The version is the one in the root `package.json`, which every package is released at: `docs/releasing.md`.

## License

MIT. See `LICENSE`.
