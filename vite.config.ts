import { defineConfig } from 'vite';

// GitHub Pages serves the app under /Engine_lab/. Locally we use '/'.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? (process.env.BASE_PATH ?? '/Engine_lab/') : '/',
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 900 },
  worker: { format: 'es' },
}));
