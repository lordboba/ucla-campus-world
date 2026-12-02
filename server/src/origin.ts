// WebSocket Origin check, shared by the Node server (server.ts) and the Cloudflare Durable Object (worker.ts).

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const hostOnly = (h: string): string => h.trim().toLowerCase();

/**
 * Origin policy for WebSocket upgrades (pure; see ServerOptions.allowedOrigins). Browsers always send Origin
 * on a WebSocket handshake and scripts cannot change it, so this stops other web sites from opening sockets
 * with a visitor's browser; it is not an authentication mechanism (a native client can send any header).
 */
export function originAllowed(origin: string | undefined, host: string | undefined, allowed: readonly string[] = [], forwardedHost?: string): boolean {
  if (origin === undefined || origin === '') return true; // not a browser
  if (allowed.includes('*')) return true;
  let u: URL;
  try { u = new URL(origin); } catch { return false; } // includes the opaque origin "null" (sandboxed frames, file:)
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  if (allowed.some((a) => a.replace(/\/+$/, '').toLowerCase() === u.origin.toLowerCase())) return true;
  if (host !== undefined && hostOnly(host) === u.host.toLowerCase()) return true;
  if (forwardedHost !== undefined && hostOnly(forwardedHost.split(',')[0]!) === u.host.toLowerCase()) return true;
  return LOCAL_HOSTS.has(u.hostname.toLowerCase()); // vite dev / preview proxy on this machine
}
