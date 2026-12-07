import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

// Drizzle's better-sqlite3 driver imports `better-sqlite3`; MyNote uses the encrypting fork, a
// drop-in replacement (ARCHITECTURE.md §5.1). Only the fork is a runtime dependency, so it stays
// external while everything else (workspace packages, drizzle-orm, zod) is bundled.
const nodeAlias = { 'better-sqlite3': 'better-sqlite3-multiple-ciphers' };

export default defineConfig({
  main: {
    resolve: { alias: nodeAlias },
    build: {
      rollupOptions: {
        input: {
          index: resolve(import.meta.dirname, 'src/main/index.ts'),
          worker: resolve(import.meta.dirname, 'src/worker/index.ts'),
        },
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        // Sandboxed preloads must be a single CommonJS file.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    plugins: [react()],
  },
});
