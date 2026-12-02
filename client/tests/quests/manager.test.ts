import { indexQuestData } from '../../../shared/quests/data.ts';
import { describe, expect, it } from 'vitest';
import { currentObjective, getQuestDef, createHideSeekState, createTagState, generateBearTag, generateHideSeek, hideSeekStep, startQuest, tagStep } from '../../../shared/quests.ts';
import type { QuestId, QuestPlan, S2CQuest } from '../../../shared/quests.ts';
import { makeFixtureQuestData } from '../../src/quests/fixture.ts';
import { UNDO_MS } from '../../src/quests/manager.ts';
import { buildBoard, hudModel, timedTravelRefusal, trackerModel } from '../../src/quests/models.ts';
import { loadWorld } from '../quests-core/helpers.ts';
import { makeRig, playSolo } from './helpers.ts';
import { connectQuestEvents } from '../../src/quests/events.ts';
import { lobbyView } from '../../src/quests/lobbyModel.ts';
import { photoLadder } from '../../src/quests/photoModel.ts';
import { memoryStore, parseSave, QUEST_SAVE_KEY } from '../../src/quests/storage.ts';
import { saneServerFrame, usableInstance } from '../../src/quests/validate.ts';

const SOLO: QuestId[] = ['first-day', 'photo-hunt', 'finals-delivery', 'game-day', 'dorm-move-in', 'swing-trials', 'landmark-tour', 'tunnel-survey'];
const world = loadWorld();
const fixture = makeFixtureQuestData();

describe('free roam is the default', () => {
  it('a fresh manager shows nothing, starts nothing and sends nothing', () => {
    const rig = makeRig(world.data);
    rig.manager.setOnline(true);
    const s = rig.manager.getState();
    expect(s.solo).toBeNull();
    expect(s.activity).toBeNull();
    expect(s.rush.optedIn).toBe(false);
    expect(rig.host.calls).toBe(0);
    const hud = hudModel(s, rig.clock.now);
    expect(hud.tracker).toBeNull();
    expect(hud.rushVisible).toBe(false);
    expect(hud.result).toBe(false);
    expect(hud.button.badge).toBe(0);
  });

  it('game events while free-roaming do nothing at all', () => {
    const rig = makeRig(world.data);
    const before = rig.manager.getState();
    rig.manager.feed({ t: 'entered-building', buildingId: world.ucla.buildings[0]!.id });
    rig.manager.feedInteraction('royce-hall');
    for (let i = 0; i < 20; i++) { rig.advance(300); rig.manager.update({ zone: 'ucla', x: i, z: i }); }
    expect(rig.manager.getState()).toBe(before);
    expect(rig.host.calls).toBe(0);
    expect(rig.store.dump()).toEqual({});
  });

  it('Class Rush frames are ignored while opted out: no tracker, no toast, no note on the card', () => {
    const rig = makeRig(world.data);
    rig.manager.setOnline(true);
    const room = indexQuestData(world.data).rooms[0]!;
    const game = { round: 3, targetClassroomId: room.id, endsAt: rig.clock.now + 120_000, scores: {} };
    rig.manager.handleLegacyGame(game, 'round-start');
    rig.manager.handleServer({ t: 'rush:state', optedIn: false, players: 9, game: null });
    rig.manager.feed({ t: 'entered-room', classroomId: room.id });
    const s = rig.manager.getState();
    expect(trackerModel(s, rig.clock.now)).toBeNull();
    expect(rig.host.toasts).toEqual([]);
    expect(rig.host.claims).toEqual([]);
    expect(rig.host.waypoints).toEqual([]);
    const card = buildBoard(s).find((c) => c.id === 'class-rush')!;
    expect(card.note).toBe('');
    expect(card.action).toBe('rush-on');
    expect(card.playersText).not.toMatch(/playing now/);
  });
});

