import { defineConfig } from 'vitest/config';

// The game server (server/) listens on 8787 and serves the WebSocket at /ws.
// In dev and preview we proxy /ws so the client can always use same-origin.
const wsProxy = { '/ws': { target: 'ws://localhost:8787', ws: true, changeOrigin: true } };

export default defineConfig({
  base: './',
  server: { port: 5173, proxy: wsProxy, fs: { allow: ['..'] } },
  preview: { port: 4173, proxy: wsProxy },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200, sourcemap: false },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
