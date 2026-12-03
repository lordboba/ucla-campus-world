// Hedrick Grand Prix join-in: the 'hedrick-race' lobby (invitation broadcast, 10 s join window, shared grid and
// GO time, finish reports ranked on the server), through the QuestServer like the hub drives it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HEDRICK_RACE_DEFAULTS, parseC2SQuest } from '../../shared/quests.ts';
import type { S2C } from '../../shared/types.ts';
import { Hub } from '../src/hub.ts';
import { QUEST_SERVER_LIMITS, validateC2SQuest } from '../src/quests/index.ts';
import { setup } from '../src/quests/testkit.ts';

const WINDOW = HEDRICK_RACE_DEFAULTS.joinWindowMs;
const LEAD = HEDRICK_RACE_DEFAULTS.gridLeadMs;

test('hedrick-race lifecycle: create -> invite everybody -> join in the window -> shared grid -> finishes ranked', () => {
  const k = setup();
  const { qs, add, take, of, ctx } = k;
  add('a'); add('b'); add('c'); add('z', 'Zed');
  k.move('z', { zone: 'rosebowl' });
  const t0 = ctx.t;
  qs.onRaw('a', { t: 'lobby:create', activity: 'hedrick-race', engine: 'v8' });

  const host = take('a');
  assert.equal(of(host, 'lobby:state').length, 0, 'racers follow hr:state, the quest board never sees this lobby');
  assert.deepEqual(of(host, 'hr:event').map((m) => m.event.t), ['joined', 'host']);
  const st0 = of(host, 'hr:state')[0]!.state;
  assert.equal(st0.phase, 'lobby');
  assert.equal(st0.config.engine, 'v8');
  assert.equal(st0.config.maxPlayers, 6);
  assert.deepEqual(st0.players, [{ id: 'a', slot: -1, finishMs: null, left: false }]);
  assert.equal(st0.joinClosesAt, t0 + WINDOW);
  assert.equal(of(host, 'hr:invite').length, 0, 'the host is not invited to their own race');

  // every other player on the server is invited, whatever zone they are in
  for (const id of ['b', 'c', 'z']) {
    const inv = of(take(id), 'hr:invite');
    assert.deepEqual(inv, [{ t: 'hr:invite', lobbyId: 'L1', hostId: 'a', hostName: 'A', hostZone: 'ucla', engine: 'v8', closesAt: t0 + WINDOW, serverTime: t0 }]);
  }
  // the race is joined from the invitation, not listed on the quest board
  qs.onRaw('z', { t: 'lobby:list' });
  assert.deepEqual(take('z'), [{ t: 'lobby:list', lobbies: [] }]);

  k.run(4_000);
  qs.onRaw('b', { t: 'lobby:join', lobbyId: 'L1' });
  qs.onRaw('z', { t: 'lobby:join', lobbyId: 'L1' });
  assert.deepEqual(of(take('b'), 'hr:state')[0]!.state.players.map((p) => p.id), ['a', 'b']);
  assert.deepEqual(of(take('a'), 'hr:event').map((m) => m.event), [{ t: 'joined', id: 'b' }, { t: 'joined', id: 'z' }]);
  take();

  // the window closes on the clock: the grid forms in join order, GO is gridLeadMs later on the server clock
  k.run(6_000);
  const startAt = t0 + WINDOW + LEAD;
  for (const id of ['a', 'b', 'z']) {
    const msgs = take(id);
    assert.deepEqual(of(msgs, 'hr:event').map((m) => m.event)[0], { t: 'grid', startAt, slots: [{ id: 'a', slot: 0 }, { id: 'b', slot: 1 }, { id: 'z', slot: 2 }] });
    const s = of(msgs, 'hr:state').at(-1)!.state;
    assert.equal(s.phase, 'racing');
    assert.equal(s.config.engine, 'v8', 'everybody rides the host engine');
    assert.deepEqual(of(msgs, 'hr:invite-end'), [{ t: 'hr:invite-end', lobbyId: 'L1', reason: 'started' }]);
  }
  assert.deepEqual(of(take('c'), 'hr:invite-end'), [{ t: 'hr:invite-end', lobbyId: 'L1', reason: 'started' }]);

  // too late to join now
  qs.onRaw('c', { t: 'lobby:join', lobbyId: 'L1' });
  assert.equal(of(take('c'), 'quest:error')[0]!.code, 'lobby-closed');

  // finish reports are checked against the server clock
  ctx.t = startAt + 70_000;
  qs.onRaw('b', { t: 'hr:finish', ms: 90_000 });   // claims a finish 20 s in the future
  qs.onRaw('b', { t: 'hr:finish', ms: 5_000 });    // faster than anybody can ride the loop
  assert.deepEqual(of(take('b'), 'hr:event').map((m) => m.event), [
    { t: 'rejected', id: 'b', reason: 'that finish is in the future' },
    { t: 'rejected', id: 'b', reason: 'implausible time' },
  ]);
  qs.onRaw('b', { t: 'hr:finish', ms: 69_500 });
  assert.deepEqual(of(take('a'), 'hr:event').map((m) => m.event), [{ t: 'finished', id: 'b', ms: 69_500, place: 1 }]);
  ctx.t += 3_000;
  qs.onRaw('a', { t: 'hr:finish', ms: 72_800 });
  qs.onRaw('a', { t: 'hr:finish', ms: 72_900 });
  assert.equal(of(take('a'), 'hr:event').filter((m) => m.event.t === 'rejected').length, 1, 'a second finish is refused');
  ctx.t += 1_000;
  qs.onRaw('z', { t: 'hr:finish', ms: 73_000 });

  const out = take('z');
  const end = of(out, 'hr:state').at(-1)!.state;
  assert.equal(end.phase, 'ended');
  assert.equal(end.endReason, 'finished');
  assert.deepEqual(end.ranking, [{ id: 'b', ms: 69_500 }, { id: 'a', ms: 72_800 }, { id: 'z', ms: 73_000 }]);
  // every racer gets the standings (the final hr:state above and the 'ended' event), not the quest board's activity:result
  for (const msgs of [out, take('a'), take('b')]) {
    const ended = of(msgs, 'hr:event').find((m) => m.event.t === 'ended');
    assert.deepEqual(ended?.event, { t: 'ended', reason: 'finished', ranking: end.ranking });
    assert.equal(of(msgs, 'activity:result').length, 0);
  }
  // a finished race frees its racers at once
  assert.deepEqual(of(out, 'lobby:state').at(-1), { t: 'lobby:state', lobby: null });
  assert.equal(qs.lobbies.lobbyIdOf('a'), null);
  assert.equal(qs.lobbies.lobbyCount, 0);
});