describe('solo quests with the real world files', () => {
  const data = world.data;
  it.each(SOLO)('%s: start -> complete', (id) => {
    const rig = makeRig(data);
    rig.manager.setOnline(true);
    expect(rig.manager.getState().unavailable[id]).toBeUndefined();
    const started = rig.manager.start(id, 4242);
    expect(started.ok).toBe(true);
    const s0 = rig.manager.getState();
    expect(s0.solo?.questId).toBe(id);
    expect(trackerModel(s0, rig.clock.now)?.items[0]?.actions).toContain('abandon');
    const steps = playSolo(rig);
    expect(steps).toBeGreaterThan(0);
    const s = rig.manager.getState();
    expect(s.solo).toBeNull();
    expect(s.lastResult?.questId).toBe(id);
    const def = getQuestDef(id);
    expect(s.rewards).toContain(def.rewardId);
    expect(s.lastResult!.rewards.map((r) => r.reward.id)).toContain(def.rewardId);
    expect(s.records[id]?.completions).toBe(1);
    expect(s.records[id]?.bestMs).toBe(s.lastResult!.ms);
    expect(rig.host.lastWaypoint ?? null).toBeNull();
    expect(rig.host.results).toHaveLength(1);
    expect(rig.host.carried[rig.host.carried.length - 1] ?? null).toBeNull();
    // every reward is cosmetic
    for (const r of rig.host.rewards) expect(r.reward.cosmetic).toBe(true);
    // the persisted save has the reward but no running quest
    const saved = JSON.parse(Object.values(rig.store.dump())[0]!);
    expect(saved.active).toBeNull();
    expect(saved.rewards).toContain(def.rewardId);
  });

  it.each(SOLO)('%s: start -> abandon (instant, no penalty) -> undo', (id) => {
    const rig = makeRig(data);
    expect(rig.manager.start(id, 77).ok).toBe(true);
    rig.advance(5000);
    rig.manager.update({ zone: 'ucla', x: 9999, z: 9999 });
    const running = rig.manager.getState().solo!;
    expect(rig.manager.abandon()).toBe(true);
    let s = rig.manager.getState();
    expect(s.solo).toBeNull();
    expect(s.rewards).toEqual([]);
    expect(s.records[id]).toBeUndefined();
    expect(s.lastResult).toBeNull();
    expect(trackerModel(s, rig.clock.now)).toBeNull();
    expect(rig.host.lastWaypoint ?? null).toBeNull();
    expect(s.undo?.questId).toBe(id);
    const toast = rig.host.toasts[rig.host.toasts.length - 1]!;
    expect(toast.text).toMatch(/No penalty/);
    expect(toast.opts?.action?.label).toBe('Undo');
    // undo through the toast's own button, 3 s later: same objective, no time lost on any clock
    rig.advance(3000);
    toast.opts!.action!.run();
    s = rig.manager.getState();
    expect(s.undo).toBeNull();
    expect(s.solo?.index).toBe(running.index);
    expect(s.solo?.startedAt).toBe(running.startedAt + 3000);
    if (running.deadline !== undefined) expect(s.solo?.deadline).toBe(running.deadline + 3000);
    // and it can be dropped again, after which the undo window closes by itself
    expect(rig.manager.abandon()).toBe(true);
    rig.advance(UNDO_MS + 1);
    rig.manager.update(null);
    expect(rig.manager.getState().undo).toBeNull();
    expect(rig.manager.undoAbandon()).toBe(false);
    expect(rig.manager.getState().solo).toBeNull();
  });
});

