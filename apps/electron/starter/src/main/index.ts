import { appDataFolder, socketSharing } from '@konjir/adapters-node';
import { answer, failed, share, type RpcResponse, type Serve } from '@konjir/client-api';
import { deviceOwner, errorFacts, logEvent, PortError } from '@konjir/core';
import { appInfo } from '@konjir/starter-core/app-info';
import { app, BrowserWindow, ipcMain } from 'electron';
import { join } from 'node:path';
import { API_CHANNEL } from '../bridge.ts';
import { startApp } from './compose.ts';
import { appUrl, isAppUrl, lockDown, registerAppScheme, serveApp } from './security.ts';

const here = import.meta.dirname;

app.setName(appInfo.name);
// The data folder is named by the app's ID, which never changes, and not by its name, which may.
// It is the folder every shell of the app on this machine uses, so that they share one set of
// data. A development build keeps its data apart from the installed app's.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', appDataFolder(app.isPackaged ? appInfo.id : `${appInfo.id}-dev`));

// Every page runs sandboxed, whatever a window's own settings say.
app.enableSandbox();
registerAppScheme();
lockDown();

/** The answer to a call from anything but the app's own page. */
const refuse: Serve = () => Promise.resolve(failed(new PortError('invalid', 'Only the app’s own page may call the API.')));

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

/**
 * Answers the page's calls from now on. The data is shared with every other copy of the app on
 * this machine, whatever shell each is: whichever started first holds it and serves the rest.
 */
function serveApi(): void {
  const folder = join(app.getPath('userData'), 'data');
  const start = (): ReturnType<typeof startApp> =>
    startApp(folder).catch((error: unknown) => {
      logEvent('storage.failed', errorFacts(error));
      throw error;
    });
  const { handle, close } = share(start, socketSharing(folder));
  // The page is the app's own, shown to the person whose device this is.
  const serve: Serve = (method, input) => handle(method, input, deviceOwner);

  // What arrives here is untrusted: a JSON-RPC request, from some frame. The handler runs known
  // methods only, and only with input that matches their schemas.
  ipcMain.handle(API_CHANNEL, (event, message: unknown): Promise<RpcResponse | undefined> => {
    const frame = event.senderFrame;
    const own = frame !== null && frame === event.sender.mainFrame && isAppUrl(frame.url);
    return answer(message, own ? serve : refuse);
  });

  // The app quits once the data is closed, so that the next copy to hold it finds it whole.
  let closed = false;
  app.on('will-quit', (event) => {
    if (closed) return;
    event.preventDefault();
    void close()
      .catch((error: unknown) => logEvent('storage.failed', errorFacts(error)))
      .finally(() => {
        closed = true;
        app.quit();
      });
  });
}

// One window is enough: a second launch shows the window of the first.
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
