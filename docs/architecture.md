# Architecture

The app is local-first. Each device holds all of its own data in SQLite and works with no network. Devices agree with each other by exchanging plain files through some storage they can all reach. None of that needs a server. An app that wants one has it as one more shell, `apps/server`, which hosts modules of the same kind over HTTP.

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
| core | Port interfaces, entities and modules: the methods an app has, each with its input, who may call it and what it does | The part worth keeping when everything around it changes. No I/O, so it runs anywhere and tests in milliseconds. |
| contracts | One behavior suite per port | The definition of "works". An adapter is correct when it passes its suite, on its real runtime. |
| storage | Migrations, change log and view tables, written against the `SqlDriver` port | One implementation of storage for every SQLite there is, in place of one per platform. |
| adapter | Ports implemented for one runtime | The only code that touches a platform API. Adapters never import each other. |
| client-api | `compose`, which wires modules to their ports and checks every call; the typed client; and `share` | The boundary that calls cross. In a desktop app it is a process boundary, so nothing passes unchecked. |
| ui | What people use: the Svelte shell, screens, components and theme, and the command line | It reaches data only through the typed client, which is what lets one front end serve every shell that hosts it. |
| app | Composition roots | The single place per shell where adapters are chosen. To swap one, change one file. |

## Shared code and the app's own

Most of a layer is the same for any app, and a part of it is this app's. The two are separate projects, so that the shared ones can never come to depend on one app, and a second app can be added beside the first.

| Layer | Shared | The app's own |
| --- | --- | --- |
| sync | `libs/isomorphic/sync` | |
| core | `libs/isomorphic/core`: the ports, the `Device`, the shape of a module, and the `storage` module every app has | `libs/isomorphic/starter-core`: its entities and modules, and its name |
| contracts | `libs/isomorphic/contracts` | |
| storage | `libs/isomorphic/storage-sqlite`: the migration runner, the change log, queries | `libs/isomorphic/starter-storage`: its tables and migrations |
| adapter | `libs/*/adapters-*` | |
| client-api | `libs/isomorphic/client-api` | |
| ui | `libs/browser/ui`: the shell, theme, components and the settings screen. `libs/server/cli`: a command for every method of the app's modules. `libs/isomorphic/http`: every method over HTTP. `libs/server/mcp`: every method as an MCP tool | `libs/browser/starter-ui`: its screens |
| app | | `apps/browser/starter`, `apps/electron/starter`, `apps/vscode/starter`, `apps/cli/starter`, and `libs/isomorphic/starter-memory`: the app on in-memory adapters, where its features are tested |

Each project is tagged `scope:shared` or with the app's own scope, and lint refuses an import from a shared project into an app's. The shared projects learn about the app only through what its composition roots pass in: its schema to `startDevice`, its modules to `compose`, its routes to the shell.

**A second app** is four more libraries named after it, its shells under `apps/`, and one more line in the scope rule in `.oxlintrc.json` that lets its scope import itself and `scope:shared`. No generator makes one yet. The `feature`, `migration` and `shell` generators take `--app` to say which app they work on.

## Runtimes

A project's runtime is the folder it is in. The folder holds the compiler settings and the lint rules for everything in it, so a library states where it runs once, by where it is.

| Folder | May use | Holds |
| --- | --- | --- |
| `libs/isomorphic` | Web-standard APIs only | `sync`, `core`, `contracts`, `storage-sqlite`, `client-api`, the adapters that need no platform (`adapters-memory`, `adapters-standard`), and the app's `starter-core`, `starter-storage` and `starter-memory` |
| `libs/browser` | The DOM as well | `ui`, `adapters-web`, and the app's `starter-ui` |
| `libs/server` | Node's own modules as well | `adapters-node`, `cli` |
| `apps/browser` | What browser libraries may use | Web apps |
| `apps/electron` | Browser code in `src/renderer`; Node and Electron in `src/main` and `src/preload` | Desktop apps |
| `apps/vscode` | Browser code in `src/webview`; Node and the `vscode` module in `src/extension` | VS Code extensions |
| `apps/cli` | What server libraries may use | Commands |
| `apps/mcp` | What server libraries may use | MCP servers that an agent's host starts |
| `apps/server` | What server libraries may use | Programs Node keeps running: the app's HTTP server |

