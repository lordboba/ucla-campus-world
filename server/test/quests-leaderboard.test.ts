import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { QUEST_LIMITS } from '../../shared/quests.ts';
import { SoloBoards, activityConfigsFromQuestData, loadQuestData } from '../src/quests/index.ts';
import { setup } from '../src/quests/testkit.ts';
import { worldDir as worldFilesIn } from '../src/worldFilesNode.ts';

test('quest:done records a run and answers with the board; quest:board reads it', () => {
  const { qs, add, take, ctx } = setup();
  add('a', 'Josie'); add('b', 'Joe');
  qs.onRaw('a', { t: 'quest:done', questId: 'first-day', ms: 90_000, score: 3 });
  assert.deepEqual(take('a'), [{ t: 'quest:board', questId: 'first-day', entries: [{ name: 'Josie', ms: 90_000, score: 3, at: ctx.t }] }]);
  assert.deepEqual(take('b'), [], 'boards are not pushed to anyone else');
  qs.onRaw('b', { t: 'quest:done', questId: 'first-day', ms: 60_000 });
  qs.onRaw('b', { t: 'quest:board', questId: 'first-day' });
  const boards = take('b');
  assert.equal(boards.length, 2);
  assert.deepEqual(boards[1], { t: 'quest:board', questId: 'first-day', entries: [{ name: 'Joe', ms: 60_000, at: ctx.t }, { name: 'Josie', ms: 90_000, score: 3, at: ctx.t }] });
  qs.onRaw('b', { t: 'quest:board', questId: 'photo-hunt' });
  assert.deepEqual(take('b'), [{ t: 'quest:board', questId: 'photo-hunt', entries: [] }]);
});

test('quest:done is limited to one per QUEST_LIMITS.doneCooldownMs; implausible runs never reach the board', () => {
  const { qs, add, take, of, ctx } = setup();
  add('a');
  qs.onRaw('a', { t: 'quest:done', questId: 'first-day', ms: 90_000 });
  ctx.t += QUEST_LIMITS.doneCooldownMs - 1;
  qs.onRaw('a', { t: 'quest:done', questId: 'first-day', ms: 30_000 });
  assert.equal(of(take('a'), 'quest:error')[0]!.code, 'rate-limited');
  assert.equal(qs.board('first-day')[0]!.ms, 90_000);
  ctx.t += 1;
  qs.onRaw('a', { t: 'quest:done', questId: 'first-day', ms: 30_000 });
  assert.equal(qs.board('first-day')[0]!.ms, 30_000);
  ctx.t += QUEST_LIMITS.doneCooldownMs;
  for (const bad of [{ ms: 500 }, { ms: 7 * 3600_000 }, { ms: 60_000, score: 1e9 }, { ms: 60_000, medal: 'gold' }, { questId: 'hide-seek', ms: 60_000 }]) {
    qs.onRaw('a', { t: 'quest:done', questId: 'first-day', ...bad });
  }
  assert.ok(of(take('a'), 'quest:error').every((e) => e.code === 'bad-message'));
  assert.deepEqual(qs.board('first-day').map((e) => e.ms), [30_000]);
  assert.deepEqual(qs.board('hide-seek'), []);
  // a slower run does not replace a personal best, and a rejected frame does not start the cooldown
  qs.onRaw('a', { t: 'quest:done', questId: 'first-day', ms: 45_000 });
  assert.deepEqual(qs.board('first-day').map((e) => e.ms), [30_000]);
});

