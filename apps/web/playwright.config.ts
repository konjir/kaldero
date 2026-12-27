import { defineConfig } from '@playwright/test';

// TEST_BROWSERS narrows the run, for a machine where one of the browsers can't start.
const browsers = (process.env['TEST_BROWSERS'] ?? 'chromium,firefox,webkit').split(',') as ('chromium' | 'firefox' | 'webkit')[];

/** The built app, from a plain static server, in each browser. The server is started by test/fixtures.ts. */
export default defineConfig({
  testDir: 'test',
  outputDir: 'node_modules/.cache/playwright',
  fullyParallel: true,
  forbidOnly: process.env['CI'] !== undefined,
  reporter: 'list',
  projects: browsers.map((browserName) => ({ name: browserName, use: { browserName } })),
});