`server` means code that needs Node's APIs. In this app that is Electron's main process, VS Code's extension host, the command line, the MCP server and the HTTP server.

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

`AppPorts` in `libs/isomorphic/starter-core/src/app/ports.ts` lists what the app's methods need from a shell. A shell supplies each one in its `compose.ts`.

### Modules

Everything an app can be asked to do is a **method**, and everything that is true of a method is written in one place:

```ts
create: method({
  description: 'Adds a note, and gives it with its new ID.',
  input: noteInput,                                  // a zod object
  access: signedIn,                                  // who may call it; this is the default
  async run({ sessions }: Pick<AppPorts, 'sessions'>, input, caller) { … },
}),
```

- A **module** is the methods of one feature: `defineModule({ list, get, create, … })`. The app's modules are listed once, by name, in `libs/isomorphic/starter-core/src/app/modules.ts`.
- A method says which ports it **needs** in the type of its first parameter. `compose(modules, ports)` wires them in a shell's composition root, and a port that is missing or of the wrong type is a type error there. Nothing is looked up by name when the app runs.
- Every host is made from the modules and has nothing written per feature: the check on each call, the UI's typed client (`ApiOf<typeof deviceModules>`), the commands of the command line.
- **Who may call** a method is settled before its input is looked at. Every shell that runs on the person's own device calls as `deviceOwner`. A method allows only someone who has signed in unless it says `access: anyone`, so a module is safe as it stands when a server hosts it. A caller is an `id` and `claims`, which are whatever sign-in vouches for besides: a rule such as `(caller) => caller.claims['role'] === 'admin'` reads them.
- A method takes one object and gives plain data, so a call can cross a process or a network. A field that holds bytes is `bytes`.

### The device, and the SQLite beneath it

The ports come at two heights. The app's methods see only the upper one: a `Device`, which has no SQL in it. A device gives them the spaces on it, each with repositories that get and list records, and the sync engine's storage.

Every device in the template keeps its data in SQLite, and that is the lower height: `SqlDriver`, `Databases` and `BlobStore`. One implementation of everything above them (`storage-sqlite`: migrations, the change log, queries, paging) serves every platform, so a platform supplies only those three and `StorageInfo`, bundled as one value: `nodeStorage(folder)`, `webStorage()` or `memoryStorage()`. `startDevice(schema, storage)` makes the device.

Two contract suites say what "works" means, one for each height. `deviceContract` is what any device must do, however it keeps its data: restarts, exports, imports, a damaged file. `sqliteDeviceContract` runs the same on a platform's storage and adds what is true of the databases. A device that kept its data in something else would pass the first and have no use for the second.

The memory adapters are not second-class. They pass the same contracts as the real ones, so the core's tests and every feature's tests run against them without a browser or a disk.

## How a call travels

```
screen ─▶ client (client-api) ─▶ transport ─▶ handler (compose) ─▶ method (core) ─▶ ports ─▶ adapters
```

The handler is what `compose` returns: `handle(method, input, caller)`. It treats every call as untrusted. It runs a method only if the method exists, the caller may call it, and the input matches the method's schema, in that order. It never throws; a failure comes back as data with a code, and input that is refused comes back with the names of the fields that were wrong.

The client is typed from the modules and holds none of their code: `api.notes.create({ title })` sends `notes.create` with that input, whatever the transport.

Across every boundary a call is one **JSON-RPC 2.0** message, `{ jsonrpc, id, method, params }`, and its answer is `{ jsonrpc, id, result }` or `{ jsonrpc, id, error }`. `client-api` has the three functions that are all a transport needs:

