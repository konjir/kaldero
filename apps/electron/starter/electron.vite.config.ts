import { appInfo } from '@starter/starter-core/app-info';
import { uiPreset } from '@starter/ui/vite';
import { defineConfig } from 'electron-vite';

const ui = uiPreset({ title: appInfo.name });

// electron-vite finds the three entry points where it expects them: src/main/index.ts,
// src/preload/index.ts and src/renderer/index.html.
export default defineConfig({
  // The workspace's packages are TypeScript source, so they are built into the app rather
  // than loaded from node_modules. The packaged app then carries no node_modules at all.
  main: { build: { externalizeDeps: false } },
  // A sandboxed preload must be one CommonJS file.
  preload: { build: { externalizeDeps: false, rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  // Relative URLs, as on the web.
  renderer: { base: './', resolve: ui.resolve, plugins: ui.plugins },
});
