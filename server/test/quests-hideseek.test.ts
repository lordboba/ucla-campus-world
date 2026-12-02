import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HideSeekState } from '../../shared/quests.ts';
import { HIDDEN_INTERIOR } from '../src/quests/index.ts';
import { BUILDING, setup } from '../src/quests/testkit.ts';

const B = BUILDING.id;

/** a hosts and seeks; b, c (and d when asked) hide. hideMs 45 s, seekMs 120 s. */
function hiding(ids: string[] = ['a', 'b', 'c']) {
  const h = setup();
  for (const id of ids) h.add(id);
  h.qs.onRaw('a', { t: 'lobby:create', activity: 'hide-seek', buildingId: B, seed: 3 });
  for (const id of ids.slice(1)) h.qs.onRaw(id, { t: 'lobby:join', lobbyId: 'L1' });
  h.take();
  h.qs.onRaw('a', { t: 'lobby:start', seekerId: 'a' });
  const state = (): HideSeekState => h.qs.lobbies.stateOf('L1') as HideSeekState;
  const enter = (id: string, room: string | null, x = 5, interior: string | null = B): void => h.move(id, { zone: 'ucla', interior, room, p: [x, 0, 5] });
  return { ...h, state, enter };
}

test('Hide and Seek: a full round - hide, secrecy, validated finds, seeker wins', () => {
  const { qs, ctx, players, enter, run, take, of, state } = hiding();
  const t0 = ctx.t;
  const first = take('b');
  assert.deepEqual(of(first, 'hs:event').map((m) => m.event), [{ t: 'hiding', seekerId: 'a', endsAt: t0 + 45_000 }]);
  assert.equal(of(first, 'lobby:state')[0]!.lobby!.phase, 'running');
  take();

  enter('b', 'TEST-101');
  enter('c', 'TEST-102', 5, 'way/999'); // claims a room of the building while being somewhere else: does not count
  run(1_000);
  // the seeker's copy of the state hides unfound hiders; hiders see everything
  const seekerView = of(take('a'), 'hs:state').at(-1)!.state;
  assert.deepEqual(seekerView.players.find((p) => p.id === 'b'), { id: 'b', role: 'hider', interior: null, room: null, hideRoom: null, found: false });
  const hiderView = of(take('c'), 'hs:state').at(-1)!.state;
  assert.equal(hiderView.players.find((p) => p.id === 'b')!.room, 'TEST-101');
  // ... and so does the redacted position snapshot
  const roster = [...players.values()];
  assert.equal(qs.redactSnap('b', roster), roster, 'no copy for players who may see everyone');
  const red = qs.redactSnap('a', roster);
  assert.deepEqual(red.find((p) => p.id === 'b'), { ...players.get('b')!, interior: HIDDEN_INTERIOR, room: null, p: [0, 0, 0], yaw: 0, anim: 'idle' });
  assert.equal(red.find((p) => p.id === 'a'), players.get('a'));
  assert.equal(players.get('b')!.room, 'TEST-101', 'the roster itself is untouched');

  // no peeking while hiding
  enter('a', 'TEST-101');
  take();
  qs.onRaw('a', { t: 'hs:found', targetId: 'b' });
  assert.deepEqual(take(), [{ t: 'hs:event', lobbyId: 'L1', event: { t: 'rejected', id: 'a', reason: 'still counting - no peeking' } }]);
  enter('a', null);

  run(44_000);
  assert.equal(state().phase, 'seeking');
  const evs = of(take('b'), 'hs:event').map((m) => m.event);
  assert.deepEqual(evs, [{ t: 'seeking', endsAt: t0 + 45_000 + 120_000, hiding: 1 }, { t: 'found', id: 'c', reason: 'no-room' }]);
  assert.deepEqual(qs.lobbies.hiddenFrom('a'), ['b']);
  assert.equal(qs.lobbies.hiddenFrom('b'), null);
  take();

  // the seeker must really be in the room, near the hider
  qs.onRaw('a', { t: 'hs:found', targetId: 'b' });
  assert.equal((of(take('a'), 'hs:event')[0]!.event as { reason: string }).reason, 'they are not in this room');
  enter('a', 'TEST-101', 500); // says "same room" but 495 m away
  qs.onRaw('a', { t: 'hs:found', targetId: 'b' });
  assert.equal((of(take('a'), 'hs:event').at(-1)!.event as { reason: string }).reason, 'they are not in this room');
  enter('a', 'TEST-102', 8);
  qs.onRaw('a', { t: 'hs:found', targetId: 'b' });
  assert.equal((of(take('a'), 'hs:event').at(-1)!.event as { reason: string }).reason, 'they are not in this room');
  qs.onRaw('b', { t: 'hs:found', targetId: 'a' });
  assert.equal((of(take('b'), 'hs:event').at(-1)!.event as { reason: string }).reason, 'you are not the seeker');
  qs.onRaw('a', { t: 'hs:found', targetId: 'c' });
  assert.equal((of(take('a'), 'hs:event').at(-1)!.event as { reason: string }).reason, 'already found');
  assert.equal(state().players.find((p) => p.id === 'b')!.found, false);
  take();
  ctx.t += 1_000; // claims are limited to 4 per second

  enter('a', 'TEST-101', 8);
  qs.onRaw('a', { t: 'hs:found', targetId: 'b' });
  for (const id of ['a', 'b', 'c']) {
    const m = take(id);
    assert.deepEqual(of(m, 'hs:event').map((x) => x.event), [{ t: 'found', id: 'b', reason: 'found' }, { t: 'ended', reason: 'all-found', winner: 'seeker', survivors: [] }]);
    assert.equal(of(m, 'hs:state').at(-1)!.state.players.find((p) => p.id === 'b')!.room, 'TEST-101', 'everything is revealed at the end');
    assert.equal(of(m, 'lobby:state').at(-1)!.lobby!.phase, 'ended');
    assert.deepEqual(of(m, 'activity:result'), [{
      t: 'activity:result', lobbyId: 'L1', activity: 'hide-seek',
      ranking: [{ id: 'a', name: 'A', outcome: 'win', points: 140 }, { id: 'b', name: 'B', outcome: 'loss', points: 30 }, { id: 'c', name: 'C', outcome: 'loss', points: 30 }],
    }]);
  }
  assert.equal(qs.lobbies.hiddenFrom('a'), null);
  // again -> lobby, roles cleared
  qs.onRaw('a', { t: 'lobby:again' });
  assert.equal(state().phase, 'lobby');
  assert.ok(state().players.every((p) => p.role === null && !p.found));
});

