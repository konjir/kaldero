import { test as base, chromium, expect, firefox, webkit, type BrowserContext, type Page } from '@playwright/test';
import { serve } from './static-server.ts';

const launchers = { chromium, firefox, webkit };
const FIRST_PORT = 41_731;

/** Empties everything the app keeps for this origin. Runs in a page of the origin that isn't the app. */
async function clearStorage(): Promise<void> {
  for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister();
  for (const name of await caches.keys()) await caches.delete(name);
  const root = await navigator.storage.getDirectory();
  for await (const name of root.keys()) await root.removeEntry(name, { recursive: true });
  localStorage.clear();
}

/**
 * Every test starts with an app that has never been opened.
 *
 * A browser profile of the test's own is not enough for that: on a Mac, Playwright's WebKit
 * keeps what an origin stores in one shared folder, whichever profile is in use. So each
 * parallel worker serves the app on a port of its own, which makes it an origin of its own,
 * and each test first empties that origin's storage. The profile is still kept on disk for
 * the length of the test, because WebKit offers OPFS only then, as Safari offers none in
 * private windows.
 *
 * A test also fails if the page logs an error, which is how a Content Security Policy
 * violation shows up.
 */
export const test = base.extend<{ context: BrowserContext; page: Page; errors: string[] }, { origin: string }>({
  origin: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright reads the fixtures a function needs from this pattern, and requires it
    async ({}, use, workerInfo) => {
      const port = FIRST_PORT + workerInfo.parallelIndex;
      const server = await serve(port);
      await use(`http://localhost:${port}/`);
      await new Promise((closed) => {
        server.close(closed);
        server.closeAllConnections();
      });
    },
    { scope: 'worker' },
  ],
  baseURL: async ({ origin }, use) => {
    await use(origin);
  },
  // oxlint-disable-next-line no-empty-pattern -- as above
  errors: async ({}, use) => {
    const errors: string[] = [];
    await use(errors);
    expect(errors).toEqual([]);
  },
  context: async ({ browserName, origin, errors }, use, testInfo) => {
    const context = await launchers[browserName].launchPersistentContext(testInfo.outputPath('profile'), { baseURL: origin, acceptDownloads: true });
    // The icon is a document of this origin that runs none of the app.
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto('./favicon.svg');
    await page.evaluate(clearStorage);
    await page.goto('about:blank');
    context.on('weberror', (error) => errors.push(`uncaught: ${error.error().message}`));
    context.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`);
    });
    await use(context);
    await context.close();
  },
  page: async ({ context }, use) => {
    await use(context.pages()[0] ?? (await context.newPage()));
  },
});

export { expect };

/** Opens the settings screen and returns the space and device this tab reports. */
export async function storageIds(page: Page): Promise<{ space: string; device: string }> {
  await page.getByRole('link', { name: 'Settings' }).click();
  const space = page.getByTestId('space-id');
  await expect(space).toHaveText(/.+/);
  return { space: await space.innerText(), device: await page.getByTestId('device-id').innerText() };
}