test('hedrick-race: a join after the window is refused even before the server ticks', () => {
  const { qs, add, take, of, ctx } = setup();
  add('a'); add('b');
  qs.onRaw('a', { t: 'lobby:create', activity: 'hedrick-race', engine: 'electric' });
  take();
  ctx.t += WINDOW; // no tick in between
  qs.onRaw('b', { t: 'lobby:join', lobbyId: 'L1' });
  const b = take('b');
  assert.equal(of(b, 'quest:error')[0]!.code, 'lobby-closed');
  assert.equal(of(b, 'hr:state').length, 0, 'the latecomer never sees the grid');
  assert.equal(qs.lobbies.lobbyIdOf('b'), null);
  // the host alone races the AI as before: their grid formed with them alone
  const s = qs.lobbies.raceStateOf('L1')!;
  assert.equal(s.phase, 'racing');
  assert.deepEqual(s.players.map((p) => [p.id, p.slot]), [['a', 0]]);
});

test('hedrick-race: the host leaving hands the race on; the last one out cancels the invitation', () => {
  const { qs, add, take, of } = setup();
  add('a'); add('b'); add('c');
  qs.onRaw('a', { t: 'lobby:create', activity: 'hedrick-race', engine: 'v8' });
  qs.onRaw('b', { t: 'lobby:join', lobbyId: 'L1' });
  take();
  qs.onRaw('a', { t: 'lobby:leave' });
  assert.deepEqual(take('a'), [{ t: 'lobby:state', lobby: null }]);
  const b = take('b');
  assert.deepEqual(of(b, 'hr:event').map((m) => m.event), [{ t: 'left', id: 'a' }, { t: 'host', id: 'b' }]);
  const sb = of(b, 'hr:state').at(-1)!.state;
  assert.equal(sb.hostId, 'b');
  assert.equal(sb.config.engine, 'v8', 'the engine stays what the original host picked');
  assert.equal(of(take('c'), 'hr:invite-end').length, 0, 'the invitation is still open');

  qs.onRaw('b', { t: 'lobby:leave' });
  assert.equal(qs.lobbies.lobbyCount, 0);
  assert.deepEqual(of(take('c'), 'hr:invite-end'), [{ t: 'hr:invite-end', lobbyId: 'L1', reason: 'cancelled' }]);
  qs.onRaw('c', { t: 'lobby:join', lobbyId: 'L1' });
  assert.equal(of(take('c'), 'quest:error')[0]!.code, 'lobby-closed');
});

