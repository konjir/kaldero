# Instructions for coding agents

A local-first app: it works offline, each device keeps its own SQLite database, and devices sync through plain files. `docs/architecture.md` gives the reasons; this page gives the rules.

The **shared packages** are `@konjir/*`: the sync engine, the ports, the adapters, the UI shell, the hosts, and the plugin with the generators. They are written in one repository, where each is a folder under `libs/`, and released together at one version. An app's own repository has them installed, in `node_modules/@konjir`, each with its source in `src` beside what was compiled from it. This page names them by package, so it reads the same in both places.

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

## When a check fails

Every rule here is checked, and a check that fails is telling you where the code belongs. Some of the tools' own advice would have you loosen the rule. Don't take it:

| The message | What it means | What to do |
| --- | --- | --- |
| `import is restricted from being used by a pattern`, `Do not import Node.js builtin module`, or `Unexpected use of 'process'` | The code is in a folder whose runtime doesn't have that | Put the platform code in an adapter behind a port (`port` and `adapter` generators), or move the file to the folder of the runtime it needs. Never add to an `allow` list. |
| `Cannot find name 'process'` or `'node:…'`, with `Try npm i --save-dev @types/node` | The same, from the compiler | The same. Never add `types` to a `tsconfig`. |
| `A project tagged with "layer:…" can only depend on libs tagged with …` | An import goes up the layers, or from shared code into the app's | See the layer table below. The usual fix is a port: the lower layer says what it needs, and a shell supplies it. |
| `Cannot find module '@konjir/…'` | The project doesn't list that package in its `package.json` | First check the layer table says it may import it. If so, add it as the other projects have it (`workspace:*` for a folder of this repository, the shared version otherwise) and run `bun install`. |
| `Property '…' is missing in type …` at a `compose(…)` call | A method needs a port that this shell doesn't supply | Supply an adapter for it in that shell's `compose.ts`. |
| `Unexpected any` | | Say the type, or use `unknown` and check it. |
| A contract test fails | The adapter is wrong | Fix the adapter. The test's name says the rule it breaks. |
| A generator stops with `Nothing was changed` | What it would make is already there | Choose another name, or edit what is there. |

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
| `apps/mcp/<app>` | An MCP server an agent's host starts: what the server libraries may use | Vitest, on Node, on the built server |
| `apps/server/<app>` | A program Node keeps running, such as the app's HTTP server: what the server libraries may use | Vitest, on Node, on the built server |

Each of these folders has a `tsconfig.json`, an `.oxlintrc.json` and an `AGENTS.md` that apply to every project in it. A project gets its runtime from where it is, and from nowhere else: to change what a library may use, move it. If code needs something its folder doesn't allow, it asks for a port.

### Scope and layer: the tags

Every project is either **shared**, which any app may use and which is published as a package, or **the app's own**, named after it. Each also has a layer. Both are tags in its `package.json`. A shared project never imports an app's, and a layer imports only the layers listed for it.

| Layer | Shared | The app's own | May import |
| --- | --- | --- | --- |
| sync | `@konjir/sync`: the sync engine. No entity names, no provider names. | | nothing |
| core | `@konjir/core`: port interfaces (`src/ports`), the `Device` every shell starts, the shape of a module (`method`, `defineModule`), and the modules every app has (`storage` on the device; `session` and `remote` on the server). No I/O. | `libs/isomorphic/kaldero-core`: entities and modules (`src/features`), and the lists of modules (`src/app/modules.ts`): `deviceModules` and `serverModules` | sync, core |
| contracts | `@konjir/contracts`: one behavior suite per port | In an app's own repository, `libs/isomorphic/kaldero-contracts`: the same for the app's own ports. The `port` generator makes it. | core, sync, storage |
| storage | `@konjir/storage-sqlite`: migration runner, change log and queries, over the `SqlDriver` port | `libs/isomorphic/kaldero-storage`: the app's tables and migrations | core, sync, storage |
| adapter | `@konjir/adapters-*`: implementations of ports, each for the runtime it needs | In an app's own repository, `libs/*/kaldero-adapters-*`: the app's own adapters, in the folder of the runtime they need. The `adapter` generator makes them. | core, sync, storage, contracts; never another adapter |
| client-api | `@konjir/client-api`: `compose` wires modules to their ports and checks every call, `createClient` is the typed client, `share` shares one device's data | | core, client-api |
| ui | `@konjir/ui`: the shell, the theme and the components. `@konjir/cli`: every method as a command. `@konjir/http`: every method over HTTP. `@konjir/mcp`: every method as an MCP tool. | `libs/browser/kaldero-ui`: the screens. They reach data only through the typed client, `getApp().api`. | client-api, core, ui |
| app | | `apps/*/kaldero`: composition roots, the only place that chooses adapters. `libs/isomorphic/kaldero-memory`: the app on in-memory adapters, where the tests of its features are. | anything |

