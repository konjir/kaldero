import { defineConfig } from '@playwright/test';

/** The built app, started for real. */
export default defineConfig({
  testDir: 'test',
  outputDir: 'node_modules/.cache/playwright',
  fullyParallel: true,
  forbidOnly: process.env['CI'] !== undefined,
  reporter: 'list',
});
