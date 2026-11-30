// Adversarial review tests: fuzzed lobby traffic with invariants, phase-boundary races, degenerate clocks
// and configs, determinism, secrecy. No network; fake clock + fake hub from the testkit.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HideSeekState, S2CQuest, TagState } from '../../shared/quests.ts';
import type { PlayerState } from '../../shared/types.ts';
import { activityConfigsFromQuestData, fixtureActivityConfigs, HIDDEN_INTERIOR, validateC2SQuest } from '../src/quests/index.ts';
import { BUILDING, setup } from '../src/quests/testkit.ts';

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 0x100000000; };
}

type H = ReturnType<typeof setup>;

function checkInvariants(h: H, ids: readonly string[]): void {
  const lobbies = h.qs.lobbyList();
  assert.ok(lobbies.length <= 32);
  const seen = new Set<string>();
  for (const l of lobbies) {
    assert.ok(l.playerIds.length >= 1, `lobby ${l.id} has no players`);
    assert.ok(l.playerIds.length <= l.maxPlayers);
    assert.ok(l.playerIds.includes(l.hostId), `lobby ${l.id}: host ${l.hostId} is not a member`);
    for (const p of l.playerIds) {
      assert.ok(!seen.has(p), `${p} is in two lobbies`);
      seen.add(p);
      assert.equal(h.qs.lobbies.lobbyIdOf(p), l.id);
      assert.ok(h.players.has(p), `departed player ${p} still in lobby ${l.id}`);
    }
  }
  for (const id of ids) if (!seen.has(id)) assert.equal(h.qs.lobbies.lobbyIdOf(id), null);
}

/** No hs:state delivered to a seeker mid-round may reveal where an unfound hider is. */
function checkSecrecy(sent: readonly { to: string; msg: S2CQuest }[]): void {
  for (const { to, msg } of sent) {
    if (msg.t !== 'hs:state') continue;
    const s = msg.state;
    if (s.phase === 'ended' || s.seekerId !== to) continue;
    for (const p of s.players) {
      if (p.role === 'hider' && !p.found) assert.deepEqual([p.room, p.interior, p.hideRoom], [null, null, null], 'seeker was told a hider location');
    }
  }
}

function fuzz(seed: number, steps: number): string {
  const h = setup({ configs: fixtureActivityConfigs({ bearPos: [0, 0], buildings: [BUILDING], tag: { durationMs: 20_000 }, hideSeek: { hideMs: 4_000, seekMs: 10_000 } }) });
  const rnd = lcg(seed);
  const ids = Array.from({ length: 12 }, (_, i) => `p${i}`);
  for (const id of ids) h.add(id);
  const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
  const log: string[] = [];
  for (let i = 0; i < steps; i++) {
    const id = pick(ids);
    const r = rnd();
    if (!h.players.has(id)) { if (r < 0.5) h.add(id); continue; }
    const lobbyIds = h.qs.lobbyList().map((l) => l.id);
    if (r < 0.08) h.qs.onRaw(id, { t: 'lobby:create', activity: rnd() < 0.5 ? 'bear-tag' : 'hide-seek', seed: Math.floor(rnd() * 1000) });
    else if (r < 0.22) h.qs.onRaw(id, { t: 'lobby:join', lobbyId: lobbyIds.length > 0 && rnd() < 0.9 ? pick(lobbyIds) : 'Lzz' });
    else if (r < 0.27) h.qs.onRaw(id, { t: 'lobby:leave' });
    else if (r < 0.37) h.qs.onRaw(id, rnd() < 0.5 ? { t: 'lobby:start' } : { t: 'lobby:start', seekerId: pick(ids) });
    else if (r < 0.41) h.qs.onRaw(id, { t: 'lobby:again' });
    else if (r < 0.53) h.qs.onRaw(id, { t: 'tag:claim', targetId: pick(ids) });
    else if (r < 0.65) h.qs.onRaw(id, { t: 'hs:found', targetId: pick(ids) });
    else if (r < 0.85) {
      const indoor = rnd() < 0.6;
      h.move(id, {
        zone: rnd() < 0.95 ? 'ucla' : 'rosebowl', interior: indoor ? (rnd() < 0.9 ? BUILDING.id : 'way/other') : null,
        room: indoor && rnd() < 0.8 ? pick([...BUILDING.classroomIds, 'ELSE-1']) : null,
        p: [Math.floor(rnd() * 8) - 4, 0, Math.floor(rnd() * 8) - 4],
      });
    } else if (r < 0.88) h.drop(id);
    else if (r < 0.9) h.qs.onRaw(id, { t: 'rush:opt', in: rnd() < 0.5 });
    else if (r < 0.92) h.qs.onRaw(id, { t: pick(['lobby:join', 'tag:claim', 'quest:done', 'lobby:create']), lobbyId: {}, targetId: '\u0000', ms: -1 });
    else h.run(Math.floor(rnd() * 3_000) + 1);
    checkInvariants(h, ids);
    checkSecrecy(h.sent);
    for (const s of h.sent) log.push(`${s.to}:${JSON.stringify(s.msg)}`);
    h.clear();
  }
  // every round is time-bounded: after long enough with nobody acting, nothing is still running
  h.run(60_000);
  for (const l of h.qs.lobbyList()) assert.notEqual(l.phase, 'running', `lobby ${l.id} is stuck running`);
  h.run(11 * 60_000);
  assert.equal(h.qs.lobbies.lobbyCount, 0, 'idle lobbies are all closed');
  for (const id of ids) assert.equal(h.qs.lobbies.lobbyIdOf(id), null);
  return log.join('\n');
}

