import { test as base, _electron as electron, expect, type ElectronApplication, type Page, type TestInfo } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const main = fileURLToPath(new URL('../out/main/index.js', import.meta.url));

/** This process's environment, without the variables that are named and not set. */
const environment = (): Record<string, string> => Object.fromEntries(Object.entries(process.env).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])));

export interface Running {
  readonly app: ElectronApplication;
  readonly page: Page;
}

/** The person's home, which belongs to the test. */
export const homeOf = (testInfo: TestInfo): string => testInfo.outputPath('home');

/**
 * `launch` starts the built app on a data folder that belongs to the test, and starts it on the
 * same folder each time it is called, so a test can close the app and open it again. A test
 * fails if the page logs an error, which is how a Content Security Policy violation shows up.
 */
export const test = base.extend<{ launch: () => Promise<Running>; errors: string[] }>({
  // oxlint-disable-next-line no-empty-pattern -- Playwright reads the fixtures a function needs from this pattern, and requires it
  errors: async ({}, use) => {
    const errors: string[] = [];
    await use(errors);
    expect(errors).toEqual([]);
  },
  launch: async ({ errors }, use, testInfo) => {
    const home = homeOf(testInfo);
    await mkdir(home, { recursive: true });
    const apps: ElectronApplication[] = [];
    await use(async () => {
      const app = await electron.launch({ args: [main, `--user-data-dir=${testInfo.outputPath('user-data')}`], env: { ...environment(), HOME: home, SHLVL: '1', PATH: `${join(home, 'bin')}:${process.env['PATH'] ?? ''}` } });
      apps.push(app);
      const page = await app.firstWindow();
      page.on('pageerror', (error) => errors.push(`uncaught: ${error.message}`));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(`console: ${message.text()}`);
      });
      return { app, page };
    });
    // A test may have closed its app already.
    await Promise.all(apps.map((app) => app.close().catch(() => undefined)));
  },
});

export { expect };

/** Opens the settings screen and returns the space and device the app reports. */
export async function storageIds(page: Page): Promise<{ space: string; device: string }> {
  await page.getByRole('link', { name: 'Settings' }).click();
  const space = page.getByTestId('space-id');
  await expect(space).toHaveText(/.+/);
  return { space: await space.innerText(), device: await page.getByTestId('device-id').innerText() };
}