describe('solo quest rules', () => {
  it('starting another quest replaces the running one without penalty', () => {
    const rig = makeRig(fixture);
    rig.manager.start('first-day', 1);
    const r = rig.manager.start('landmark-tour', 2);
    expect(r.ok).toBe(true);
    const s = rig.manager.getState();
    expect(s.solo?.questId).toBe('landmark-tour');
    expect(s.rewards).toEqual([]);
    expect(trackerModel(s, rig.clock.now)?.items).toHaveLength(1);
  });

  it('the stamp book cannot be "started" and unknown quests are refused', () => {
    const rig = makeRig(fixture);
    expect(rig.manager.start('explorer-stamps').ok).toBe(false);
    expect(rig.manager.start('nope' as QuestId).ok).toBe(false);
    expect(rig.manager.getState().solo).toBeNull();
  });

  it('without data nothing can be generated and the cards say so', () => {
    const rig = makeRig(undefined);
    const r = rig.manager.start('first-day');
    expect(r.ok).toBe(false);
    const cards = buildBoard(rig.manager.getState());
    expect(cards.find((c) => c.id === 'first-day')!.disabled).toBe(true);
    rig.manager.setData(fixture);
    expect(buildBoard(rig.manager.getState()).find((c) => c.id === 'first-day')!.disabled).toBe(false);
  });

  it('data that cannot support a quest marks only that quest unavailable', () => {
    const rig = makeRig({ zones: { ucla: fixture.zones.ucla! }, classrooms: fixture.classrooms, importance: fixture.importance! });
    const s = rig.manager.getState();
    expect(s.unavailable['game-day']).toBeDefined();
    expect(s.unavailable['tunnel-survey']).toBeDefined();
    expect(s.unavailable['first-day']).toBeUndefined();
    const card = buildBoard(s).find((c) => c.id === 'game-day')!;
    expect(card.status).toBe('unavailable');
    expect(card.disabled).toBe(true);
    expect(rig.manager.start('game-day').ok).toBe(false);
  });

  it('a timed-out delivery run just ends: no reward, no penalty, no undo', () => {
    const rig = makeRig(fixture);
    rig.manager.start('finals-delivery', 5);
    const deadline = rig.manager.getState().solo!.deadline!;
    rig.clock.now = deadline + 10;
    rig.manager.update(null);
    const s = rig.manager.getState();
    expect(s.solo).toBeNull();
    expect(s.undo).toBeNull();
    expect(s.rewards).toEqual([]);
    expect(rig.host.toasts[rig.host.toasts.length - 1]!.text).toMatch(/Nothing lost/);
    expect(rig.host.lastWaypoint ?? null).toBeNull();
  });

  it('waypoints follow the objective and carry the room for classroom objectives', () => {
    const rig = makeRig(fixture);
    rig.manager.start('first-day', 9);
    const obj = currentObjective(rig.manager.getState().solo!)!;
    expect(obj.kind).toBe('enter-classroom');
    const wp = rig.host.lastWaypoint!;
    expect(wp.zone).toBe('ucla');
    if (obj.kind === 'enter-classroom') {
      expect(wp.classroomId).toBe(obj.classroomId);
      expect(wp.buildingId).toBe(obj.buildingId);
      expect(wp.room).toBe(obj.classroomId.split('-')[1]);
      expect([wp.x, wp.z]).toEqual(obj.place.pos);
    }
    const n = rig.host.waypoints.length;
    rig.advance(1000); rig.manager.update({ zone: 'ucla', x: 5, z: 5 });
    rig.advance(1000); rig.manager.update({ zone: 'ucla', x: 6, z: 5 });
    expect(rig.host.waypoints.length).toBe(n); // unchanged target => host not called again
  });

  it('carried items attach on pickup and detach on delivery / abandon', () => {
    const rig = makeRig(fixture);
    rig.manager.start('dorm-move-in', 3);
    const obj = currentObjective(rig.manager.getState().solo!)!;
    if (obj.kind !== 'carry') throw new Error('expected a carry objective');
    rig.advance(1000);
    rig.manager.update({ zone: 'ucla', x: obj.pickup.place.pos[0], z: obj.pickup.place.pos[1] });
    expect(rig.host.carried).toEqual([{ item: obj.item, count: 1 }]);
    expect(rig.manager.getState().carry?.count).toBe(1);
    rig.manager.abandon();
    expect(rig.host.carried[rig.host.carried.length - 1]).toBeNull();
    // the cart doubles the load and earns the mastery cosmetic
    rig.manager.undoAbandon();
    expect(rig.host.carried[rig.host.carried.length - 1]).toEqual({ item: obj.item, count: 1 });
    rig.manager.feedInteraction('cart');
    playSolo(rig);
    expect(rig.manager.getState().rewards).toEqual(expect.arrayContaining(['acc-cardboard-box', 'title-floor-legend']));
  });

  it('optional tour legs can be skipped from the tracker, required stops cannot', () => {
    const rig = makeRig(fixture);
    rig.manager.start('landmark-tour', 11);
    expect(rig.manager.skipOptional()).toBe(false);
    let guard = 0;
    while (rig.manager.getState().solo && currentObjective(rig.manager.getState().solo!)!.optional !== true && guard++ < 50) {
      const o = currentObjective(rig.manager.getState().solo!)!;
      rig.advance(1000);
      if (o.kind === 'read-plaque') rig.manager.feedInteraction(o.landmarkId);
      if (o.kind === 'enter-classroom') rig.manager.feed({ t: 'entered-room', classroomId: o.classroomId }); // the tour's indoor stop
    }
    const s = rig.manager.getState();
    expect(s.solo).not.toBeNull();
    expect(trackerModel(s, rig.clock.now)!.items[0]!.actions).toContain('skip');
    while (rig.manager.getState().solo) expect(rig.manager.skipOptional()).toBe(true);
    expect(rig.manager.getState().rewards).toEqual(['title-tour-guide']); // skipped legs => no mastery page
  });

  it('tour stops complete when the plaque is reported by building / POI id (landmark aliasing)', () => {
    const rig = makeRig(fixture);
    rig.manager.start('landmark-tour', 11);
    const first = currentObjective(rig.manager.getState().solo!)!;
    if (first.kind !== 'read-plaque') throw new Error('expected a plaque');
    const alias = first.place.buildingId ?? fixture.pois!.find((p) => p.pos[0] === first.place.pos[0] && p.pos[1] === first.place.pos[1])!.id;
    rig.manager.feedInteraction(alias);
    expect(rig.manager.getState().solo!.index).toBe(1);
  });

  it('finished solo runs are reported once to the server when online, never when offline', () => {
    const on = makeRig(fixture);
    on.manager.setOnline(true);
    on.manager.start('landmark-tour', 1);
    playSolo(on, 5000);
    const done = on.host.sent.filter((m) => m.t === 'quest:done');
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ questId: 'landmark-tour', seed: 1 });
    const off = makeRig(fixture);
    off.manager.start('landmark-tour', 1);
    playSolo(off, 5000);
    expect(off.host.sent).toEqual([]);
  });

  it('a second, faster run sets a new best and keeps the old cosmetics; a slower one changes nothing', () => {
    const rig = makeRig(fixture);
    rig.manager.start('swing-trials', 6);
    playSolo(rig, 20_000);
    const slow = rig.manager.getState().lastResult!;
    rig.manager.start('swing-trials', 6);
    playSolo(rig, 500);
    const fast = rig.manager.getState().lastResult!;
    expect(fast.ms).toBeLessThan(slow.ms);
    expect(fast.newBest).toBe(true);
    expect(fast.previousBestMs).toBe(slow.ms);
    expect(fast.medal).toBe('gold');
    const rec = rig.manager.getState().records['swing-trials']!;
    expect(rec).toMatchObject({ completions: 2, bestMs: fast.ms, bestMedal: 'gold' });
    expect(fast.rewards.find((r) => r.reward.id === 'line-gold-thread')!.fresh).toBe(false);
    expect(fast.rewards.find((r) => r.reward.id === 'trail-slipstream')!.fresh).toBe(true);
    // a third, slower run never overwrites the best time or the medal
    rig.manager.start('swing-trials', 6);
    playSolo(rig, 20_000);
    expect(rig.manager.getState().lastResult!.newBest).toBe(false);
    expect(rig.manager.getState().records['swing-trials']).toMatchObject({ completions: 3, bestMs: fast.ms, bestMedal: 'gold' });
    rig.manager.dismissResult();
    expect(rig.manager.getState().lastResult).toBeNull();
  });
});

