import { socketSharing } from '@starter/adapters-node';
import { share, type Reply } from '@starter/starter-client-api';
import { appInfo } from '@starter/starter-core/app-info';
import { join } from 'node:path';
import { startApi } from '../src/main/compose.ts';
import { expect, storageIds, test } from './fixtures.ts';

test('shows the same UI as the web app, and keeps its data when it is closed and opened again', async ({ launch }) => {
  const first = await launch();
  await expect(first.page).toHaveTitle(`Home · ${appInfo.name}`);
  await expect(first.page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  const ids = await storageIds(first.page);
  // On a desktop the data is in the app's own folder, which nothing clears.
  await expect(first.page.getByTestId('persistent')).toHaveText('Yes');
  await first.app.close();

  const second = await launch();
  expect(await storageIds(second.page)).toEqual(ids);
});

test('gives the page the bridge and nothing of Node or Electron', async ({ launch }) => {
  const { app, page } = await launch();
  const seen = await page.evaluate(() => ({
    bridge: Object.keys(window.bridge),
    require: typeof (globalThis as { require?: unknown }).require,
    process: typeof (globalThis as { process?: unknown }).process,
    electron: typeof (globalThis as { electron?: unknown }).electron,
  }));
  expect(seen).toEqual({ bridge: ['call'], require: 'undefined', process: 'undefined', electron: 'undefined' });

  // That the bridge exists shows context isolation: Electron refuses to expose one without it. The
  // settings themselves are read through a method Electron has but doesn't document.
  const preferences = await app.evaluate(({ BrowserWindow }) => (BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): object }).getLastWebPreferences());
  expect(preferences).toMatchObject({ contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true });
  expect(page.url()).toBe('app://bundle/index.html');
});

test('checks every call in the main process', async ({ launch }) => {
  const { page } = await launch();
  const call = (method: string, args: unknown): Promise<Reply> => page.evaluate(([m, a]) => window.bridge.call(m as never, a as never), [method, args] as const);

  expect(await call('storage.status', [])).toMatchObject({ ok: true });
  expect(await call('no.such', [])).toMatchObject({ ok: false, error: { code: 'unknown-method' } });
  expect(await call('constructor.name', [])).toMatchObject({ ok: false, error: { code: 'unknown-method' } });
  expect(await call('storage.importData', ['not bytes'])).toMatchObject({ ok: false, error: { code: 'invalid-arguments' } });
  expect(await call('storage.status', ['one too many'])).toMatchObject({ ok: false, error: { code: 'invalid-arguments' } });
  expect(await call('storage.status', 'not a list')).toMatchObject({ ok: false, error: { code: 'invalid-arguments' } });
});

test('carries bytes both ways, and a failure with its code', async ({ launch }) => {
  const { page } = await launch();
  const result = await page.evaluate(async () => {
    const exported = await window.bridge.call('storage.exportData', []);
    if (!exported.ok || !(exported.value instanceof Uint8Array)) return { exported: false };
    const again = await window.bridge.call('storage.importData', [exported.value]);
    const damaged = await window.bridge.call('storage.importData', [new Uint8Array([1, 2, 3])]);
    return { exported: true, header: new TextDecoder().decode(exported.value.subarray(0, 20)), again, damaged };
  });
  expect(result).toMatchObject({
    exported: true,
    header: 'local-first-export 1',
    again: { ok: true, value: { changes: 0, switchedSpace: false } },
    damaged: { ok: false, error: { code: 'unsupported-format' } },
  });
});

test('stays on its own page: nothing from outside, no new windows, no navigation away', async ({ launch, errors }) => {
  const { app, page } = await launch();
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();

  // The scheme serves the app's own folder, and nothing above it or beside it.
  const statusOf = (url: string): Promise<number> => page.evaluate(async (target) => (await fetch(target)).status, url);
  expect(await statusOf('app://bundle/index.html')).toBe(200);
  expect(await statusOf('app://bundle/..%2Fmain/index.js')).toBe(404);
  expect(await statusOf('app://bundle/no-such-file.js')).toBe(404);

  // The Content Security Policy refuses a script from elsewhere, and says so in the console.
  const blocked = await page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        addEventListener('securitypolicyviolation', () => resolve(true), { once: true });
        const script = document.createElement('script');
        script.src = 'https://example.com/not-ours.js';
        script.addEventListener('load', () => resolve(false));
        document.head.append(script);
      }),
  );
  expect(blocked).toBe(true);
  expect(errors.splice(0).every((error) => error.includes('Content Security Policy') || error.includes('404'))).toBe(true);

  expect(await page.evaluate(() => window.open('https://example.com/'))).toBeNull();
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);

  // Going elsewhere is refused. This comes last because Playwright goes on waiting for the
  // navigation it saw begin, so the page is asked directly from here on.
  await page.evaluate(() => {
    location.href = 'https://example.com/';
  });
  await page.waitForTimeout(500);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getURL())).toBe('app://bundle/index.html');
  expect(await page.evaluate(() => document.querySelector('h1')?.textContent?.trim())).toBe('Home');
});

test('a second copy of the app hands over to the first', async ({ launch }) => {
  const first = await launch();
  await expect(first.page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  // The second copy finds the first one running, and quits.
  const second = await launch().then(
    () => 'ran',
    () => 'quit',
  );
  expect(second).toBe('quit');
  await expect(first.page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
});

test('shares its data with another process on the machine, which takes over when the app quits', async ({ launch }, testInfo) => {
  const { app, page } = await launch();
  const ids = await storageIds(page);

  // This test's own process stands in for another shell of the app, such as a command line.
  const folder = join(testInfo.outputPath('user-data'), 'data');
  let started = 0;
  const other = share(() => {
    started += 1;
    return startApi(folder);
  }, socketSharing(folder));
  try {
    const status = await other.api.storage.status();
    expect([status.spaceId, status.deviceId]).toEqual([ids.space, ids.device]);
    // The app holds the data, so this process opened nothing: the app answered.
    expect(started).toBe(0);

    await app.close();
    await expect(async () => expect((await other.api.storage.status()).deviceId).toBe(ids.device)).toPass();
    expect(started).toBe(1);
  } finally {
    await other.close();
  }
});
