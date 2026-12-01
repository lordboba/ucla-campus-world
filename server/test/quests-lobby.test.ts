import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QUEST_LIMITS } from '../../shared/quests.ts';
import { QUEST_SERVER_LIMITS, fixtureActivityConfigs } from '../src/quests/index.ts';
import { BUILDING, setup } from '../src/quests/testkit.ts';

test('lobby lifecycle: create, list, join, leave, host migration, deletion when empty', () => {
  const { qs, add, take, of } = setup();
  add('a'); add('b'); add('c'); add('z');
  qs.onRaw('a', { t: 'lobby:create', activity: 'bear-tag', seed: 5 });
  const created = take('a');
  const info = of(created, 'lobby:state')[0]!.lobby!;
  assert.deepEqual(info, { id: 'L1', activity: 'bear-tag', hostId: 'a', playerIds: ['a'], maxPlayers: 16, phase: 'lobby' });
  assert.deepEqual(of(created, 'tag:event').map((e) => e.event.t), ['joined', 'host']);
  assert.equal(of(created, 'tag:state')[0]!.state.phase, 'lobby');

  qs.onRaw('z', { t: 'lobby:list' });
  assert.deepEqual(take('z'), [{ t: 'lobby:list', lobbies: [info] }]);

  qs.onRaw('b', { t: 'lobby:join', lobbyId: 'L1' });
  qs.onRaw('c', { t: 'lobby:join', lobbyId: 'L1' });
  assert.deepEqual(of(take('c'), 'lobby:state')[0]!.lobby!.playerIds, ['a', 'b', 'c']);
  assert.deepEqual(of(take('a'), 'lobby:state').map((m) => m.lobby!.playerIds.length), [2, 3]);
  assert.equal(qs.lobbies.lobbyIdOf('b'), 'L1');
  take();

  // joining the lobby you are already in just re-sends it; a second lobby is refused
  qs.onRaw('b', { t: 'lobby:join', lobbyId: 'L1' });
  assert.deepEqual(take('b').map((m) => m.t), ['lobby:state']);
  qs.onRaw('b', { t: 'lobby:create', activity: 'hide-seek' });
  assert.equal(of(take('b'), 'quest:error')[0]!.code, 'rejected');
  assert.equal(qs.lobbies.lobbyCount, 1);

  // host leaves -> next in join order becomes host
  qs.onRaw('a', { t: 'lobby:leave' });
  assert.deepEqual(take('a'), [{ t: 'lobby:state', lobby: null }]);
  const b = take('b');
  assert.deepEqual(of(b, 'tag:event').map((e) => e.event), [{ t: 'left', id: 'a' }, { t: 'host', id: 'b' }]);
  assert.deepEqual(of(b, 'lobby:state')[0]!.lobby, { ...info, hostId: 'b', playerIds: ['b', 'c'] });
  assert.equal(qs.lobbies.lobbyIdOf('a'), null);

  qs.onRaw('a', { t: 'lobby:leave' });
  assert.equal(of(take('a'), 'quest:error')[0]!.code, 'not-in-lobby');

  qs.onRaw('b', { t: 'lobby:leave' });
  qs.onRaw('c', { t: 'lobby:leave' });
  assert.equal(qs.lobbies.lobbyCount, 0);
  assert.deepEqual(qs.lobbyList(), []);
  qs.onRaw('z', { t: 'lobby:join', lobbyId: 'L1' });
  assert.equal(of(take('z'), 'quest:error')[0]!.code, 'lobby-closed');
});

test('start rules: host only, minimum players, hide-seek seeker must be a member', () => {
  const { qs, add, take, of } = setup();
  add('a'); add('b'); add('x');
  qs.onRaw('x', { t: 'lobby:start' });
  assert.equal(of(take('x'), 'quest:error')[0]!.code, 'not-in-lobby');
  qs.onRaw('x', { t: 'lobby:again' });
  assert.equal(of(take('x'), 'quest:error')[0]!.code, 'not-in-lobby');
  qs.onRaw('a', { t: 'lobby:create', activity: 'hide-seek', buildingId: BUILDING.id });
  const info = of(take('a'), 'lobby:state')[0]!.lobby!;
  assert.equal(info.buildingId, BUILDING.id);
  assert.equal(info.buildingName, 'Test Hall');
  assert.equal(info.maxPlayers, 12);
  qs.onRaw('a', { t: 'lobby:start' });
  const e = of(take('a'), 'quest:error')[0]!;
  assert.equal(e.code, 'rejected');
  assert.match(e.message, /at least 2/);
  qs.onRaw('b', { t: 'lobby:join', lobbyId: info.id });
  take();
  qs.onRaw('b', { t: 'lobby:start' });
  assert.equal(of(take('b'), 'quest:error')[0]!.code, 'not-host');
  qs.onRaw('a', { t: 'lobby:start', seekerId: 'x' });
  assert.match(of(take('a'), 'quest:error')[0]!.message, /not in this lobby/);
  qs.onRaw('a', { t: 'lobby:again' });
  assert.match(of(take('a'), 'quest:error')[0]!.message, /not ended/);
  qs.onRaw('a', { t: 'lobby:start', seekerId: 'b' });
  const msgs = take('a');
  assert.deepEqual(of(msgs, 'hs:event').map((m) => m.event.t), ['hiding']);
  assert.equal(of(msgs, 'lobby:state')[0]!.lobby!.phase, 'running');
  qs.onRaw('a', { t: 'lobby:start' });
  assert.match(of(take('a'), 'quest:error')[0]!.message, /already started/);
  // nobody can join a running round
  qs.onRaw('x', { t: 'lobby:join', lobbyId: info.id });
  assert.equal(of(take('x'), 'quest:error')[0]!.code, 'lobby-closed');
});

