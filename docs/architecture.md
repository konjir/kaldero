# Architecture

The app is local-first. Each device holds all of its own data in SQLite and works with no network. Devices agree with each other by exchanging plain files through some storage they can all reach. There is no server.

Everything below follows from five decisions:

1. **Logic doesn't know where it runs.** The domain is plain TypeScript that asks for what it needs through ports. Each platform supplies adapters.
2. **The change log is the truth.** Every edit is a change record. The tables that screens read are a view computed from the log, and can be rebuilt from it at any time.
3. **Every front end calls one API.** The same pages run in a browser tab, in a desktop window and in an editor's panel, and the command line runs the same methods. Only the way a call reaches the logic differs.
4. **A shell is a few choices.** Where the data is kept, how copies of the app share it, how calls travel and what people use are each one swappable part. A shell names its choices and has almost no code of its own.
5. **Lint enforces the shape.** Each project has a layer, which is a tag, and a runtime, which is the folder it is in. An import that crosses either line fails the check.

## Layers

Dependencies point down this list and never up.

| Layer | What it holds | Why it is separate |
| --- | --- | --- |
| sync | Replication, merging and the composed operations (`sync`, `backup`, `restore`…) | It knows no entity and no provider, so it can be tested exhaustively once and trusted by every app. |
| core | Port interfaces, entities and use cases | The part worth keeping when everything around it changes. No I/O, so it runs anywhere and tests in milliseconds. |
| contracts | One behavior suite per port | The definition of "works". An adapter is correct when it passes its suite, on its real runtime. |
| storage | Migrations, change log and view tables, written against the `SqlDriver` port | One implementation of storage for every SQLite there is, in place of one per platform. |
| adapter | Ports implemented for one runtime | The only code that touches a platform API. Adapters never import each other. |
| client-api | The methods the UI may call, the check on each call's arguments, and a client and handler with no transport in them | The boundary that calls cross. In a desktop app it is a process boundary, so nothing passes unchecked. |
| ui | What people use: the Svelte shell, screens, components and theme, and the command line | It reaches data only through the client API, which is what lets one front end serve every shell that hosts it. |
| app | Composition roots | The single place per shell where adapters are chosen. To swap one, change one file. |

## Shared code and the app's own

Most of a layer is the same for any app, and a part of it is this app's. The two are separate projects, so that the shared ones can never come to depend on one app, and a second app can be added beside the first.

| Layer | Shared | The app's own |
| --- | --- | --- |
| sync | `libs/isomorphic/sync` | |
| core | `libs/isomorphic/core`: the ports, the `Device`, and the storage use cases every app has | `libs/isomorphic/starter-core`: its entities and use cases, and its name |
| contracts | `libs/isomorphic/contracts` | |
| storage | `libs/isomorphic/storage-sqlite`: the migration runner, the change log, queries | `libs/isomorphic/starter-storage`: its tables and migrations |
| adapter | `libs/*/adapters-*` | |
| client-api | `libs/isomorphic/client-api`: the client, the handler and the checks every API shares | `libs/isomorphic/starter-client-api`: its methods and the check on each |
| ui | `libs/browser/ui`: the shell, theme, components and the settings screen. `libs/server/cli`: a command for every method of the client API | `libs/browser/starter-ui`: its screens |
| app | | `apps/browser/starter`, `apps/electron/starter`, `apps/vscode/starter`, `apps/cli/starter`, and `libs/isomorphic/starter-memory`: the app on in-memory adapters, where its features are tested |

Each project is tagged `scope:shared` or with the app's own scope, and lint refuses an import from a shared project into an app's. The shared projects learn about the app only through what its composition roots pass in: its schema to `startDevice`, its methods to the client and the handler, its routes to the shell.

**A second app** is five more libraries named after it, its shells under `apps/`, and one more line in the scope rule in `.oxlintrc.json` that lets its scope import itself and `scope:shared`. No generator makes one yet. The `feature`, `migration` and `shell` generators take `--app` to say which app they work on.

