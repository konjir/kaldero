import * as vscode from 'vscode';
import { PAGE_SOURCE } from '../extension-info.ts';

/**
 * The built page, made loadable in a webview. A webview's page has no address of its own that
 * its files are relative to, so each `./` in the page becomes the address VS Code serves the
 * folder from, and the page's Content Security Policy names that origin and no other.
 */
export async function pageFor(webview: vscode.Webview, files: vscode.Uri): Promise<string> {
  const page = new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(files, 'index.html')));
  return page.replaceAll(PAGE_SOURCE, webview.cspSource).replaceAll('="./', `="${webview.asWebviewUri(files).toString()}/`);
}
