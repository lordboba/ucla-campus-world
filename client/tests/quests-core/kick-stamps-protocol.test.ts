import { indexQuestData } from '../../../shared/quests/data.ts';
import { describe, expect, it } from 'vitest';
import {
  KICK, QUEST_DEFS, QUEST_LIMITS, STAMP_CATEGORIES, STAMP_CATEGORY_REWARD, STAMP_MILESTONES, buildStampBook, collectStamps,
  getReward, insertBoardEntry, isC2SQuestType, isGood, judgeKick, kickAtDistance, kickPosition, parseC2SQuest, parseStampKey,
  questDoneProblem, resolveLandmarks, simulateKick, stampKey, stampProgress, stampsForEvent,
} from '../../../shared/quests.ts';
import type { C2SQuest, GoalGeometry, QuestBoardEntry, QuestData, S2CQuest } from '../../../shared/quests.ts';
import { loadWorld } from './helpers.ts';

const W = loadWorld();
const data = W.data;

describe('kick physics', () => {
  const goal = (distance: number, centerX = 0): GoalGeometry => ({ distance, centerX, ...KICK.defaultGoal });
  it('matches projectile motion in still air', () => {
    const f = simulateKick(1, 45, 0);
    expect(f.vx).toBeCloseTo(0, 9);
    expect(f.range).toBeCloseTo((30 * 30) / 9.81, 6);        // v^2 / g at 45 degrees
    expect(f.apex).toBeCloseTo((30 * 30) / (4 * 9.81), 6);
    expect(f.flightTime).toBeCloseTo((2 * 30 * Math.SQRT1_2) / 9.81, 6);
    expect(kickPosition(f, 0)).toEqual([0, 0, 0]);
    expect(kickPosition(f, f.flightTime)[1]).toBeCloseTo(0, 6);
    expect(kickPosition(f, f.flightTime / 2)[1]).toBeCloseTo(f.apex, 6);
    expect(kickPosition(f, 999)).toEqual(kickPosition(f, f.flightTime));
    const c = kickAtDistance(f, 40)!;
    expect(c.y).toBeCloseTo(40 - (9.81 * 40 * 40) / (30 * 30), 6);  // y = x tan(a) - g x^2 / (2 v^2 cos^2 a)
  });
  it('more power goes further; range peaks near 45 degrees', () => {
    let prev = 0;
    for (let p = 0; p <= 1.001; p += 0.1) { const r = simulateKick(p, 40, 0).range; expect(r).toBeGreaterThan(prev); prev = r; }
    const at = (a: number): number => simulateKick(0.8, a, 0).range;
    expect(at(45)).toBeGreaterThan(at(30));
    expect(at(45)).toBeGreaterThan(at(60));
    expect(at(30)).toBeCloseTo(at(60), 6);
  });
  it('inputs are clamped and never produce NaN', () => {
    expect(simulateKick(5, 45, 0)).toEqual(simulateKick(1, 45, 0));
    expect(simulateKick(-3, 45, 0)).toEqual(simulateKick(0, 45, 0));
    expect(simulateKick(0.5, 500, 9)).toEqual(simulateKick(0.5, KICK.maxAngle, 1));
    expect(simulateKick(0.5, 45, 0, { x: 999, z: -999 })).toEqual(simulateKick(0.5, 45, 0, { x: KICK.maxWind, z: -KICK.maxWind }));
    for (const v of Object.values(simulateKick(NaN, NaN, NaN, { x: NaN, z: NaN }))) expect(Number.isFinite(v)).toBe(true);
    // non-finite aim / wind (or no wind object at all) are neutral, not extreme
    for (const w of [{ x: NaN, z: Infinity }, {} as never, null as never]) expect(simulateKick(0.7, 40, NaN, w)).toEqual(simulateKick(0.7, 40, 0));
  });
  it('aim and crosswind move the ball sideways symmetrically', () => {
    expect(simulateKick(0.7, 40, 0.5).drift).toBeGreaterThan(0);
    expect(simulateKick(0.7, 40, -0.5).drift).toBeCloseTo(-simulateKick(0.7, 40, 0.5).drift, 9);
    const right = simulateKick(0.7, 40, 0, { x: 6, z: 0 });
    expect(right.drift).toBeGreaterThan(1);
    expect(simulateKick(0.7, 40, 0, { x: -6, z: 0 }).drift).toBeCloseTo(-right.drift, 9);
    expect(simulateKick(0.7, 40, 0, { x: 0, z: 5 }).range).toBeGreaterThan(simulateKick(0.7, 40, 0).range);
    expect(simulateKick(0.7, 40, 0, { x: 0, z: -5 }).range).toBeLessThan(simulateKick(0.7, 40, 0).range);
  });
  it('judges good / short / under / wide', () => {
    expect(judgeKick(simulateKick(0.8, 40, 0), goal(30))).toBe('good');
    expect(isGood(simulateKick(0.8, 40, 0), goal(30))).toBe(true);
    expect(judgeKick(simulateKick(0.1, 40, 0), goal(40))).toBe('short');
    expect(judgeKick(simulateKick(1, 10, 0), goal(25))).toBe('under');
    expect(judgeKick(simulateKick(0.8, 40, 1), goal(30))).toBe('wide-right');
    expect(judgeKick(simulateKick(0.8, 40, -1), goal(30))).toBe('wide-left');
    expect(judgeKick(simulateKick(0.8, 40, 0), goal(30, 6))).toBe('wide-left');   // posts are off to the right
    expect(judgeKick(simulateKick(0.8, 40, 0, { x: 10, z: 0 }), goal(35))).toBe('wide-right'); // blown wide
    expect(kickAtDistance(simulateKick(0.8, 40, 0), -5)).toBeNull();
    // just inside vs just outside an upright
    const f = simulateKick(0.8, 40, 0);
    const half = KICK.defaultGoal.width / 2;
    expect(isGood(f, goal(30, half - 0.2))).toBe(true);
    expect(isGood(f, goal(30, half + 0.2))).toBe(false);
  });
  it('a stiff headwind can stop the ball short of the posts without breaking the maths', () => {
    const f = simulateKick(0.2, 60, 0, { x: 0, z: -12 });
    expect(Number.isFinite(f.range)).toBe(true);
    expect(judgeKick(f, goal(45))).toBe('short');
  });
});