## Runtimes

A project's runtime is the folder it is in. The folder holds the compiler settings and the lint rules for everything in it, so a library states where it runs once, by where it is.

| Folder | May use | Holds |
| --- | --- | --- |
| `libs/isomorphic` | Web-standard APIs only | `sync`, `core`, `contracts`, `storage-sqlite`, `client-api`, the adapters that need no platform (`adapters-memory`, `adapters-standard`), and the app's `starter-core`, `starter-storage`, `starter-client-api` and `starter-memory` |
| `libs/browser` | The DOM as well | `ui`, `adapters-web`, and the app's `starter-ui` |
| `libs/server` | Node's own modules as well | `adapters-node`, `cli` |
| `apps/browser` | What browser libraries may use | Web apps |
| `apps/electron` | Browser code in `src/renderer`; Node and Electron in `src/main` and `src/preload` | Desktop apps |
| `apps/vscode` | Browser code in `src/webview`; Node and the `vscode` module in `src/extension` | VS Code extensions |
| `apps/cli` | What server libraries may use | Commands |

`server` means code that needs Node's APIs. In this app that is Electron's main process, VS Code's extension host and the command line; there is no network server.

Three things hold each line, and all three come from the folder:

- **The compiler.** `tsconfig.base.json` has no DOM and no Node types, and `libs/isomorphic` adds none, so `document` or `process` there fails typecheck. `libs/browser/tsconfig.json` adds the DOM; `libs/server/tsconfig.json` adds Node.
- **Lint.** Each folder's `.oxlintrc.json` refuses the imports and globals that runtime doesn't have.
- **The runtime tag.** The workspace plugin gives each project the tag `runtime:<folder>`, which the boundary rule uses to refuse Electron and Svelte imports where they don't belong.

Why runtime, and not feature or team, decides the folder: it is the one property of a library that changes what the tools must do with it. Which layer a library is in changes only what it may import, so that is a tag.

## Ports and their adapters

| Port | What it is for | Adapters |
| --- | --- | --- |
| `Device` | One device's data, open: its spaces, and what the platform says about keeping them | SQLite on each platform's storage, below |
| `Sharing` | Lets the copies of an app on one device share its data: one holds it, the others ask that one | a local socket (node), memory |
| `SqlDriver` | Run SQL in transactions | SQLite WebAssembly (web), `node:sqlite` (node), in-memory SQLite (memory) |
| `Databases` | Open, list and delete named databases: one per space | web, node, memory |
| `BlobStore` | Files by the hash of their content | OPFS (web), files (node), memory |
| `ChangeLog` | Append and read change records | SQLite, through `storage-sqlite`; memory |
| `RemoteStore` | Somewhere devices can all reach, that can list, read and create files | a local folder (node), memory. Cloud providers are for each app to add. |
| `StorageInfo` | Will the platform keep the data, and how much room is there | web, node, memory |
| `Clock`, `IdGenerator`, `Hasher` | Time, IDs, SHA-256 | `adapters-standard` for every runtime; controllable fakes in memory |

`AppPorts` in `libs/isomorphic/starter-core/src/app/ports.ts` lists what the app's core needs from a shell. A shell supplies each one in its `compose.ts`.

### The device, and the SQLite beneath it

The ports come at two heights. The app's use cases see only the upper one: a `Device`, which has no SQL in it. A device gives them the spaces on it, each with repositories that get and list records, and the sync engine's storage.

Every device in the template keeps its data in SQLite, and that is the lower height: `SqlDriver`, `Databases` and `BlobStore`. One implementation of everything above them (`storage-sqlite`: migrations, the change log, queries, paging) serves every platform, so a platform supplies only those three and `StorageInfo`, bundled as one value: `nodeStorage(folder)`, `webStorage()` or `memoryStorage()`. `startDevice(schema, storage)` makes the device.

