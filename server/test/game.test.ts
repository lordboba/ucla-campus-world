import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ClassRush, type TargetRoom } from '../src/game.ts';

function setup(rooms: TargetRoom[] = [{ id: 'A-1', osmBuildingId: 'way/1' }, { id: 'B-2', osmBuildingId: 'way/2' }, { id: 'C-3' }]) {
  const ctx = { t: 1_000_000, r: 0, rooms };
  const game = new ClassRush({ now: () => ctx.t, random: () => ctx.r, classrooms: () => ctx.rooms });
  return { ctx, game };
}
const inRoom = (room: string | null, zone: 'ucla' | 'rosebowl' = 'ucla') => ({ zone, room });

test('idle until the first player joins; nothing ticks with zero players', () => {
  const { ctx, game } = setup();
  assert.equal(game.snapshot().targetClassroomId, null);
  assert.equal(game.snapshot().round, 0);
  ctx.t += 10 * 60_000;
  assert.deepEqual(game.tick(), []);
  assert.equal(game.snapshot().round, 0);

  const u = game.addPlayer('p1');
  assert.equal(u?.event, 'round-start');
  assert.deepEqual(u?.game, { round: 1, targetClassroomId: 'A-1', endsAt: ctx.t + 180_000, scores: { p1: 0 } });
  assert.equal(game.addPlayer('p2'), null);
  assert.deepEqual(game.snapshot().scores, { p1: 0, p2: 0 });
});

test('target selection prefers classrooms with osmBuildingId and avoids repeats', () => {
  const { ctx, game } = setup();
  ctx.r = 0.999;
  game.addPlayer('p1');
  assert.equal(game.snapshot().targetClassroomId, 'B-2'); // C-3 (unmapped) is never picked
  for (let i = 0; i < 6; i++) {
    const prev = game.snapshot().targetClassroomId;
    ctx.t += 180_000;
    const ups = game.tick();
    assert.deepEqual(ups.map((u) => u.event), ['round-timeout', 'round-start']);
    const next = game.snapshot().targetClassroomId;
    assert.notEqual(next, prev);
    assert.ok(next === 'A-1' || next === 'B-2');
  }
});

test('falls back to unmapped rooms, then to the built-in list', () => {
  const a = setup([{ id: 'X-1' }]);
  a.game.addPlayer('p1');
  assert.equal(a.game.snapshot().targetClassroomId, 'X-1');
  const b = setup([]);
  b.game.addPlayer('p1');
  assert.equal(b.game.snapshot().targetClassroomId, 'BOELTER-3400');
});

test('timeout after 3 minutes starts a new round and keeps scores', () => {
  const { ctx, game } = setup();
  game.addPlayer('p1');
  ctx.t += 179_999;
  assert.deepEqual(game.tick(), []);
  ctx.t += 1;
  const [timeout, start] = game.tick();
  assert.equal(timeout!.event, 'round-timeout');
  assert.equal(timeout!.game.round, 1);
  assert.equal(start!.event, 'round-start');
  assert.equal(start!.game.round, 2);
  assert.equal(start!.game.endsAt, ctx.t + 180_000);
  assert.equal(start!.game.lastWinner, undefined);
});

test('claim rules: must be in the target room, in zone ucla, naming the target', () => {
  const { game } = setup();
  game.addPlayer('p1');
  assert.deepEqual(game.claim('ghost', 'A-1', inRoom('A-1')), { ok: false, reason: 'not in the game' });
  assert.equal(game.claim('p1', 'B-2', inRoom('B-2')).ok, false);          // wrong classroom
  assert.equal(game.claim('p1', 'A-1', inRoom(null)).ok, false);           // not in a room
  assert.equal(game.claim('p1', 'A-1', inRoom('B-2')).ok, false);          // in another room
  assert.equal(game.claim('p1', 'A-1', inRoom('A-1', 'rosebowl')).ok, false); // wrong zone
  assert.deepEqual(game.snapshot().scores, { p1: 0 });
  const win = game.claim('p1', 'A-1', inRoom('A-1'));
  assert.ok(win.ok && win.kind === 'win' && win.points === 100);
});