test('fuzz: random lobby traffic keeps the invariants, never throws, never leaks hider rooms, nothing sticks', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) fuzz(seed, 2_500);
});

test('determinism: the same inputs give the same message stream', () => {
  const a = fuzz(99, 1_200), b = fuzz(99, 1_200);
  assert.ok(a.length > 10_000);
  assert.equal(a, b);
});

function hsStarted(opts: Parameters<typeof setup>[0] = {}) {
  const h = setup(opts);
  for (const id of ['s', 'x', 'y']) h.add(id);
  h.qs.onRaw('s', { t: 'lobby:create', activity: 'hide-seek', seed: 0 });
  h.qs.onRaw('x', { t: 'lobby:join', lobbyId: 'L1' });
  h.qs.onRaw('y', { t: 'lobby:join', lobbyId: 'L1' });
  h.qs.onRaw('s', { t: 'lobby:start', seekerId: 's' });
  const state = (): HideSeekState => h.qs.lobbies.stateOf('L1') as HideSeekState;
  return { ...h, state };
}

test('Hide and Seek: a claim right after the hiding->seeking boundary (before any tick) still gets the distance check', () => {
  const h = hsStarted();
  const room = BUILDING.classroomIds[0]!;
  h.move('x', { interior: BUILDING.id, room, p: [0, 0, 0] });
  h.move('y', { interior: BUILDING.id, room: BUILDING.classroomIds[1]!, p: [5, 0, 5] });
  // the seeker reports the same room id from 500 m away (a lying client)
  h.move('s', { interior: BUILDING.id, room, p: [500, 0, 0] });
  assert.equal(h.state().phase, 'hiding');
  h.ctx.t += 45_000 + 10; // past the boundary, no tick yet
  h.clear();
  h.qs.onRaw('s', { t: 'hs:found', targetId: 'x' });
  assert.equal(h.state().phase, 'seeking');
  assert.equal(h.state().players.find((p) => p.id === 'x')!.found, false, 'a far-away seeker must not find the hider');
  const rej = h.of(h.take('s'), 'hs:event').filter((m) => m.event.t === 'rejected');
  assert.equal(rej.length, 1);
  // honest claim works
  h.move('s', { interior: BUILDING.id, room, p: [2, 0, 0] });
  h.ctx.t += 1_000;
  h.qs.onRaw('s', { t: 'hs:found', targetId: 'x' });
  assert.equal(h.state().players.find((p) => p.id === 'x')!.found, true);
});

