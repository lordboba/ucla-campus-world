import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QUEST_LIMITS } from '../../shared/quests.ts';
import { validateC2SQuest } from '../src/quests/index.ts';
import { setup } from '../src/quests/testkit.ts';

const ok = (raw: unknown) => { const v = validateC2SQuest(raw); assert.ok(v.ok, JSON.stringify(raw)); return v.msg; };
const bad = (raw: unknown) => { const v = validateC2SQuest(raw); assert.ok(!v.ok, JSON.stringify(raw)); assert.ok(v.error.length > 0); return v.error; };

test('accepts every well-formed C2SQuest message and drops unknown fields', () => {
  assert.deepEqual(ok({ t: 'rush:opt', in: true, extra: 1 }), { t: 'rush:opt', in: true });
  assert.deepEqual(ok({ t: 'lobby:list', x: [] }), { t: 'lobby:list' });
  assert.deepEqual(ok({ t: 'lobby:create', activity: 'bear-tag' }), { t: 'lobby:create', activity: 'bear-tag' });
  assert.deepEqual(ok({ t: 'lobby:create', activity: 'hide-seek', seed: 42, buildingId: 'way/123' }), { t: 'lobby:create', activity: 'hide-seek', seed: 42, buildingId: 'way/123' });
  assert.deepEqual(ok({ t: 'lobby:join', lobbyId: 'L1z' }), { t: 'lobby:join', lobbyId: 'L1z' });
  assert.deepEqual(ok({ t: 'lobby:leave' }), { t: 'lobby:leave' });
  assert.deepEqual(ok({ t: 'lobby:start' }), { t: 'lobby:start' });
  assert.deepEqual(ok({ t: 'lobby:start', seekerId: 'p3' }), { t: 'lobby:start', seekerId: 'p3' });
  assert.deepEqual(ok({ t: 'lobby:again' }), { t: 'lobby:again' });
  assert.deepEqual(ok({ t: 'tag:claim', targetId: 'p2' }), { t: 'tag:claim', targetId: 'p2' });
  assert.deepEqual(ok({ t: 'hs:found', targetId: 'p2' }), { t: 'hs:found', targetId: 'p2' });
  assert.deepEqual(ok({ t: 'quest:board', questId: 'first-day' }), { t: 'quest:board', questId: 'first-day' });
  assert.deepEqual(ok({ t: 'quest:done', questId: 'first-day', ms: 60_000.4, score: 12.6, seed: 9, junk: 'x' }), { t: 'quest:done', questId: 'first-day', ms: 60_000, score: 13, seed: 9 });
  assert.deepEqual(ok({ t: 'quest:done', questId: 'swing-trials', ms: 9_000, medal: 'gold' }), { t: 'quest:done', questId: 'swing-trials', ms: 9_000, medal: 'gold' });
});

test('rejects non-objects, unknown types and wrong field types', () => {
  for (const raw of [null, undefined, 7, 'rush:opt', [], [{ t: 'lobby:list' }], {}, { t: 'join' }, { t: 'lobby:nuke' }, { t: 42 }, { t: ['lobby:list'] }]) bad(raw);
  bad({ t: 'rush:opt' });
  bad({ t: 'rush:opt', in: 'yes' });
  bad({ t: 'rush:opt', in: 1 });
  bad({ t: 'lobby:create' });
  bad({ t: 'lobby:create', activity: 'class-rush' });
  bad({ t: 'lobby:create', activity: 'bear-tag', seed: -1 });
  bad({ t: 'lobby:create', activity: 'bear-tag', seed: 1.5 });
  bad({ t: 'lobby:create', activity: 'bear-tag', seed: QUEST_LIMITS.maxSeed + 1 });
  bad({ t: 'lobby:create', activity: 'bear-tag', seed: '7' });
  bad({ t: 'lobby:create', activity: 'bear-tag', seed: NaN });
  bad({ t: 'lobby:create', activity: 'hide-seek', buildingId: '' });
  bad({ t: 'lobby:create', activity: 'hide-seek', buildingId: 7 });
  bad({ t: 'lobby:create', activity: 'hide-seek', buildingId: 'x'.repeat(QUEST_LIMITS.buildingIdMaxLen + 1) });
  bad({ t: 'lobby:create', activity: 'hide-seek', buildingId: 'way/1\u0000' });
  bad({ t: 'lobby:create', activity: 'hide-seek', buildingId: 'way 1' });
});

test('id bounds: lobby ids must be server-shaped, player ids bounded and free of control characters', () => {
  for (const lobbyId of ['', 'x1', 'L', 'L-1', 'L1 ', 'l1', 'L' + '1'.repeat(40), '__proto__', 5, null, { toString: () => 'L1' }]) bad({ t: 'lobby:join', lobbyId });
  for (const t of ['tag:claim', 'hs:found']) {
    for (const targetId of ['', 'p'.repeat(QUEST_LIMITS.playerIdMaxLen + 1), 'p1\n', 'p‮1', 'p 1', 3, null, undefined, ['p1']]) bad({ t, targetId });
    ok({ t, targetId: 'p'.repeat(QUEST_LIMITS.playerIdMaxLen) });
  }
  bad({ t: 'lobby:start', seekerId: '' });
  bad({ t: 'lobby:start', seekerId: 'a\tb' });
  bad({ t: 'lobby:start', seekerId: 12 });
});