| Function | For |
| --- | --- |
| `answer(message, serve)` | The host's side of any transport: one message in, its response out |
| `sendOver(exchange)` | The caller's side of a transport that answers each message itself: Electron's `invoke`, an HTTP request |
| `connect(channel, serve?)` | Either side of a transport that only carries messages: a web view's `postMessage`, a socket. It pairs answers with calls, and both sides may call. |

A failure keeps its own name and code in the error's `data`, beside JSON-RPC's number: `-32601` for a method that isn't there, `-32602` for input that doesn't match, `-32000` for a method that failed. A message may hold bytes and `undefined`. A transport that carries only text keeps them with `toWire` and `fromWire` in `core`.

- **Web.** One tab leads: it holds the storage and runs the handler. Other tabs of the same origin send their calls to it over a `BroadcastChannel`, each message marked with the tab it is for. Leadership is a Web Lock, so when the leading tab closes another takes over. There is only ever one writer.
- **Desktop.** The handler runs in Electron's main process. The page's preload script exposes one function, `window.bridge.call(message)`, which sends a request over IPC and resolves with its response. The page has no Node and no Electron.
- **VS Code.** The handler runs in the extension. The page posts each request to it, as JSON with its byte arrays beside it, because that is all a web view's messages carry. What the page asks of its host travels the same way, as a method the extension answers itself.
- **Command line.** Each flag typed becomes a field of the input, and the reply is printed.

## One device, several shells

Only one process may open a device's databases. But a person may well run the command line while the desktop app is open, or have the app in two windows of their editor, and all of those are the same device: every shell that runs on Node keeps the app's data in one folder, `appDataFolder(appInfo.id)`.

So the shells share. `share(start, sharing)` in `client-api` gives each copy of the app the same handler whether it holds the data or not:

- The first copy to start **holds** the data. It starts the device and answers every copy's calls, its own included.
- The others **ask** it, with the same JSON-RPC requests, so that copies of different versions and of different shells understand each other. Their calls are checked by the holder's handler like any call from outside.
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

- `libs/server/cli` has no commands of its own. Every method of the app's modules is one, with a flag for each field of its input: `notes.create` is typed as `notes create --title Milk`. So a feature made by the generator can be used from a terminal with nothing more written, by a person or by an agent checking its own work.
- `help` lists every command with its description and its flags, read from the method's schema.
- A text field takes what is typed. Any other field takes JSON, or `@<file>` for a file's bytes. A result is printed as JSON; bytes go to `--out <file>` or to standard output. The handler checks the input, as it does for every front end.
- The exit code is 0 when the call worked, 1 when the API refused or failed, and 2 for a command that does not exist.
- It builds to one file that Node 24 or later runs, with every package it uses built in. `bun run cli` runs it from source.
- The variable `<COMMAND>_DATA` names another data folder, which the tests use. The VS Code shell reads the same one.

## The MCP server

`apps/mcp/starter` gives an agent the app on this machine. An agent's host (Claude Code, Claude Desktop, an editor) starts it and talks to it over standard input and output, in the [Model Context Protocol](https://modelcontextprotocol.io).

- `libs/server/mcp` has no tools of its own. Every method of the app's modules is one: `notes.create` is the tool `notes-create`, described by the method's description and its input schema. So a feature made by the generator can be used by an agent with nothing more written.
- An agent writes text, so a field of bytes is asked for as base64, and bytes in a result are written as `{ "~": "bytes", "base64": "…" }`. A result is JSON. A failure is told with its message and code, so that the agent can try again. The handler checks the input, as it does for every front end.
- A caller is shown only the tools they may call. On a person's own device that is all of them: the agent acts as `deviceOwner`.
- It shares the device's data with the app's other shells, as the command line does, and opens nothing until the first call. When the host closes it, it lets go of the data.
- It builds to one file that Node 24 or later runs. `apps/mcp/AGENTS.md` shows how a host is told of it.
- It is built on the protocol's own SDK, `@modelcontextprotocol/server`. The same library serves over HTTP: `mcpOverHttp` gives the server's methods to agents at `/mcp`, with the same sign-in as every other call there.