test('hedrick-race: the host leaving mid-race is a DNF and the others race on', () => {
  const { qs, add, take, of, ctx, run, drop } = setup();
  add('a'); add('b');
  qs.onRaw('a', { t: 'lobby:create', activity: 'hedrick-race', engine: 'electric' });
  qs.onRaw('b', { t: 'lobby:join', lobbyId: 'L1' });
  run(WINDOW + LEAD + 20_000);
  take();
  drop('a'); // disconnect
  const b = take('b');
  assert.deepEqual(of(b, 'hr:event').map((m) => m.event), [{ t: 'left', id: 'a' }, { t: 'host', id: 'b' }]);
  assert.equal(of(b, 'hr:state')[0]!.state.phase, 'racing');
  ctx.t = qs.lobbies.raceStateOf('L1')!.startAt + 80_000;
  qs.onRaw('b', { t: 'hr:finish', ms: 79_000 });
  const end = of(take('b'), 'hr:state').at(-1)!.state;
  assert.equal(end.phase, 'ended');
  assert.deepEqual(end.ranking, [{ id: 'b', ms: 79_000 }, { id: 'a', ms: null }]);
  assert.equal(qs.lobbies.lobbyCount, 0);
});

test('hedrick-race: the race closes closeAfterFirstMs after the first finish; non-finishers are DNF', () => {
  const { qs, add, take, of, ctx, run } = setup();
  add('a'); add('b');
  qs.onRaw('a', { t: 'lobby:create', activity: 'hedrick-race', engine: 'electric' });
  qs.onRaw('b', { t: 'lobby:join', lobbyId: 'L1' });
  run(WINDOW);
  const startAt = qs.lobbies.raceStateOf('L1')!.startAt;
  ctx.t = startAt + 60_000;
  qs.onRaw('a', { t: 'hr:finish', ms: 60_000 });
  take();
  run(HEDRICK_RACE_DEFAULTS.closeAfterFirstMs);
  const end = of(take('b'), 'hr:state').at(-1)!.state;
  assert.equal(end.endReason, 'time');
  assert.deepEqual(end.ranking, [{ id: 'a', ms: 60_000 }, { id: 'b', ms: null }]);
});

test('hedrick-race: alone on the server the grid forms at once (no invitation, no wait)', () => {
  const { qs, add, take, of, ctx } = setup();
  add('a');
  qs.onRaw('a', { t: 'lobby:create', activity: 'hedrick-race', engine: 'v8' });
  const a = take('a');
  assert.equal(of(a, 'hr:invite').length + of(a, 'hr:invite-end').length, 0);
  const s = of(a, 'hr:state').at(-1)!.state;
  assert.equal(s.phase, 'racing');
  assert.equal(s.startAt, ctx.t + LEAD);
});

test('hedrick-race: one gathering race at a time, a cooldown per host, host can cut the window short', () => {
  const { qs, add, take, of, ctx } = setup();
  add('a'); add('b'); add('c');
  qs.onRaw('a', { t: 'lobby:create', activity: 'hedrick-race', engine: 'v8' });
  take();
  qs.onRaw('b', { t: 'lobby:create', activity: 'hedrick-race', engine: 'electric' });
  assert.match(of(take('b'), 'quest:error')[0]!.message, /already gathering/);
  qs.onRaw('b', { t: 'lobby:start' });
  assert.equal(of(take('b'), 'quest:error')[0]!.code, 'not-in-lobby');

  qs.onRaw('a', { t: 'lobby:leave' });
  take();
  ctx.t += 1_000;
  qs.onRaw('a', { t: 'lobby:create', activity: 'hedrick-race', engine: 'v8' });
  const err = of(take('a'), 'quest:error')[0]!;
  assert.equal(err.code, 'rate-limited');
  assert.equal(qs.lobbies.lobbyCount, 0);
  // b's refused attempt did not start b's cooldown
  qs.onRaw('b', { t: 'lobby:create', activity: 'hedrick-race', engine: 'electric' });
  qs.onRaw('c', { t: 'lobby:join', lobbyId: 'L2' });
  take();
  qs.onRaw('c', { t: 'lobby:start' });
  assert.equal(of(take('c'), 'quest:error')[0]!.code, 'not-host');
  qs.onRaw('b', { t: 'lobby:start' });
  const s = of(take('b'), 'hr:state').at(-1)!.state;
  assert.equal(s.phase, 'racing');
  assert.equal(s.startAt, ctx.t + LEAD);

  ctx.t += QUEST_SERVER_LIMITS.hedrickCreateCooldownMs;
  qs.onRaw('a', { t: 'lobby:create', activity: 'hedrick-race', engine: 'v8' });
  assert.equal(of(take('a'), 'hr:state').length, 1, 'after the cooldown a new race can gather');
});

