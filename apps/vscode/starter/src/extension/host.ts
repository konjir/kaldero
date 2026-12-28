import { homedir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { SaveFile } from '../bridge.ts';

const isSaveFile = (asked: unknown): asked is SaveFile =>
  typeof asked === 'object' && asked !== null && typeof (asked as SaveFile).name === 'string' && (asked as SaveFile).bytes instanceof Uint8Array;

/**
 * Does for the page what a web view can't do itself. A page there can't give the person a
 * file, so the editor asks them where to keep it and writes it. Resolves with whether it did.
 */
export async function answerAsHost(asked: unknown): Promise<boolean> {
  if (!isSaveFile(asked)) throw new TypeError('The page asked its host for something it can’t do.');
  // The name alone, so that the page can't choose where the file goes.
  const name = asked.name.replaceAll(/[/\\]/g, '-');
  const target = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(join(homedir(), name)), saveLabel: 'Export' });
  if (target === undefined) return false;
  await vscode.workspace.fs.writeFile(target, asked.bytes);
  return true;
}