## The server

`apps/server/starter` is the app's server: a Node program that hosts `serverModules` over HTTP. It is a shell like the others, and makes the same kind of choices in `src/compose.ts`.

- **One address.** `httpHost` in `libs/isomorphic/http` takes a JSON-RPC request at `POST /rpc` and gives its response, so a method added to a module is served with no route and no controller written. The HTTP status says only whether a message was taken; what happened to the call is in the response, as over every other transport. `GET /health` is for whatever keeps the server running. The host is a [Hono](https://hono.dev) app, so a route that is not a method (a webhook, a download) is added to it in the shell, and it runs wherever web-standard requests do.
- **Sign-in on every call.** The `SignIn` port turns the token in a call's `Authorization` header into a caller, and the method's `access` rule decides. `jwtSignIn` checks a JSON Web Token against its issuer's published keys, which is how most identity providers work. A token that is not accepted is nobody's, and when the keys can't be reached the call fails: nobody is let in unchecked. Because the token comes only from that header, which a browser never sends by itself, another site's page can't call as the person looking at it.
- **Agents too.** `POST /mcp` is the same modules as MCP tools, through `mcpOverHttp` in `libs/server/mcp`. A caller who has not signed in is shown only the tools anyone may call. The sign-in flow MCP describes for hosts (OAuth discovery) is not built: a host is given its token.
- **The client is the same client.** `createClient<ServerApi>(sendOver(overHttp(url, { token })))` is typed from the modules, as the UI's client of the device is. Bytes cross as base64 inside the JSON (`toText` in `core`), and a request that holds none is plain JSON that anything can write.
- **Settings** come from the environment, are described in `src/config.ts` and are checked once by `readConfig`. The server does not start without them, and says which are at fault without printing a value.
- **Logs** are one JSON object a line on standard output. `logged` wraps the handler and records each call's method, outcome and duration, and never who called or what was sent.

- **A remote for the app's devices.** The `remote` module keeps files for each person who signs in, in a folder of the server's that is theirs alone, with the four operations every remote has. `serverRemoteStore` in `adapters-standard` makes a `RemoteStore` of its client, so a person's devices sync through the server exactly as through a folder: `sync(space, serverRemoteStore(api.remote))`. The server never looks inside a file. It passes the contract every remote passes, over HTTP. A file crosses in one request, as base64, so `MAX_REQUEST_BYTES` bounds its size.

The server has no records of its own yet: no database, and so no module that keeps any. Its modules are `session`, which says who a call was made as, and `remote`. How a signed-in person gets their token is the identity provider's sign-in flow in the front end, which is not built here.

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
| Friendlier commands | The command line prints JSON. Prompts and colored tables are for an app to add, in `libs/server/cli` or its own shell. |
| Sharing between a browser's tabs as a library | The web shell has its own, in `src/tabs.ts`. It does what `Sharing` does and is not yet an adapter. |
| Publishing the VS Code extension | Before distributing it: a publisher of your own, an icon, a repository, and the marketplace's signing. |
| Other shells (phone, lighter desktop) | See `docs/adding-a-shell.md`. |
| Routing beyond a flat list of screens | The router is a few lines over the URL hash. Replace it when you need nested routes or parameters. |
| Translations, analytics, sign-in, a backend | Not part of a local-first base. |

## Browser support

The web app needs OPFS with synchronous access handles in workers, Web Locks and `BroadcastChannel`: current Chrome, Edge, Firefox and Safari all have them. Safari offers no OPFS in private windows, so the app can't store data there.
