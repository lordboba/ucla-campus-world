import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NET_FAR_MS, NET_NEAR_M, type S2C } from '../../shared/types.ts';
import { Hub } from '../src/hub.ts';
import { fixtureActivityConfigs } from '../src/quests/index.ts';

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
  // Class Rush is opt-in: nobody is in a round on join
  assert.deepEqual(w.game, { round: 0, targetClassroomId: null, endsAt: 0, scores: {} });
  assert.equal(hub.game.currentPhase, 'idle');

  const b = client();
  b.send({ t: 'join', name: 'Bob', color: '#FF0000' });
  const [wb] = b.take();
  assert.ok(wb && wb.t === 'welcome');
  assert.notEqual(wb.id, w.id);
  assert.equal(wb.players.length, 2);
  const got = a.take();
  assert.deepEqual(got.map((m) => m.t), ['joined']);
  assert.ok(got[0]!.t === 'joined' && got[0]!.player.color === '#ff0000' && got[0]!.player.id === wb.id);
  assert.equal(hub.playerCount, 2);

  a.send({ t: 'join', name: 'Again', color: '#000000' });
  assert.deepEqual(a.take(), [{ t: 'error', message: 'already joined' }]);
});

test('messages before join are rejected, ping works any time, garbage yields error', () => {
  const { client, ctx } = setup();
  const a = client();
  a.send(st(1));
  a.send({ t: 'claim', classroomId: 'A-1' });
  assert.deepEqual(a.take(), Array(2).fill({ t: 'error', message: 'join first' }));
  a.send({ t: 'ping', ts: 77 });
  assert.deepEqual(a.take(), [{ t: 'pong', ts: 77, serverTime: ctx.t }]);
  a.send('{{{');
  a.send('[1,2]');
  a.send({ t: 'state', zone: 'ucla', p: ['x'] });
  assert.deepEqual(a.take().map((m) => m.t), ['error', 'error', 'error']);
});

test('free-text chat is gone: a chat frame is an unknown message type and nothing is relayed', () => {
  const { client } = setup();
  const a = client(); a.send({ t: 'join', name: 'A', color: '#111111' });
  const b = client(); b.send({ t: 'join', name: 'B', color: '#222222' });
  a.take(); b.take();
  a.send({ t: 'chat', text: 'hi' });
  assert.deepEqual(a.take(), [{ t: 'error', message: 'unknown message type' }]);
  assert.deepEqual(b.take(), []);
});

test('state updates: applied, teleports ignored unless zone/interior changes; moves carry the players of the receiver\'s zone', () => {
  const { hub, client, ctx } = setup();
  const a = client(); a.send({ t: 'join', name: 'A', color: '#111111' });
  const b = client(); b.send({ t: 'join', name: 'B', color: '#222222' });
  a.take(); b.take();
  const me = () => hub.roster().find((p) => p.name === 'A')!;
  const idOf = (name: string) => hub.roster().find((p) => p.name === name)!.id;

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
  // interest management: B (still on campus) does not get A's Rose Bowl position, only the light roster
  const got = b.take();
  const far = got.find((m) => m.t === 'moves');
  assert.ok(far && far.t === 'moves');
  assert.deepEqual([far.zone, far.players.map((p) => p.id)], ['ucla', [idOf('B')]]);
  const roster = got.find((m) => m.t === 'roster');
  assert.ok(roster && roster.t === 'roster');
  assert.deepEqual(roster.players.map((p) => p.zone).sort(), ['rosebowl', 'ucla']);
  const mine = a.take().find((m) => m.t === 'moves');
  assert.ok(mine && mine.t === 'moves');
  assert.deepEqual([mine.zone, mine.players.map((p) => p.id)], ['rosebowl', [idOf('A')]]);
  // B rides the bus too: now they see each other
  b.send(st(0, { zone: 'rosebowl' }));
  hub.tick();
  const moves = b.take().find((m) => m.t === 'moves');
  assert.ok(moves && moves.t === 'moves');
  assert.equal(moves.zone, 'rosebowl');
  assert.equal(moves.players.length, 2);
  assert.deepEqual(moves.players.find((p) => p.id === idOf('A'))!.p, [400, 0, 0]);
  assert.equal(moves.gone, undefined);
});

