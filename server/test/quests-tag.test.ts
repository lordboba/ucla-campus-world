import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TagState } from '../../shared/quests.ts';
import { setup } from '../src/quests/testkit.ts';

function started() {
  const h = setup();
  for (const id of ['a', 'b', 'c']) h.add(id);
  h.qs.onRaw('a', { t: 'lobby:create', activity: 'bear-tag', seed: 7 });
  h.qs.onRaw('b', { t: 'lobby:join', lobbyId: 'L1' });
  h.qs.onRaw('c', { t: 'lobby:join', lobbyId: 'L1' });
  h.take();
  h.qs.onRaw('a', { t: 'lobby:start' });
  const state = (): TagState => h.qs.lobbies.stateOf('L1') as TagState;
  return { ...h, state };
}

test('Bear Tag: a full round with a fake clock', () => {
  const { qs, ctx, at, run, take, of, state } = started();
  const t0 = ctx.t;
  const cd = take('b');
  assert.deepEqual(of(cd, 'tag:event').map((m) => m.event), [{ t: 'countdown', endsAt: t0 + 5_000 }]);
  assert.equal(of(cd, 'lobby:state')[0]!.lobby!.phase, 'running');
  run(4_000);
  assert.equal(state().phase, 'countdown');
  assert.ok(of(take('a'), 'tag:state').length >= 3, 'state is re-broadcast about once a second while running');
  take();
  run(1_000);
  assert.equal(state().phase, 'playing');
  const startEv = of(take('c'), 'tag:event').map((m) => m.event);
  assert.equal(startEv[0]!.t, 'started');
  const it1 = state().itId!;
  const [r1, r2] = ['a', 'b', 'c'].filter((id) => id !== it1) as [string, string];
  const tStart = ctx.t;
  assert.equal(state().phaseEndsAt, tStart + 180_000);

  at(it1, 50, 50); at(r1, 51, 50); at(r2, 80, 80);
  take();
  // frozen for 3 s after becoming "it"
  qs.onRaw(it1, { t: 'tag:claim', targetId: r1 });
  assert.deepEqual(take(), [{ t: 'tag:event', lobbyId: 'L1', event: { t: 'rejected', id: it1, reason: 'count to three first' } }]);
  run(3_000);
  take();
  // runners cannot tag; too far is refused; self / strangers are refused
  qs.onRaw(r1, { t: 'tag:claim', targetId: it1 });
  assert.equal((of(take(r1), 'tag:event')[0]!.event as { reason: string }).reason, 'you are not "it"');
  qs.onRaw(it1, { t: 'tag:claim', targetId: r2 });
  assert.equal((of(take(it1), 'tag:event')[0]!.event as { reason: string }).reason, 'too far away');
  qs.onRaw(it1, { t: 'tag:claim', targetId: it1 });
  qs.onRaw(it1, { t: 'tag:claim', targetId: 'stranger' });
  assert.deepEqual(of(take(it1), 'tag:event').map((m) => (m.event as { reason: string }).reason), ['no such player in this round', 'no such player in this round']);
  assert.deepEqual(take(), [], 'rejections go to the claimer only');

  // a valid tag
  qs.onRaw(it1, { t: 'tag:claim', targetId: r1 });
  const tagTime = ctx.t;
  for (const id of ['a', 'b', 'c']) {
    const m = take(id);
    assert.deepEqual(of(m, 'tag:event').map((x) => x.event), [{ t: 'tagged', by: it1, target: r1 }, { t: 'it-changed', itId: r1, reason: 'tag' }]);
    const st = of(m, 'tag:state')[0]!;
    assert.equal(st.state.itId, r1);
    assert.equal(st.serverTime, tagTime);
  }
  assert.equal(state().players.find((p) => p.id === it1)!.itMs, tagTime - tStart);

  // plinth safety: r2 reaches the Bear (0,0) and is safe for 5 s
  run(3_000);
  at(r2, 1, 1);
  assert.deepEqual(of(take('a'), 'tag:event').map((m) => m.event), [{ t: 'safe', id: r2, until: ctx.t + 5_000 }]);
  at(r1, 2, 1);
  take();
  qs.onRaw(r1, { t: 'tag:claim', targetId: r2 });
  assert.equal((of(take(r1), 'tag:event')[0]!.event as { reason: string }).reason, 'they are safe on the plinth');
  run(1_000); ctx.t += 4_500; // 5.5 s later the safety has run out
  take();
  qs.onRaw(r1, { t: 'tag:claim', targetId: r2 });
  assert.deepEqual(of(take(r1), 'tag:event').map((m) => m.event.t), ['tagged', 'it-changed']);
  assert.equal(state().itId, r2);

  // run out the clock: r2 stays "it" to the end
  run(tStart + 180_000 - ctx.t - 1_000);
  assert.equal(state().phase, 'playing');
  take();
  run(1_000);
  const s = state();
  assert.equal(s.phase, 'ended');
  assert.equal(s.endReason, 'time');
  assert.equal(s.players.reduce((n, p) => n + p.itMs, 0), 180_000, 'every millisecond of the round belongs to exactly one "it"');
  for (const id of ['a', 'b', 'c']) {
    const m = take(id);
    assert.equal(of(m, 'tag:event').at(-1)!.event.t, 'ended');
    assert.equal(of(m, 'lobby:state')[0]!.lobby!.phase, 'ended');
    const res = of(m, 'activity:result');
    assert.equal(res.length, 1);
    assert.equal(res[0]!.activity, 'bear-tag');
    const ranking = res[0]!.ranking;
    assert.deepEqual(ranking.map((r) => r.id), s.ranking!.map((r) => r.id));
    assert.deepEqual(ranking.map((r) => r.name).sort(), ['A', 'B', 'C']);
    assert.equal(ranking[0]!.id, it1); // 3 s as "it" is the least
    assert.deepEqual(ranking.map((r) => r.outcome), ['win', 'loss', 'loss']);
    assert.deepEqual(ranking.map((r) => r.points), [160, 60, 50]);
  }
  // a late claim changes nothing
  qs.onRaw(r2, { t: 'tag:claim', targetId: r1 });
  assert.equal((of(take(r2), 'tag:event')[0]!.event as { reason: string }).reason, 'no round is being played');

  // host restarts: same players, back in the lobby
  qs.onRaw('b', { t: 'lobby:again' });
  assert.equal(of(take('b'), 'quest:error')[0]!.code, 'not-host');
  qs.onRaw('a', { t: 'lobby:again' });
  const again = take('c');
  assert.equal(of(again, 'lobby:state')[0]!.lobby!.phase, 'lobby');
  assert.equal(of(again, 'tag:state')[0]!.state.players.every((p) => p.itMs === 0), true);
  qs.onRaw('a', { t: 'lobby:start' });
  assert.equal(state().phase, 'countdown');
});

