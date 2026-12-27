import { app, net, protocol, session } from 'electron';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

// The page is loaded from the app's own files through a scheme of its own, never from a
// remote URL and never from file://, so it can read nothing outside its folder.
const SCHEME = 'app';
const HOST = 'bundle';

/** Set by electron-vite's dev command: its local server, which reloads the page as the source changes. */
const devUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];

/** Where the window loads the UI from. */
export const appUrl = devUrl ?? `${SCHEME}://${HOST}/index.html`;

/** True for a URL of the app's own UI. Calls from any other page are refused, and so is navigation to one. */
export function isAppUrl(url: string): boolean {
  try {
    return new URL(url).origin === new URL(appUrl).origin;
  } catch {
    return false;
  }
}

/** Must run before the app is ready. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
}

/** Serves the built UI from `folder`, and nothing from outside it. */
export function serveApp(folder: string): void {
  protocol.handle(SCHEME, (request) => {
    const url = new URL(request.url);
    const file = join(folder, decodeURIComponent(url.pathname));
    if (url.host !== HOST || !file.startsWith(folder + sep)) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(file).toString()).catch(() => new Response(null, { status: 404 }));
  });
}

/** Keeps every window on the app's own page, with no new windows, no embedded pages and no device permissions. */
export function lockDown(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-navigate', (event, url) => {
      if (!isAppUrl(url)) event.preventDefault();
    });
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });
  app.on('ready', () => {
    // Camera, microphone, location, notifications and the rest: an app that needs one allows it here, by name.
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, decide) => decide(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
  });
}