### What the app can do: methods

Everything the app can be asked to do is a **method** in a **module**, in `libs/isomorphic/kaldero-core/src/features/<name>/<name>-module.ts`. The `feature` generator makes a module. To add a method to one, add one entry there and nothing anywhere else:

```ts
archive: method({
  description: 'Hides a note without removing it.',        // one sentence; people and agents read it
  input: z.object({ id: z.string() }),                      // one zod object; a call is checked against it
  async run({ sessions }: Pick<AppPorts, 'sessions'>, { id }) { … },   // the ports it needs, by type
}),
```

- The UI can then call `api.notes.archive({ id })`, typed, the command line has `notes archive --id …`, and an agent has the tool `notes-archive`. The description is what the agent reads, so write it for a reader who has nothing else. Run `bun run cli help` to see every method, and use the command line to try a change without a browser.
- A method needs a port by naming it in the type of its first parameter. Every shell's `compose.ts` then fails typecheck until it supplies one.
- A method takes one object and gives plain data. Use `bytes` from `core` for a field that holds bytes, and `listQuery<T>()` for a list's input.
- Take `z` from `@konjir/core`, never from `zod` itself. The one in `core` is set up not to evaluate text as code, which a page's Content Security Policy forbids.
- Who may call it is `access`: `signedIn` when left out, `anyone`, or a rule of your own on the caller's `id` and `claims`. Shells on the person's own device call as `deviceOwner`. The server calls as whoever the `SignIn` port finds from the call's token.
- Throw a `PortError` with a code for a failure the caller should understand. The caller gets its name, code and message, and nothing else.
- A module is listed once, in `libs/isomorphic/kaldero-core/src/app/modules.ts`: in `deviceModules` if it runs on the person's device, in `serverModules` if it runs on the server.

### What a shell chooses

A shell is a composition root and little else. It makes these choices, each in a line or two, and what is behind each is shared code:

| Choice | What it is | The choices there are |
| --- | --- | --- |
| Device | Where the data is kept. `startDevice(schema, storage)` in `adapters-standard` | `nodeStorage(folder)`, `webStorage()`, `memoryStorage()` |
| Sharing | How copies of the app on one device share its data. `share(start, sharing)` in `client-api`: one copy holds the data and serves the rest. | `socketSharing(folder)` for processes, `memorySharing()` |
| Transport | How the front end's calls reach the handler that `compose` makes. Every one carries JSON-RPC 2.0 messages. | A direct call, Electron IPC (`sendOver`), a web view's messages (`connect`), HTTP (`overHttp`), or anything else that carries a message: `answer` is the host's side of all of them |
| Front end | What people or programs use | The Svelte UI in `@konjir/ui`, the commands in `@konjir/cli`, the MCP tools in `@konjir/mcp`, or `httpHost` in `@konjir/http` |
| Host | What the UI asks of whatever shows its page: saving a file, the theme | `browserHost`, or the shell's own, as in `apps/vscode` |
| Sign-in | On a server, who is calling. `SignIn` in `core`. | `jwtSignIn({ issuer, audience, keys })`, `memorySignIn()` |

Every shell of an app on one machine uses the same data folder, `appDataFolder(appInfo.id)`, so the desktop app, the editor extension and the command line show the same data.

## Generators

Run as `bunx nx g @konjir/workspace-plugin:<name> [options]`. `feature`, `module`, `migration` and `shell` work on one app. With one app in the workspace they find it; with more, name it: `--app=kaldero`.

`port` and `adapter` write where the repository lets them. In the repository the shared packages are written in, a new port goes into `@konjir/core`, `@konjir/contracts` and `@konjir/adapters-memory`, and a new adapter into a shared `adapters-<name>`: they are then every app's. In an app's own repository they go into the app's own libraries of the same kinds, and an adapter can be for one of the app's ports or for a shared one.

| When you need | Generator | Example options |
| --- | --- | --- |
| A new kind of record, with its screen | `feature` | `--name=note --fields=title:string,pinned:boolean` |
| Something the app does that keeps no record of its own (a report, a search) | `module` | `--name=reports` |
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
bun run server           # the HTTP server, from source; apps/server/AGENTS.md says what to set first
bun run package:desktop  # an unsigned desktop package for this OS
bun run package:vscode   # the VS Code extension, as a file to install
bun run check:all        # every check for every project, not only the affected ones
bunx nx test @konjir/kaldero-memory   # one task for one project
```

Browser tests need `bunx playwright install` once, run in `apps/browser/kaldero`. The VS Code tests fetch the editor once, into `.vscode-test` in your home folder.

## Skills

`.claude/skills` has step-by-step skills for the three commonest jobs: `add-feature`, `add-adapter` and `change-schema`.