Two contract suites say what "works" means, one for each height. `deviceContract` is what any device must do, however it keeps its data: restarts, exports, imports, a damaged file. `sqliteDeviceContract` runs the same on a platform's storage and adds what is true of the databases. A device that kept its data in something else would pass the first and have no use for the second.

The memory adapters are not second-class. They pass the same contracts as the real ones, so the core's tests and every feature's tests run against them without a browser or a disk.

## How a call travels

```
screen ─▶ client (client-api) ─▶ transport ─▶ handler (client-api) ─▶ use case (core) ─▶ ports ─▶ adapters
```

The handler treats every call as untrusted: it checks the method name and parses the arguments against that method's schema before the core sees them. It never throws; a failure comes back as data with a code.

- **Web.** One tab leads: it holds the storage and runs the handler. Other tabs of the same origin send their calls to it over a `BroadcastChannel`. Leadership is a Web Lock, so when the leading tab closes another takes over. There is only ever one writer.
- **Desktop.** The handler runs in Electron's main process. The page's preload script exposes one function, `window.bridge.call(method, args)`, which sends the call over IPC. The page has no Node and no Electron.
- **VS Code.** The handler runs in the extension. The page posts each call to it as a message, as JSON with its byte arrays beside it, because that is all a web view's messages carry.
- **Command line.** Each argument typed becomes an argument of the call, and the reply is printed.

## One device, several shells

Only one process may open a device's databases. But a person may well run the command line while the desktop app is open, or have the app in two windows of their editor, and all of those are the same device: every shell that runs on Node keeps the app's data in one folder, `appDataFolder(appInfo.id)`.

So the shells share. `share(start, sharing)` in `client-api` gives each copy of the app the same API whether it holds the data or not:

- The first copy to start **holds** the data. It starts the device and answers every copy's calls, its own included.
- The others **ask** it. Their calls are checked by the holder's handler like any call from outside.
- When the holder goes, one of the others starts the device in its place. A call the holder had not answered fails as `unavailable`, because nobody can say what it did.

`Sharing` is the port underneath, and `sharingContract` its suite. `socketSharing(folder)` in `adapters-node` is the one for processes. Which process holds is decided by SQLite's own lock on a file kept for nothing else: the operating system drops it when the process ends, however it ends, so a crash never leaves the folder held. The holder listens on a local socket in a private temporary folder and writes its address into the data folder.

What travels over that socket is JSON with the byte arrays sent beside it (`toWire` and `fromWire` in `core`). The two ends may be different runtimes, such as Electron and plain Node, whose own serializers don't read each other's output.

## Storage

- A **space** is one set of data that syncs together. Each space has its own SQLite database and its own blob store, so nothing can cross from one to another.
- Inside a database, the **change log** is append-only. The **view tables**, one per entity, hold the current records and are what lists and screens query. A write appends to the log and updates the view in one transaction.
- **Migrations** are numbered and run in order when a database is opened. A copy of the database is kept before they run. Shipped migrations are never edited.
- **Blobs** (photos, attachments) are stored outside SQLite, named by their SHA-256 hash. Records hold a reference.

`docs/sync.md` describes what happens to the log between devices.

## The web shell

- **SQLite** is the official WebAssembly build, in a worker, saved to the origin private file system through its `opfs-sahpool` storage. That mode needs no special HTTP headers (no cross-origin isolation), so the app runs from any static host.
- **Offline.** A service worker caches the build, so the app opens with no network after the first visit. A new version is fetched in the background and used from the next launch.
- **Keeping data.** Browsers may clear a site's storage when space is short. The app asks for persistent storage and shows on its settings screen whether it was granted.
- **Content Security Policy** is added to the page at build time: scripts and styles only from the app itself.

## The desktop shell

