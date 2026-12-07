// Renderer only, in a normal browser (`pnpm dev:web`): for UI work without Electron.
// There is no preload, so the app shows "Browser preview: no data worker".
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: resolve(import.meta.dirname, 'src/renderer'),
  plugins: [react()],
  server: { port: 5174, strictPort: true },
});
