import { defineConfig } from 'vitest/config';

// The tests start the built server as an agent would, so they run on Node.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
