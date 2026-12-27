import { errorFacts, logEvent, PortError } from '@starter/core';
import { createHandler, failed, type Reply } from '@starter/starter-client-api';
import { appInfo } from '@starter/starter-core/app-info';
import { app, BrowserWindow, ipcMain } from 'electron';
import { join } from 'node:path';
import { API_CHANNEL } from '../bridge.ts';
import { startApi } from './compose.ts';
import { appUrl, isAppUrl, lockDown, registerAppScheme, serveApp } from './security.ts';

const here = import.meta.dirname;

app.setName(appInfo.name);
// The data folder is named by the app's ID, which never changes, and not by its name, which may.
// A development build keeps its data apart from the installed app's.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', join(app.getPath('appData'), app.isPackaged ? appInfo.id : `${appInfo.id}-dev`));

// Every page runs sandboxed, whatever a window's own settings say.
app.enableSandbox();
registerAppScheme();
lockDown();

function openWindow(): void {
  const window = new BrowserWindow({
    title: appInfo.name,
    width: 1100,
    height: 760,
    minWidth: 320,
    minHeight: 400,
    show: false,
    webPreferences: { preload: join(here, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window.once('ready-to-show', () => window.show());
  void window.loadURL(appUrl);
}

/** Opens the storage, and answers the page's calls from then on. */
function serveApi(): void {
  const started = startApi(join(app.getPath('userData'), 'data'));
  started.catch((error: unknown) => logEvent('storage.failed', errorFacts(error)));
  const handle = started.then(({ api }) => createHandler(api));
  const refused = failed(new PortError('invalid', 'Only the app’s own page may call the API.'));

  // What arrives here is untrusted. The handler runs known methods only, and only with arguments that match their schemas.
  ipcMain.handle(API_CHANNEL, (event, method: unknown, args: unknown): Promise<Reply> | Reply => {
    const frame = event.senderFrame;
    if (frame === null || frame !== event.sender.mainFrame || !isAppUrl(frame.url)) return refused;
    return handle.then((run) => run(method, args), failed);
  });

  app.on('will-quit', () => void started.then(({ close }) => close()).catch(() => undefined));
}

// Two running copies would open the same databases. The second one hands over to the first.
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window === undefined) openWindow();
    else {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
  app.on('window-all-closed', () => {
    // On a Mac an app stays in the Dock when its last window is closed.
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
  void app.whenReady().then(() => {
    serveApp(join(here, '../renderer'));
    serveApi();
    openWindow();
  });
} else app.quit();