test('Hide and Seek: redactSnap hides exactly the unfound hiders from the seeker and nobody else', () => {
  const h = hsStarted();
  h.move('x', { interior: BUILDING.id, room: BUILDING.classroomIds[0]!, p: [1, 0, 1] });
  const roster = [...h.players.values()] as PlayerState[];
  const forSeeker = h.qs.redactSnap('s', roster);
  assert.notEqual(forSeeker, roster);
  for (const p of forSeeker) {
    if (p.id === 's') assert.equal(p.interior, null);
    else assert.deepEqual([p.interior, p.room, p.p], [HIDDEN_INTERIOR, null, [0, 0, 0]]);
  }
  assert.equal(h.players.get('x')!.interior, BUILDING.id, 'the roster itself is not mutated');
  assert.equal(h.qs.redactSnap('x', roster), roster);
  assert.equal(h.qs.redactSnap('nobody', roster), roster);
  h.drop('s'); // seeker gone -> round over -> nothing hidden
  assert.equal(h.qs.redactSnap('x', roster), roster);
});

function tagPlaying() {
  const h = setup();
  for (const id of ['a', 'b', 'c']) h.add(id);
  h.qs.onRaw('a', { t: 'lobby:create', activity: 'bear-tag', seed: 3 });
  h.qs.onRaw('b', { t: 'lobby:join', lobbyId: 'L1' });
  h.qs.onRaw('c', { t: 'lobby:join', lobbyId: 'L1' });
  h.qs.onRaw('a', { t: 'lobby:start' });
  h.run(5_000);
  const state = (): TagState => h.qs.lobbies.stateOf('L1') as TagState;
  assert.equal(state().phase, 'playing');
  const it = state().itId!;
  const [r1, r2] = ['a', 'b', 'c'].filter((id) => id !== it) as [string, string];
  h.run(3_000); // freeze over
  return { ...h, state, it, r1, r2 };
}

test('Bear Tag: walking indoors ends plinth safety, and indoor positions are current (not stale outdoor ones)', () => {
  const h = tagPlaying();
  h.at(h.it, 2, 0);
  h.at(h.r1, 0, 0); // on the plinth: safe
  assert.ok(h.state().players.find((p) => p.id === h.r1)!.safeUntil > h.ctx.t);
  const readyAt = h.state().players.find((p) => p.id === h.r1)!.safeReadyAt;
  // both step into a building whose local coordinates happen to coincide with the statue
  h.move(h.r1, { interior: 'way/7', room: null, p: [0.5, 0, 0.5] });
  h.move(h.it, { interior: 'way/7', room: null, p: [1, 0, 1] });
  const pl = h.state().players.find((p) => p.id === h.r1)!;
  assert.deepEqual(pl.p, [0.5, 0, 0.5], 'the indoor position was fed to the state machine');
  assert.equal(pl.safeUntil, 0);
  assert.equal(pl.safeReadyAt, readyAt, 'the cooldown is neither reset nor extended by indoor moves');
  h.clear();
  h.qs.onRaw(h.it, { t: 'tag:claim', targetId: h.r1 });
  assert.equal(h.state().itId, h.r1, 'tag inside the same building succeeds');
  assert.equal(h.of(h.take(), 'tag:event').some((m) => m.event.t === 'safe'), false);
});

test('Bear Tag: a huge clock jump ends the round cleanly; scores stay finite', () => {
  const h = tagPlaying();
  h.ctx.t += 1e12;
  h.qs.tick(h.ctx.t);
  const s = h.state();
  assert.equal(s.phase, 'ended');
  assert.equal(s.endReason, 'time');
  for (const r of s.ranking!) assert.ok(Number.isFinite(r.itMs) && r.itMs <= 180_000);
  const res = h.of(h.take('a'), 'activity:result');
  assert.equal(res.length, 1);
  assert.equal(res[0]!.ranking.length, 3);
  // zero dt and a clock going backwards are harmless
  h.qs.tick(h.ctx.t); h.qs.tick(h.ctx.t - 5_000); h.qs.tick(NaN); h.qs.tick(Infinity);
  assert.equal(h.state().phase, 'ended');
});

