import { defineConfig } from 'vite';

// The server as one file that Node runs, with every package it uses built in.
export default defineConfig({
  ssr: { noExternal: true },
  build: {
    ssr: 'src/main.ts',
    outDir: 'dist',
    target: 'node24',
    rollupOptions: { output: { format: 'es', entryFileNames: 'server.mjs' } },
  },
});
