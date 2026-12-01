// Pieces added for the integrated game (app/features/quests.ts): the manager without its own Class Rush tracker
// (game/rushMode.ts presents the mode), cosmetics made visible on avatars, the on-foot time trial.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { generateSwingTrial } from '../../../shared/quests.ts';
import type { GameState } from '../../../shared/types.ts';
import { makeFixtureQuestData } from '../../src/quests/fixture.ts';
import { hudModel, trackerModel } from '../../src/quests/models.ts';
import { CosmeticsLayer, lineColorOf, rewardsBySlot } from '../../src/quests/world/cosmetics.ts';
import { FOOT_MEDAL_SPEEDS, SWING_MEDAL_SPEEDS, SWING_RING, footTrialPlan, swingTrialPlan } from '../../src/quests/world/extras.ts';
import { makeRig } from './helpers.ts';

const data = makeFixtureQuestData();
const room = data.classrooms[0]!;
const game = (round: number, extra: Partial<GameState> = {}): GameState => ({ round, targetClassroomId: room.id, endsAt: 1_700_000_090_000, scores: {}, ...extra });

describe('QuestManager with rushTracker: false (the game presents Class Rush itself)', () => {
  it('keeps the opt-in, the head count and the win cosmetic, but shows / tracks / toasts nothing', () => {
    const rig = makeRig(data, { rushTracker: false });
    rig.manager.setOnline(true);
    rig.manager.setRushOptIn(true);
    expect(rig.host.sent).toEqual([{ t: 'rush:opt', in: true }]);
    expect(rig.host.toasts).toEqual([]); // rushMode.ts says "joined"
    rig.manager.handleServer({ t: 'rush:state', optedIn: true, players: 3, game: game(4), event: 'round-start' });
    let s = rig.manager.getState();
    expect(s.rush).toMatchObject({ optedIn: true, players: 3, instance: null, arrived: false });
    expect(s.rush.game?.round).toBe(4);
    expect(rig.manager.isBusy()).toBe(false);
    expect(trackerModel(s, rig.clock.now)).toBeNull();
    expect(hudModel(s, rig.clock.now).rushVisible).toBe(false);
    expect(rig.host.waypoints.filter((w) => w.wp !== null)).toEqual([]);
    // walking into the room does not claim through the manager (the base mode claims)
    rig.manager.feed({ t: 'entered-room', classroomId: room.id });
    expect(rig.host.claims).toEqual([]);
    // somebody else wins: nothing; we win: the cosmetic, still no toast from the manager
    rig.manager.handleServer({ t: 'rush:state', optedIn: true, players: 3, game: game(4, { lastWinner: 'other' }), event: 'round-won' });
    expect(rig.manager.getState().rewards).not.toContain('title-rush-regular');
    rig.manager.handleServer({ t: 'rush:state', optedIn: true, players: 3, game: game(5, { lastWinner: 'me' }), event: 'round-won' });
    s = rig.manager.getState();
    expect(s.rewards).toContain('title-rush-regular');
    expect(rig.host.toasts).toEqual([]);
    // opting out from the server side (or the board) clears it
    rig.manager.handleServer({ t: 'rush:state', optedIn: false, players: 0, game: null });
    expect(rig.manager.getState().rush).toMatchObject({ optedIn: false, players: 0, game: null });
  });

  it('the default manager still runs its own tracker (module harness, other hosts)', () => {
    const rig = makeRig(data);
    rig.manager.setOnline(true);
    rig.manager.setRushOptIn(true);
    rig.manager.handleServer({ t: 'rush:state', optedIn: true, players: 2, game: game(1), event: 'round-start' });
    expect(rig.manager.getState().rush.instance).not.toBeNull();
    expect(rig.host.toasts.length).toBeGreaterThan(0);
  });
});