test('Bear Tag: claims need the same zone and the same interior, judged on server-side positions', () => {
  const { qs, move, at, run, take, of, state } = started();
  run(5_000 + 3_000);
  const it = state().itId!;
  const [r1] = ['a', 'b', 'c'].filter((id) => id !== it) as [string];
  at(it, 50, 50);
  // same coordinates, but the runner is inside a building (interior coordinates are a different space)
  move(r1, { interior: 'way/5', p: [50, 0, 50] });
  take();
  qs.onRaw(it, { t: 'tag:claim', targetId: r1 });
  assert.deepEqual(take(), [{ t: 'tag:event', lobbyId: 'L1', event: { t: 'rejected', id: it, reason: 'too far away' } }]);
  // same coordinates in the other zone
  move(r1, { zone: 'rosebowl', interior: null, p: [50, 0, 50] });
  qs.onRaw(it, { t: 'tag:claim', targetId: r1 });
  assert.equal((of(take(it), 'tag:event')[0]!.event as { reason: string }).reason, 'too far away');
  // both inside the same interior: allowed
  move(r1, { zone: 'ucla', interior: 'way/5', p: [50, 0, 50] });
  move(it, { interior: 'way/5', p: [51, 0, 50] });
  take();
  qs.onRaw(it, { t: 'tag:claim', targetId: r1 });
  assert.deepEqual(of(take(it), 'tag:event').map((m) => m.event.t), ['tagged', 'it-changed']);
  // a client cannot claim on positions it never reported: the server only knows 4 m apart
  run(3_000);
  move(it, { interior: 'way/5', p: [55.1, 0, 50] });
  take();
  qs.onRaw(r1, { t: 'tag:claim', targetId: it });
  assert.equal((of(take(r1), 'tag:event')[0]!.event as { reason: string }).reason, 'too far away');
  move(it, { interior: 'way/5', p: [54, 0, 50] }); // exactly tagRadius 2.5 + slack 1.5
  qs.onRaw(r1, { t: 'tag:claim', targetId: it });
  assert.equal(state().itId, it);
});