test('capacity: lobby-full at maxPlayers, maxPlayers clamped to QUEST_LIMITS, lobby count capped', () => {
  const big = setup({ configs: fixtureActivityConfigs({ tag: { maxPlayers: 500, minPlayers: 0 } }) });
  for (let i = 0; i < 18; i++) big.add(`p${i}`);
  big.qs.onRaw('p0', { t: 'lobby:create', activity: 'bear-tag' });
  assert.equal(big.qs.lobbyList()[0]!.maxPlayers, QUEST_LIMITS.maxLobbyPlayers);
  for (let i = 1; i < 16; i++) big.qs.onRaw(`p${i}`, { t: 'lobby:join', lobbyId: 'L1' });
  assert.equal(big.qs.lobbyList()[0]!.playerIds.length, 16);
  big.take();
  big.qs.onRaw('p16', { t: 'lobby:join', lobbyId: 'L1' });
  assert.equal(big.of(big.take('p16'), 'quest:error')[0]!.code, 'lobby-full');
  assert.equal(big.qs.lobbies.lobbyIdOf('p16'), null);

  const many = setup({ server: { maxLobbies: 3 } });
  for (let i = 0; i < 5; i++) { many.add(`p${i}`); many.qs.onRaw(`p${i}`, { t: 'lobby:create', activity: 'bear-tag' }); }
  assert.equal(many.qs.lobbies.lobbyCount, 3);
  assert.equal(many.of(many.take('p4'), 'quest:error')[0]!.code, 'rejected');
  assert.deepEqual(many.qs.lobbyList().map((l) => l.id), ['L1', 'L2', 'L3']);
});

test('unavailable activities are refused with the generator reason', () => {
  const { qs, add, take, of } = setup({ configs: { bearTag: () => 'bear-tag: the Bruin Bear statue POI is not in the data', hideSeek: () => { throw new Error('boom'); } } });
  add('a');
  qs.onRaw('a', { t: 'lobby:create', activity: 'bear-tag' });
  assert.match(of(take('a'), 'quest:error')[0]!.message, /Bruin Bear/);
  qs.onRaw('a', { t: 'lobby:create', activity: 'hide-seek' });
  assert.equal(of(take('a'), 'quest:error')[0]!.code, 'rejected');
  assert.equal(qs.lobbies.lobbyCount, 0);
  const real = setup();
  real.add('a');
  real.qs.onRaw('a', { t: 'lobby:create', activity: 'hide-seek', buildingId: 'way/404' });
  assert.equal(real.of(real.take('a'), 'quest:error')[0]!.code, 'rejected');
});

test('idle lobbies are closed after QUEST_LIMITS.lobbyIdleCloseMs; running ones are not', () => {
  const { qs, add, take, of, run } = setup({ configs: fixtureActivityConfigs({ tag: { durationMs: 20 * 60_000 } }) });
  add('a'); add('b'); add('c'); add('d');
  qs.onRaw('a', { t: 'lobby:create', activity: 'bear-tag' });
  qs.onRaw('b', { t: 'lobby:join', lobbyId: 'L1' });
  qs.onRaw('c', { t: 'lobby:create', activity: 'bear-tag' });
  qs.onRaw('d', { t: 'lobby:join', lobbyId: 'L2' });
  qs.onRaw('c', { t: 'lobby:start' });
  run(QUEST_LIMITS.lobbyIdleCloseMs - 1_000);
  assert.equal(qs.lobbies.lobbyCount, 2);
  take();
  run(1_000);
  assert.deepEqual(qs.lobbyList().map((l) => l.id), ['L2']); // L2 is mid-round (20 min game)
  for (const id of ['a', 'b']) {
    const m = take(id);
    assert.deepEqual(of(m, 'lobby:state'), [{ t: 'lobby:state', lobby: null }]);
    assert.equal(of(m, 'quest:error')[0]!.code, 'lobby-closed');
    assert.equal(qs.lobbies.lobbyIdOf(id), null);
  }
  // an ended lobby also idles out
  run(11 * 60_000);
  assert.equal(qs.lobbies.infoOf('L2')?.phase, 'ended');
  run(QUEST_LIMITS.lobbyIdleCloseMs);
  assert.equal(qs.lobbies.lobbyCount, 0);
});

