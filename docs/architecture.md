# Architecture

The app is local-first. Each device holds all of its own data in SQLite and works with no network. Devices agree with each other by exchanging plain files through some storage they can all reach. There is no server.

Everything below follows from four decisions:

1. **Logic doesn't know where it runs.** The domain is plain TypeScript that asks for what it needs through ports. Each platform supplies adapters.
2. **The change log is the truth.** Every edit is a change record. The tables that screens read are a view computed from the log, and can be rebuilt from it at any time.
3. **The UI is one static web build.** The same pages run in a browser tab and in a desktop window. Only the way a call reaches the logic differs.
4. **Lint enforces the shape.** Each project is tagged with its layer and its runtime, and an import that crosses a line fails the check.

## Layers

Dependencies point down this list and never up.

| Layer | Project | What it holds | Why it is separate |
| --- | --- | --- | --- |
| sync | `packages/sync` | Replication, merging and the composed operations (`sync`, `backup`, `restore`…) | It knows no entity and no provider, so it can be tested exhaustively once and trusted by every app. |
| core | `packages/core` | Entities, use cases, port interfaces | The part worth keeping when everything around it changes. No I/O, so it runs anywhere and tests in milliseconds. |
| contracts | `packages/contracts` | One behavior suite per port | The definition of "works". An adapter is correct when it passes its suite, on its real runtime. |
| storage | `packages/storage-sqlite` | Migrations, change log, view tables, written against the `SqlDriver` port | One implementation of storage for every SQLite there is, in place of one per platform. |
| adapter | `packages/adapters-*` | Ports implemented for one runtime | The only code that touches a platform API. Adapters never import each other. |
| client-api | `packages/client-api` | The methods the UI may call, the check on each call's arguments, and a client and handler with no transport in them | The boundary that calls cross. In a desktop app it is a process boundary, so nothing passes unchecked. |
| ui | `packages/ui` | Shell, screens, components, theme | It reaches data only through `client-api`, which is what lets one build serve every shell. |
| app | `apps/*` | Composition roots | The single place per shell where adapters are chosen. To swap one, change one file. |

Each project also has a runtime tag: `pure` (web-standard APIs only), `browser`, `node` or `electron`. `core`, `sync`, `contracts`, `client-api` and `storage-sqlite` are pure. Two things hold that line: lint refuses imports of Node, Bun, Electron and browser-only modules there, and the shared `tsconfig.base.json` has no DOM or Node types, so `document` or `process` in a pure package fails typecheck.

## Ports and their adapters

| Port | What it is for | Adapters |
| --- | --- | --- |
| `SqlDriver` | Run SQL in transactions | SQLite WebAssembly (web), `node:sqlite` (node), in-memory SQLite (memory) |
| `Databases` | Open, list and delete named databases: one per space | web, node, memory |
| `BlobStore` | Files by the hash of their content | OPFS (web), files (node), memory |
| `ChangeLog` | Append and read change records | SQLite, through `storage-sqlite`; memory |
| `RemoteStore` | Somewhere devices can all reach, that can list, read and create files | a local folder (node), memory. Cloud providers are for each app to add. |
| `StorageInfo` | Will the platform keep the data, and how much room is there | web, node, memory |
| `Clock`, `IdGenerator`, `Hasher` | Time, IDs, SHA-256 | `adapters-standard` for every runtime; controllable fakes in memory |

`AppPorts` in `packages/core/src/app/ports.ts` lists what the core needs from a shell. A shell supplies each one in its `compose.ts`.

The memory adapters are not second-class. They pass the same contracts as the real ones, so the core's tests and every feature's tests run against them without a browser or a disk.

## How a call travels

```
screen ─▶ client (client-api) ─▶ transport ─▶ handler (client-api) ─▶ use case (core) ─▶ ports ─▶ adapters
```

The handler treats every call as untrusted: it checks the method name and parses the arguments against that method's schema before the core sees them. It never throws; a failure comes back as data with a code.

- **Web.** One tab leads: it holds the storage and runs the handler. Other tabs of the same origin send their calls to it over a `BroadcastChannel`. Leadership is a Web Lock, so when the leading tab closes another takes over. There is only ever one writer.
- **Desktop.** The handler runs in Electron's main process. The page's preload script exposes one function, `window.bridge.call(method, args)`, which sends the call over IPC. The page has no Node and no Electron.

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
- Data lives in the OS's application data folder under the app's ID, which never changes, and not under its name, which may. A second copy of the app hands over to the first.
- `bun run package:desktop` makes an unsigned package for the current OS.

## Left out on purpose

These are useful to some apps and not all, so they are named here and not built. Add what your app needs.

| Not included | When you need it |
| --- | --- |
| Code signing, notarization, auto-update | Before distributing the desktop app. macOS and Windows warn about, or block, unsigned apps. |
| Electron fuses | Before distributing: turn off the ones you don't use (running as Node, debug flags). |
| SQLite in a utility process | When queries get slow enough to stall the main process. The `SqlDriver` port is the seam: only the adapter moves. |
| Opening links in the system browser | When a screen has external links. All navigation is refused today; allow specific URLs with `shell.openExternal`. |
| Device permissions (camera, notifications…) | When a feature needs one. All are denied today, in `apps/desktop-electron/src/main/security.ts`. |
| Live refresh across tabs | A screen reloads after its own changes. A change made in another tab appears when the screen next loads. Broadcast a message and bump `data.version` if you need more. |
| Theme without a flash | The saved theme is applied by script after load, because the policy forbids inline scripts. A person whose choice differs from their system setting may see one frame of the other theme. |
| Cloud remotes, snapshots, sharing | See `docs/sync.md`. |
| Other shells (phone, lighter desktop) | See `docs/adding-a-shell.md`. |
| Routing beyond a flat list of screens | The router is a few lines over the URL hash. Replace it when you need nested routes or parameters. |
| Translations, analytics, sign-in, a backend | Not part of a local-first base. |

## Browser support

The web app needs OPFS with synchronous access handles in workers, Web Locks and `BroadcastChannel`: current Chrome, Edge, Firefox and Safari all have them. Safari offers no OPFS in private windows, so the app can't store data there.