describe('Campus Explorer Stamps', () => {
  const book = buildStampBook(data);
  it('totals are computed from the real data', () => {
    expect(book.keys.classroom.length).toBe(indexQuestData(data).rooms.length); // rooms in enterable buildings only
    expect(book.keys.classroom.length).toBeGreaterThan(20);
    expect(book.keys.building.length).toBeGreaterThan(20); // named ENTERABLE buildings only (shared/importance.ts)
    expect(book.keys.building.length).toBeLessThan(200);
    expect(book.keys.landmark.length).toBeGreaterThanOrEqual(8);
    if (W.dorms) expect(book.keys.dorm.length).toBe(W.dorms.dorms.filter((d) => d.inZone).length);
    if (W.tunnels) expect(book.keys.tunnel.length).toBe(W.tunnels.stamps.length);
    if (W.facts) expect(book.keys.fact.length).toBe(W.facts.facts.length); else expect(book.keys.fact).toEqual([]);
    if (W.pois) {
      expect(book.keys.library.length).toBe(W.pois.pois.filter((p) => p.kind === 'library' && p.name && data.zones[p.zone]).length);
      expect(book.keys.dining.length).toBeGreaterThan(50);
      expect(book.keys.sports.length).toBeGreaterThan(10);
      expect(book.keys.sculpture.length).toBeGreaterThan(20);
    }
    const sum = STAMP_CATEGORIES.reduce((n, c) => n + book.keys[c].length, 0);
    expect(book.total).toBe(sum);
    expect(book.all.size).toBe(sum);                                   // no duplicate keys
    for (const c of STAMP_CATEGORIES) for (const k of book.keys[c]) expect(parseStampKey(k)!.category).toBe(c);
  });
  it('stampKey / parseStampKey round-trip ids containing : and /', () => {
    expect(stampKey('building', 'way/123')).toBe('building:way/123');
    expect(parseStampKey('tunnel:stamp/steam-junction')).toEqual({ category: 'tunnel', id: 'stamp/steam-junction' });
    expect(parseStampKey('landmark:hill:x')).toEqual({ category: 'landmark', id: 'hill:x' });
    expect(parseStampKey('nope:1')).toBeNull();
    expect(parseStampKey('building')).toBeNull();
  });
  it('free-roam events earn stamps without any quest running', () => {
    const royce = resolveLandmarks(data).get('royce-hall')!;
    expect(stampsForEvent(book, { t: 'entered-building', buildingId: royce.buildingId! })).toEqual([stampKey('building', royce.buildingId!)]);
    const room = indexQuestData(data).rooms[0]!;
    expect(stampsForEvent(book, { t: 'entered-room', classroomId: room.id })).toEqual([stampKey('classroom', room.id)]);
    expect(stampsForEvent(book, { t: 'entered-room', classroomId: 'NOPE' })).toEqual([]);
    expect(stampsForEvent(book, { t: 'reached-poi', poiId: 'node/566579946' }).sort()).toEqual([stampKey('landmark', 'bruin-bear'), stampKey('sculpture', 'node/566579946')].sort());
    expect(stampsForEvent(book, { t: 'interacted', targetId: 'royce-hall' })).toEqual([stampKey('landmark', 'royce-hall')]);
    expect(stampsForEvent(book, { t: 'tick' })).toEqual([]);
    if (W.dorms) {
      const d = W.dorms.dorms.find((x) => x.inZone)!;
      expect(stampsForEvent(book, { t: 'entered-building', buildingId: d.osmBuildingIds[0]! })).toContain(stampKey('dorm', d.id));
      expect(stampsForEvent(book, { t: 'entered-dorm-room', dormId: d.id, room: '101' })).toEqual([stampKey('dorm', d.id)]);
    }
    if (W.tunnels) expect(stampsForEvent(book, { t: 'collected', stampKey: stampKey('tunnel', W.tunnels.stamps[0]!.id) })).toHaveLength(1);
  });
  it('collecting is idempotent, immutable and reports cosmetic milestones once', () => {
    const empty: ReadonlySet<string> = new Set();
    const first = collectStamps(book, empty, [book.keys.classroom[0]!, book.keys.classroom[0]!, 'classroom:FAKE', 'junk']);
    expect(empty.size).toBe(0);
    expect(first.added).toEqual([book.keys.classroom[0]]);
    expect(first.effects.map((e) => e.t)).toEqual(['toast', 'reward']);
    expect(first.effects[1]).toEqual({ t: 'reward', rewardId: 'page-explorer-cover' });
    const again = collectStamps(book, first.collected, [book.keys.classroom[0]!]);
    expect(again.added).toEqual([]);
    expect(again.effects).toEqual([]);
    const ten = collectStamps(book, first.collected, book.keys.classroom.slice(1, 10));
    expect(ten.effects.filter((e) => e.t === 'reward')).toEqual([{ t: 'reward', rewardId: 'title-wanderer' }]);
    expect(stampProgress(book, ten.collected)).toMatchObject({ collected: 10, nextMilestone: { count: 50 } });
  });
  it('finishing a category earns its page; finishing everything earns every stamp cosmetic', () => {
    const libs = collectStamps(book, new Set(), book.keys.library);
    if (book.keys.library.length > 0) expect(libs.effects.some((e) => e.t === 'reward' && e.rewardId === 'page-libraries')).toBe(true);
    const all = stampProgress(book, book.all);
    expect(all.fraction).toBe(1);
    expect(all.nextMilestone).toBeNull();
    for (const c of all.categories) expect(c.complete).toBe(c.total > 0);
    for (const id of all.rewardIds) expect(getReward(id)?.cosmetic, id).toBe(true);
    for (const id of Object.values(STAMP_CATEGORY_REWARD)) expect(getReward(id)?.slot).toBe('stamp-page');
    for (const m of STAMP_MILESTONES) expect(getReward(m.rewardId)).toBeTruthy();
    expect(stampProgress(book, ['junk', 'classroom:FAKE']).collected).toBe(0);
  });
  it('an empty world gives an empty, harmless book', () => {
    const none = buildStampBook({ zones: {}, classrooms: [] } as QuestData);
    expect(none.total).toBe(0);
    expect(stampProgress(none, []).fraction).toBe(0);
    expect(collectStamps(none, new Set(), ['building:x']).added).toEqual([]);
  });
});