test('anti-spam: lobby operations, lobby creation and claims are rate-limited per player; leaving never is', () => {
  const { qs, add, take, of, ctx } = setup();
  add('a'); add('b');
  for (let i = 0; i < QUEST_SERVER_LIMITS.opsBurst; i++) qs.onRaw('a', { t: 'lobby:list' });
  assert.equal(of(take('a'), 'lobby:list').length, QUEST_SERVER_LIMITS.opsBurst);
  qs.onRaw('a', { t: 'lobby:list' });
  assert.deepEqual(take('a'), [{ t: 'quest:error', code: 'rate-limited', message: 'slow down a little' }]);
  qs.onRaw('b', { t: 'lobby:list' }); // limits are per player
  assert.equal(of(take('b'), 'lobby:list').length, 1);
  ctx.t += QUEST_SERVER_LIMITS.opsWindowMs;

  for (let i = 0; i < QUEST_SERVER_LIMITS.createBurst; i++) {
    qs.onRaw('a', { t: 'lobby:create', activity: 'bear-tag' });
    qs.onRaw('a', { t: 'lobby:leave' });
  }
  take();
  qs.onRaw('a', { t: 'lobby:create', activity: 'bear-tag' });
  assert.equal(of(take('a'), 'quest:error')[0]!.code, 'rate-limited');
  assert.equal(qs.lobbies.lobbyCount, 0);

  ctx.t += QUEST_SERVER_LIMITS.createWindowMs;
  qs.onRaw('a', { t: 'lobby:create', activity: 'bear-tag' });
  take();
  for (let i = 0; i < QUEST_LIMITS.claimsPerSecond; i++) qs.onRaw('a', { t: 'tag:claim', targetId: 'b' });
  assert.equal(of(take('a'), 'tag:event').length, QUEST_LIMITS.claimsPerSecond); // each one rejected by the rules
  qs.onRaw('a', { t: 'tag:claim', targetId: 'b' });
  qs.onRaw('a', { t: 'hs:found', targetId: 'b' });
  assert.deepEqual(of(take('a'), 'quest:error').map((e) => e.code), ['rate-limited', 'rate-limited']);
  for (let i = 0; i < 50; i++) qs.onRaw('a', { t: 'lobby:leave' });
  assert.equal(qs.lobbies.lobbyCount, 0);
  // per-player limiter state is dropped on disconnect
  qs.onLeave('a');
  qs.onRaw('a', { t: 'tag:claim', targetId: 'b' });
  assert.equal(of(take('a'), 'quest:error')[0]!.code, 'not-in-lobby');
});

test('claims for the wrong activity / outside a lobby are refused', () => {
  const { qs, add, take, of } = setup();
  add('a'); add('b');
  qs.onRaw('a', { t: 'hs:found', targetId: 'b' });
  assert.equal(of(take('a'), 'quest:error')[0]!.code, 'not-in-lobby');
  qs.onRaw('a', { t: 'lobby:create', activity: 'bear-tag' });
  take();
  qs.onRaw('a', { t: 'hs:found', targetId: 'b' });
  assert.equal(of(take('a'), 'quest:error')[0]!.code, 'not-in-lobby');
  qs.onRaw('a', { t: 'tag:claim', targetId: 'b' });
  assert.deepEqual(of(take('a'), 'tag:event')[0]!.event, { t: 'rejected', id: 'a', reason: 'no round is being played' });
});

test('a lobby seed is drawn from the injected random when the client sends none', () => {
  const { qs, add, ctx } = setup();
  add('a'); add('b');
  ctx.r = 0.5;
  qs.onRaw('a', { t: 'lobby:create', activity: 'bear-tag' });
  assert.equal(qs.lobbies.stateOf('L1')!.config.seed, 0x80000000);
  ctx.r = 1; // out-of-range generators are clamped
  qs.onRaw('b', { t: 'lobby:create', activity: 'bear-tag' });
  const seed = qs.lobbies.stateOf('L2')!.config.seed;
  assert.ok(Number.isInteger(seed) && seed >= 0 && seed <= QUEST_LIMITS.maxSeed);
});
