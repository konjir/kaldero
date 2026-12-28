import { appInfo } from '@starter/starter-core/app-info';
import { uiPreset } from '@starter/ui/vite';
import { defineConfig } from 'vite';
import { PAGE_SOURCE } from './src/extension-info.ts';

const ui = uiPreset({ title: appInfo.name, source: PAGE_SOURCE });

// The page the extension shows in its webview: the same UI as the other shells, built to dist/webview.
export default defineConfig({
  root: 'src/webview',
  // Relative URLs, as on the web. The extension turns them into the webview's own when it loads the page.
  base: './',
  resolve: ui.resolve,
  plugins: ui.plugins,
  build: { outDir: '../../dist/webview', emptyOutDir: true },
});
