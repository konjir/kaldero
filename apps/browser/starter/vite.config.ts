import { appInfo } from '@starter/starter-core/app-info';
import { uiPreset } from '@starter/ui/vite';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const ui = uiPreset({ title: appInfo.name });

export default defineConfig({
  // Relative URLs throughout, so the built files work from any folder of any static host.
  base: './',
  resolve: ui.resolve,
  plugins: [
    ...ui.plugins,
    VitePWA({
      // A new version waits until every tab of the old one is closed. Two tabs then never run
      // different versions against one database, and nobody is reloaded in the middle of typing.
      registerType: 'prompt',
      // A separate file, because the Content Security Policy allows no inline script.
      injectRegister: 'script',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: appInfo.name,
        short_name: appInfo.name,
        description: appInfo.description,
        start_url: '.',
        scope: '.',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#171717',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Everything the app needs is fetched once and kept, so that it starts with no network.
        globPatterns: ['**/*.{js,css,html,wasm,svg,png,woff2,webmanifest}'],
        // SQLite's WebAssembly file is larger than the default limit.
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
      },
    }),
  ],
  // The storage worker imports modules, so it is built as one.
  worker: { format: 'es' },
  // SQLite's package loads its .wasm file by URL, which the dev server's pre-bundling would break.
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
});