// ================================================================ damaged saves, hostile frames, clocks and regressions
function damagedSave(objectives: unknown[]): string {
  const inst = startQuest({ questId: 'finals-delivery', seed: 1, title: 'T', summary: 's', objectives: [{ kind: 'go-to', id: 'a', label: 'a', pointId: 'p', place: { zone: 'ucla', pos: [0, 0], radius: 5, label: 'x' } }] }, 1_700_000_000_000).instance;
  return JSON.stringify({ v: 1, rewards: [], equipped: {}, records: {}, active: { ...inst, objectives }, rushOptIn: false, trackerMinimized: false });
}

describe('damaged saves never crash the game', () => {
  const cases: [string, unknown[]][] = [
    ['carry without targets', [{ kind: 'carry', label: 'x', id: 'c', items: 2 }]],
    ['time trial without rings', [{ kind: 'time-trial', label: 'x', id: 'c' }]],
    ['kick without kicks', [{ kind: 'kick-field-goal', label: 'x', id: 'c' }]],
    ['a good objective followed by a broken one', [{ kind: 'enter-zone', label: 'go', id: 'z', zone: 'ucla' }, { kind: 'carry', label: 'x', id: 'c', items: 1 }]],
  ];
  it('a save with malformed objectives (missing targets, rings, kicks) still loads and plays', () => {
    for (const [, objectives] of cases) damagedRun(objectives);
  });
  const damagedRun = (objectives: unknown[]): void => {
    const store = memoryStore({ [QUEST_SAVE_KEY]: damagedSave(objectives) });
    const rig = makeRig(world.data, {}, store);
    const m = rig.manager;
    expect(m.getState().solo, 'the damaged run is dropped, not restored').toBeNull();
    expect(() => {
      for (let i = 0; i < 12; i++) {
        rig.advance(400);
        m.update({ zone: 'ucla', x: 0, z: 0, agl: 0 });
        m.feed({ t: 'entered-zone', zone: 'ucla' });
        m.feed({ t: 'kicked', power: 0.5, angle: 40, aimX: 0 });
        m.feedInteraction('cart');
        m.feed({ t: 'collected', stampKey: 'tunnel:x' });
        m.feed({ t: 'entered-room', classroomId: 'nope' });
        m.requestHint(); m.kickSetup(); m.photo(); m.skipOptional();
        const s = m.getState();
        trackerModel(s, rig.clock.now); hudModel(s, rig.clock.now); buildBoard(s);
      }
      m.abandon(); m.undoAbandon();
    }).not.toThrow();
  };

});

