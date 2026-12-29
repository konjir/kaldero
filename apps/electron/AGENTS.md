# Electron apps

Each folder here is a desktop app. It has two runtimes inside it, so each part has its own compiler and lint settings:

| Part | Runs in | May use |
| --- | --- | --- |
| `src/main` | Electron's main process | Node and Electron. `compose.ts` there is the one place that chooses adapters. |
| `src/preload` | The bridge between the two | Electron's `contextBridge` and `ipcRenderer`, and nothing else |
| `src/renderer` | The window | What `libs/browser` may: the DOM, and no Node or Electron |

- The main process shares the app's data with the app's other shells on the machine (`share` and `socketSharing` in `src/main/index.ts`). Never open the data any other way.
- The window reaches the main process through one function, `window.bridge.call(message)`, which carries a JSON-RPC request and brings back its response. The handler that `compose` makes checks every call. Don't add another channel.
- `src/main/security.ts` refuses navigation, new windows and every device permission. Loosen it only for a named need, and say which in the code.
- Tests are Playwright tests in `test`, run against the built app.
