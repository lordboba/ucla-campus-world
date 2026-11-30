import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMPTY_GAME, QUEST_SERVER_LIMITS } from '../src/quests/index.ts';
import { setup } from '../src/quests/testkit.ts';

test('Class Rush is off by default: no round, no messages, claims refused', () => {
  const { qs, game, add, move, run, sent } = setup();
  add('a'); add('b');
  run(10 * 60_000);
  assert.equal(sent.length, 0);
  assert.equal(game.currentPhase, 'idle');
  assert.equal(game.snapshot().round, 0);
  assert.deepEqual(qs.gameFor('a'), EMPTY_GAME);
  move('a', { room: 'A-1' });
  const res = qs.onRushClaim('a', 'A-1');
  assert.deepEqual(res, { ok: false, reason: 'opt in to Class Rush first' });
  assert.equal(sent.length, 0);
});

test('opting in starts a round; only opted-in players get rush:state and appear in scores', () => {
  const { qs, game, add, take, of, ctx } = setup();
  add('a'); add('b'); add('c');
  qs.onRaw('a', { t: 'rush:opt', in: true });
  const a1 = of(take('a'), 'rush:state');
  assert.equal(a1.length, 1);
  assert.deepEqual(a1[0], { t: 'rush:state', optedIn: true, players: 1, event: 'round-start', game: { round: 1, targetClassroomId: 'A-1', endsAt: ctx.t + 180_000, scores: { a: 0 } } });
  assert.deepEqual(take('b'), []);
  assert.deepEqual(take('c'), []);
  assert.equal(game.currentPhase, 'active');

  qs.onRaw('b', { t: 'rush:opt', in: true });
  const a2 = of(take('a'), 'rush:state'), b2 = of(take('b'), 'rush:state');
  assert.deepEqual(a2[0]!.game!.scores, { a: 0, b: 0 });
  assert.equal(a2[0]!.event, undefined); // no new round: one was already running
  assert.deepEqual(b2, a2);
  assert.deepEqual(take('c'), []);
  assert.equal(qs.isRushOptedIn('a') && qs.isRushOptedIn('b'), true);
  assert.equal(qs.isRushOptedIn('c'), false);
  assert.deepEqual(qs.gameFor('c'), EMPTY_GAME);
  assert.equal(qs.gameFor('a').targetClassroomId, 'A-1');

  // repeating the current choice only re-sends your own state
  qs.onRaw('a', { t: 'rush:opt', in: true });
  assert.equal(take('a').length, 1);
  assert.deepEqual(take('b'), []);
});

test('claims: opted-in winner scores, broadcast goes to opted-in players only; opted-out player cannot claim', () => {
  const { qs, add, move, take, of } = setup();
  add('a'); add('b'); add('c');
  qs.onRaw('a', { t: 'rush:opt', in: true });
  qs.onRaw('b', { t: 'rush:opt', in: true });
  take();
  move('c', { room: 'A-1' });
  assert.equal(qs.onRushClaim('c', 'A-1').ok, false);
  assert.equal(qs.onRushClaim('a', 'A-1').ok, false); // not in the room
  assert.deepEqual(take(), []);
  move('a', { room: 'A-1', interior: 'way/1' }); // the base game also requires being inside the target's building
  const res = qs.onRushClaim('a', 'A-1');
  assert.ok(res.ok && res.kind === 'win' && res.points === 100);
  for (const id of ['a', 'b']) {
    const m = of(take(id), 'rush:state');
    assert.equal(m.length, 1);
    assert.equal(m[0]!.event, 'round-won');
    assert.deepEqual(m[0]!.game!.scores, { a: 100, b: 0 });
    assert.equal(m[0]!.game!.lastWinner, 'a');
  }
  assert.deepEqual(take('c'), []);
  move('b', { room: 'A-1', interior: 'way/1' });
  const late = qs.onRushClaim('b', 'A-1');
  assert.ok(late.ok && late.kind === 'late');
  assert.deepEqual(of(take('a'), 'rush:state')[0]!.game!.scores, { a: 100, b: 25 });
});

test('round timers tick only while somebody is opted in; timeout and next round reach opted-in players', () => {
  const { qs, game, add, run, take, of } = setup({ roundMs: 30_000 });
  add('a'); add('b');
  qs.onRaw('a', { t: 'rush:opt', in: true });
  take();
  run(30_000);
  const m = of(take('a'), 'rush:state');
  assert.deepEqual(m.map((x) => x.event), ['round-timeout', 'round-start']);
  assert.equal(m[1]!.game!.round, 2);
  assert.deepEqual(take('b'), []);

  qs.onRaw('a', { t: 'rush:opt', in: false });
  assert.deepEqual(take('a'), [{ t: 'rush:state', optedIn: false, players: 0, game: null }]);
  assert.equal(game.currentPhase, 'idle');
  assert.equal(game.playerCount, 0);
  const round = game.snapshot().round;
  run(5 * 60_000);
  assert.equal(game.snapshot().round, round); // nothing ran
  assert.deepEqual(take(), []);

  qs.onRaw('b', { t: 'rush:opt', in: true }); // a fresh round for the next player
  const b = of(take('b'), 'rush:state');
  assert.equal(b[0]!.event, 'round-start');
  assert.deepEqual(b[0]!.game!.scores, { b: 0 });
  assert.deepEqual(take('a'), []);
});

test('opting out / disconnecting removes the score and tells the remaining opted-in players', () => {
  const { qs, game, add, drop, take, of } = setup();
  add('a'); add('b'); add('c');
  for (const id of ['a', 'b', 'c']) qs.onRaw(id, { t: 'rush:opt', in: true });
  take();
  qs.onRaw('c', { t: 'rush:opt', in: false });
  assert.deepEqual(take('c'), [{ t: 'rush:state', optedIn: false, players: 2, game: null }]);
  assert.deepEqual(of(take('a'), 'rush:state')[0]!.game!.scores, { a: 0, b: 0 });
  take();
  drop('b');
  const a = of(take('a'), 'rush:state');
  assert.equal(a.length, 1);
  assert.equal(a[0]!.players, 1);
  assert.deepEqual(a[0]!.game!.scores, { a: 0 });
  assert.deepEqual(take('b'), []);
  drop('a');
  assert.equal(game.currentPhase, 'idle');
  // opting out twice is harmless
  add('d');
  qs.onRaw('d', { t: 'rush:opt', in: false });
  assert.deepEqual(take('d'), [{ t: 'rush:state', optedIn: false, players: 0, game: null }]);
});

test('rush:opt spam is throttled (opting out always works); without a game rush:opt is refused', () => {
  const { qs, add, take, of } = setup();
  add('a');
  for (let i = 0; i < QUEST_SERVER_LIMITS.rushOptBurst; i++) {
    qs.onRaw('a', { t: 'rush:opt', in: true });
    qs.onRaw('a', { t: 'rush:opt', in: false });
  }
  take();
  qs.onRaw('a', { t: 'rush:opt', in: true });
  assert.equal(of(take('a'), 'quest:error')[0]!.code, 'rate-limited');
  assert.equal(qs.isRushOptedIn('a'), false);
  qs.onRaw('a', { t: 'rush:opt', in: false });
  assert.equal(of(take('a'), 'rush:state').length, 1);

  const none = setup({ rush: false });
  none.add('a');
  none.qs.onRaw('a', { t: 'rush:opt', in: true });
  assert.equal(none.of(none.take('a'), 'quest:error')[0]!.code, 'rejected');
  assert.equal(none.qs.onRushClaim('a', 'A-1').ok, false);
});
