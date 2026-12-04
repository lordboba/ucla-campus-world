import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// The game server (server/) listens on 8787 and serves the WebSocket at /ws.
// In dev and preview we proxy /ws so the client can always use same-origin.
const wsProxy = { '/ws': { target: 'ws://localhost:8787', ws: true, changeOrigin: true } };

// The zone's landmark data chunks (world/landmarks.ts loadZoneLandmarkData imports them while the first zone loads):
// <link rel="modulepreload"> in the built index.html, so they download beside the entry chunk instead of after it ran.
const PRELOAD_CHUNKS = ['/src/world/landmarksGen.ts', '/src/world/landmarksCollision.ts'];
function preloadLandmarkChunks(): Plugin {
  return {
    name: 'preload-landmark-chunks',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const chunks = Object.values(ctx.bundle ?? {}).filter((c) => c.type === 'chunk'
          && PRELOAD_CHUNKS.some((m) => (c.facadeModuleId ?? '').replace(/\\/g, '/').endsWith(m)));
        return chunks.map((c) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: `./${c.fileName}` }, injectTo: 'head' as const }));
      },
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [preloadLandmarkChunks()],
  server: { port: 5173, proxy: wsProxy, fs: { allow: ['..'] } },
  preview: { port: 4173, proxy: wsProxy },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200, sourcemap: false },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