describe('validation does not reject honest data', () => {
  it('every step of a real run of every solo quest survives a save / reload', () => {
    for (const id of SOLO) {
      const data = world.data;
      const store = memoryStore();
      const rig = makeRig(data, {}, store);
      rig.manager.start(id, 31);
      let guard = 0;
      while (rig.manager.getState().solo && guard++ < 300) {
        const live = rig.manager.getState().solo!;
        const { save, status } = parseSave(JSON.parse(store.dump()[QUEST_SAVE_KEY]!));
        expect(status).toBe('ok');
        expect(save.active, `${id} objective ${live.index}`).toEqual(JSON.parse(JSON.stringify(live)));
        expect(usableInstance(save.active)).toBe(true);
        playSolo(rig, 1000, 1);
      }
    }
  });

  it('frames produced by the real state machines pass the frame check', () => {
    const tag = generateBearTag(world.data, 5);
    if (!tag.quest) throw new Error("bear tag unavailable");
    let st = createTagState(tag.config);
    const frames: unknown[] = [];
    let now = 1000;
    for (const input of [{ t: 'join', id: 'a' }, { t: 'join', id: 'b' }, { t: 'start', by: 'a' }, { t: 'tick' }, { t: 'leave', id: 'b' }] as const) {
      now += 4000;
      const r = tagStep(st, input, now); st = r.state;
      frames.push({ t: 'tag:state', lobbyId: 'L', state: st, serverTime: now });
      for (const event of r.events) frames.push({ t: 'tag:event', lobbyId: 'L', event });
    }
    const hsPlan = generateHideSeek(world.data, 5);
    if (!hsPlan.quest) throw new Error("hide and seek unavailable");
    let hs = createHideSeekState(hsPlan.config);
    for (const input of [{ t: 'join', id: 'a' }, { t: 'join', id: 'b' }, { t: 'start', by: 'a' }, { t: 'tick' }, { t: 'leave', id: 'b' }] as const) {
      now += 4000;
      const r = hideSeekStep(hs, input, now); hs = r.state;
      frames.push({ t: 'hs:state', lobbyId: 'L', state: JSON.parse(JSON.stringify(hs)), serverTime: now });
      for (const event of r.events) frames.push({ t: 'hs:event', lobbyId: 'L', event });
    }
    expect(frames.length).toBeGreaterThan(12);
    for (const f of frames) expect(saneServerFrame(f), JSON.stringify(f).slice(0, 160)).toBe(true);
  });
});

describe('a throwing host cannot freeze the manager', () => {

  it('a full run completes with a host that throws everywhere', () => {
    const boom = (): never => { throw new Error('host bug'); };
    const rig = makeRig(world.data);
    Object.assign(rig.host, { toast: boom, setWaypoint: boom, giveReward: boom, onResult: boom });
    rig.manager.start('dorm-move-in', 3);
    playSolo(rig);
    expect(rig.manager.getState().solo).toBeNull();
    expect(rig.manager.getState().lastResult?.questId).toBe('dorm-move-in');
  });
});

