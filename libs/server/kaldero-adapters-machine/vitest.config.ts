import { defineConfig } from 'vitest/config';

// These adapters read files and start programs, so their tests run on Node, not Bun.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
  },
});