test('interest management: moves per zone, global join / left / roster, hide-and-seek seeker cannot see unfound hiders', () => {
  const ctx = { t: 9_000_000 };
  const hub = new Hub({
    now: () => ctx.t, random: () => 0, classrooms: () => [{ id: 'A-1', osmBuildingId: 'way/1' }],
    quests: { configs: fixtureActivityConfigs({ buildings: [{ id: 'way/1', name: 'Hall', classroomIds: ['A-1', 'A-2'] }], hideSeek: { hideMs: 10_000, seekMs: 60_000 } }) },
  });
  const mk = (name: string) => {
    const out: S2C[] = [];
    const sent: string[] = [];
    const conn = hub.connect({ send: (d) => { sent.push(d); out.push(JSON.parse(d)); }, close: () => {} });
    const send = (m: unknown) => hub.message(conn, JSON.stringify(m));
    send({ t: 'join', name, color: '' });
    const id = (out[0] as Extract<S2C, { t: 'welcome' }>).id;
    return { conn, out, sent, send, id, take: () => { sent.length = 0; return out.splice(0); } };
  };
  const a = mk('A'), b = mk('B'), c = mk('C'), d = mk('D');
  a.send(st(1)); b.send(st(2)); c.send(st(3, { zone: 'rosebowl' })); d.send(st(4, { zone: 'jrs' }));
  [a, b, c, d].forEach((x) => x.take());
  hub.tick();
  const movesOf = (x: typeof a) => x.out.find((m) => m.t === 'moves') as Extract<S2C, { t: 'moves' }> | undefined;
  const idsOf = (x: typeof a) => (movesOf(x)?.players ?? []).map((p) => p.id).sort();
  assert.deepEqual(idsOf(a), [a.id, b.id].sort());
  assert.deepEqual(idsOf(c), [c.id]);
  assert.deepEqual(idsOf(d), [d.id]);
  // names, colours and cosmetics never ride along (welcome / joined / look carry them)
  const raw = a.sent.find((s) => s.startsWith('{"t":"moves"'))!;
  assert.deepEqual(['"name"', '"color"', '"cos"', '"zone":"ucla","players"'].map((k) => raw.includes(k)), [false, false, false, true]);
  // the roster (who is in which zone) is global and only sent when a zone changed
  assert.equal((c.out.find((m) => m.t === 'roster') as Extract<S2C, { t: 'roster' }>).players.length, 4);
  [a, b, c, d].forEach((x) => x.take());
  ctx.t += 100; a.send(st(1.5)); hub.tick();
  assert.equal(c.take().some((m) => m.t === 'roster' || m.t === 'moves'), false); // nothing changed in C's zone
  // only what changed: A moved, B did not
  assert.deepEqual(a.out.map((m) => m.t), ['moves']);
  assert.deepEqual([idsOf(a), idsOf(b)], [[a.id], [a.id]]);
  a.take(); b.take();
  // join / left stay global
  const e = mk('E');
  assert.ok(c.take().some((m) => m.t === 'joined'));
  hub.disconnect(e.conn);
  assert.deepEqual(d.take().filter((m) => m.t === 'left'), [{ t: 'left', id: e.id }]);

  // hide and seek secrecy: A seeks, B hides in A-2
  [a, b].forEach((x) => x.take());
  a.send({ t: 'lobby:create', activity: 'hide-seek', buildingId: 'way/1' });
  const lobby = (a.take().find((m) => m.t === 'lobby:state') as Extract<S2C, { t: 'lobby:state' }>).lobby!;
  b.send({ t: 'lobby:join', lobbyId: lobby.id });
  a.send({ t: 'lobby:start', seekerId: a.id });
  ctx.t += 1_000;
  b.send(st(7, { interior: 'way/1', room: 'A-2' }));
  a.send(st(0, { interior: 'way/1' }));
  [a, b].forEach((x) => x.take());
  hub.tick();
  const seen = movesOf(a)!.players.find((p) => p.id === b.id)!;
  assert.deepEqual([seen.i, seen.r, seen.p], ['~hidden', undefined, [0, 0, 0]]);
  assert.equal(movesOf(b)!.players.find((p) => p.id === b.id)!.r, 'A-2'); // the hider's own copy is untouched
  const hs = a.out.filter((m) => m.t === 'hs:state').pop() as Extract<S2C, { t: 'hs:state' }> | undefined;
  assert.ok(!hs || hs.state.players.find((p) => p.id === b.id)!.room === null);
  // the blank entry does not change when the hider moves, so the seeker is not even told that they moved
  [a, b].forEach((x) => x.take());
  ctx.t += 100; b.send(st(7.2, { interior: 'way/1', room: 'A-2' })); hub.tick();
  assert.equal(idsOf(a).includes(b.id), false);
  assert.deepEqual(idsOf(b), [b.id]);
  // found -> visible again
  ctx.t += 10_000; hub.tick();
  ctx.t += 1_000; a.send(st(6, { interior: 'way/1', room: 'A-2' }));
  a.send({ t: 'hs:found', targetId: b.id });
  [a, b].forEach((x) => x.take());
  ctx.t += 100; b.send(st(7.5, { interior: 'way/1', room: 'A-2' })); hub.tick();
  assert.equal(movesOf(a)!.players.find((p) => p.id === b.id)!.r, 'A-2');
});

