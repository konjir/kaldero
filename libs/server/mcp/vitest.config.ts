import { defineConfig } from 'vitest/config';

// The MCP server reads and writes streams, so its tests run on Node, not Bun.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