describe('garbage from the server', () => {
  it('malformed frames are ignored without throwing and without corrupting state', () => {
    const rig = makeRig(world.data);
    const m = rig.manager;
    m.setOnline(true);
    m.handleServer({ t: 'lobby:state', lobby: { id: 'L1', activity: 'bear-tag', hostId: 'me', playerIds: ['me', 'b'], maxPlayers: 8, phase: 'lobby' } } as S2CQuest);
    const frames: unknown[] = [
      null, 7, 'x', {}, { t: 5 }, { t: 'lobby:state' }, { t: 'lobby:state', lobby: 5 }, { t: 'lobby:state', lobby: {} },
      { t: 'tag:state', lobbyId: 'L1' }, { t: 'tag:state', lobbyId: 'L1', serverTime: NaN, state: null }, { t: 'hs:state', lobbyId: 'L1', serverTime: 5 },
      { t: 'tag:event', lobbyId: 'L1' }, { t: 'tag:event', lobbyId: 'L1', event: null }, { t: 'tag:event', lobbyId: 'L1', event: { t: 'nope' } },
      { t: 'hs:event', lobbyId: 'L1' }, { t: 'hs:event', lobbyId: 'L1', event: {} },
      { t: 'activity:result', lobbyId: 'L1' }, { t: 'activity:result', lobbyId: 'L1', ranking: 'x' }, { t: 'activity:result', lobbyId: 'L1', ranking: [null, 5] },
      { t: 'rush:state' }, { t: 'rush:state', optedIn: true, players: 'many', game: 'x' }, { t: 'rush:state', optedIn: true, players: 1, game: { round: NaN, targetClassroomId: 5, endsAt: 'x', scores: null } },
      { t: 'quest:error' }, { t: 'quest:board', questId: 'nope', entries: 5 }, { t: 'quest:board', questId: 'first-day' }, { t: 'lobby:list' }, { t: 'lobby:list', lobbies: [null, 5, {}] },
    ];
    for (const f of frames) {
      const lobbyBefore = JSON.stringify(m.getState().lobby);
      expect(() => m.handleServer(f as S2CQuest), JSON.stringify(f)).not.toThrow();
      const s = m.getState();
      if ((f as { t?: unknown } | null)?.t !== 'quest:error') expect(JSON.stringify(s.lobby), JSON.stringify(f)).toBe(lobbyBefore);
      expect(() => {
        trackerModel(s, rig.clock.now); buildBoard(s);
        lobbyView(s.lobby, s.playerId, (id) => m.playerName(id), rig.clock.now, 'bear-tag');
        lobbyView(s.lobby, s.playerId, (id) => m.playerName(id), rig.clock.now, 'hide-seek');
      }, JSON.stringify(f)).not.toThrow();
    }
    // still usable afterwards
    expect(m.start('first-day', 2).ok).toBe(true);
  });

});

describe('clocks and degenerate input', () => {
  it('a clock that jumps backwards does not stall position checks or the tick', () => {
    const rig = makeRig(world.data);
    const place = { zone: 'ucla' as const, pos: [10, 10] as [number, number], radius: 5, label: 'spot' };
    rig.manager.startPlan({ questId: 'first-day', seed: 1, title: 'T', summary: '', timeLimitMs: 7_200_000, objectives: [
      { kind: 'go-to', id: 'a', label: 'a', pointId: 'a', place },
      { kind: 'go-to', id: 'b', label: 'b', pointId: 'b', place: { ...place, pos: [500, 500] } },
    ] });
    rig.advance(1000); rig.manager.update({ zone: 'ucla', x: 300, z: 300 });
    rig.clock.now -= 3_600_000;                       // system clock set back an hour
    rig.advance(300); rig.manager.update({ zone: 'ucla', x: 10, z: 10 });
    expect(rig.manager.getState().solo!.index).toBe(1);
  });

  it('a broken plan is refused instead of crashing', () => {
    const rig = makeRig(world.data);
    const bad = { questId: 'first-day', seed: 1, title: 'T', summary: '', objectives: [{ kind: 'carry', id: 'c', label: 'c', items: 2 }] } as unknown as QuestPlan;
    let r!: ReturnType<typeof rig.manager.startPlan>;
    expect(() => { r = rig.manager.startPlan(bad); }).not.toThrow();
    expect(r.ok).toBe(false);
    expect(rig.manager.startPlan(null as unknown as QuestPlan).ok).toBe(false);
    expect(rig.host.calls).toBe(0);
  });

  it('a huge time step ends a timed run cleanly instead of sticking', () => {
    const rig = makeRig(world.data);
    rig.manager.start('finals-delivery', 3);
    rig.advance(1e12);
    rig.manager.update({ zone: 'ucla', x: 0, z: 0 });
    const s = rig.manager.getState();
    expect(s.solo).toBeNull();
    expect(s.lastResult).toBeNull();
    expect(trackerModel(s, rig.clock.now)).toBeNull();
    expect(rig.host.lastWaypoint ?? null).toBeNull();
  });

  it('update() at 1000 fps only steps at 1 Hz / 4 Hz and never publishes without a change', () => {
    const rig = makeRig(world.data);
    rig.manager.start('landmark-tour', 3);
    let published = 0;
    rig.manager.subscribe(() => { published++; });
    for (let i = 0; i < 5000; i++) { rig.advance(1); rig.manager.update({ zone: 'ucla', x: 700, z: 800, agl: 0 }); }
    expect(published).toBeLessThanOrEqual(1);
  });

});

