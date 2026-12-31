import { defineConfig } from 'vitest/config';

// The tests run the built command as a person would, so they run on Node.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
