// Room (src/room.ts): the socket side of the Cloudflare Durable Object, driven with fake sockets.
// The Hub's own behaviour is covered by hub.test.ts / integration.test.ts; this only checks the adapter.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { S2C } from '../../shared/types.ts';
import { Hub } from '../src/hub.ts';
import { MINI_SUBMIT_PREFIX } from '../src/minigames/index.ts';
import { Room, type RoomSocket } from '../src/room.ts';
import { LIMITS } from '../src/validation.ts';

class FakeSocket implements RoomSocket {
  readonly out: S2C[] = [];
  closedWith: number | null = null;
  private readonly handlers = new Map<string, ((ev: { data: unknown }) => void)[]>();
  send(data: string): void { this.out.push(JSON.parse(data)); }
  close(code = 1000): void { this.closedWith ??= code; }
  addEventListener(type: string, cb: (ev: { data: unknown }) => void): void { this.handlers.set(type, [...(this.handlers.get(type) ?? []), cb]); }
  emit(type: 'message' | 'close' | 'error', data?: unknown): void { for (const cb of this.handlers.get(type) ?? []) cb({ data }); }
  frame(m: unknown): void { this.emit('message', typeof m === 'string' ? m : JSON.stringify(m)); }
}

/** Waits until `done()` holds (2 s at most): no fixed sleep, so a busy machine only makes it slower. */
const until = async (done: () => boolean) => { for (const end = Date.now() + 2000; !done() && Date.now() < end;) await new Promise((r) => setTimeout(r, 5)); };
const hub = () => new Hub({ now: Date.now, random: () => 0, classrooms: () => [{ id: 'A-1' }] });
const req = (ip: string, origin?: string) => ({ origin, host: 'uclasimulator.com', ip });

test('Room: two sockets join and see each other in moves frames; the tick stops when the last one leaves', async () => {
  const active: boolean[] = [];
  const room = new Room({ hub: hub(), tickMs: 10, onActive: (a) => active.push(a) });
  const a = new FakeSocket(), b = new FakeSocket();
  room.accept(a, '1.1.1.1');
  room.accept(b, '2.2.2.2');
  assert.equal(room.running, true);
  a.frame({ t: 'join', name: 'Alice', color: '#2774ae' });
  b.frame({ t: 'join', name: 'Bob', color: '#2774ae' });
  for (const [s, x] of [[a, 1], [b, 2]] as const) s.frame({ t: 'state', zone: 'ucla', interior: null, room: null, p: [x, 1, 0], yaw: 0, anim: 'idle' });
  const ids = (s: FakeSocket) => new Set(s.out.flatMap((m) => (m.t === 'welcome' ? [m.id] : m.t === 'joined' ? [m.player.id] : [])));
  const seen = (s: FakeSocket) => new Set(s.out.flatMap((m) => (m.t === 'moves' ? m.players.map((p) => p.id) : [])));
  await until(() => seen(a).size === 2 && seen(b).size === 2);
  assert.equal(ids(a).size, 2);
  assert.deepEqual([...seen(a)].sort(), [...ids(a)].sort());
  assert.deepEqual([...seen(b)].sort(), [...ids(a)].sort());

  a.emit('close');
  b.emit('close');
  assert.equal(room.connections, 0);
  assert.equal(room.running, false);
  assert.deepEqual(active, [true, false]);
});

test('Room: refusals mirror server.ts (connection cap 503, foreign origin 403, per-IP cap 429)', () => {
  const room = new Room({ hub: hub(), maxConnections: 2, maxConnectionsPerIp: 1 });
  assert.equal(room.refusal(req('1.1.1.1', 'https://uclasimulator.com')), null);
  assert.equal(room.refusal(req('1.1.1.1', 'https://evil.example')), 403);
  const sockets = [new FakeSocket(), new FakeSocket()];
  room.accept(sockets[0]!, '1.1.1.1');
  assert.equal(room.refusal(req('1.1.1.1')), 429);
  room.accept(sockets[1]!, '2.2.2.2');
  assert.equal(room.refusal(req('3.3.3.3')), 503);
  for (const s of sockets) s.emit('close');
  assert.equal(room.refusal(req('1.1.1.1')), null, 'slots are freed on close');
});

test('Room: frame rules (text only; only a minigame submission may exceed maxMessageBytes) and the join timeout', async () => {
  const room = new Room({ hub: hub(), joinTimeoutMs: 20 });
  const s = new FakeSocket();
  room.accept(s, '1.1.1.1');
  s.emit('message', new ArrayBuffer(4));
  assert.deepEqual(s.out.at(-1), { t: 'error', message: 'text frames only' });
  // a large mini:submit gets past the transport rule (the Hub then judges it); any other large frame closes 1009
  s.frame(MINI_SUBMIT_PREFIX + ' '.repeat(LIMITS.maxMessageBytes) + '}');
  assert.equal(s.closedWith, null);
  s.frame(' '.repeat(LIMITS.maxMessageBytes + 1));
  assert.equal(s.closedWith, 1009);
  await until(() => room.connections === 0);
  assert.equal(room.connections, 0, 'a socket the room closes leaves at once');

  const idle = new FakeSocket();
  room.accept(idle, '1.1.1.1');
  await until(() => idle.closedWith !== null && room.connections === 0);
  assert.equal(idle.closedWith, 1008, 'never joined: join timeout');
  assert.equal(room.connections, 0);
  assert.equal(room.running, false);
});
