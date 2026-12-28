import { appInfo } from '@starter/starter-core/app-info';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { extension, OPEN_COMMAND } from './src/extension-info.ts';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const project = JSON.parse(read('./package.json')) as { version: string; license: string };

/**
 * dist is the extension as VS Code loads it, so it needs a manifest of its own. This project's
 * package.json can't be it: an extension's name has no scope, and its entries describe the
 * built files. The manifest is written from the app's name and ID, like every other place
 * that names the app.
 */
function manifest(): Plugin {
  const source = {
    name: extension.name,
    publisher: extension.publisher,
    displayName: appInfo.name,
    description: appInfo.description,
    version: project.version,
    license: project.license,
    engines: { vscode: extension.engine },
    main: './extension.cjs',
    // The data stays on the person's own machine, also when the window is connected to another one.
    extensionKind: ['ui'],
    contributes: { commands: [{ command: OPEN_COMMAND, title: 'Open', category: appInfo.name }] },
  };
  return {
    name: 'extension-manifest',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'package.json', source: `${JSON.stringify(source, null, 2)}\n` });
      this.emitFile({ type: 'asset', fileName: 'README.md', source: `# ${appInfo.name}\n\n${appInfo.description}\n\nRun **${appInfo.name}: Open** from the Command Palette.\n` });
      this.emitFile({ type: 'asset', fileName: 'LICENSE', source: read('../../../LICENSE') });
    },
  };
}

// The extension itself: one CommonJS file, which is what VS Code loads, with every package it
// uses built in. `vscode` is the one module VS Code supplies.
export default defineConfig({
  plugins: [manifest()],
  ssr: { noExternal: true },
  build: {
    ssr: 'src/extension/index.ts',
    outDir: 'dist',
    // The page is built first, into dist/webview.
    emptyOutDir: false,
    target: 'node24',
    rollupOptions: { external: ['vscode'], output: { format: 'cjs', entryFileNames: 'extension.cjs' } },
  },
});