test('Hide and Seek: leaving your room is being found; survivors win when the clock runs out', () => {
  const { qs, ctx, enter, run, take, of, state } = hiding(['a', 'b', 'c', 'd']);
  enter('b', 'TEST-101'); enter('c', 'TEST-201'); enter('d', 'TEST-202');
  run(45_000);
  assert.equal(state().phase, 'seeking');
  assert.deepEqual(state().players.filter((p) => p.role === 'hider').map((p) => p.hideRoom), ['TEST-101', 'TEST-201', 'TEST-202']);
  take();
  enter('c', null); // steps into the corridor
  assert.deepEqual(of(take('a'), 'hs:event').map((m) => m.event), [{ t: 'found', id: 'c', reason: 'left-room' }]);
  enter('d', 'TEST-202', 5, null); // reports "outdoors" while keeping the room id: treated as having left
  assert.deepEqual(of(take('a'), 'hs:event').map((m) => m.event), [{ t: 'found', id: 'd', reason: 'left-room' }]);
  const end = ctx.t - 0 + 120_000;
  run(119_000);
  assert.equal(state().phase, 'seeking');
  take();
  run(1_000);
  assert.ok(ctx.t <= end);
  const m = take('b');
  assert.deepEqual(of(m, 'hs:event').map((x) => x.event), [{ t: 'ended', reason: 'time', winner: 'hiders', survivors: ['b'] }]);
  assert.deepEqual(of(m, 'activity:result')[0]!.ranking, [
    { id: 'b', name: 'B', outcome: 'win', points: 150 }, { id: 'c', name: 'C', outcome: 'loss', points: 30 },
    { id: 'd', name: 'D', outcome: 'loss', points: 30 }, { id: 'a', name: 'A', outcome: 'loss', points: 0 },
  ]);
  take();
  qs.onRaw('a', { t: 'hs:found', targetId: 'b' });
  assert.equal((of(take('a'), 'hs:event')[0]!.event as { reason: string }).reason, 'no round is being played');
});

test('Hide and Seek: a find claimed just after the deadline does not count even before the next tick', () => {
  const { qs, ctx, enter, run, take, of, state } = hiding();
  enter('b', 'TEST-101'); enter('c', 'TEST-102');
  run(45_000);
  enter('a', 'TEST-101', 6);
  take();
  ctx.t += 120_000; // no tick in between
  qs.onRaw('a', { t: 'hs:found', targetId: 'b' });
  const m = take('a');
  assert.deepEqual(of(m, 'hs:event').map((x) => x.event.t), ['ended', 'rejected']);
  assert.equal(state().winner, 'hiders');
  assert.equal(of(m, 'activity:result').length, 1);
});

test('Hide and Seek: seeker disconnecting mid-game cancels the round; the lobby survives with a new host', () => {
  const { qs, enter, run, drop, take, of, state } = hiding();
  enter('b', 'TEST-101'); enter('c', 'TEST-102');
  run(50_000);
  take();
  drop('a');
  const m = take('b');
  assert.deepEqual(of(m, 'hs:event').map((x) => x.event), [
    { t: 'left', id: 'a' }, { t: 'host', id: 'b' }, { t: 'ended', reason: 'seeker-left', winner: 'none', survivors: ['b', 'c'] },
  ]);
  assert.deepEqual(of(m, 'activity:result')[0]!.ranking.map((r) => [r.id, r.outcome, r.points]), [['b', 'cancelled', 0], ['c', 'cancelled', 0]]);
  assert.deepEqual(of(m, 'lobby:state').at(-1)!.lobby, { id: 'L1', activity: 'hide-seek', hostId: 'b', playerIds: ['b', 'c'], maxPlayers: 12, phase: 'ended', buildingId: B, buildingName: 'Test Hall' });
  assert.deepEqual(take('a'), []);
  // the new host can run it again
  qs.onRaw('b', { t: 'lobby:again' });
  qs.onRaw('b', { t: 'lobby:start' });
  assert.equal(state().phase, 'hiding');
  assert.ok(['b', 'c'].includes(state().seekerId!));
});