describe('protocol', () => {
  it('accepts every documented client message and strips unknown fields', () => {
    const good: C2SQuest[] = [
      { t: 'rush:opt', in: true }, { t: 'rush:opt', in: false }, { t: 'lobby:list' },
      { t: 'lobby:create', activity: 'bear-tag' }, { t: 'lobby:create', activity: 'hide-seek', seed: 12345, buildingId: 'relation/6287582' },
      { t: 'lobby:join', lobbyId: 'L1' }, { t: 'lobby:leave' }, { t: 'lobby:start' }, { t: 'lobby:start', seekerId: 'p7' }, { t: 'lobby:again' },
      { t: 'tag:claim', targetId: 'p2' }, { t: 'hs:found', targetId: 'p3' },
      { t: 'quest:done', questId: 'first-day', ms: 345_000, score: 400, seed: 99 },
      { t: 'quest:done', questId: 'swing-trials', ms: 21_500, medal: 'gold' },
      { t: 'quest:board', questId: 'photo-hunt' },
    ];
    for (const m of good) {
      expect(isC2SQuestType(m.t)).toBe(true);
      expect(parseC2SQuest(JSON.parse(JSON.stringify(m)))).toEqual(m);
      expect(parseC2SQuest({ ...m, evil: '<script>', __proto__x: 1 })).toEqual(m);
    }
  });
  it('rejects malformed frames', () => {
    const bad: unknown[] = [
      null, 5, 'rush:opt', [], {}, { t: 'state' }, { t: 'rush:opt' }, { t: 'rush:opt', in: 'yes' },
      { t: 'lobby:create', activity: 'class-rush' }, { t: 'lobby:create', activity: 'bear-tag', seed: -1 }, { t: 'lobby:create', activity: 'bear-tag', seed: 1.5 },
      { t: 'lobby:create', activity: 'hide-seek', buildingId: 'x'.repeat(200) }, { t: 'lobby:join' }, { t: 'lobby:join', lobbyId: '' },
      { t: 'lobby:join', lobbyId: 'x'.repeat(QUEST_LIMITS.lobbyIdMaxLen + 1) }, { t: 'lobby:start', seekerId: 7 },
      { t: 'tag:claim' }, { t: 'tag:claim', targetId: { id: 'p1' } }, { t: 'hs:found', targetId: '' },
      { t: 'quest:board', questId: 'nope' },
      { t: 'quest:done', questId: 'nope', ms: 60_000 }, { t: 'quest:done', questId: 'first-day' }, { t: 'quest:done', questId: 'first-day', ms: '60000' },
      { t: 'quest:done', questId: 'first-day', ms: 10 },                              // faster than is believable
      { t: 'quest:done', questId: 'first-day', ms: Number.POSITIVE_INFINITY }, { t: 'quest:done', questId: 'first-day', ms: NaN },
      { t: 'quest:done', questId: 'first-day', ms: 60_000, score: -5 }, { t: 'quest:done', questId: 'first-day', ms: 60_000, score: 1e12 },
      { t: 'quest:done', questId: 'first-day', ms: 60_000, medal: 'gold' },            // only time trials have medals
      { t: 'quest:done', questId: 'swing-trials', ms: 60_000, medal: 'platinum' },
      { t: 'quest:done', questId: 'bear-tag', ms: 60_000 }, { t: 'quest:done', questId: 'class-rush', ms: 60_000 }, // multiplayer results come from the server
      { t: 'quest:done', questId: 'explorer-stamps', ms: 60_000 },                     // the collection is never "done"
    ];
    for (const m of bad) expect(parseC2SQuest(m), JSON.stringify(m)).toBeNull();
    expect(isC2SQuestType('state')).toBe(false);
    expect(isC2SQuestType(undefined)).toBe(false);
  });
  it('every solo quest has a plausibility floor; quest:done times are rounded', () => {
    for (const d of QUEST_DEFS) {
      if (d.kind === 'solo' && d.mode === 'quest') {
        expect(QUEST_LIMITS.minSoloMs[d.id], d.id).toBeGreaterThan(0);
        expect(questDoneProblem({ questId: d.id, ms: 30 * 60_000 })).toBeNull();
      } else {
        expect(questDoneProblem({ questId: d.id, ms: 30 * 60_000 })).not.toBeNull();
      }
    }
    expect(parseC2SQuest({ t: 'quest:done', questId: 'photo-hunt', ms: 5000.6, score: 299.6 })).toEqual({ t: 'quest:done', questId: 'photo-hunt', ms: 5001, score: 300 });
  });
  it('leaderboard keeps the best run per name, fastest first, capped', () => {
    let board: QuestBoardEntry[] = [];
    board = insertBoardEntry(board, { name: 'ana', ms: 50_000, at: 1 });
    board = insertBoardEntry(board, { name: 'bo', ms: 40_000, at: 2 });
    board = insertBoardEntry(board, { name: 'ana', ms: 60_000, at: 3 });   // slower: ignored
    expect(board.map((e) => [e.name, e.ms])).toEqual([['bo', 40_000], ['ana', 50_000]]);
    board = insertBoardEntry(board, { name: 'ana', ms: 30_000, at: 4 });   // faster: replaces
    expect(board.map((e) => [e.name, e.ms])).toEqual([['ana', 30_000], ['bo', 40_000]]);
    for (let i = 0; i < 50; i++) board = insertBoardEntry(board, { name: `p${i}`, ms: 100_000 + i, at: 10 + i });
    expect(board).toHaveLength(QUEST_LIMITS.boardSize);
    expect(board[0]!.name).toBe('ana');
  });
  it('server messages are plain JSON (round-trip) and carry no gating fields', () => {
    const samples: S2CQuest[] = [
      { t: 'rush:state', optedIn: false, players: 3, game: null },
      { t: 'rush:state', optedIn: true, players: 4, game: { round: 2, targetClassroomId: 'BOELTER-3400', endsAt: 5, scores: { a: 100 } }, event: 'round-start' },
      { t: 'lobby:list', lobbies: [{ id: 'L1', activity: 'hide-seek', hostId: 'a', playerIds: ['a', 'b'], maxPlayers: 12, phase: 'lobby', buildingId: 'way/1', buildingName: 'X' }] },
      { t: 'lobby:state', lobby: null },
      { t: 'activity:result', lobbyId: 'L1', activity: 'bear-tag', ranking: [{ id: 'a', name: 'Ana', outcome: 'win', points: 150 }] },
      { t: 'quest:board', questId: 'swing-trials', entries: [{ name: 'Ana', ms: 20_000, medal: 'gold', at: 1 }] },
      { t: 'quest:error', code: 'not-host', message: 'only the host can start' },
    ];
    for (const m of samples) {
      expect(JSON.parse(JSON.stringify(m))).toEqual(m);
      expect(JSON.stringify(m)).not.toMatch(/\b(unlock\w*|locked|abilit\w+)\b/i);
    }
  });
});
