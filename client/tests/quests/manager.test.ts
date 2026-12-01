import { describe, expect, it } from 'vitest';
import { currentObjective, getQuestDef } from '../../../shared/quests.ts';
import type { QuestId } from '../../../shared/quests.ts';
import { makeFixtureQuestData } from '../../src/quests/fixture.ts';
import { UNDO_MS } from '../../src/quests/manager.ts';
import { buildBoard, hudModel, trackerModel } from '../../src/quests/models.ts';
import { loadWorld } from '../quests-core/helpers.ts';
import { makeRig, playSolo } from './helpers.ts';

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
    const room = world.data.classrooms.find((c) => c.osmBuildingId !== undefined)!;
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
    const rig = makeRig({ zones: { ucla: fixture.zones.ucla! }, classrooms: fixture.classrooms });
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
