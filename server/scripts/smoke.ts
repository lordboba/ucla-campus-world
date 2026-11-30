// Manual smoke run against a live server: `npx tsx scripts/smoke.ts [ws://localhost:8787/ws]`
import { WebSocket } from 'ws';
import type { C2S, S2C } from '../../shared/types.ts';

const url = process.argv[2] ?? 'ws://localhost:8787/ws';
function client(name: string) {
  const ws = new WebSocket(url);
  const log: S2C[] = [];
  let snaps = 0;
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString()) as S2C;
    if (m.t === 'snap') { snaps++; return; }
    log.push(m);
    console.log(`${name} <-`, JSON.stringify(m).slice(0, 220));
  });
  return { ws, log, snaps: () => snaps, send: (m: C2S) => ws.send(JSON.stringify(m)), open: new Promise((r) => ws.once('open', r)) };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const a = client('A'); await a.open;
a.send({ t: 'join', name: 'Smoke A', color: '#2774ae' });
await sleep(200);
const b = client('B'); await b.open;
b.send({ t: 'join', name: 'Smoke B', color: 'bogus' });
await sleep(200);
const welcome = a.log.find((m) => m.t === 'welcome');
if (!welcome || welcome.t !== 'welcome') throw new Error('no welcome');
const target = welcome.game.targetClassroomId!;
a.send({ t: 'ping', ts: Date.now() });
a.send({ t: 'chat', text: 'hello from A' });
a.send({ t: 'claim', classroomId: target }); // must be rejected: not in the room yet
a.send({ t: 'state', zone: 'ucla', interior: 'way/1', room: target, p: [1, 0, 1], yaw: 0, anim: 'idle' });
a.send({ t: 'claim', classroomId: target });
await sleep(1000);
console.log(`snaps in ~1.4 s: A=${a.snaps()} B=${b.snaps()}`);
console.log('healthz:', await (await fetch(url.replace(/^ws/, 'http').replace(/\/ws$/, '/healthz'))).text());
a.ws.close();
await sleep(200);
b.ws.close();
await sleep(100);
console.log('healthz after leave:', await (await fetch(url.replace(/^ws/, 'http').replace(/\/ws$/, '/healthz'))).text());
