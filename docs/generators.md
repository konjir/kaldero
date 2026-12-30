# Generators

New code starts from a generator. Each one writes the files a job needs and registers them where they must be registered, so that nothing is left half-wired.

```sh
bunx nx g @konjir/workspace-plugin:<generator> [options]
```

| When you need | Generator |
| --- | --- |
| A new kind of record, with its screen | [`feature`](#feature) |
| Something the app does that keeps no record of its own | [`module`](#module) |
| To change the fields of a record that has shipped | [`migration`](#migration) |
| Something from the outside world (keychain, share sheet, network) | [`port`](#port) |
| A port implemented for a runtime | [`adapter`](#adapter) |
| Another place the app runs | [`shell`](#shell) |

## What is true of all of them

- **The output passes `bun run check` as it stands.** Run `check` before you edit what a generator made, and again after.
- **`--dry-run` shows what would be written and writes nothing.**
- **`--help` lists the options**, as this page does.
- **Nothing is overwritten.** A generator stops, and changes nothing, when what it would make is already there.
- **Names are lower-case words joined by hyphens**: `shopping-item`, `key-store`.

## Two words

An **app** is the product: one name, one schema, one set of modules, one set of screens. Its own code is in the libraries named after it, `starter-core`, `starter-storage`, `starter-ui` and `starter-memory`.

A **shell** is one way that app is shipped: the web app in `apps/browser/starter`, the desktop app in `apps/electron/starter`, the extension in `apps/vscode/starter`, the command in `apps/cli/starter`, the MCP server in `apps/mcp/starter`, the server in `apps/server/starter`. Every shell of an app hosts the app's modules over the same libraries.

`feature`, `module`, `migration` and `shell` work on one app. With one app in the workspace they find it. With more, name it: `--app=starter`.

The generators are in `@konjir/workspace-plugin`, and run the same in two kinds of repository: the one the shared packages are written in, which has them as folders under `libs/` beside the example app, and an app's own, which has them installed. `port` and `adapter` are the two that differ, and each says how below. An app's own repository is made by the plugin's command, `bunx @konjir/workspace-plugin <folder>`: the README says how.

## feature

A new kind of record: its fields, its storage, its sync, its module of methods and a screen that lists, adds and deletes it.

```sh
bunx nx g @konjir/workspace-plugin:feature --name=note --fields=title:string,pinned:boolean
```

| Option | What it is | Default |
| --- | --- | --- |
| `--name` | The record, in the singular: `note`, `shopping-item` | Required |
| `--fields` | `name:type` pairs joined by commas. Names are in camel case. Types are `string`, `number` and `boolean`. Every record has an `id` already. | `title:string` |
| `--plural` | The plural, when adding an "s" doesn't make it: `categories` | The name plus "s" |
| `--app` | The app it is for | The only app |

It makes:

| File | What is in it |
| --- | --- |
| `libs/isomorphic/starter-core/src/features/<name>/<name>.ts` | The record's fields and the definition the sync engine reads |
| `libs/isomorphic/starter-core/src/features/<name>/<name>-module.ts` | Its module: the methods `list`, `get`, `create`, `update` and `remove`, each with its description, its input and what it does |
| `libs/isomorphic/starter-storage/src/tables/<name>.ts` | Its table |
| `libs/isomorphic/starter-storage/src/migrations/<number>-create-<name>.ts` | The migration that creates the table |
| `libs/browser/starter-ui/src/lib/screens/<Plural>.svelte` | Its screen |
| `libs/isomorphic/starter-memory/test/features/<name>.test.ts` | Tests of the methods, on in-memory adapters |

And it registers them, by changing:

| File | What is added |
| --- | --- |
| `libs/isomorphic/starter-core/src/index.ts` | The record's exports |
| `libs/isomorphic/starter-core/src/app/definitions.ts` | Its definition, which is what makes it sync |
| `libs/isomorphic/starter-core/src/app/modules.ts` | Its module, under the plural as its name |
| `libs/isomorphic/starter-storage/src/schema.ts` | Its table and its migration |
| `libs/browser/starter-ui/src/lib/routes.ts` | The screen, in the navigation |

Nothing is written for sync, and nothing in a shell changes: the check on each call, the UI's typed client and the commands of the command line are all made from the module. `bun run cli help` lists the new commands. Next: the `add-feature` skill in `.claude/skills` says which file to edit for what.

## module

A module of methods that keeps no record of its own: a report, a search, a call to something outside. For a kind of record, use `feature`, which makes a module too.

```sh
bunx nx g @konjir/workspace-plugin:module --name=reports
```

| Option | What it is | Default |
| --- | --- | --- |
| `--name` | What the module is called by: `reports` is `api.reports`, `price-list` is `api.priceList` | Required |
| `--app` | The app it is for | The only app |

It makes:

| File | What is in it |
| --- | --- |
| `libs/isomorphic/starter-core/src/features/<name>/<name>-module.ts` | The module, with one method, `available`, to replace with its own |
| `libs/isomorphic/starter-memory/test/features/<name>.test.ts` | A test that calls it, on in-memory adapters |

And it adds the module to `libs/isomorphic/starter-core/src/app/modules.ts`, which is all that makes its methods callable from the UI and the command line.

## migration

The next change to the fields of a record that has shipped. A shipped migration is never edited; this adds one.

```sh
bunx nx g @konjir/workspace-plugin:migration --entity=note --name=add-color
```

| Option | What it is | Default |
| --- | --- | --- |
| `--entity` | The record whose fields are changing, as it was given to `feature` | Required |
| `--name` | What the change is: `add-color` | Required |
| `--app` | The app it is for | The only app |

It makes:

| File | What is in it |
| --- | --- |
| `libs/isomorphic/starter-storage/src/migrations/<number>-<name>.ts` | The database step, which does nothing yet |
| `libs/isomorphic/starter-core/src/features/<entity>/upcast-<from>-to-<to>.ts` | The upcaster: how a change written at the old version is read at the new one. It begins by changing nothing. |
| `libs/isomorphic/starter-memory/test/features/<entity>-schema-v<to>.test.ts` | A test that reads a record written by the version before |

And it changes:

| File | What changes |
| --- | --- |
| `libs/isomorphic/starter-core/src/features/<entity>/<entity>.ts` | `schemaVersion` goes up by one, and the upcaster is registered |
| `libs/isomorphic/starter-storage/src/schema.ts` | The migration joins the list |

As generated, it changes no data. Next: the `change-schema` skill says what to write in each file, and in what order.

## port

Something the app needs from outside itself, as an interface with documented behavior.

```sh
bunx nx g @konjir/workspace-plugin:port --name=key-store
```

| Option | What it is | Default |
| --- | --- | --- |
| `--name` | The port's name: `notifier`, `key-store` | Required |
| `--app` | In an app's own repository, the app the port is for | The only app |

Where it writes depends on the repository:

| | In the repository the shared packages are written in | In an app's own repository |
| --- | --- | --- |
| Whose the port is | Every app's | The app's own |
| The interface, `src/ports/<name>.ts` | `libs/isomorphic/core` | `libs/isomorphic/<app>-core` |
| Its contract suite, `src/<name>.ts`: what any adapter for it must do | `libs/isomorphic/contracts` | `libs/isomorphic/<app>-contracts` |
| An in-memory adapter, `src/<name>.ts`, and the contract suite run on it, `test/<name>.test.ts` | `libs/isomorphic/adapters-memory` | `libs/isomorphic/<app>-adapters-memory` |

It adds each to its library's `src/index.ts`. An app's first port makes its `<app>-contracts` and `<app>-adapters-memory` libraries.

It does not add the port to an app. When an app's core needs it, add it to `AppPorts` in `libs/isomorphic/starter-core/src/app/ports.ts`; each shell then fails typecheck until its `compose.ts` supplies an adapter. Next: the `add-adapter` skill.

## adapter

A port implemented on something real. It begins as a copy of the port's in-memory adapter, which already passes the contract suite, so it passes from the start and stays honest while its insides are replaced.

```sh
bunx nx g @konjir/workspace-plugin:adapter --port=key-store --name=keychain --runtime=server
```

| Option | What it is | Default |
| --- | --- | --- |
| `--port` | The port to implement, by its file name in `src/ports`: a shared port, or in an app's own repository one of the app's | Required |
| `--name` | What the adapter is built on: `dropbox`, `keychain`. It names the library, `adapters-<name>`. | Required |
| `--app` | The app it is for | The only app |
| `--runtime` | Where a new library runs, which is the folder it goes in: `isomorphic` (anywhere), `browser` or `server`. Ignored when the library is already there. | `isomorphic` |

It makes, in `libs/<runtime>/adapters-<name>`, or in an app's own repository `libs/<runtime>/<app>-adapters-<name>`:

| File | What is in it |
| --- | --- |
| `src/<port>.ts` | The adapter: the in-memory one, renamed |
| `test/<port>.test.ts` | The port's contract suite, run on it |
| The library itself, when it is new | `package.json`, the two `tsconfig.json` files, `src/index.ts`, and a Vitest configuration for `browser` and `server` |

It adds the adapter to the library's `src/index.ts`, and to its `package.json` the packages the copy imports. A second adapter with the same `--name` joins the first one's library.

The runtime decides the test runner: `bun test` for `isomorphic`, Vitest on Node for `server`, Vitest in real browsers for `browser`.

It works for any port that has an in-memory adapter to copy, which is every port made by `port`. In an app's own repository that is the app's ports and the shared ones: a shared port's in-memory adapter is read from the source that `@konjir/adapters-memory` brings. It wires nothing into a shell: choose the adapter in each shell's `compose.ts`.

## shell

Another place an app runs. It makes a project whose composition root starts the runtime's device, lists every other port the app's core asks for, each not yet wired, and refuses to start until each has an adapter.

```sh
bunx nx g @konjir/workspace-plugin:shell --name=kiosk --runtime=browser
```

| Option | What it is | Default |
| --- | --- | --- |
| `--name` | What this shell is: `kiosk`, `cli` | Required |
| `--runtime` | What the shell's own code runs on, which is the folder it goes in: `browser` for a web view, `server` for a Node process | `browser` |
| `--app` | The app this is a shell of | The only app |

It makes `apps/<runtime>/<app>-<name>`, so the example above makes `apps/browser/starter-kiosk`, as the project `@konjir/starter-kiosk-browser`:

| File | What is in it |
| --- | --- |
| `package.json` | The project, tagged as the app's |
| `src/compose.ts` | The composition root. It starts a device on the runtime's storage (`webStorage()` for `browser`, `nodeStorage` on the app's data folder for `server`), and has `null` for each other port still to be wired. |
| `test/compose.test.ts` | A test that the app starts on a device in memory once every port is wired, and until then says which are missing |
| `tsconfig.json`, `test/tsconfig.json` | Compiler settings, from the runtime's folder |

It makes no window, no page and no build, and it does not share its data with the app's other shells: `share` in `client-api` does that, as `apps/cli/starter/src/main.ts` shows. Next: `docs/adding-a-shell.md`.

## What no generator does

- **A second app.** It is four libraries named after it, its shells, and one more line in the scope rule in `.oxlintrc.json`. `docs/architecture.md` says how they fit.
- **Removing what one made.** Delete the files it made and take back the lines it added. Never remove a migration that has shipped.