test('Hide and Seek: hiders disconnecting - last hider gone ends the round, remaining found hiders end it as all-found', () => {
  const one = hiding(['a', 'b']);
  one.enter('b', 'TEST-101');
  one.run(10_000);
  one.take();
  one.drop('b');
  const ev = one.of(one.take('a'), 'hs:event').map((x) => x.event);
  assert.deepEqual(ev.at(-1), { t: 'ended', reason: 'not-enough-players', winner: 'none', survivors: [] });

  const two = hiding();
  two.enter('b', 'TEST-101'); two.enter('c', 'TEST-102');
  two.run(45_000);
  two.enter('b', null); // found: left-room
  two.take();
  two.qs.onRaw('c', { t: 'lobby:leave' }); // the only unfound hider walks away
  assert.deepEqual(two.take('c'), [{ t: 'lobby:state', lobby: null }]);
  const ev2 = two.of(two.take('a'), 'hs:event').map((x) => x.event);
  assert.deepEqual(ev2, [{ t: 'left', id: 'c' }, { t: 'ended', reason: 'all-found', winner: 'seeker', survivors: [] }]);
  assert.deepEqual(two.qs.lobbies.infoOf('L1')!.playerIds, ['a', 'b']);
});

test('Hide and Seek: positions at start come from the roster, not from before the player joined', () => {
  const h = setup();
  h.add('a'); h.add('b');
  // b is already sitting in a classroom when the lobby is created and never moves again
  h.move('b', { interior: B, room: 'TEST-201', p: [3, 0, 3] });
  h.qs.onRaw('a', { t: 'lobby:create', activity: 'hide-seek', buildingId: B });
  h.qs.onRaw('b', { t: 'lobby:join', lobbyId: 'L1' });
  h.qs.onRaw('a', { t: 'lobby:start', seekerId: 'a' });
  h.run(45_000);
  const s = h.qs.lobbies.stateOf('L1') as HideSeekState;
  assert.equal(s.phase, 'seeking');
  assert.equal(s.players.find((p) => p.id === 'b')!.hideRoom, 'TEST-201');
});

test('Hide and Seek: a hider is visible to the seeker only in the classroom the seeker is standing in', () => {
  const { qs, players, enter, run } = hiding();
  enter('b', 'TEST-101');
  enter('c', 'TEST-102');
  run(46_000); // seeking
  const roster = [...players.values()];
  // seeker in the corridor: both hidden
  enter('a', null);
  assert.deepEqual(qs.redactSnap('a', roster).filter((p) => p.interior === HIDDEN_INTERIOR).map((p) => p.id), ['b', 'c']);
  // seeker walks into b's room: b is shown as is, c stays hidden
  enter('a', 'TEST-101');
  const red = qs.redactSnap('a', roster);
  assert.equal(red.find((p) => p.id === 'b'), players.get('b'));
  assert.equal(red.find((p) => p.id === 'c')!.interior, HIDDEN_INTERIOR);
  // the same room id in ANOTHER building does not count
  enter('a', 'TEST-102', 5, 'way/999');
  assert.equal(qs.redactSnap('a', roster).find((p) => p.id === 'c')!.interior, HIDDEN_INTERIOR);
});

// regression (fun review r1): a round started from the Rose Bowl gave the hider 55 s to reach a campus building
test('Hide and Seek: Start is refused, with the reason, while a player is in another zone; it works once everybody is on campus', () => {
  const h = setup();
  h.add('a'); h.add('b');
  h.at('b', 0, 170, 'rosebowl');
  h.qs.onRaw('a', { t: 'lobby:create', activity: 'hide-seek', buildingId: B });
  h.qs.onRaw('b', { t: 'lobby:join', lobbyId: 'L1' });
  h.take();
  h.qs.onRaw('a', { t: 'lobby:start', seekerId: 'a' });
  const err = h.of(h.take('a'), 'quest:error');
  assert.equal(err.length, 1);
  assert.match(err[0]!.message, /Not started: B is not on the UCLA campus yet/);
  assert.equal(h.qs.lobbies.infoOf('L1')!.phase, 'lobby');
  h.at('b', 10, 10, 'ucla');
  h.qs.onRaw('a', { t: 'lobby:start', seekerId: 'a' });
  assert.equal(h.qs.lobbies.infoOf('L1')!.phase, 'running');
});