test('first claim +100, later arrivals +25 once each, 8 s intermission, then a new round', () => {
  const { ctx, game } = setup();
  for (const id of ['p1', 'p2', 'p3']) game.addPlayer(id);
  ctx.t += 30_000;
  const win = game.claim('p2', 'A-1', inRoom('A-1'));
  assert.ok(win.ok);
  assert.equal(win.update.event, 'round-won');
  assert.deepEqual(win.update.game, {
    round: 1, targetClassroomId: 'A-1', endsAt: ctx.t + 8_000, scores: { p1: 0, p2: 100, p3: 0 }, lastWinner: 'p2',
  });
  assert.equal(game.currentPhase, 'intermission');

  assert.deepEqual(game.claim('p2', 'A-1', inRoom('A-1')), { ok: false, reason: 'already claimed this round' });
  ctx.t += 3_000;
  const late = game.claim('p1', 'A-1', inRoom('A-1'));
  assert.ok(late.ok && late.kind === 'late');
  assert.equal(late.update.event, undefined);
  assert.equal(game.claim('p1', 'A-1', inRoom('A-1')).ok, false);
  assert.deepEqual(game.snapshot().scores, { p1: 25, p2: 100, p3: 0 });

  ctx.t += 4_999;
  assert.deepEqual(game.tick(), []);
  ctx.t += 1;
  const ups = game.tick();
  assert.deepEqual(ups.map((u) => u.event), ['round-start']);
  assert.equal(ups[0]!.game.round, 2);
  assert.equal(ups[0]!.game.targetClassroomId, 'B-2');
  assert.equal(ups[0]!.game.lastWinner, 'p2');
  assert.deepEqual(ups[0]!.game.scores, { p1: 25, p2: 100, p3: 0 });

  // old target no longer valid; claimed set was reset
  assert.equal(game.claim('p3', 'A-1', inRoom('A-1')).ok, false);
  const w2 = game.claim('p2', 'B-2', inRoom('B-2'));
  assert.ok(w2.ok && w2.kind === 'win');
  assert.equal(game.snapshot().scores.p2, 200);
});

test('a claim arriving after the deadline but before the tick is rejected', () => {
  const { ctx, game } = setup();
  game.addPlayer('p1');
  ctx.t += 180_000;
  assert.deepEqual(game.claim('p1', 'A-1', inRoom('A-1')), { ok: false, reason: 'round is over' });
});

test('scores are removed on leave; game idles when empty and restarts on next join', () => {
  const { ctx, game } = setup();
  game.addPlayer('p1');
  game.addPlayer('p2');
  game.claim('p1', 'A-1', inRoom('A-1'));
  game.removePlayer('p1');
  assert.deepEqual(game.snapshot().scores, { p2: 0 });
  game.removePlayer('p2');
  assert.equal(game.currentPhase, 'idle');
  assert.equal(game.snapshot().targetClassroomId, null);
  ctx.t += 3_600_000;
  assert.deepEqual(game.tick(), []);
  assert.equal(game.snapshot().round, 1);
  const u = game.addPlayer('p3');
  assert.equal(u?.event, 'round-start');
  assert.equal(u?.game.round, 2);
  assert.deepEqual(u?.game.scores, { p3: 0 });
});


test('anti-spoof: claim needs the target building as interior (when reported) and a round older than minClaimMs', () => {
  let t = 1_000;
  const game = new ClassRush({ now: () => t, random: () => 0, classrooms: () => [{ id: 'A-1', osmBuildingId: 'way/1' }], minClaimMs: 3_000 });
  game.addPlayer('p1');
  const at = (interior: string | null) => ({ zone: 'ucla' as const, room: 'A-1', interior });
  t += 5_000;
  assert.deepEqual(game.claim('p1', 'A-1', at('anything')), { ok: false, reason: 'you are not in the target building' });
  assert.deepEqual(game.claim('p1', 'A-1', at(null)), { ok: false, reason: 'you are not in the target building' });
  // win -> intermission -> round 2 starts: too early for 3 s
  assert.equal(game.claim('p1', 'A-1', at('way/1')).ok, true);
  t += 8_000;
  assert.equal(game.tick()[0]?.event, 'round-start');
  t += 2_999;
  assert.deepEqual(game.claim('p1', 'A-1', at('way/1')), { ok: false, reason: 'too early' });
  t += 1;
  assert.equal(game.claim('p1', 'A-1', at('way/1')).ok, true);
  // callers that do not know the interior (the offline client) are not checked against the building
  const local = new ClassRush({ now: () => t, random: () => 0, classrooms: () => [{ id: 'A-1', osmBuildingId: 'way/1' }] });
  local.addPlayer('me');
  assert.equal(local.claim('me', 'A-1', { zone: 'ucla', room: 'A-1' }).ok, true);
});
