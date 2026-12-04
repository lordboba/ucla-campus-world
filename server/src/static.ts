// Static file serving for the built client (client/dist) with SPA fallback.
import { createReadStream, statSync, type Stats } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { createGzip } from 'node:zlib';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};
// .bin: the terrain heightfields (ucla.terrain.bin 1.0 MB raw, 0.64 MB gzipped); GLBs are Draco + WebP already.
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.map', '.svg', '.txt', '.gltf', '.webmanifest', '.bin']);

// Gzipped bodies are kept per file (keyed by path, validated by mtime + size) so that the world JSON and
// the bundle are compressed once per build instead of once per page load. Bounded; oldest entries go first.
const GZIP_CACHE_MAX_BYTES = 32 * 1024 * 1024;
interface GzipEntry { mtimeMs: number; size: number; body: Buffer }
const gzipCache = new Map<string, GzipEntry>();
let gzipCacheBytes = 0;

function gzipCacheGet(file: string, st: Stats): Buffer | null {
  const e = gzipCache.get(file);
  return e && e.mtimeMs === st.mtimeMs && e.size === st.size ? e.body : null;
}

function gzipCachePut(file: string, st: Stats, body: Buffer): void {
  const old = gzipCache.get(file);
  if (old) { gzipCacheBytes -= old.body.length; gzipCache.delete(file); }
  if (body.length > GZIP_CACHE_MAX_BYTES) return;
  gzipCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, body });
  gzipCacheBytes += body.length;
  for (const [k, e] of gzipCache) {
    if (gzipCacheBytes <= GZIP_CACHE_MAX_BYTES) break;
    gzipCache.delete(k);
    gzipCacheBytes -= e.body.length;
  }
}

/** The path part of a request URL (no query / fragment); '/' when empty. */
export function urlPathOf(url: string | undefined): string {
  return (url ?? '/').split(/[?#]/, 1)[0] || '/';
}

/**
 * Map a request path to a file strictly inside `root`. Returns null for anything that would
 * escape it (.., encoded separators, NUL bytes, malformed escapes).
 */
export function resolveSafe(root: string, urlPath: string): string | null {
  let decoded: string;
  try { decoded = decodeURIComponent(urlPath); } catch { return null; }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  if (decoded.split('/').some((seg) => seg === '..')) return null;
  const base = path.resolve(root);
  const full = path.resolve(base, '.' + path.posix.normalize('/' + decoded));
  if (full !== base && !full.startsWith(base + path.sep)) return null;
  return full;
}

function fileStat(p: string): Stats | null {
  try {
    const st = statSync(p);
    return st.isFile() ? st : null;
  } catch {
    return null;
  }
}

function plain(res: ServerResponse, code: number, body: string): void {
  res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

/** RFC 9110 conditional GET: If-None-Match wins over If-Modified-Since. Weak comparison (the gzip variant shares the tag). */
export function notModified(req: IncomingMessage, etag: string, mtimeMs: number): boolean {
  const inm = req.headers['if-none-match'];
  if (typeof inm === 'string' && inm.length <= 1024) {
    const bare = etag.replace(/^W\//, '');
    return inm.trim() === '*' || inm.split(',').some((t) => t.trim().replace(/^W\//, '') === bare);
  }
  const ims = req.headers['if-modified-since'];
  if (typeof ims === 'string' && ims.length <= 64) {
    const t = Date.parse(ims);
    return Number.isFinite(t) && Math.floor(mtimeMs / 1000) * 1000 <= t;
  }
  return false;
}

/** Files in the root of the build that configure the Cloudflare static-asset host and are never served there. */
const HOST_CONFIG = new Set(['_headers', '_redirects']);

export function serveStatic(root: string, req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('allow', 'GET, HEAD');
    return plain(res, 405, 'method not allowed');
  }
  const urlPath = urlPathOf(req.url);
  const target = resolveSafe(root, urlPath);
  if (target === null) return plain(res, 400, 'bad path');
  // Cloudflare's own config files (client/public/_headers, copied into dist by Vite) are not site content
  if (HOST_CONFIG.has(path.relative(path.resolve(root), target))) return plain(res, 404, 'not found');

  let file = target;
  let st = fileStat(file);
  if (st === null && urlPath.endsWith('/')) {
    file = path.join(target, 'index.html');
    st = fileStat(file);
  }
  if (st === null) {
    // SPA fallback: only for navigation-like paths, never for missing assets.
    if (path.extname(urlPath) !== '') return plain(res, 404, 'not found');
    file = path.join(path.resolve(root), 'index.html');
    st = fileStat(file);
    if (st === null) return plain(res, 404, 'client not built yet: run "npm run build" in the repo root');
  }

  const ext = path.extname(file).toLowerCase();
  const headers: Record<string, string | number> = {
    'content-type': MIME[ext] ?? 'application/octet-stream',
    'x-content-type-options': 'nosniff',
    // Vite fingerprints everything under assets/, the rest (index.html, world data) must revalidate.
    'cache-control': /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache',
  };
  // Validators: world data, models and textures are not fingerprinted, so they revalidate on every visit
  // ('no-cache'); with an ETag that costs a 304 with no body instead of re-downloading megabytes.
  const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  headers['etag'] = etag;
  headers['last-modified'] = new Date(Math.floor(st.mtimeMs / 1000) * 1000).toUTCString();
  if (notModified(req, etag, st.mtimeMs)) {
    headers['vary'] = 'accept-encoding';
    res.writeHead(304, headers);
    return void res.end();
  }
  const gzip = COMPRESSIBLE.has(ext) && st.size > 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
  const cached = gzip && req.method === 'GET' ? gzipCacheGet(file, st) : null;
  if (gzip) {
    headers['content-encoding'] = 'gzip';
    headers['vary'] = 'accept-encoding';
    if (cached) headers['content-length'] = cached.length;
  } else {
    headers['content-length'] = st.size;
  }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return void res.end();
  if (cached) return void res.end(cached);
  // Never send more than the size we announced: if the file is replaced by a longer one while it is
  // being read, an unbounded stream writes past content-length and corrupts the keep-alive connection.
  if (st.size === 0) return void res.end();
  const stream = createReadStream(file, { start: 0, end: st.size - 1 });
  stream.on('error', () => res.destroy());
  if (!gzip) return void stream.pipe(res);
  // First request for this version of the file: stream it as before and keep the compressed bytes.
  // 'end' only fires when the whole file went through, so aborted or failed reads are never cached.
  const stat = st;
  const gz = createGzip();
  const chunks: Buffer[] = [];
  gz.on('data', (c: Buffer) => chunks.push(c));
  gz.on('end', () => gzipCachePut(file, stat, Buffer.concat(chunks)));
  stream.pipe(gz).pipe(res);
}
