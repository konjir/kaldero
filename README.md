# Starter

The aim of this project is one architecture for many products, so that two repositories built on it differ only in their business logic. Everything else is shared and written once: where data is kept, how it syncs, how a call crosses a process or a network, the UI shell, the generators, and the lint rules that hold the structure in place. The same logic should run wherever a product needs it (a browser, a desktop app, an editor, a command line, an MCP server, an HTTP server), and each of those should be a few lines that choose parts, so a part can be swapped without touching the logic. The scope is wider than local-first apps: an app that starts on one device should be able to grow a server beside it without changing shape, and a large server should come out as modular and consistent as a small app. The shared parts are meant to become published packages that every product depends on, not code copied into each. What is built so far is the local-first half, described below, an MCP server that gives an agent the app's methods as tools, and the start of the server: the app's server modules over HTTP, with sign-in, and a place there for each person's devices to sync through. The shared libraries are packed as `@konjir/*` packages, released together with provenance (`docs/releasing.md`). Records kept on the server, and a generator that makes an app's own repository on the published packages, are planned.

A template for local-first apps in TypeScript. Clone it, name it, and you have an app that works offline, keeps each device's data in SQLite, syncs devices through plain files with no server, and runs in the browser, on the desktop, in VS Code and from the command line.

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
git clone <this repository> my-app && cd my-app
bun install
bunx nx g @konjir/workspace-plugin:init --name="Field Notes" --scope=fieldnotes --appId=com.example.fieldnotes
```

| Option | What it sets | Example |
| --- | --- | --- |
| `--name` | The name people see: window title, page title, installed app | `"Field Notes"` |
| `--scope` | The npm scope of every package, without the `@` | `fieldnotes` |
| `--appId` | The app's ID, in reverse-DNS form. It names the data folder on people's machines, so it must never change after a release. | `com.example.fieldnotes` |
| `--app` | The app's folder name: `apps/<runtime>/<app>` for its shells and `libs/<runtime>/<app>-<layer>` for its own libraries. Optional: left out, it is the last part of the app ID. | `fieldnotes` |
| `--description` | One line about the app. Optional. | `"Notes from the field."` |

Leave the options out and it asks for them. Add `--dry-run` to see what it would change.

That is all. The app now runs under its own name:

```sh
bun run dev           # in the browser
bun run dev:desktop   # on the desktop
bun run cli help      # from the command line
```

`init` renames everything, reports anything it could not, and then removes what only the template needs: itself, the `verify-template` task and its CI job, and this README, which it replaces with one for your app. It runs once.

Then point the clone at your own repository (`git remote set-url origin …`), commit, and add your first feature:

```sh
bunx nx g @fieldnotes/workspace-plugin:feature --name=note --fields=title:string,pinned:boolean
bun run check
```

## Read next

- `AGENTS.md`: the rules of the codebase, on one page
- `docs/architecture.md`: the layers and the reasons for them, and what was left out on purpose
- `docs/sync.md`: how the engine works, what an app passes in, and what is not built yet
- `docs/generators.md`: each generator, its options, and what it makes and changes
- `docs/adding-a-shell.md`: notes on Electrobun and Capacitor
- `docs/releasing.md`: how the packages are built, published together and verified

## Working on the template itself

```sh
bun run check:all         # lint, typecheck, tests and build for every project
bun run verify-template   # the proof: see below
```

Browser tests need `bunx playwright install` once, run in `apps/browser/starter`. The VS Code tests fetch the editor once, into `.vscode-test` in your home folder. Set `TEST_BROWSERS` to narrow them, for example `TEST_BROWSERS=chromium,webkit`.

There is no example feature in the repository. `verify-template` stands in for one: it copies the repository to a temporary folder, runs `init` there, runs every generator, including `feature` for a made-up entity and a later `migration` on it, runs `check`, creates a record in the browser, in Electron, in VS Code and from the command line and finds it again after a restart, syncs the entity between two simulated devices through a folder, and deletes the copy. CI runs it on macOS, Windows and Linux.

When you change the template, raise `TEMPLATE_VERSION` and add an entry to `CHANGELOG.md` that names the files touched. Apps made from an earlier version use those to see what changed and copy over what they want.

## License

MIT. See `LICENSE`.