test('quest:done plausibility: known solo quest, duration bounds, score, medal, seed', () => {
  assert.match(bad({ t: 'quest:done', questId: 'nope', ms: 60_000 }), /unknown quest/);
  assert.match(bad({ t: 'quest:done', questId: 'bear-tag', ms: 60_000 }), /not a solo quest/);
  assert.match(bad({ t: 'quest:done', questId: 'class-rush', ms: 60_000 }), /not a solo quest/);
  assert.match(bad({ t: 'quest:done', questId: 'explorer-stamps', ms: 60_000 }), /not a solo quest/);
  assert.match(bad({ t: 'quest:done', questId: 'first-day', ms: QUEST_LIMITS.minSoloMs['first-day']! - 1 }), /implausible time/);
  ok({ t: 'quest:done', questId: 'first-day', ms: QUEST_LIMITS.minSoloMs['first-day']! });
  ok({ t: 'quest:done', questId: 'first-day', ms: QUEST_LIMITS.maxSoloMs });
  for (const ms of [QUEST_LIMITS.maxSoloMs + 1, QUEST_LIMITS.maxSoloMs + 0.4, -5, 0, NaN, Infinity, '60000', null]) bad({ t: 'quest:done', questId: 'first-day', ms });
  for (const score of [-1, QUEST_LIMITS.maxScore + 1, QUEST_LIMITS.maxScore + 0.4, NaN, '5']) bad({ t: 'quest:done', questId: 'first-day', ms: 60_000, score });
  assert.match(bad({ t: 'quest:done', questId: 'swing-trials', ms: 9_000, medal: 'platinum' }), /medal/);
  assert.match(bad({ t: 'quest:done', questId: 'first-day', ms: 60_000, medal: 'gold' }), /no medals/);
  bad({ t: 'quest:done', questId: 'first-day', ms: 60_000, seed: 1.5 });
  bad({ t: 'quest:board', questId: 'nope' });
  bad({ t: 'quest:board', questId: 4 });
  bad({ t: 'quest:board' });
});

test('hostile frames through QuestServer: answered with quest:error bad-message, never throw, change nothing', () => {
  const { qs, add, take, of } = setup();
  add('a');
  const proto = JSON.parse('{"t":"lobby:join","lobbyId":"L1","__proto__":{"polluted":true}}');
  const frames: unknown[] = [
    null, 0, 'x', [], { t: 'lobby:create', activity: 'everything' }, { t: 'tag:claim', targetId: 'x'.repeat(5000) },
    { t: 'quest:done', questId: 'first-day', ms: 1 }, { t: 'lobby:join', lobbyId: { length: 2 } }, { t: 'hs:found', targetId: { length: 1 } },
    { t: 'lobby:start', seekerId: null }, { t: 'rush:opt', in: null }, { t: 'constructor' }, { t: 'toString' },
  ];
  for (const f of frames) assert.doesNotThrow(() => qs.onRaw('a', f));
  const errs = of(take('a'), 'quest:error');
  assert.equal(errs.length, frames.length);
  assert.ok(errs.every((e) => e.code === 'bad-message'));
  assert.doesNotThrow(() => qs.onRaw('a', proto)); // valid shape, unknown lobby
  assert.equal(of(take('a'), 'quest:error')[0]!.code, 'lobby-closed');
  assert.equal(({} as { polluted?: boolean }).polluted, undefined);
  assert.equal(qs.lobbies.lobbyCount, 0);
  assert.equal(qs.isRushOptedIn('a'), false);
  // typed entry point is validated too
  qs.onMessage('a', { t: 'tag:claim', targetId: 'p\n1' });
  assert.equal(of(take('a'), 'quest:error')[0]!.code, 'bad-message');
});

test('messages from unknown (not joined) players are ignored', () => {
  const { qs, sent } = setup();
  qs.onRaw('ghost', { t: 'lobby:create', activity: 'bear-tag' });
  qs.onRaw('ghost', { t: 'rush:opt', in: true });
  qs.onRaw('ghost', { t: 'quest:done', questId: 'first-day', ms: 60_000 });
  qs.onPlayerState('ghost', { name: 'x', zone: 'ucla', interior: null, room: null, p: [0, 0, 0] });
  qs.onLeave('ghost');
  assert.equal(sent.length, 0);
  assert.equal(qs.lobbies.lobbyCount, 0);
  assert.equal(qs.isRushOptedIn('ghost'), false);
  assert.deepEqual(qs.board('first-day'), []);
});