test('moves are lazy: near players every tick, far ones at most once per NET_FAR_MS, nobody who stands still', () => {
  const ctx = { t: 3_000_000 };
  const hub = new Hub({ now: () => ctx.t, random: () => 0, classrooms: () => [], roundMs: 1e9 });
  const mk = (name: string) => {
    const out: S2C[] = [];
    const sent: string[] = [];
    const conn = hub.connect({ send: (d) => { sent.push(d); out.push(JSON.parse(d)); }, close: () => {} });
    const send = (m: unknown) => hub.message(conn, JSON.stringify(m));
    send({ t: 'join', name, color: '' });
    const id = (out[0] as Extract<S2C, { t: 'welcome' }>).id;
    return { out, sent, send, id, take: () => { sent.length = 0; return out.splice(0); } };
  };
  const a = mk('A'), b = mk('B'), c = mk('C');
  const FAR = NET_NEAR_M + 50;
  a.send(st(0)); b.send(st(10)); c.send(st(FAR)); // B is near A, C is far from both
  hub.tick();
  [a, b, c].forEach((x) => x.take());
  const moved = (x: typeof a) => x.take().filter((m) => m.t === 'moves').flatMap((m) => (m as Extract<S2C, { t: 'moves' }>).players);
  // B and C walk for 1.5 s, one report per tick; A stands still
  const toA: string[][] = [], toB: string[][] = [];
  for (let i = 1; i <= 15; i++) {
    ctx.t += 100; b.send(st(10 + i * 0.3)); c.send(st(FAR + i * 0.3)); hub.tick();
    toA.push(moved(a).map((p) => p.id)); toB.push(moved(b).map((p) => p.id));
  }
  assert.equal(toA.filter((ids) => ids.includes(b.id)).length, 15);  // near: every tick
  assert.equal(toA.filter((ids) => ids.includes(c.id)).length, 1);   // far: once in 1.5 s
  assert.equal(toA.findIndex((ids) => ids.includes(c.id)), NET_FAR_MS / 100 - 1);
  assert.equal([...toA, ...toB].some((ids) => ids.includes(a.id)), false); // A stood still: nobody hears of A
  // C stops: its final position still arrives (within NET_FAR_MS), then nothing more
  const after: { id: string; x: number }[] = [];
  for (let i = 0; i < 30; i++) { ctx.t += 100; hub.tick(); after.push(...moved(a).map((p) => ({ id: p.id, x: p.p[0] }))); }
  assert.deepEqual(after, [{ id: c.id, x: FAR + 15 * 0.3 }]);
  // C rides the bus away: A and B are told once that C is gone; C is told A and B are
  [b, c].forEach((x) => x.take());
  ctx.t += 100; c.send(st(5, { zone: 'rosebowl' })); hub.tick();
  assert.deepEqual(a.take().filter((m) => m.t === 'moves').map((m) => (m as Extract<S2C, { t: 'moves' }>).gone), [[c.id]]);
  const toC = c.take().find((m) => m.t === 'moves') as Extract<S2C, { t: 'moves' }>;
  assert.deepEqual([toC.zone, toC.players.map((p) => p.id), [...toC.gone!].sort()], ['rosebowl', [c.id], [a.id, b.id].sort()]);
  ctx.t += 100; hub.tick();
  assert.equal(a.take().some((m) => m.t === 'moves'), false);
  // equipping a cosmetic: one 'look' to everybody (any zone), never inside 'moves'
  [a, b, c].forEach((x) => x.take());
  ctx.t += 100; b.send(st(14.5, { cos: ['title-early-bird'] })); hub.tick();
  ctx.t += 100; b.send(st(14.5, { cos: ['title-early-bird'] })); hub.tick();
  for (const x of [a, c]) assert.deepEqual(x.out.filter((m) => m.t === 'look'), [{ t: 'look', id: b.id, cos: ['title-early-bird'] }]);
  assert.equal(a.sent.some((d) => d.startsWith('{"t":"moves"') && d.includes('cos')), false);
  ctx.t += 100; b.send(st(14.5)); hub.tick();
  assert.deepEqual(c.out.filter((m) => m.t === 'look').pop(), { t: 'look', id: b.id });
});

