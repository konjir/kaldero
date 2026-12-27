import { defineConfig } from 'vitest/config';

// The plugin runs on Node, as Nx does, and TypeScript's API needs Node. So its tests run on Node, not Bun.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