test('leaderboard bounds: top N per quest, fastest first, one entry per name, names sanitised', () => {
  const boards = new SoloBoards();
  for (let i = 0; i < 60; i++) {
    assert.equal(typeof boards.submit({ t: 'quest:done', questId: 'photo-hunt', ms: 200_000 - i * 1_000 }, `Player ${i}`, 1_000 + i), 'boolean');
  }
  const b = boards.get('photo-hunt');
  assert.equal(b.length, QUEST_LIMITS.boardSize);
  assert.deepEqual(b.map((e) => e.ms), [...b.map((e) => e.ms)].sort((x, y) => x - y));
  assert.equal(b[0]!.name, 'Player 59');
  assert.equal(b[0]!.ms, 141_000);
  assert.equal(boards.submit({ t: 'quest:done', questId: 'photo-hunt', ms: 500_000 }, 'Too Slow', 5_000), false);
  assert.equal(boards.get('photo-hunt').some((e) => e.name === 'Too Slow'), false);
  // one entry per name: only improvements replace it
  assert.equal(boards.submit({ t: 'quest:done', questId: 'photo-hunt', ms: 150_000 }, 'Player 59', 6_000), false);
  assert.equal(boards.submit({ t: 'quest:done', questId: 'photo-hunt', ms: 100_000 }, 'Player 59', 7_000), true);
  assert.equal(boards.get('photo-hunt').filter((e) => e.name === 'Player 59').length, 1);
  assert.equal(boards.get('photo-hunt').length, QUEST_LIMITS.boardSize);
  // ties keep the earlier run first
  boards.submit({ t: 'quest:done', questId: 'tunnel-survey', ms: 50_000 }, 'Late', 200);
  boards.submit({ t: 'quest:done', questId: 'tunnel-survey', ms: 50_000 }, 'Early', 100);
  assert.deepEqual(boards.get('tunnel-survey').map((e) => e.name), ['Early', 'Late']);
  // names follow validation.ts sanitizeName
  boards.submit({ t: 'quest:done', questId: 'swing-trials', ms: 9_000, medal: 'gold', score: 3 }, '  Evil\u0000\n<b>Name</b> that is far too long to keep  ', 1);
  boards.submit({ t: 'quest:done', questId: 'swing-trials', ms: 9_500 }, undefined, 2);
  boards.submit({ t: 'quest:done', questId: 'swing-trials', ms: 9_900 }, '‮\u0007', 3);
  const s = boards.get('swing-trials');
  assert.deepEqual(s[0], { name: 'Evil <b>Name</b> tha', ms: 9_000, score: 3, medal: 'gold', at: 1 });
  assert.ok(s.every((e) => e.name.length >= 1 && e.name.length <= 20 && !/[\p{C}]/u.test(e.name)));
  assert.deepEqual(s.slice(1).map((e) => e.name), ['Bruin']); // both unusable names collapse into one "Bruin" entry
  // get() returns a copy
  boards.get('swing-trials').length = 0;
  assert.equal(boards.get('swing-trials').length, 2);
  assert.equal(boards.size, 3);
});

test('real world data (when published): Bear Tag and Hide and Seek configs come out of the shared generators', (t) => {
  const worldDir = join(dirname(fileURLToPath(import.meta.url)), '../../client/public/world');
  if (!existsSync(join(worldDir, 'ucla.json')) || !existsSync(join(worldDir, 'classrooms.json'))) return t.skip('world files not present');
  const data = loadQuestData(worldFilesIn(worldDir));
  assert.ok(data);
  const cfg = activityConfigsFromQuestData(() => data);
  const tag = cfg.bearTag(1);
  if (typeof tag === 'string') t.diagnostic(`bear-tag unavailable with the current data: ${tag}`);
  else {
    assert.equal(tag.zone, 'ucla');
    assert.ok(Math.abs(tag.bearPos[0]) < 737 && Math.abs(tag.bearPos[1]) < 884);
    assert.ok(tag.minPlayers >= 2 && tag.maxPlayers <= QUEST_LIMITS.maxLobbyPlayers);
  }
  const hs = cfg.hideSeek(1);
  if (typeof hs === 'string') t.diagnostic(`hide-seek unavailable with the current data: ${hs}`);
  else {
    assert.ok(hs.classroomIds.length >= 4);
    assert.ok(hs.buildingId.length > 0 && hs.buildingId.length <= QUEST_LIMITS.buildingIdMaxLen);
    const same = cfg.hideSeek(99, hs.buildingId);
    assert.ok(typeof same !== 'string' && same.buildingId === hs.buildingId);
    t.diagnostic(`hide-seek: ${hs.buildingName} (${hs.classroomIds.length} rooms); bear at ${typeof tag === 'string' ? 'n/a' : tag.bearPos.join(',')}`);
  }
  assert.equal(typeof cfg.hideSeek(1, 'way/does-not-exist'), 'string');
  assert.equal(loadQuestData(worldFilesIn(join(worldDir, 'nope'))), null);
  assert.equal(typeof activityConfigsFromQuestData(() => null).bearTag(1), 'string');
});
