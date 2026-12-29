# Adding a shell

A shell is one way an app is shipped: a project that hosts a front end and wires adapters to ports. An app has one for each place it runs. Six are included: `apps/browser/starter`, `apps/electron/starter`, `apps/vscode/starter`, `apps/cli/starter`, `apps/mcp/starter` and `apps/server/starter`. Neither of the two below is built. These are notes for whoever adds one, checked against each project's own documentation in December 2026. Check them again before you start: both projects move fast.

## What every shell does

```sh
bunx nx g @konjir/workspace-plugin:shell --name=mobile --runtime=browser
```

This makes `apps/<runtime>/<app>-<name>`, here `apps/browser/starter-mobile`, as the project `<app>-<name>-<runtime>`. Its composition root starts the runtime's device, lists every other port the app's core needs as not yet wired, and refuses to start until each has an adapter. `--runtime` is `browser` or `server` (a Node process), and `--app` says whose shell it is when the workspace has more than one app. A kind of shell that is neither, as Electron and VS Code are, gets a folder of its own under `apps/` with its own compiler and lint settings. From there:

1. **Choose the device.** `startDevice(schema, storage)` with the storage of the platform: `webStorage()` in a page, `nodeStorage(folder)` in a Node process. For a platform that has neither, write its storage (`SqlDriver`, `Databases`, `BlobStore` and `StorageInfo`, as one `DeviceStorage`); `sqliteDeviceContract` says when it is right.
2. **Choose where the logic runs.** In the page, as `apps/browser/starter` does, or in a host process, as `apps/electron/starter` does. In the page, the client calls the handler directly. In a host process, write a transport that carries JSON-RPC messages across. On the host's side it is `answer(message, serve)`. On the page's side it is `sendOver(exchange)` where the channel answers each message itself, as Electron's `invoke` does, and `connect(channel)` where it only carries messages, as a web view's `postMessage` does. Give what either returns to `createClient`. All of these are in `client-api`. A shell on the person's own device calls the handler as `deviceOwner`. Where the channel carries only text, or text and buffers, `toWire` and `fromWire` in `core` keep bytes as bytes.
3. **Share the data** if another copy of the app can run on the same device at the same time. Wrap the start in `share(start, sharing)`. A Node process uses `socketSharing(folder)` on the app's data folder, and then shows the same data as the app's other shells.
4. **Host a front end.** `libs/browser/ui` is a static build with relative URLs, so it can be served from any origin or scheme. `uiPreset` in `@konjir/ui/vite` is the Vite configuration every included shell that shows the UI uses. Where the host is not a browser in some respect (saving a file, its theme), pass the UI a `Host` that says how, as `apps/vscode/starter/src/webview/host.ts` does; the default is `browserHost`. A shell with no page uses `libs/server/cli`, or a front end of its own over the same handler.
5. **Add a test** that creates a record, restarts the shell, and finds it again.

Storage is the part that differs most between shells, and it is all behind one value: the `DeviceStorage`.

## Electrobun

A desktop shell that uses the system's web view and a Bun main process, in place of Electron's bundled Chromium and Node. Version 2.0.8 at the time of writing.

- **Bun is pinned.** Each release ships one Bun version (1.4.4 in 2.0.8) and an app can't choose another: the per-project setting was removed. That version, not the one this repository develops with, runs the main process. The isomorphic packages don't care; anything you add for the main process must work on the pinned version, and changes only when you move to another release.
- **Platforms.** macOS 14 or later, Apple silicon and Intel. Windows 11 x64, with ARM64 in beta. Ubuntu 24.04 or later; other distributions with GTK 3 and WebKitGTK 4.1 are community-supported.
- **The web view is the system's by default:** WKWebView on macOS, WebView2 on Windows, WebKitGTK on Linux. So the UI meets three engines, where Electron gives it one. Test in each. The web shell's browser tests already cover WebKit and Chromium.
- **Chromium can be bundled** (CEF), per platform: `bundleCEF: true` and `defaultRenderer: "cef"` under `build.mac`, `build.win` or `build.linux`. It makes the app considerably larger, which gives up much of the reason to choose this shell. Linux still needs GTK and WebKitGTK installed when it is on.
- **Logic and storage** belong in the Bun process. Their own SQLite example uses `bun:sqlite`, so the work is a `SqlDriver` adapter over it, plus a `Databases` adapter; the node blob store and folder remote should run on Bun as they are. Run every contract suite on the pinned Bun version before trusting that.
- **Transport.** A typed RPC is declared on both sides (`BrowserView.defineRPC` and `Electroview.defineRPC`). By default it travels over an encrypted WebSocket on localhost; a `native` transport avoids opening a port. Carry `client-api`'s JSON-RPC messages over it, as the Electron preload does over IPC.
- **Signing and updates** are separate and off by default. macOS signing and notarization need a Developer ID; Windows signing is marked experimental. The updater works from static files on any HTTPS host.

## Capacitor

Wraps the web build in a native iOS and Android app. Version 9 at the time of writing: Node 24 or later, Xcode 27 or later, iOS 16 or later, Android API 26 or later.

- **Where the app is served from** decides where its data lives, because web storage is kept per origin. The defaults are `capacitor://localhost` on iOS and `https://localhost` on Android. Changing the scheme or hostname after release leaves people's data behind under the old origin.
- **Don't keep the data in the web view.** The web shell's storage (SQLite on OPFS) is not confirmed to work inside a Capacitor web view on iOS, and the operating system may clear a web view's storage when the device runs short of space. Capacitor's own guidance is a native SQLite plugin, `@capacitor-community/sqlite`. So the work is a `SqlDriver` adapter over that plugin and a `BlobStore` over the native filesystem, each passing its contract on a real device or simulator. The logic can then stay in the page, as on the web.
- **No service worker is needed.** The files ship inside the app, so it already opens offline. Leave the PWA plugin out of this shell's build.

### Apple's review rules for web-view apps

From the App Store Review Guidelines as updated on October 16, 2026. Read the current text before you submit.

- **4.2, Minimum Functionality.** "Your app should include features, content, and UI that elevate it beyond a repackaged website." An app that is only the web build in a frame can be rejected. A local-first app has a real answer: it works with no network and keeps its data on the device. Make that true and visible, and use what the platform offers (share sheet, files, notifications) where it fits.
- **2.5.2.** Apps "should be self-contained in their bundles" and may not "download, install, or execute code which introduces or changes features or functionality of the app". Ship the UI inside the app. Don't load it from a server, and don't use the service worker to update it between releases.
- **4.7** allows HTML5 and JavaScript "mini apps" that are not in the binary, under its own conditions, and **4.7.2** forbids exposing native platform APIs to such software without Apple's permission. It doesn't apply to your own bundled UI, and it does the moment the app runs anyone else's.
- **2.5.6.** "Apps that browse the web must use the appropriate WebKit framework." Capacitor's iOS web view is WKWebView, which satisfies this.
- **4.2.3.** If the app must download more before it can work on first launch, it has to say how much and ask first. A first sync of a large space is that.
