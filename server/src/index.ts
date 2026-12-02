import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVER_PORT, WS_PATH } from '../../shared/types.ts';
import { startServer } from './server.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.resolve(here, '../../client');
const envPort = Number(process.env.PORT);
const port = Number.isInteger(envPort) && envPort > 0 && envPort < 65536 ? envPort : SERVER_PORT;
const envInt = (name: string): number | undefined => {
  const v = Number(process.env[name]);
  return Number.isInteger(v) && v > 0 ? v : undefined;
};
const log = (m: string) => console.log(`[${new Date().toISOString()}] ${m}`);
// WEATHER=off disables the live api.weather.gov poll (clients then see clear-sky fallbacks); WEATHER_REFRESH_MIN
// changes the 60 minute refresh. Behind an HTTP proxy start node with NODE_USE_ENV_PROXY=1 (see README, Run).
const weatherOff = /^(off|0|false|no)$/i.test(process.env.WEATHER ?? '');
// CLIENT_DIST serves another build directory than client/dist (e.g. a private build while client/dist is in use).
const clientDist = process.env.CLIENT_DIST ? path.resolve(process.env.CLIENT_DIST) : path.join(clientDir, 'dist');

const server = await startServer({
  port,
  host: process.env.HOST || undefined,
  clientDist,
  classroomPaths: [
    path.join(clientDir, 'public/world/classrooms.json'),
    path.join(clientDir, 'dist/world/classrooms.json'),
  ],
  maxPlayers: envInt('MAX_PLAYERS'),
  maxConnectionsPerIp: envInt('MAX_CONN_PER_IP'),
  // TRUST_PROXY=<n>: n reverse proxies in front (their X-Forwarded-For / -Host are used for the per-IP cap and the
  // origin check). ALLOWED_ORIGINS=https://a.example,https://b.example (or *) widens the WebSocket origin check.
  trustProxy: envInt('TRUST_PROXY'),
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  weather: { enabled: !weatherOff, refreshMs: envInt('WEATHER_REFRESH_MIN') ? envInt('WEATHER_REFRESH_MIN')! * 60_000 : undefined },
  log,
});
log(`UCLA Campus World server on http://localhost:${server.port} (ws path ${WS_PATH}); live weather ${weatherOff ? 'OFF (WEATHER=off)' : 'on (api.weather.gov)'}`);

let closing = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (closing) process.exit(1);
    closing = true;
    log(`${sig}: shutting down`);
    void server.close().then(() => process.exit(0));
  });
}
