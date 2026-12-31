# Browser libraries

Code in this folder runs in a web page: a browser tab, the window of the desktop app, or an editor's panel.

- The DOM is here. Node, Bun and Electron are not, in the desktop app either: there the page reaches the main process only through the typed client.
- This folder's `tsconfig.json` and `.oxlintrc.json` hold that line for every library in it. Never add types or lint settings to one library to get past them.
- Not every page is a browser tab. Where the hosts differ (giving the person a file, what counts as dark), the UI asks the `Host` it was given (`ui/src/lib/host.ts`) and never the browser itself. Links to the app's own screens are `#/…`, which the UI follows itself.
- `ui` is the shell every app is shown in: Svelte 5, the theme and the components. The app's screens are in `kaldero-ui`; they read and change data only through the typed client, `api`, which `getApp()` in `kaldero-ui/src/lib/app.ts` gives them.
- The components in `ui/src/lib/components/ui` are shadcn-svelte's, and lint skips them; add another with the shadcn-svelte CLI, run in `ui`, where `components.json` is.
- `adapters-web` is tested with Vitest in real browsers. `TEST_BROWSERS=chromium,webkit` narrows which.
