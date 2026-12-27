import { defineConfig } from 'vitest/config';

// These adapters use node:sqlite and the file system, so their tests run on Node, not Bun.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
