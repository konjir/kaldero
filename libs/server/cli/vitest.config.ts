import { defineConfig } from 'vitest/config';

// The command line reads and writes files, so its tests run on Node, not Bun.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