test('degenerate clocks and configs cannot create zombie lobbies', () => {
  const h = setup();
  h.add('a'); h.add('b');
  h.ctx.t = NaN;
  h.qs.onRaw('a', { t: 'lobby:create', activity: 'bear-tag' });
  assert.equal(h.qs.lobbies.lobbyCount, 0);
  assert.equal(h.qs.lobbies.lobbyIdOf('a'), null);
  h.ctx.t = 1_000_000;

  for (const tag of [{ durationMs: NaN }, { durationMs: 0 }, { durationMs: Infinity }, { tagRadius: NaN }, { countdownMs: -1 }]) {
    const g = setup({ configs: fixtureActivityConfigs({ tag }) });
    g.add('a');
    g.qs.onRaw('a', { t: 'lobby:create', activity: 'bear-tag' });
    assert.equal(g.qs.lobbies.lobbyCount, 0, JSON.stringify(tag));
    assert.equal(g.of(g.take('a'), 'quest:error')[0]!.code, 'rejected');
  }
  for (const hideSeek of [{ seekMs: NaN }, { classroomIds: [] as string[] }, { hideMs: -5 }]) {
    const g = setup({ configs: fixtureActivityConfigs({ buildings: [BUILDING], hideSeek }) });
    g.add('a');
    g.qs.onRaw('a', { t: 'lobby:create', activity: 'hide-seek' });
    assert.equal(g.qs.lobbies.lobbyCount, 0, JSON.stringify(hideSeek));
  }
  // maxPlayers 1 / NaN is clamped to a startable lobby (min 2, max >= 2)
  const g = setup({ configs: fixtureActivityConfigs({ tag: { maxPlayers: 1, minPlayers: NaN } }) });
  g.add('a'); g.add('b');
  g.qs.onRaw('a', { t: 'lobby:create', activity: 'bear-tag' });
  g.qs.onRaw('b', { t: 'lobby:join', lobbyId: 'L1' });
  g.qs.onRaw('a', { t: 'lobby:start' });
  assert.equal(g.qs.lobbies.infoOf('L1')!.phase, 'running');
  // a provider that throws
  const t = setup({ configs: { bearTag: () => { throw new Error('boom'); }, hideSeek: () => { throw new Error('boom'); } } });
  t.add('a');
  t.qs.onRaw('a', { t: 'lobby:create', activity: 'hide-seek' });
  assert.equal(t.qs.lobbies.lobbyCount, 0);
});

test('empty world data: activities are refused with a reason, nothing is created', () => {
  const h = setup({ configs: activityConfigsFromQuestData(() => null) });
  h.add('a');
  h.qs.onRaw('a', { t: 'lobby:create', activity: 'bear-tag' });
  h.qs.onRaw('a', { t: 'lobby:create', activity: 'hide-seek', buildingId: 'way/1' });
  const errs = h.of(h.take('a'), 'quest:error');
  assert.equal(errs.length, 2);
  for (const e of errs) { assert.equal(e.code, 'rejected'); assert.ok(e.message.length > 0); }
  assert.equal(h.qs.lobbies.lobbyCount, 0);
  const empty = setup({ configs: activityConfigsFromQuestData({ buildings: [], classrooms: [], pois: [] } as never) });
  empty.add('a');
  assert.doesNotThrow(() => empty.qs.onRaw('a', { t: 'lobby:create', activity: 'hide-seek' }));
  assert.doesNotThrow(() => empty.qs.onRaw('a', { t: 'lobby:create', activity: 'bear-tag' }));
  for (const l of empty.qs.lobbyList()) assert.ok(l.playerIds.length === 1);
});

test('Class Rush: opting out and back in cannot farm points, and per-player limiter state is dropped on leave', () => {
  const h = setup();
  h.add('a'); h.add('b');
  h.qs.onRaw('a', { t: 'rush:opt', in: true });
  h.qs.onRaw('b', { t: 'rush:opt', in: true });
  const target = h.game.snapshot().targetClassroomId!;
  const interior = target === 'A-1' ? 'way/1' : 'way/2'; // testkit rooms: a claim must come from inside the target's building
  h.move('a', { room: target, interior }); h.move('b', { room: target, interior });
  assert.equal(h.qs.onRushClaim('a', target).ok, true);
  assert.equal(h.qs.onRushClaim('b', target).ok, true); // late claim
  const late = h.game.snapshot().scores['b']!;
  for (let i = 0; i < 3; i++) {
    h.qs.onRaw('b', { t: 'rush:opt', in: false });
    assert.equal(h.qs.onRushClaim('b', target).ok, false, 'opted-out claim');
    h.qs.onRaw('b', { t: 'rush:opt', in: true });
    h.qs.onRushClaim('b', target);
  }
  assert.ok(h.game.snapshot().scores['b']! <= late, 're-opting never yields more than one late score');
  // unknown / departed players
  assert.equal(h.qs.onRushClaim('ghost', target).ok, false);
  h.drop('a'); h.drop('b'); h.drop('b');
  assert.equal((h.qs as unknown as { limits: Map<string, unknown> }).limits.size, 0);
  assert.equal(h.game.playerCount, 0);
  h.clear();
  h.qs.onRaw('a', { t: 'lobby:list' }); h.qs.onRaw('ghost', { t: 'rush:opt', in: true });
  assert.equal((h.qs as unknown as { limits: Map<string, unknown> }).limits.size, 0, 'messages from non-players allocate nothing');
  assert.equal(h.qs.isRushOptedIn('ghost'), false);
});

