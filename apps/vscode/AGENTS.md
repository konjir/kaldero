# VS Code apps

Each folder here is an app as a VS Code extension. It has two runtimes inside it, so each part has its own compiler and lint settings:

| Part | Runs in | May use |
| --- | --- | --- |
| `src/extension` | VS Code's extension host, which is Node | Node and the `vscode` module. `compose.ts` there is the one place that chooses adapters. |
| `src/webview` | The panel that shows the app | What `libs/browser` may: the DOM, and no Node and no `vscode` |

- The extension shares the app's data with the app's other shells on the machine, and with the other windows of VS Code (`share` and `socketSharing` in `src/extension/index.ts`). Never open the data any other way.
- The page reaches the extension only by posting a message, and `src/bridge.ts` says what one holds: a JSON-RPC message, as JSON with its bytes beside it. A call to the app is checked by the handler that `compose` makes. Don't add another channel.
- A web view is not a browser tab in everything. Where it differs, the page asks the extension through the UI's `Host` (`src/webview/host.ts`): saving a file, and the theme, which follows the editor's.
- VS Code brings a Node of its own, so the extension uses only what `libs/server` may.
- The extension's manifest is written by the build, from the app's name and ID. Add commands and settings in `vite.node.config.ts`.
- Tests are Playwright tests in `test`, run against the built extension in a VS Code of a fixed version, which is fetched once.