test('hedrick-race protocol: engine is required and validated, hr:finish needs a sane ms', () => {
  assert.deepEqual(parseC2SQuest({ t: 'lobby:create', activity: 'hedrick-race', engine: 'v8', junk: 1 }), { t: 'lobby:create', activity: 'hedrick-race', engine: 'v8' });
  assert.equal(parseC2SQuest({ t: 'lobby:create', activity: 'hedrick-race' }), null);
  assert.equal(parseC2SQuest({ t: 'lobby:create', activity: 'hedrick-race', engine: 'jet' }), null);
  assert.equal(parseC2SQuest({ t: 'lobby:create', activity: 'bear-tag', engine: 'v8' }), null);
  assert.deepEqual(parseC2SQuest({ t: 'hr:finish', ms: 61_234.6 }), { t: 'hr:finish', ms: 61_235 });
  for (const ms of [-1, Infinity, NaN, '60000', 4_000_000, null]) assert.equal(parseC2SQuest({ t: 'hr:finish', ms }), null, String(ms));
  assert.equal(validateC2SQuest({ t: 'lobby:create', activity: 'hedrick-race' }).ok, false);
  assert.equal(validateC2SQuest({ t: 'hr:finish', ms: 'soon' }).ok, false);
  assert.equal(validateC2SQuest({ t: 'hr:finish', ms: 70_000 }).ok, true);

  const { qs, add, take, of } = setup();
  add('a');
  qs.onRaw('a', { t: 'lobby:create', activity: 'hedrick-race', engine: 'turbo' });
  assert.equal(of(take('a'), 'quest:error')[0]!.code, 'bad-message');
  qs.onRaw('a', { t: 'hr:finish', ms: 70_000 });
  assert.equal(of(take('a'), 'quest:error')[0]!.code, 'not-in-lobby');
});

test('hub: the invitation reaches every connected player, and a newcomer during the window gets it too', () => {
  const ctx = { t: 7_000_000 };
  const hub = new Hub({ now: () => ctx.t, random: () => 0, classrooms: () => [] });
  const client = (name: string) => {
    const out: S2C[] = [];
    const conn = hub.connect({ send: (d) => out.push(JSON.parse(d)), close: () => {} });
    const send = (m: unknown) => hub.message(conn, JSON.stringify(m));
    send({ t: 'join', name, color: '#2774ae' });
    return { out, send, take: () => out.splice(0) };
  };
  const a = client('Ann'), b = client('Bob');
  a.take(); b.take();
  a.send({ t: 'lobby:create', activity: 'hedrick-race', engine: 'electric' });
  const inv = b.take().find((m) => m.t === 'hr:invite');
  assert.ok(inv && inv.t === 'hr:invite' && inv.hostName === 'Ann' && inv.closesAt === ctx.t + WINDOW);
  assert.equal(a.take().some((m) => m.t === 'hr:invite'), false);
  ctx.t += 2_000;
  const c = client('Cy');
  const late = c.take().find((m) => m.t === 'hr:invite');
  assert.ok(late && late.t === 'hr:invite' && late.lobbyId === inv.lobbyId);
  c.send({ t: 'lobby:join', lobbyId: inv.lobbyId });
  assert.ok(c.take().some((m) => m.t === 'hr:state' && m.state.players.length === 2));
  ctx.t += WINDOW;
  hub.tick();
  const grid = c.take().find((m) => m.t === 'hr:event' && m.event.t === 'grid');
  assert.ok(grid);
});