- The window is sandboxed, with context isolation on and Node integration off. It loads the UI from the app's own files through an `app://` scheme, never from `file://` or a remote URL.
- Navigation away from the app, new windows, embedded pages and every device permission are refused. IPC calls are accepted only from the app's own page.
- SQLite is the `node:sqlite` module built into Electron's Node. No native module has to be compiled or rebuilt.
- Data lives in the OS's application data folder under the app's ID, which never changes, and not under its name, which may. A second launch of the app shows the window of the first.
- It shares that data with the app's other shells on the machine, as described above. It quits only once the data is closed.
- `bun run package:desktop` makes an unsigned package for the current OS.

## The VS Code shell

- The extension shows the app in a panel, opened by one command. The page is the same build as the other shells', loaded from the extension's own files under a Content Security Policy that names them and nothing else.
- The extension runs on the Node inside VS Code, with `node:sqlite`, so it has nothing to compile. Each window of VS Code runs it in a process of its own, and those share the data like any other shells.
- A web view is not a browser tab in everything, and where it differs the UI asks its `Host`. The shell passes one that has the editor ask where to keep an exported file, and that takes dark and light from the editor's theme.
- A web view also does nothing when a link is clicked, which is why the UI follows its own links.
- The extension's manifest is written by the build. Its publisher and name are the last two parts of the app's ID, which VS Code uses to name the extension for good.
- `bun run package:vscode` makes the file that VS Code installs. Publishing it is for each app to set up.

## The command line

- `libs/server/cli` has no commands of its own. Every method of the app's client API is one: `storage.exportData` is typed as `storage export-data`. So a feature made by the generator can be used from a terminal with nothing more written.
- An argument is JSON, or plain text where it is not JSON, or `@<file>` for a file's bytes. A result is printed as JSON; bytes go to `--out <file>` or to standard output. The handler checks the arguments, as it does for every front end.
- The exit code is 0 when the call worked, 1 when the API refused or failed, and 2 for a command that does not exist.
- It builds to one file that Node 24 or later runs, with every package it uses built in. `bun run cli` runs it from source.
- The variable `<COMMAND>_DATA` names another data folder, which the tests use. The VS Code shell reads the same one.

## Left out on purpose

These are useful to some apps and not all, so they are named here and not built. Add what your app needs.

| Not included | When you need it |
| --- | --- |
| Code signing, notarization, auto-update | Before distributing the desktop app. macOS and Windows warn about, or block, unsigned apps. |
| Electron fuses | Before distributing: turn off the ones you don't use (running as Node, debug flags). |
| SQLite in a utility process | When queries get slow enough to stall the main process. The `SqlDriver` port is the seam: only the adapter moves. |
| Opening links in the system browser | When a screen has external links. All navigation is refused today; allow specific URLs with `shell.openExternal`. |
| Device permissions (camera, notifications…) | When a feature needs one. All are denied today, in `apps/electron/starter/src/main/security.ts`. |
| Live refresh across tabs | A screen reloads after its own changes. A change made in another tab appears when the screen next loads. Broadcast a message and bump `data.version` if you need more. |
| Theme without a flash | The saved theme is applied by script after load, because the policy forbids inline scripts. A person whose choice differs from their system setting may see one frame of the other theme. |
| Cloud remotes, snapshots, sharing | See `docs/sync.md`. |
| Friendlier commands | The command line takes each argument as JSON. Flags per field, prompts and colored tables are for an app to add, in `libs/server/cli` or its own shell. |
| Sharing between a browser's tabs as a library | The web shell has its own, in `src/tabs.ts`. It does what `Sharing` does and is not yet an adapter. |
| Publishing the VS Code extension | Before distributing it: a publisher of your own, an icon, a repository, and the marketplace's signing. |
| Other shells (phone, lighter desktop) | See `docs/adding-a-shell.md`. |
| Routing beyond a flat list of screens | The router is a few lines over the URL hash. Replace it when you need nested routes or parameters. |
| Translations, analytics, sign-in, a backend | Not part of a local-first base. |

## Browser support

The web app needs OPFS with synchronous access handles in workers, Web Locks and `BroadcastChannel`: current Chrome, Edge, Firefox and Safari all have them. Safari offers no OPFS in private windows, so the app can't store data there.