describe('Class Rush edge cases', () => {
  it('a round that arrives before the world data still gets its tracker once the data loads', () => {
    const rig = makeRig(undefined);
    rig.manager.setOnline(true);
    rig.manager.setRushOptIn(true);
    const room = indexQuestData(world.data).rooms[0]!;
    rig.manager.handleServer({ t: 'rush:state', optedIn: true, players: 3, game: { round: 1, targetClassroomId: room.id, endsAt: rig.clock.now + 90_000, scores: {} }, event: 'round-start' } as S2CQuest);
    expect(rig.manager.getState().rush.instance).toBeNull();
    rig.manager.setData(world.data);
    expect(rig.manager.getState().rush.instance).not.toBeNull();
    expect(hudModel(rig.manager.getState(), rig.clock.now).rushVisible).toBe(true);
  });

  it('opting out mid-round removes every trace, even if late round frames keep coming', () => {
    const rig = makeRig(world.data);
    rig.manager.setOnline(true);
    rig.manager.setRushOptIn(true);
    const room = indexQuestData(world.data).rooms[0]!;
    const game = { round: 1, targetClassroomId: room.id, endsAt: rig.clock.now + 90_000, scores: {} };
    rig.manager.handleLegacyGame(game, 'round-start');
    expect(hudModel(rig.manager.getState(), rig.clock.now).rushVisible).toBe(true);
    rig.manager.setRushOptIn(false);
    const toasts = rig.host.toasts.length;
    rig.manager.handleLegacyGame({ ...game, round: 2 }, 'round-start');
    rig.manager.handleLegacyGame({ ...game, round: 2, lastWinner: 'me' }, 'round-won');
    rig.advance(2000); rig.manager.update({ zone: 'ucla', x: 0, z: 0 });
    const s = rig.manager.getState();
    expect(hudModel(s, rig.clock.now).tracker).toBeNull();
    expect(rig.host.toasts.length).toBe(toasts);
    expect(rig.host.lastWaypoint ?? null).toBeNull();
    expect(s.rewards).toEqual([]);
  });
});

describe('Photo Hunt does not leak the answer', () => {
  it('nothing given to the host or the tracker names the room (2 seeds)', () => {
    for (const seed of [1, 2]) leakCheck(seed);
  });
  const leakCheck = (seed: number): void => {
    const rig = makeRig(world.data);
    rig.manager.start('photo-hunt', seed);
    const inst = rig.manager.getState().solo!;
    const obj = currentObjective(inst)!;
    if (obj.kind !== 'photo-identify') throw new Error('expected photo hunt');
    const room = world.data.classrooms.find((c) => c.id === obj.classroomId)!;
    rig.manager.requestHint(); rig.manager.requestHint();     // area + building: waypoint appears
    const shown = rig.host.waypoints[rig.host.waypoints.length - 1]!;
    expect(shown.wp).not.toBeNull();
    const leak = JSON.stringify([shown.wp, shown.place, trackerModel(rig.manager.getState(), rig.clock.now)]);
    expect(leak).not.toContain(obj.classroomId);
    expect(shown.wp!.room).toBeUndefined();
    expect(shown.wp!.classroomId).toBeUndefined();
    expect(shown.wp!.floor).toBeUndefined();
    expect(shown.place!.floor).toBeUndefined();
    if (room.room.length >= 3) expect(`${shown.wp!.label}|${shown.place!.label}`).not.toContain(room.room);
    const ladder = photoLadder(rig.manager.getState().solo, rig.clock.now)!;
    expect(ladder.rungs[2]!.text).toBeNull();
  };

});

describe('one press never completes two objectives', () => {
  it('using the interactable of objective i does not also finish objective i+1 (every solo quest, 3 seeds)', () => {
    for (const id of SOLO) {
      for (let seed = 1; seed <= 3; seed++) {
        const data = world.data;
        const rig = makeRig(data);
        const bus = makeBus();
        connectQuestEvents(bus, rig.manager);
        if (!rig.manager.start(id, seed).ok) continue;
        let guard = 0;
        while (rig.manager.getState().solo && guard++ < 200) {
          rig.advance(1000);
          const inst = rig.manager.getState().solo!;
          const o = currentObjective(inst)!;
          const before = inst.index;
          let poi: string | null = null;
          if (o.kind === 'reach-poi') poi = o.poiId;
          else if (o.kind === 'carry') { const t = inst.progress.carrying > 0 ? o.dropoff : o.pickup; if (t.kind === 'poi') poi = t.poiId; }
          if (poi !== null) {
            const carriedBefore = inst.progress.carrying, deliveredBefore = inst.progress.delivered;
            bus.emit('interact', { target: { id: `poi:${poi}`, kind: 'poi' }, handled: false });
            const after = rig.manager.getState().solo;
            if (after) {
              expect(after.index - before, `${id} seed ${seed} objective ${before}`).toBeLessThanOrEqual(1);
              if (after.index === before && o.kind === 'carry') {
                // one press = one pickup OR one drop-off, never both
                const moved = Math.abs(after.progress.carrying - carriedBefore) > 0 ? 1 : 0;
                expect(after.progress.delivered - deliveredBefore === 0 || after.progress.carrying === 0).toBe(true);
                expect(moved + (after.progress.delivered - deliveredBefore > 0 ? 1 : 0)).toBeLessThanOrEqual(1);
              }
            }
            if (rig.manager.getState().solo?.index === before && rig.manager.getState().solo?.progress.carrying === carriedBefore) playSolo(rig, 1000, 1);
          } else playSolo(rig, 1000, 1);
        }
      }
    }
  });
});

