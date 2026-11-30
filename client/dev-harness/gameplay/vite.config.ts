// Static build of the harness page (a dev server would full-reload whenever anybody edits src/).
//   npx vite build -c dev-harness/gameplay/vite.config.ts && npx vite preview -c dev-harness/gameplay/vite.config.ts
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const client = resolve(__dirname, '../..');
export default defineConfig({
  root: client,
  base: '/',
  build: { outDir: resolve(client, 'dev-harness/gameplay/.dist'), emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 1500, rollupOptions: { input: resolve(__dirname, 'index.html') } },
  // multiplayer check: PORT=8797 npm --prefix ../server run start  (the harness proxies /ws there)
  preview: { port: 5393, strictPort: true, host: '127.0.0.1', proxy: { '/ws': { target: 'ws://127.0.0.1:8797', ws: true, changeOrigin: true } } },
});