describe('cosmetics on avatars', () => {
  it('rewardsBySlot: one reward per slot, unknown / malformed ids ignored', () => {
    const r = rewardsBySlot(['title-punctual', 'nope', 'title-sharp-eye', 'trail-slipstream', 42 as unknown as string, 'line-gold-thread']);
    expect(r.title?.id).toBe('title-punctual');
    expect(r.trail?.id).toBe('trail-slipstream');
    expect(r['line-color']?.id).toBe('line-gold-thread');
    expect(rewardsBySlot(undefined)).toEqual({});
    expect(rewardsBySlot('x' as unknown as string[])).toEqual({});
    expect(lineColorOf(['line-gold-thread'])).toBe('#ffd100');
    expect(lineColorOf(['title-punctual'])).toBeNull();
    expect(lineColorOf(null)).toBeNull();
  });

  it('CosmeticsLayer: builds title / hat / trail for an avatar, follows changes, cleans up on sweep', () => {
    const labels: string[] = [];
    let disposed = 0;
    const parent = new THREE.Group();
    const layer = new CosmeticsLayer({
      trailParent: () => parent,
      makeLabel: (text) => { labels.push(text); return { object: new THREE.Object3D(), dispose: () => { disposed++; } }; },
    });
    const avatar = new THREE.Group();
    // nothing equipped: nothing is created
    layer.apply('p1', avatar, undefined, true, 0.016);
    expect(layer.count).toBe(0);
    expect(avatar.children.length).toBe(0);

    layer.apply('p1', avatar, ['title-punctual', 'acc-foam-paw', 'trail-slipstream'], true, 0.016);
    expect(layer.describe('p1')).toEqual({ title: 'Syllabus Survivor', accessory: 'acc-foam-paw', trail: 'trail-slipstream', badge: null });
    expect(avatar.children.length).toBe(2); // title + hat; the trail lives in world space
    expect(parent.children.length).toBe(1);
    // moving lays down ribbon segments, standing still fades it out without throwing
    for (let i = 0; i < 30; i++) { avatar.position.x = i * 0.5; layer.apply('p1', avatar, ['title-punctual', 'acc-foam-paw', 'trail-slipstream'], true, 0.016); }
    for (let i = 0; i < 200; i++) layer.apply('p1', avatar, ['title-punctual', 'acc-foam-paw', 'trail-slipstream'], true, 0.016);
    expect(avatar.children.length).toBe(2);

    // a role badge (tag: "IT") on top, removed again
    layer.apply('p1', avatar, ['title-punctual'], true, 0.016, 'IT');
    expect(layer.describe('p1')).toEqual({ title: 'Syllabus Survivor', accessory: null, trail: null, badge: 'IT' });
    expect(labels).toContain('IT');
    expect(parent.children.length).toBe(0); // trail gone with its reward
    layer.apply('p1', avatar, ['title-punctual'], true, 0.016, null);
    expect(layer.describe('p1')?.badge).toBeNull();

    // the avatar object was replaced (remote player renamed): decorations move over
    const avatar2 = new THREE.Group();
    layer.sweep();
    layer.apply('p1', avatar2, ['title-punctual'], true, 0.016);
    expect(avatar.children.length).toBe(0);
    expect(avatar2.children.length).toBe(1);

    // gone from the roster: two sweeps without apply() remove everything
    layer.sweep();
    layer.sweep();
    expect(layer.count).toBe(0);
    expect(avatar2.children.length).toBe(0);
    expect(disposed).toBeGreaterThanOrEqual(3);
  });
});

describe('time trial on foot (no traversal feature)', () => {
  it('every ring is on open ground at y 0 and the medals follow the running speed', () => {
    const zone = data.zones.ucla!;
    let checked = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const g = generateSwingTrial(data, seed);
      if (!g.quest) continue;
      const before = JSON.stringify(g.quest);
      const plan = footTrialPlan(g.quest, zone);
      expect(JSON.stringify(g.quest)).toBe(before); // pure
      const o = plan.objectives[0]!;
      if (o.kind !== 'time-trial') throw new Error('not a time trial');
      checked++;
      expect(o.checkpoints.every((c) => c.y === 0 && c.radius >= 7)).toBe(true);
      expect(o.medals.goldMs).toBeLessThan(o.medals.silverMs);
      expect(o.medals.silverMs).toBeLessThan(o.medals.bronzeMs);
      // gold needs a run (faster than the 5 m/s walk), bronze is a stroll
      expect((o.distance * 1.25) / (o.medals.goldMs / 1000)).toBeGreaterThan(5);
      expect((o.distance * 1.25) / (o.medals.bronzeMs / 1000)).toBeLessThan(FOOT_MEDAL_SPEEDS.bronze + 0.01);
      expect(o.label).toMatch(/on foot/);
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe('time trial with the traversal feature', () => {
  it('hoops over open ground at swing height (reachable from the ground); gold needs swinging, bronze is a run', () => {
    const zone = data.zones.ucla!;
    const g = generateSwingTrial(data, 3);
    if (!g.quest) throw new Error('no trial');
    const before = JSON.stringify(g.quest);
    const plan = swingTrialPlan(g.quest, zone), foot = footTrialPlan(g.quest, zone);
    expect(JSON.stringify(g.quest)).toBe(before); // pure
    const o = plan.objectives[0]!, f = foot.objectives[0]!;
    if (o.kind !== 'time-trial' || f.kind !== 'time-trial') throw new Error('not a time trial');
    expect(o.checkpoints.map((c) => c.pos)).toEqual(f.checkpoints.map((c) => c.pos)); // the same open-ground spots as the foot course
    expect(o.checkpoints.every((c) => c.y === SWING_RING.y && c.radius === SWING_RING.radius && c.y <= c.radius)).toBe(true);
    expect(o.label).not.toMatch(/on foot/);
    const speed = (ms: number): number => o.distance / (ms / 1000);
    expect(speed(o.medals.goldMs)).toBeGreaterThan(8.4);                      // beyond a sprint (10.5 m/s with detours)
    expect(speed(o.medals.goldMs)).toBeLessThan(SWING_MEDAL_SPEEDS.gold);     // ... but under the measured free-swing pace
    expect(o.medals.goldMs).toBeLessThan(o.medals.silverMs);
    expect(o.medals.silverMs).toBeLessThan(o.medals.bronzeMs);
    expect(o.medals.goldMs).toBeGreaterThan(f.medals.goldMs * 0.5);
  });
});
