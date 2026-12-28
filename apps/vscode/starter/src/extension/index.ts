import { appDataFolder, socketSharing } from '@starter/adapters-node';
import { errorFacts, logEvent } from '@starter/core';
import { createHandler, failed, share, type ClientApi, type Reply, type Started } from '@starter/starter-client-api';
import { appInfo } from '@starter/starter-core/app-info';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { isAsked, pack, unpack, type Answered, type Asked } from '../bridge.ts';
import { DATA_VARIABLE, OPEN_COMMAND, VIEW_TYPE } from '../extension-info.ts';
import { startApi } from './compose.ts';
import { answerAsHost } from './host.ts';
import { pageFor } from './page.ts';

/** The app's panel in this window, while it is open or opening. */
let panel: Promise<vscode.WebviewPanel> | undefined;
/** Ends when the data of a closed panel has been closed. */
let closing: Promise<void> = Promise.resolve();

/**
 * The app's API for this window. The data is shared with every other copy of the app on this
 * machine, whatever shell each is, and each window of VS Code is one: whichever started first
 * holds the data and serves the rest.
 */
function startShared(context: vscode.ExtensionContext): Started<ClientApi> {
  // The folder every shell of the app uses. An extension that is being developed keeps its data apart from the installed one's.
  const folder = process.env[DATA_VARIABLE] ?? join(appDataFolder(context.extensionMode === vscode.ExtensionMode.Production ? appInfo.id : `${appInfo.id}-dev`), 'data');
  const start = (): ReturnType<typeof startApi> =>
    startApi(folder).catch((error: unknown) => {
      logEvent('storage.failed', errorFacts(error));
      throw error;
    });
  return share(start, socketSharing(folder));
}

/** Shows the app in a panel, and answers what its page asks until the panel is closed. */
async function open(context: vscode.ExtensionContext): Promise<vscode.WebviewPanel> {
  await closing;
  const { api, close } = startShared(context);
  const handle = createHandler(api);

  const files = vscode.Uri.joinPath(context.extensionUri, 'webview');
  // Hidden behind another tab, the page stays as it was left. Without this VS Code would unload it there, and start it again at its first screen.
  const shown = vscode.window.createWebviewPanel(VIEW_TYPE, appInfo.name, vscode.ViewColumn.Active, { enableScripts: true, localResourceRoots: [files], retainContextWhenHidden: true });

  // What arrives here is untrusted. The handler runs known methods only, and only with arguments that match their schemas.
  const answer = async (asked: Asked): Promise<Reply> => {
    const value = unpack(asked);
    if (asked.to === 'host') return { ok: true, value: await answerAsHost(value) };
    const { method, args } = (typeof value === 'object' && value !== null ? value : {}) as { method?: unknown; args?: unknown };
    return handle(method, args);
  };
  shown.webview.onDidReceiveMessage((message: unknown) => {
    if (!isAsked(message)) return;
    void answer(message)
      .catch(failed)
      .then((reply) => shown.webview.postMessage({ id: message.id, ...pack(reply) } satisfies Answered));
  });
  shown.onDidDispose(() => {
    panel = undefined;
    closing = close().catch((error: unknown) => logEvent('storage.failed', errorFacts(error)));
  });
  try {
    shown.webview.html = await pageFor(shown.webview, files);
  } catch (error) {
    // Nothing to show: closing the panel lets go of the data, and the next try starts again.
    shown.dispose();
    throw error;
  }
  return shown;
}

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(OPEN_COMMAND, async () => {
      const opening = (panel ??= open(context));
      try {
        (await opening).reveal();
      } catch (error) {
        if (panel === opening) panel = undefined;
        throw error;
      }
    }),
  );
}

/** VS Code waits for this when the window closes, so that the next copy to hold the data finds it whole. */
export async function deactivate(): Promise<void> {
  await panel?.then(
    (shown) => shown.dispose(),
    () => undefined,
  );
  await closing;
}
