import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVER_PORT, WS_PATH } from '../../shared/types.ts';
import { startServer } from './server.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.resolve(here, '../../client');
const envPort = Number(process.env.PORT);
const port = Number.isInteger(envPort) && envPort > 0 && envPort < 65536 ? envPort : SERVER_PORT;
const log = (m: string) => console.log(`[${new Date().toISOString()}] ${m}`);

const server = await startServer({
  port,
  host: process.env.HOST || undefined,
  clientDist: path.join(clientDir, 'dist'),
  classroomPaths: [
    path.join(clientDir, 'public/world/classrooms.json'),
    path.join(clientDir, 'dist/world/classrooms.json'),
  ],
  log,
});
log(`UCLA Campus World server on http://localhost:${server.port} (ws path ${WS_PATH})`);

let closing = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (closing) process.exit(1);
    closing = true;
    log(`${sig}: shutting down`);
    void server.close().then(() => process.exit(0));
  });
}
