import { defineConfig } from 'vitest/config';

// These adapters use node:sqlite and the file system, so their tests run on Node, not Bun.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // The contracts write real files, one of them a whole sync for each step it can crash at. That
    // takes a second alone, and several when every other project's tests run beside it.
    testTimeout: 30_000,
  },
});