test('Bear Tag: standing "on the plinth" in interior coordinates grants no safety', () => {
  const { move, at, run, take, of, state } = started();
  run(5_000);
  const it = state().itId!;
  const [r1] = ['a', 'b', 'c'].filter((id) => id !== it) as [string];
  take();
  move(r1, { interior: 'way/5', p: [0, 0, 0] });
  assert.deepEqual(of(take(), 'tag:event'), []);
  assert.equal(state().players.find((p) => p.id === r1)!.safeUntil, 0);
  at(r1, 0, 0);
  assert.equal(of(take('a'), 'tag:event')[0]!.event.t, 'safe');
});

test('Bear Tag: disconnect mid-game - "it" leaving passes the role on, too few players cancels the round', () => {
  const { qs, drop, run, take, of, state } = started();
  run(5_000 + 10_000);
  const it = state().itId!;
  const rest = ['a', 'b', 'c'].filter((id) => id !== it) as [string, string];
  take();
  drop(it);
  assert.deepEqual(take(it), [], 'nothing is sent to a player who is gone');
  const m = take(rest[0]);
  const evs = of(m, 'tag:event').map((x) => x.event);
  assert.equal(evs[0]!.t, 'left');
  const changed = evs.find((e) => e.t === 'it-changed')!;
  assert.ok(changed.t === 'it-changed' && changed.reason === 'left' && rest.includes(changed.itId));
  if (it === 'a') assert.deepEqual(evs.find((e) => e.t === 'host'), { t: 'host', id: 'b' });
  const info = of(m, 'lobby:state').at(-1)!.lobby!;
  assert.deepEqual(info.playerIds, rest);
  assert.equal(info.phase, 'running');
  assert.equal(qs.lobbies.lobbyIdOf(it), null);

  drop(rest[1]);
  const last = take(rest[0]);
  const ended = of(last, 'tag:event').map((x) => x.event).find((e) => e.t === 'ended')!;
  assert.ok(ended.t === 'ended' && ended.reason === 'not-enough-players');
  assert.deepEqual(of(last, 'activity:result')[0]!.ranking, [{ id: rest[0], name: rest[0].toUpperCase(), outcome: 'cancelled', points: 0 }]);
  assert.equal(of(last, 'lobby:state').at(-1)!.lobby!.phase, 'ended');
  drop(rest[0]);
  assert.equal(qs.lobbies.lobbyCount, 0);
});

test('Bear Tag: a non-finite position report is ignored', () => {
  const { qs, move, at, run, state } = started();
  run(8_000);
  const it = state().itId!;
  const [r1] = ['a', 'b', 'c'].filter((id) => id !== it) as [string];
  at(it, 10, 10); at(r1, 40, 40);
  move(r1, { p: [NaN, 0, 10] });
  assert.deepEqual(state().players.find((p) => p.id === r1)!.p, [40, 0, 40]);
  qs.onRaw(it, { t: 'tag:claim', targetId: r1 });
  assert.equal(state().itId, it);
});
