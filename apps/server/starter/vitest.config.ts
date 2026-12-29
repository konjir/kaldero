import { defineConfig } from 'vitest/config';

// The tests start the built server and call it over HTTP, so they run on Node.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