test('claim flow through the hub: win, late arrival, intermission, next round, leave', () => {
  const { hub, client, ctx } = setup();
  const a = client(); a.send({ t: 'join', name: 'A', color: '#111111' });
  const b = client(); b.send({ t: 'join', name: 'B', color: '#222222' });
  const idA = (a.take()[0] as Extract<S2C, { t: 'welcome' }>).id;
  const idB = (b.take()[0] as Extract<S2C, { t: 'welcome' }>).id;
  type Rush = Extract<S2C, { t: 'rush:state' }>;

  // opted out (the default): no round runs, a claim is refused, nothing is broadcast
  a.send(st(10, { interior: 'way/1', room: 'A-1' }));
  a.send({ t: 'claim', classroomId: 'A-1' });
  assert.match((a.take()[0] as Extract<S2C, { t: 'error' }>).message, /opt in/);
  a.send(st(10));
  // opting in starts the round for the opted-in players only
  a.send({ t: 'rush:opt', in: true });
  const first = a.take()[0] as Rush;
  assert.deepEqual([first.t, first.optedIn, first.players, first.event, first.game!.targetClassroomId], ['rush:state', true, 1, 'round-start', 'A-1']);
  assert.deepEqual(b.take(), []);
  b.send({ t: 'rush:opt', in: true });
  assert.deepEqual((a.take()[0] as Rush).game!.scores, { [idA]: 0, [idB]: 0 });
  b.take();

  a.send({ t: 'claim', classroomId: 'A-1' });   // has not reported being in the room
  assert.match((a.take()[0] as Extract<S2C, { t: 'error' }>).message, /^claim rejected/);
  assert.deepEqual(b.take(), []);

  a.send(st(10, { interior: 'way/1', room: 'A-1' }));
  a.send({ t: 'claim', classroomId: 'A-1' });
  const won = b.take()[0] as Rush;
  assert.ok(won && won.t === 'rush:state' && won.event === 'round-won' && won.game);
  assert.deepEqual(won.game.scores, { [idA]: 100, [idB]: 0 });
  assert.equal(won.game.lastWinner, idA);
  assert.equal(won.game.endsAt, ctx.t + 8000);
  a.take();

  b.send(st(11, { interior: 'way/1', room: 'A-1' }));
  b.send({ t: 'claim', classroomId: 'A-1' });
  b.send({ t: 'claim', classroomId: 'A-1' });
  const lb = b.take();
  assert.deepEqual(lb.map((m) => m.t), ['rush:state', 'error']);
  assert.ok(lb[0]!.t === 'rush:state' && lb[0]!.game!.scores[idB] === 25 && lb[0]!.event === undefined);

  ctx.t += 8000;
  hub.tick();
  const msgs = a.take();
  assert.deepEqual(msgs.map((m) => m.t), ['rush:state', 'rush:state', 'moves']); // no 'roster': the joins did not change a zone
  const start = msgs[1]!;
  assert.ok(start.t === 'rush:state' && start.event === 'round-start' && start.game!.round === 2 && start.game!.targetClassroomId === 'B-2');

  ctx.t += 180_000;
  hub.tick();
  assert.deepEqual(b.take().filter((m) => m.t === 'rush:state').map((m) => (m as Rush).event), ['round-start', 'round-timeout', 'round-start']);

  // a third player who never opted in sees nothing of all this (the legacy 'game' frame is gone too)
  const c = client(); c.send({ t: 'join', name: 'C', color: '' }); c.take(); a.take(); b.take();
  ctx.t += 180_000;
  hub.tick();
  assert.deepEqual(c.take().filter((m) => m.t === 'rush:state' || m.t === 'game'), []);
  a.take(); b.take();
  // opting out: only that player is told, the others get the updated score table
  b.send({ t: 'rush:opt', in: false });
  assert.deepEqual(b.take().filter((m) => m.t === 'rush:state'), [{ t: 'rush:state', optedIn: false, players: 1, game: null }]);
  b.send({ t: 'rush:opt', in: true });
  hub.disconnect(c.conn);
  a.take(); b.take();

  hub.disconnect(a.conn);
  const left = b.take();
  assert.ok(left.some((m) => m.t === 'left' && m.id === idA));
  const rs = left.find((m) => m.t === 'rush:state') as Rush;
  assert.ok(rs && !(idA in rs.game!.scores));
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

test('moves are skipped while nothing changes, without a keep-alive', () => {
  const ctx = { t: 2_000_000 };
  const hub = new Hub({ now: () => ctx.t, random: () => 0, classrooms: () => [{ id: 'A-1' }], roundMs: 1e9 });
  const out: S2C[] = [];
  const conn = hub.connect({ send: (d) => out.push(JSON.parse(d)), close: () => {} });
  const send = (m: unknown) => hub.message(conn, JSON.stringify(m));
  const frames = () => out.splice(0).filter((m) => m.t === 'moves').length;
  send({ t: 'join', name: 'A', color: '#2774ae' });
  hub.tick(); assert.equal(frames(), 1);                          // the newcomer's own entry
  for (let i = 0; i < 5; i++) { ctx.t += 100; hub.tick(); }
  assert.equal(frames(), 0);
  send(st(3)); ctx.t += 100; hub.tick(); assert.equal(frames(), 1); // movement -> moves
  send(st(3)); ctx.t += 100; hub.tick(); assert.equal(frames(), 0); // identical state -> none
  ctx.t += 10_000; hub.tick(); assert.equal(frames(), 0);          // no keep-alive: no news is no change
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

test('roster: a join sends no roster broadcast (welcome and joined carry the zones), a zone change does', () => {
  const ctx = { t: 9_000_000 };
  const hub = new Hub({ now: () => ctx.t, random: () => 0, classrooms: () => [] });
  const mk = (name: string) => {
    const out: S2C[] = [];
    const conn = hub.connect({ send: (d) => out.push(JSON.parse(d)), close: () => {} });
    hub.message(conn, JSON.stringify({ t: 'join', name, color: '' }));
    return { out, send: (m: unknown) => hub.message(conn, JSON.stringify(m)), take: () => out.splice(0) };
  };
  const a = mk('A');
  a.send(st(1, { zone: 'rosebowl' }));
  hub.tick(); a.take();
  const b = mk('B');
  const welcome = b.out[0] as Extract<S2C, { t: 'welcome' }>;
  assert.equal(welcome.t, 'welcome');
  assert.deepEqual(welcome.players.map((p) => [p.name, p.zone]), [['A', 'rosebowl'], ['B', 'ucla']]);
  const joined = a.take().find((m) => m.t === 'joined') as Extract<S2C, { t: 'joined' }>;
  assert.deepEqual([joined.player.name, joined.player.zone], ['B', 'ucla']);
  hub.tick();
  assert.equal([...a.take(), ...b.take()].some((m) => m.t === 'roster'), false);
  b.send(st(2, { zone: 'jrs' }));
  hub.tick();
  const r = a.take().find((m) => m.t === 'roster') as Extract<S2C, { t: 'roster' }> | undefined;
  assert.ok(r);
  assert.deepEqual(r.players.map((p) => p.zone).sort(), ['jrs', 'rosebowl']);
});

test('frame checks: one parse, same answers (invalid JSON, size by UTF-8 bytes, transport byte count honoured)', () => {
  const hub = new Hub({ now: () => 9_000_000, random: () => 0, classrooms: () => [] });
  const out: S2C[] = [];
  const conn = hub.connect({ send: (d) => out.push(JSON.parse(d)), close: () => {} });
  const errs = () => out.splice(0).filter((m) => m.t === 'error').map((m) => (m as Extract<S2C, { t: 'error' }>).message);
  hub.message(conn, '{"t":"join"');
  assert.deepEqual(errs(), ['invalid JSON']);
  hub.message(conn, '{"t":"social:emote",');
  assert.deepEqual(errs(), ['invalid JSON']);
  hub.message(conn, '[1]');
  assert.deepEqual(errs(), ['message must be an object']);
  hub.message(conn, JSON.stringify({ t: 'join', name: '€'.repeat(1400), color: '' })); // ~4.2 KB of UTF-8 in 1.4 K chars
  assert.deepEqual(errs(), ['message too large']);
  hub.message(conn, JSON.stringify({ t: 'social:emote', id: '€'.repeat(1400) }));
  assert.deepEqual(errs(), ['message too large']);
  hub.message(conn, JSON.stringify({ t: 'join', name: 'A', color: '' }), 5000); // the transport says it was too large
  assert.deepEqual(errs(), ['message too large']);
  hub.message(conn, JSON.stringify({ t: 'join', name: 'A', color: '' }), 40);
  assert.equal(out.splice(0)[0]!.t, 'welcome');
  hub.message(conn, JSON.stringify({ t: 'ping', ts: 5 }));
  assert.equal(out.splice(0)[0]!.t, 'pong');
});
