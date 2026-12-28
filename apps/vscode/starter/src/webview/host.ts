import type { Host } from '@starter/ui';
import type { SaveFile } from '../bridge.ts';

/**
 * A web view in VS Code, as the UI's host. It differs from a browser tab in two things. A page
 * there can't give the person a file, so it asks the editor to. And what is dark is the
 * editor's theme, which VS Code writes on the page's body, and not the system's setting.
 */
export function editorHost(askHost: (asked: SaveFile) => Promise<unknown>): Host {
  return {
    saveFile: async (name, bytes) => (await askHost({ name, bytes })) === true,
    prefersDark() {
      const kind = document.body.dataset['vscodeThemeKind'];
      return kind === 'vscode-dark' || kind === 'vscode-high-contrast';
    },
    followDark(changed) {
      const observer = new MutationObserver(changed);
      observer.observe(document.body, { attributeFilter: ['data-vscode-theme-kind'] });
      return () => observer.disconnect();
    },
  };
}
