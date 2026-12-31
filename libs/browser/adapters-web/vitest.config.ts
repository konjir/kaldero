import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// These adapters need a real browser: OPFS and WebAssembly SQLite in a worker.
// TEST_BROWSERS narrows the run, for a machine where one of the browsers can't start.
const browsers = (process.env['TEST_BROWSERS'] ?? 'chromium,firefox,webkit').split(',') as ('chromium' | 'firefox' | 'webkit')[];

// Firefox asks the person before it agrees to keep an origin's data, and nobody is there to
// answer. These settings of Firefox's own answer yes for them.
const firefoxUserPrefs = { 'dom.storageManager.prompt.testing': true, 'dom.storageManager.prompt.testing.allow': true };

export default defineConfig({
  // SQLite's package loads its .wasm file by URL, which Vite's dependency pre-bundling would break.
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  test: {
    include: ['test/**/*.test.ts'],
    // WebKit offers OPFS only in a persistent profile, like Safari outside private browsing,
    // and Vitest uses a persistent profile only when test files run one at a time.
    fileParallelism: false,
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      instances: browsers.map((browser) => ({
        browser,
        provider: playwright({ persistentContext: `./node_modules/.cache/browser-profiles/${browser}`, launchOptions: browser === 'firefox' ? { firefoxUserPrefs } : {} }),
      })),
    },
  },
});
