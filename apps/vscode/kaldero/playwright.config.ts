import { defineConfig } from '@playwright/test';

/** The built extension, in a VS Code that is started for real. */
export default defineConfig({
  testDir: 'test',
  outputDir: 'node_modules/.cache/playwright',
  globalSetup: './test/editor.ts',
  fullyParallel: true,
  forbidOnly: process.env['CI'] !== undefined,
  // A whole editor starts for each test.
  timeout: 90_000,
  reporter: 'list',
});