test('validation: more hostile shapes', () => {
  const big = 'x'.repeat(100_000);
  const bad: unknown[] = [
    JSON.parse('{"t":"lobby:join","lobbyId":"L1","__proto__":{"t":"x"}}').__proto__, // odd object
    { t: 'lobby:join', lobbyId: big }, { t: 'lobby:join', lobbyId: 'L1\n' }, { t: 'lobby:join', lobbyId: ['L1'] },
    { t: 'lobby:join', lobbyId: 'l1' }, { t: 'lobby:join', lobbyId: 'L' }, { t: 'lobby:join', lobbyId: 'L1 ' },
    { t: 'tag:claim', targetId: big }, { t: 'tag:claim', targetId: 'a​b' }, { t: 'tag:claim', targetId: 5 },
    { t: 'hs:found', targetId: '' }, { t: 'hs:found' },
    { t: 'lobby:create', activity: 'bear-tag', seed: 1.5 }, { t: 'lobby:create', activity: 'bear-tag', seed: -1 },
    { t: 'lobby:create', activity: 'bear-tag', seed: 2 ** 32 }, { t: 'lobby:create', activity: 'constructor' },
    { t: 'lobby:create', activity: 'hide-seek', buildingId: 'way/1\u0000' }, { t: 'lobby:create', activity: 'hide-seek', buildingId: big },
    { t: 'lobby:start', seekerId: null }, { t: 'lobby:start', seekerId: {} },
    { t: 'quest:done', questId: 'constructor', ms: 60_000 }, { t: 'quest:done', questId: '__proto__', ms: 60_000 },
    { t: 'quest:done', questId: 'first-day', ms: '60000' }, { t: 'quest:done', questId: 'first-day', ms: Infinity },
    { t: 'quest:done', questId: 'first-day', ms: 1e300 }, { t: 'quest:done', questId: 'first-day', ms: 60_000, score: -1 },
    { t: 'quest:done', questId: 'bear-tag', ms: 60_000 }, { t: 'quest:done', questId: 'first-day', ms: 60_000, medal: 'gold' },
    { t: 'quest:board', questId: 'toString' }, { t: 'quest:board' },
    { t: 'rush:opt', in: 1 }, { t: 'rush:opt' }, { t: 'toString' }, { t: ['rush:opt'] }, [], 'rush:opt', null, undefined, 7,
  ];
  for (const m of bad) {
    const v = validateC2SQuest(m);
    assert.equal(v.ok, false, JSON.stringify(m)?.slice(0, 80));
    if (!v.ok) assert.ok(v.error.length > 0 && v.error.length < 120);
  }
  // unknown fields are dropped, not echoed
  const ok = validateC2SQuest({ t: 'tag:claim', targetId: 'p1', extra: big, lobbyId: 'L9' });
  assert.deepEqual(ok, { ok: true, msg: { t: 'tag:claim', targetId: 'p1' } });
});

test('leaderboard: flooding with distinct names stays bounded and sorted', () => {
  const h = setup();
  for (let i = 0; i < 60; i++) {
    const id = `f${i}`;
    h.add(id, `Name ${i}`);
    h.qs.onRaw(id, { t: 'quest:done', questId: 'photo-hunt', ms: 3_000 + ((i * 7919) % 50_000) });
    h.drop(id);
  }
  const b = h.qs.board('photo-hunt');
  assert.equal(b.length, 20);
  for (let i = 1; i < b.length; i++) assert.ok(b[i - 1]!.ms <= b[i]!.ms);
  assert.equal(h.qs.boards.size, 1);
  b.length = 0; b.push({ name: 'x', ms: 1, at: 0 });
  assert.equal(h.qs.board('photo-hunt').length, 20, 'board() returns a copy');
});
