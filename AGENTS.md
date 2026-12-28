# Instructions for coding agents

A local-first app: it works offline, each device keeps its own SQLite database, and devices sync through plain files. `docs/architecture.md` gives the reasons; this page gives the rules.

## Before you say you are done

```sh
bun run check   # lint, typecheck, tests and build for every project your change affects
```

It must pass. Three things are never a way to make it pass:

- **Never weaken a lint rule**, add a disable comment, or loosen a `tsconfig` to get past a check.
- **Never weaken, skip or delete a contract test.** If an adapter fails its contract, the adapter is wrong.
- **Never edit a migration or an upcaster that has shipped.** Add a new one.

## Rules

- **Use a generator whenever one fits** (table below). They wire up everything by hand-written rules you would otherwise have to rediscover. Add `--dry-run` to see what one will do.
- **Read a library's installed type definitions before using it** (`node_modules/<package>/…/*.d.ts`). Don't write its API from memory: the versions here are recent and exact.
- TypeScript is strict and runs as written: no `any`, no enums, no parameter properties, and imports carry their `.ts` extension.
- Prefer less code. Don't add an option, a layer or a dependency until something needs it.

## Where code belongs

Two things place a project: the **runtime** it may run on, which is the folder it is in, and its **layer**, which is a tag in its `package.json`. Lint checks both, so an import that breaks either fails `check`.

### Runtime: the folder

| Folder | Code there may use | Its tests run with |
| --- | --- | --- |
| `libs/isomorphic` | Web-standard APIs only: no Node, Bun, Electron or DOM. It runs anywhere. | `bun test` |
| `libs/browser` | The DOM as well | Vitest, in real browsers |
| `libs/server` | Node's own modules as well. Electron's main process loads these too. | Vitest, on Node |
| `apps/browser/<app>` | A web app: what the browser libraries may use | Playwright, on the built app |
| `apps/electron/<app>` | A desktop app. `src/renderer` is browser code; `src/main` and `src/preload` may use Node and Electron. | Playwright, on the built app |
| `apps/cli/<app>` | A command: what the server libraries may use | Vitest, on Node, on the built command |
| `apps/vscode/<app>` | A VS Code extension. `src/webview` is browser code; `src/extension` may use Node and the `vscode` module. | Playwright, on the built extension in VS Code |

Each of these folders has a `tsconfig.json`, an `.oxlintrc.json` and an `AGENTS.md` that apply to every project in it. A project gets its runtime from where it is, and from nowhere else: to change what a library may use, move it. If code needs something its folder doesn't allow, it asks for a port.

### Scope and layer: the tags

Every project is either **shared**, which any app may use, or **the app's own**, named after it. Each also has a layer. Both are tags in its `package.json`. A shared project never imports an app's, and a layer imports only the layers listed for it.

| Layer | Shared | The app's own | May import |
| --- | --- | --- | --- |
| sync | `libs/isomorphic/sync`: the sync engine. No entity names, no provider names. | | nothing |
| core | `libs/isomorphic/core`: port interfaces (`src/ports`), the `Device` every shell starts, and the storage use cases every app has. No I/O. | `libs/isomorphic/starter-core`: entities and use cases (`src/features`, `src/app/api.ts`) | sync, core |
| contracts | `libs/isomorphic/contracts`: one behavior suite per port | | core, sync, storage |
| storage | `libs/isomorphic/storage-sqlite`: migration runner, change log and queries, over the `SqlDriver` port | `libs/isomorphic/starter-storage`: the app's tables and migrations | core, sync, storage |
| adapter | `libs/*/adapters-*`: implementations of ports, in the folder of the runtime they need | | core, sync, storage, contracts; never another adapter |
| client-api | `libs/isomorphic/client-api`: carries a call across a boundary and checks it | `libs/isomorphic/starter-client-api`: what the UI may call, and the check on each call's arguments | core, client-api |
| ui | `libs/browser/ui`: the shell, the theme and the components. `libs/server/cli`: the client API as commands. | `libs/browser/starter-ui`: the screens. They reach data only through the client API. | client-api, core, ui |
| app | | `apps/*/starter`: composition roots, the only place that chooses adapters. `libs/isomorphic/starter-memory`: the app on in-memory adapters, where the tests of its features are. | anything |

### What a shell chooses

A shell is a composition root and little else. It makes these choices, each in a line or two, and what is behind each is shared code:

| Choice | What it is | The choices there are |
| --- | --- | --- |
| Device | Where the data is kept. `startDevice(schema, storage)` in `adapters-standard` | `nodeStorage(folder)`, `webStorage()`, `memoryStorage()` |
| Sharing | How copies of the app on one device share its data. `share(start, sharing)` in the client API: one copy holds the data and serves the rest. | `socketSharing(folder)` for processes, `memorySharing()` |
| Transport | How the front end's calls reach the API | A direct call, Electron IPC, a web view's messages, or anything that carries `(method, args)` and a reply |
| Front end | What people use | The Svelte UI in `libs/browser`, or the commands in `libs/server/cli` |
| Host | What the UI asks of whatever shows its page: saving a file, the theme | `browserHost`, or the shell's own, as in `apps/vscode` |

Every shell of an app on one machine uses the same data folder, `appDataFolder(appInfo.id)`, so the desktop app, the editor extension and the command line show the same data.

## Generators

Run as `bunx nx g @starter/workspace-plugin:<name> [options]`. `feature`, `migration` and `shell` work on one app. With one app in the workspace they find it; with more, name it: `--app=starter`.

| When you need | Generator | Example options |
| --- | --- | --- |
| A new kind of record, with its screen | `feature` | `--name=note --fields=title:string,pinned:boolean` |
| To change the fields of a record that has shipped | `migration` | `--entity=note --name=add-color` |
| Something from the outside world (keychain, share sheet, network) | `port` | `--name=key-store` |
| A port implemented for a runtime | `adapter` | `--port=key-store --name=keychain --runtime=server` |
| Another shell for the app: one more place it runs | `shell` | `--name=kiosk --runtime=browser` |

Each generator's output passes `check` as it stands, so run `check` before you edit it and again after. `docs/generators.md` lists every option, and what each generator makes and changes.

## Other commands

```sh
bun run dev              # the web app, with reload
bun run dev:desktop      # the Electron app, with reload
bun run cli help         # the command line, from source
bun run package:desktop  # an unsigned desktop package for this OS
bun run package:vscode   # the VS Code extension, as a file to install
bun run check:all        # every check for every project, not only the affected ones
bunx nx test @starter/core   # one task for one project
```

Browser tests need `bunx playwright install` once, run in `apps/browser/starter`. The VS Code tests fetch the editor once, into `.vscode-test` in your home folder.

## Skills

`.claude/skills` has step-by-step skills for the three commonest jobs: `add-feature`, `add-adapter` and `change-schema`.
