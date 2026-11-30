import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { S2C } from '../../shared/types.ts';
import { Hub } from '../src/hub.ts';

function setup(maxPlayers?: number) {
  const ctx = { t: 5_000_000 };
  const hub = new Hub({ now: () => ctx.t, random: () => 0, classrooms: () => [{ id: 'A-1', osmBuildingId: 'way/1' }, { id: 'B-2', osmBuildingId: 'way/2' }], maxPlayers });
  const client = () => {
    const out: S2C[] = [];
    const closed: number[] = [];
    const conn = hub.connect({ send: (d) => out.push(JSON.parse(d)), close: (c) => closed.push(c) });
    const send = (m: unknown) => hub.message(conn, typeof m === 'string' ? m : JSON.stringify(m));
    const take = () => out.splice(0);
    return { conn, out, closed, send, take };
  };
  return { ctx, hub, client };
}
const st = (x: number, o: object = {}) => ({ t: 'state', zone: 'ucla', interior: null, room: null, p: [x, 0, 0], yaw: 0, anim: 'run', ...o });

test('join: welcome with roster + game, joined broadcast, ids and colours assigned', () => {
  const { hub, client, ctx } = setup();
  const a = client();
  a.send({ t: 'join', name: '  Ann\n', color: 'nope' });
  const [w] = a.take();
  assert.ok(w && w.t === 'welcome');
  assert.equal(w.serverTime, ctx.t);
  assert.equal(w.players.length, 1);
  assert.equal(w.players[0]!.name, 'Ann');
  assert.match(w.players[0]!.color, /^#[0-9a-f]{6}$/);
  assert.equal(w.game.round, 1);
  assert.equal(w.game.targetClassroomId, 'A-1');
  assert.deepEqual(w.game.scores, { [w.id]: 0 });

  const b = client();
  b.send({ t: 'join', name: 'Bob', color: '#FF0000' });
  const [wb] = b.take();
  assert.ok(wb && wb.t === 'welcome');
  assert.notEqual(wb.id, w.id);
  assert.equal(wb.players.length, 2);
  const got = a.take();
  assert.deepEqual(got.map((m) => m.t), ['joined', 'game']);
  assert.ok(got[0]!.t === 'joined' && got[0]!.player.color === '#ff0000' && got[0]!.player.id === wb.id);
  assert.ok(got[1]!.t === 'game' && got[1]!.event === undefined && got[1]!.game.scores[wb.id] === 0);
  assert.equal(hub.playerCount, 2);

  a.send({ t: 'join', name: 'Again', color: '#000000' });
  assert.deepEqual(a.take(), [{ t: 'error', message: 'already joined' }]);
});

test('messages before join are rejected, ping works any time, garbage yields error', () => {
  const { client, ctx } = setup();
  const a = client();
  a.send(st(1));
  a.send({ t: 'chat', text: 'hi' });
  a.send({ t: 'claim', classroomId: 'A-1' });
  assert.deepEqual(a.take(), Array(3).fill({ t: 'error', message: 'join first' }));
  a.send({ t: 'ping', ts: 77 });
  assert.deepEqual(a.take(), [{ t: 'pong', ts: 77, serverTime: ctx.t }]);
  a.send('{{{');
  a.send('[1,2]');
  a.send({ t: 'state', zone: 'ucla', p: ['x'] });
  assert.deepEqual(a.take().map((m) => m.t), ['error', 'error', 'error']);
});

test('state updates: applied, teleports ignored unless zone/interior changes; snap carries all players', () => {
  const { hub, client, ctx } = setup();
  const a = client(); a.send({ t: 'join', name: 'A', color: '#111111' });
  const b = client(); b.send({ t: 'join', name: 'B', color: '#222222' });
  a.take(); b.take();
  const me = () => hub.roster().find((p) => p.name === 'A')!;

  a.send(st(1000));                       // first report: no speed check (spawn point unknown)
  assert.equal(me().p[0], 1000);
  ctx.t += 100;
  a.send(st(1005));                       // 50 m/s
  assert.equal(me().p[0], 1005);
  ctx.t += 100;
  a.send(st(1500));                       // ~5 km/s: ignored
  assert.equal(me().p[0], 1005);
  assert.deepEqual(a.take(), []);         // silently
  a.send(st(1500, { interior: 'way/9' })); // entering a building may relocate
  assert.deepEqual([me().p[0], me().interior], [1500, 'way/9']);
  ctx.t += 100;
  a.send(st(-40, { zone: 'rosebowl', interior: null }));
  assert.deepEqual([me().p[0], me().zone, me().anim], [-40, 'rosebowl', 'run']);
  ctx.t += 100;
  a.send(st(400, { zone: 'rosebowl' }));
  assert.equal(me().p[0], -40);
  ctx.t += 10_000;                        // far enough in the past: now plausible again
  a.send(st(400, { zone: 'rosebowl' }));
  assert.equal(me().p[0], 400);

  hub.tick();
  const snap = b.take().find((m) => m.t === 'snap');
  assert.ok(snap && snap.t === 'snap');
  assert.equal(snap.players.length, 2);
  assert.deepEqual(snap.players.find((p) => p.name === 'A')!.p, [400, 0, 0]);
});

test('chat: sanitised, broadcast to everyone including sender, 5 per 5 s', () => {
  const { client, ctx } = setup();
  const a = client(); a.send({ t: 'join', name: 'A', color: '#111111' });
  const b = client(); b.send({ t: 'join', name: 'B', color: '#222222' });
  const idA = (a.take()[0] as Extract<S2C, { t: 'welcome' }>).id; b.take();
  a.send({ t: 'chat', text: `  ${'z'.repeat(300)}  ` });
  const [c] = b.take();
  assert.ok(c && c.t === 'chat');
  assert.deepEqual([c.id, c.name, c.text.length, c.ts], [idA, 'A', 200, ctx.t]);
  assert.equal(a.take()[0]!.t, 'chat');
  for (let i = 0; i < 4; i++) a.send({ t: 'chat', text: `m${i}` });
  assert.equal(b.take().length, 4);
  a.take();
  a.send({ t: 'chat', text: 'too many' });
  assert.equal(b.take().length, 0);
  assert.equal(a.take()[0]!.t, 'error');
  b.send({ t: 'chat', text: 'B is not limited by A' });
  assert.equal(a.take()[0]!.t, 'chat');
  ctx.t += 5_000;
  a.send({ t: 'chat', text: 'ok again' });
  assert.equal(b.take().filter((m) => m.t === 'chat').length, 2);
});

test('claim flow through the hub: win, late arrival, intermission, next round, leave', () => {
  const { hub, client, ctx } = setup();
  const a = client(); a.send({ t: 'join', name: 'A', color: '#111111' });
  const b = client(); b.send({ t: 'join', name: 'B', color: '#222222' });
  const idA = (a.take()[0] as Extract<S2C, { t: 'welcome' }>).id;
  const idB = (b.take()[0] as Extract<S2C, { t: 'welcome' }>).id;

  a.send({ t: 'claim', classroomId: 'A-1' });   // has not reported being in the room
  assert.match((a.take()[0] as Extract<S2C, { t: 'error' }>).message, /^claim rejected/);
  assert.deepEqual(b.take(), []);

  a.send(st(10, { interior: 'way/1', room: 'A-1' }));
  a.send({ t: 'claim', classroomId: 'A-1' });
  const won = b.take()[0];
  assert.ok(won && won.t === 'game' && won.event === 'round-won');
  assert.deepEqual(won.game.scores, { [idA]: 100, [idB]: 0 });
  assert.equal(won.game.lastWinner, idA);
  assert.equal(won.game.endsAt, ctx.t + 8000);
  a.take();

  b.send(st(11, { interior: 'way/1', room: 'A-1' }));
  b.send({ t: 'claim', classroomId: 'A-1' });
  b.send({ t: 'claim', classroomId: 'A-1' });
  const lb = b.take();
  assert.deepEqual(lb.map((m) => m.t), ['game', 'error']);
  assert.ok(lb[0]!.t === 'game' && lb[0]!.game.scores[idB] === 25 && lb[0]!.event === undefined);

  ctx.t += 8000;
  hub.tick();
  const msgs = a.take();
  assert.deepEqual(msgs.map((m) => m.t), ['game', 'game', 'snap']);
  const start = msgs[1]!;
  assert.ok(start.t === 'game' && start.event === 'round-start' && start.game.round === 2 && start.game.targetClassroomId === 'B-2');

  ctx.t += 180_000;
  hub.tick();
  assert.deepEqual(b.take().filter((m) => m.t === 'game').map((m) => (m as Extract<S2C, { t: 'game' }>).event), ['round-start', 'round-timeout', 'round-start']);

  hub.disconnect(a.conn);
  const left = b.take();
  assert.deepEqual(left[0], { t: 'left', id: idA });
  assert.ok(left[1]!.t === 'game' && !(idA in left[1]!.game.scores));
  hub.disconnect(b.conn);
  assert.equal(hub.playerCount, 0);
  const round = hub.game.snapshot().round;
  ctx.t += 999_999;
  hub.tick();
  assert.equal(hub.game.snapshot().round, round);
});

test('server full: join refused with error and the connection is closed', () => {
  const { hub, client } = setup(2);
  const cs = [client(), client(), client()];
  cs.forEach((c, i) => c.send({ t: 'join', name: `P${i}`, color: '' }));
  assert.equal(hub.playerCount, 2);
  assert.deepEqual(cs[2]!.take(), [{ t: 'error', message: 'server full' }]);
  assert.deepEqual(cs[2]!.closed, [1013]);
  hub.disconnect(cs[0]!.conn);
  const late = client();
  late.send({ t: 'join', name: 'Late', color: '' });
  assert.equal(late.take()[0]!.t, 'welcome');
});

test('flood protection drops messages beyond 120/s without crashing', () => {
  const { hub, client, ctx } = setup();
  const a = client(); a.send({ t: 'join', name: 'A', color: '' }); a.take();
  for (let i = 0; i < 500; i++) a.send({ t: 'ping', ts: i });
  assert.equal(a.take().length, 119);
  ctx.t += 1000;
  a.send({ t: 'ping', ts: 1 });
  assert.equal(a.take().length, 1);
  assert.equal(hub.playerCount, 1);
});


test('zone/interior changes are rate limited when spaceChangeMinMs is set (no per-frame teleport toggling)', () => {
  const ctx = { t: 1_000_000 };
  const hub = new Hub({ now: () => ctx.t, random: () => 0, classrooms: () => [{ id: 'A-1', osmBuildingId: 'way/1' }], spaceChangeMinMs: 1000 });
  const out: S2C[] = [];
  const conn = hub.connect({ send: (d) => out.push(JSON.parse(d)), close: () => {} });
  const send = (m: unknown) => hub.message(conn, JSON.stringify(m));
  send({ t: 'join', name: 'A', color: '#2774ae' });
  const me = () => hub.roster()[0]!;
  send(st(0));
  ctx.t += 100; send(st(40_000, { interior: 'a' }));           // right after the first report: ignored
  assert.deepEqual([me().p[0], me().interior], [0, null]);
  ctx.t += 1000; send(st(40_000, { interior: 'a' }));          // applied
  assert.deepEqual([me().p[0], me().interior], [40_000, 'a']);
  ctx.t += 100; send(st(-40_000, { interior: 'b' }));          // 100 ms later: ignored
  assert.deepEqual([me().p[0], me().interior], [40_000, 'a']);
  ctx.t += 1000; send(st(-40_000, { interior: 'b' }));         // after the window: applied
  assert.deepEqual([me().p[0], me().interior], [-40_000, 'b']);
});

test('snapshots are skipped while nothing changes, with a keep-alive every idleSnapMs', () => {
  const ctx = { t: 2_000_000 };
  const hub = new Hub({ now: () => ctx.t, random: () => 0, classrooms: () => [{ id: 'A-1' }], idleSnapMs: 1000, roundMs: 1e9 });
  const out: S2C[] = [];
  const conn = hub.connect({ send: (d) => out.push(JSON.parse(d)), close: () => {} });
  const send = (m: unknown) => hub.message(conn, JSON.stringify(m));
  const snaps = () => out.splice(0).filter((m) => m.t === 'snap').length;
  send({ t: 'join', name: 'A', color: '#2774ae' });
  hub.tick(); assert.equal(snaps(), 1);                         // join made the roster dirty
  for (let i = 0; i < 5; i++) { ctx.t += 100; hub.tick(); }
  assert.equal(snaps(), 0);
  send(st(3)); ctx.t += 100; hub.tick(); assert.equal(snaps(), 1); // movement -> snap
  send(st(3)); ctx.t += 100; hub.tick(); assert.equal(snaps(), 0); // identical state -> none
  ctx.t += 1000; hub.tick(); assert.equal(snaps(), 1);            // keep-alive
});

// ---- service hooks used by the weather wiring (server.ts: attachWeather) ----
test('onJoin hooks run right after the welcome and send to that player only; broadcastAll reaches joined players', async () => {
  const { Hub } = await import('../src/hub.ts');
  const hub = new Hub({ now: () => 1000, random: () => 0.5, classrooms: () => [] });
  const mk = () => { const out: Array<Record<string, unknown>> = []; const conn = hub.connect({ send: (d) => out.push(JSON.parse(d)), close: () => {} }); return { out, conn }; };
  const report = { t: 'weather' as const, weather: [] };
  const off = hub.onJoin((send, player) => { assert.ok(player.id); send(report); });
  hub.onJoin(() => { throw new Error('bad hook'); }); // must not break the join
  const a = mk();
  hub.message(a.conn, JSON.stringify({ t: 'join', name: 'A', color: '#112233' }));
  assert.deepEqual(a.out.map((m) => m.t).slice(0, 2), ['welcome', 'weather']);
  const lurker = mk(); // connected, never joined
  hub.broadcastAll(report);
  assert.equal(a.out.filter((m) => m.t === 'weather').length, 2);
  assert.equal(lurker.out.length, 0);
  off();
  const b = mk();
  hub.message(b.conn, JSON.stringify({ t: 'join', name: 'B', color: '#445566' }));
  assert.equal(b.out.filter((m) => m.t === 'weather').length, 0);
  assert.equal(a.out.filter((m) => m.t === 'weather').length, 2); // B's join greeting never went to A
});