function makeBus(): { on(type: string, fn: (p: unknown) => void): () => void; emit(type: string, p: unknown): void } {
  const map = new Map<string, Set<(p: unknown) => void>>();
  return {
    on(type, fn) { let s = map.get(type); if (!s) { s = new Set(); map.set(type, s); } s.add(fn); return () => { s!.delete(fn); }; },
    emit(type, p) { for (const fn of [...(map.get(type) ?? [])]) fn(p); },
  };
}

// regression (fun review r1): the map teleport stayed enabled during Class Rush (and bus rides during any timed run)
describe('timed runs refuse map teleports and bus rides', () => {
  it('refuses during a Class Rush round being raced and a started Hoop Dash; free roam and untimed quests travel freely', () => {
    const off = { joined: false, phase: 'idle', claimed: false };
    expect(timedTravelRefusal('teleport', off, null)).toBeNull();
    expect(timedTravelRefusal('teleport', { joined: true, phase: 'active', claimed: false }, null)).toMatch(/Map teleports are off during a Class Rush round/);
    expect(timedTravelRefusal('bus', { joined: true, phase: 'active', claimed: false }, null)).toMatch(/Bus rides are off/);
    expect(timedTravelRefusal('teleport', { joined: true, phase: 'active', claimed: true }, null)).toBeNull();     // already in the room
    expect(timedTravelRefusal('teleport', { joined: true, phase: 'intermission', claimed: false }, null)).toBeNull();
    const rig = makeRig(makeFixtureQuestData());
    expect(rig.manager.start('swing-trials', 3).ok).toBe(true);
    const waiting = rig.manager.getState().solo!;
    expect(timedTravelRefusal('teleport', off, waiting)).toBeNull();                                               // getting to the start ring is free
    expect(timedTravelRefusal('bus', off, { ...waiting, progress: { ...waiting.progress, checkpoint: 1, trialStartedAt: 5 } })).toMatch(/Hoop Dash clock/);
  });
  it('Hoop Dash: the live stopwatch runs on simulation time, the clock the result is measured on (not the wall clock)', () => {
    const rig = makeRig(world.data);
    expect(rig.manager.start('swing-trials', 3).ok).toBe(true);
    const obj = currentObjective(rig.manager.getState().solo!)!;
    if (obj.kind !== 'time-trial') throw new Error('not a time trial');
    const at = (i: number, sim: number): void => { const c = obj.checkpoints[i]!; rig.advance(300); rig.manager.update({ zone: obj.zone, x: c.pos[0], z: c.pos[1], agl: c.y, sim }); };
    expect(rig.manager.simNow()).toBeUndefined();
    at(0, 50_000);                                                         // the clock starts at the first ring, at sim 50 s
    const p = rig.manager.getState().solo!.progress;
    expect([p.checkpoint, p.trialSimStart]).toEqual([1, 50_000]);
    // a slow machine: 9 s pass on the wall while the simulation (and the player) advance 4 s
    rig.advance(9000);
    rig.manager.update({ zone: obj.zone, x: 1e6, z: 1e6, sim: 54_000 });
    expect(rig.manager.simNow()).toBe(54_000);
    const s = rig.manager.getState();
    expect(trackerModel(s, rig.clock.now, rig.manager.simNow())!.items[0]).toMatchObject({ timerText: '0:04.0', timerLabel: 'run' });
    expect(hudModel(s, rig.clock.now, rig.manager.simNow()).tracker!.items[0]!.timerText).toBe('0:04.0');
    expect(trackerModel(s, rig.clock.now)!.items[0]!.timerText).toBe('0:09.0'); // without a simulation clock: wall time, as before
    // the run finishes on the same clock: the last live reading and the result agree
    for (let i = 1; i < obj.checkpoints.length; i++) at(i, 54_000 + i * 1000);
    const done = 54_000 + (obj.checkpoints.length - 1) * 1000 - 50_000;
    expect(rig.manager.getState().lastResult).toMatchObject({ questId: 'swing-trials', ms: done });
  });
});
