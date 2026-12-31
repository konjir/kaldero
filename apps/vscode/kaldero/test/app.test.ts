import { socketSharing } from '@konjir/adapters-node';
import { createClient, share } from '@konjir/client-api';
import { deviceOwner } from '@konjir/core';
import type { Api } from '@konjir/kaldero-core';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startApp } from '../src/extension/compose.ts';
import { expect, openApp, storageIds, test } from './fixtures.ts';

test('shows the same UI as the web app, in a panel, and keeps its data when the editor is closed and opened again', async ({ editor }) => {
  const first = await editor.launch();
  // The links work, though a web view goes nowhere when one is clicked.
  const ids = await storageIds(first.ui);
  await expect(first.ui.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  // The data is in the app's own folder, which nothing clears.
  await expect(first.ui.getByTestId('persistent')).toHaveText('Yes');
  await first.app.close();

  const second = await editor.launch();
  expect(await storageIds(second.ui)).toEqual(ids);
});

test('carries bytes both ways: exports to a file the person chooses, and imports it again', async ({ editor }) => {
  const { window, ui } = await editor.launch();
  await storageIds(ui);
  const file = join(editor.data, '..', 'kept.export');

  // A web view can't download, so the editor asks where to keep the file.
  await ui.getByRole('button', { name: 'Export' }).click();
  const dialog = window.locator('.quick-input-widget');
  const path = dialog.getByRole('textbox');
  // The editor proposes the name the app gave, in the person's own folder.
  await expect(path).toHaveValue(/-\d{4}-\d{2}-\d{2}\.export$/);
  await path.fill(file);
  await expect(path).toHaveValue(file);
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(ui.getByRole('status')).toHaveText('Exported everything to one file.');
  expect((await readFile(file)).subarray(0, 20).toString()).toBe('local-first-export 1');

  await ui.getByLabel('File to import').setInputFiles(file);
  await expect(ui.getByRole('status')).toHaveText('Everything in that file was already here.');

  // Leaving the dialog keeps nothing, and the app doesn't say that it did.
  await ui.getByRole('button', { name: 'Export' }).click();
  await expect(path).toHaveValue(/\.export$/);
  await window.keyboard.press('Escape');
  await expect(ui.getByRole('status')).toHaveText('');
});

test('takes nothing from outside its own files', async ({ editor }) => {
  const { ui } = await editor.launch();
  // The Content Security Policy refuses a script from elsewhere, and says so in the console.
  const blocked = await ui.locator('body').evaluate(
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
  const said = editor.errors.splice(0);
  expect(said.length > 0 && said.every((error) => error.includes('Content Security Policy'))).toBe(true);
});

test('follows the editor’s theme, and not the system’s', async ({ editor }) => {
  const { ui } = await editor.launch();
  const root = ui.locator('html');
  await expect(root).toHaveClass(/\bdark\b/);
  await editor.settings({ 'workbench.colorTheme': 'Default Light Modern' });
  await expect(root).toHaveClass(/\blight\b/);
});

test('every window of the editor shows the same data', async ({ editor }) => {
  const first = await editor.launch();
  const ids = await storageIds(first.ui);

  // Each window runs the extension in a process of its own. The first holds the data and serves the second.
  const opened = first.app.waitForEvent('window');
  await first.window.keyboard.press('F1');
  await first.window.locator('.quick-input-widget input').fill('>New Window');
  // The option's name ends with its keys, which differ from one system to the next.
  await first.window.locator('.quick-input-widget').getByRole('option', { name: /^New Window(,|$)/ }).click();
  const second = await opened;
  expect(await storageIds(await openApp(second))).toEqual(ids);
});

test('shares its data with another process on the machine, which takes over when the editor closes', async ({ editor }) => {
  const { app, ui } = await editor.launch();
  const ids = await storageIds(ui);

  // This test's own process stands in for another shell of the app, such as the desktop app.
  let started = 0;
  const other = share(() => {
    started += 1;
    return startApp(editor.data);
  }, socketSharing(editor.data));
  const api = createClient<Api>((method, input) => other.handle(method, input, deviceOwner));
  try {
    const status = await api.storage.status();
    expect([status.spaceId, status.deviceId]).toEqual([ids.space, ids.device]);
    // The editor holds the data, so this process opened nothing: the extension answered.
    expect(started).toBe(0);

    await app.close();
    await expect(async () => expect((await api.storage.status()).deviceId).toBe(ids.device)).toPass();
    expect(started).toBe(1);
  } finally {
    await other.close();
  }
});
