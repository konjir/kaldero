# Browser libraries

Code in this folder runs in a web page: a browser tab, or the window of the desktop app.

- The DOM is here. Node, Bun and Electron are not, in the desktop app either: there the page reaches the main process only through `client-api`.
- This folder's `tsconfig.json` and `.oxlintrc.json` hold that line for every library in it. Never add types or lint settings to one library to get past them.
- `ui` is the shell every app is shown in: Svelte 5, the theme and the components. The app's screens are in `starter-ui`; they read and change data only through the app's client API, which `getApp()` in `starter-ui/src/lib/app.ts` gives them.
- The components in `ui/src/lib/components/ui` are shadcn-svelte's, and lint skips them; add another with the shadcn-svelte CLI, run in `ui`, where `components.json` is.
- `adapters-web` is tested with Vitest in real browsers. `TEST_BROWSERS=chromium,webkit` narrows which.
