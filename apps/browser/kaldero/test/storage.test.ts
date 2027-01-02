import { appInfo } from '@konjir/kaldero-core/app-info';
import { readFile } from 'node:fs/promises';
import { expect, storageIds, test } from './fixtures.ts';

test('creates a space on first use and keeps it when the page is loaded again', async ({ page }) => {
  await page.goto('./');
  const first = await storageIds(page);
  expect(first.space).not.toBe(first.device);
  await expect(page.getByText('Used')).toBeVisible();

  await page.reload();
  await expect(page.getByTestId('space-id')).toHaveText(first.space);
  await expect(page.getByTestId('device-id')).toHaveText(first.device);
});

test('exports everything to a file, and imports it again', async ({ page }) => {
  await page.goto('./');
  const { space } = await storageIds(page);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export' }).click();
  const file = await (await download).path();
  await expect(page.getByRole('status')).toHaveText('Exported everything to one file.');
  expect((await download).suggestedFilename()).toMatch(/^[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.export$/);
  const bytes = await readFile(file);
  expect(bytes.subarray(0, 20).toString()).toBe('local-first-export 1');
  expect(bytes.includes(`${space}/space.json`)).toBe(true);

  await page.getByLabel('File to import').setInputFiles(file);
  await expect(page.getByRole('status')).toHaveText('Everything in that file was already here.');
  await expect(page.getByTestId('space-id')).toHaveText(space);
});

test('says so when a file is not an export, and keeps working', async ({ page, errors }) => {
  await page.goto('./');
  const { space } = await storageIds(page);
  await page.getByLabel('File to import').setInputFiles({ name: 'holiday.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not an export') });

  const problem = page.getByRole('alert');
  await expect(problem).toContainText('This is not an export file, or it is damaged.');
  await problem.getByRole('button', { name: 'Dismiss' }).click();
  await expect(problem).toHaveCount(0);
  await expect(page.getByTestId('space-id')).toHaveText(space);
  // The failure is logged by its kind and code only.
  expect(errors).toEqual([]);
});

test('a second tab shares the first tab’s data, and takes over when the first is closed', async ({ context, page }) => {
  await page.goto('./');
  const first = await storageIds(page);

  const second = await context.newPage();
  await second.goto('./');
  expect(await storageIds(second)).toEqual(first);

  // The first tab held the storage. Closing it hands the storage to the second.
  await page.close();
  await second.getByRole('link', { name: 'Sessions' }).click();
  await expect(async () => expect(await storageIds(second)).toEqual(first)).toPass();

  const third = await context.newPage();
  await third.goto('./');
  expect(await storageIds(third)).toEqual(first);
});

test('starts and works with no network, once it has been loaded', async ({ context, page }) => {
  await page.goto('./');
  const first = await storageIds(page);
  // The service worker has fetched every file by the time it is ready.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).length)).toBeGreaterThan(0);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(page.getByTestId('space-id')).toHaveText(first.space);
  await page.getByRole('link', { name: 'Sessions' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sessions' })).toBeVisible();
});

test('can be installed: it has a manifest with a name and icons, and a service worker', async ({ page }) => {
  await page.goto('./');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  const manifest = await page.evaluate(async (url) => (await fetch(url ?? '')).json() as Promise<{ name: string; display: string; icons: { src: string; sizes: string }[] }>, href);
  expect(manifest.name).toBe(appInfo.name);
  expect(manifest.display).toBe('standalone');
  expect(manifest.icons.map((icon) => icon.sizes)).toEqual(['192x192', '512x512', '512x512']);
  for (const icon of manifest.icons) expect(await page.evaluate(async (src) => (await fetch(src)).ok, icon.src)).toBe(true);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.ready).active !== null)).toBe(true);
});
