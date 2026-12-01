import { describe, expect, it } from 'vitest';
import {
  COSMETIC_REWARDS, QUEST_DEFS, QUEST_EFFECT_KINDS, abandonQuest, advanceQuest, currentObjective, generateBearTag,
  generateDormMoveIn, generateFinalsDelivery, generateFirstDay, generateGameDay, generateHideSeek, generateLandmarkTour,
  generatePhotoHunt, generateSwingTrial, generateTunnelSurvey, classRushPlan, getQuestDef, getReward, questTimeLeft,
  simulateKick, isGood, solveKick, stampKey, startQuest, waypointFor,
} from '../../../shared/quests.ts';
import type { QuestData, QuestEffect, QuestEvent, QuestInstance, QuestObjective, QuestPlan } from '../../../shared/quests.ts';
import { loadWorld, nextEvent, playThrough } from './helpers.ts';

const W = loadWorld();
const data = W.data;
const T0 = 1_700_000_000_000;

function must(r: { quest: QuestPlan | null; reason?: string }): QuestPlan {
  if (!r.quest) throw new Error(r.reason);
  return r.quest;
}
const onCampusRoom = W.classrooms.classrooms.find((c) => c.osmBuildingId)!;

/** Every startable quest with a real-data plan (skipping ones whose data file has not landed). */
const PLANS: [string, () => QuestPlan | null][] = [
  ['first-day', () => must(generateFirstDay(data, 11))],
  ['photo-hunt', () => must(generatePhotoHunt(data, 12))],
  ['finals-delivery', () => must(generateFinalsDelivery(data, 13))],
  ['game-day', () => (W.rosebowl ? must(generateGameDay(data, 14)) : null)],
  ['dorm-move-in', () => (W.dorms ? must(generateDormMoveIn(data, 15)) : null)],
  ['swing-trials', () => must(generateSwingTrial(data, 16))],
  ['landmark-tour', () => must(generateLandmarkTour(data, 17))],
  ['tunnel-survey', () => (W.tunnels ? must(generateTunnelSurvey(data, 18)) : null)],
  ['bear-tag', () => must(generateBearTag(data, 19))],
  ['hide-seek', () => must(generateHideSeek(data, 20))],
  ['class-rush', () => must(classRushPlan(data, onCampusRoom.id, T0 + 600_000, T0))],
];
const kinds = (fx: QuestEffect[]): string[] => fx.map((e) => e.t);
function step(inst: QuestInstance, ev: QuestEvent, now: number): { instance: QuestInstance; effects: QuestEffect[] } {
  return advanceQuest(inst, ev, now);
}

describe('every quest: start -> finish', () => {
  for (const [id, make] of PLANS) {
    it(`${id} can be completed by an honest player`, () => {
      const plan = make();
      if (!plan) return;
      const s = startQuest(plan, T0);
      expect(s.instance.status).toBe('active');
      expect(kinds(s.effects)).toEqual(['toast', 'objective', 'waypoint']);
      const run = playThrough(s.instance, T0);
      expect(run.instance.status).toBe('completed');
      expect(run.instance.index).toBe(plan.objectives.length);
      expect(run.instance.finishedAt).toBe(run.now);
      const done = run.effects.filter((e) => e.t === 'complete');
      expect(done).toHaveLength(1);
      expect(done[0]).toMatchObject({ questId: plan.questId, score: run.instance.score });
      const rewards = run.effects.filter((e) => e.t === 'reward').map((e) => (e.t === 'reward' ? e.rewardId : ''));
      expect(rewards).toContain(getQuestDef(plan.questId).rewardId);
      for (const r of rewards) expect(getReward(r)?.cosmetic, r).toBe(true);
      // the last waypoint effect clears the marker
      const wps = run.effects.filter((e) => e.t === 'waypoint');
      expect(wps[wps.length - 1]).toEqual({ t: 'waypoint', place: null });
      // finished runs ignore everything
      const after = advanceQuest(run.instance, { t: 'tick' }, run.now + 5000);
      expect(after.instance).toBe(run.instance);
      expect(after.effects).toEqual([]);
    });

    it(`${id} is deterministic`, () => {
      const plan = make();
      if (!plan) return;
      const a = playThrough(startQuest(plan, T0).instance, T0);
      const b = playThrough(startQuest(plan, T0).instance, T0);
      expect(a.instance).toEqual(b.instance);
      expect(a.effects).toEqual(b.effects);
    });

    it(`${id} can be abandoned at any point with no penalty`, () => {
      const plan = make();
      if (!plan) return;
      let inst = startQuest(plan, T0).instance;
      const frozen = JSON.stringify(inst);
      // abandon immediately
      const a0 = abandonQuest(inst, T0 + 1);
      expect(a0.instance.status).toBe('abandoned');
      expect(kinds(a0.effects)).toContain('ended');
      expect(a0.effects.some((e) => e.t === 'reward' || e.t === 'complete')).toBe(false);
      expect(a0.effects.find((e) => e.t === 'toast' && /no penalty/i.test(e.text))).toBeTruthy();
      expect(JSON.stringify(inst)).toBe(frozen);            // reducer never mutates its input
      // abandon after every single step along the way
      let now = T0;
      let guard = 0;
      while (inst.status === 'active' && guard++ < 300) {
        now += 1000;
        inst = advanceQuest(inst, nextEvent(inst), now).instance;
        if (inst.status !== 'active') break;
        const a = abandonQuest(inst, now + 1);
        expect(a.instance.status).toBe('abandoned');
        expect(a.instance.score).toBe(inst.score);          // nothing is taken away
        expect(a.effects[a.effects.length - 1]!.t).toBe('toast');
        expect(waypointFor(a.instance)).toBeNull();
        expect(currentObjective(a.instance)).toBeNull();
        // the same quest can be started again straight away
        expect(startQuest(plan, now + 2).instance.status).toBe('active');
      }
    });

    it(`${id} ignores unrelated events and survives JSON persistence`, () => {
      const plan = make();
      if (!plan) return;
      let inst = startQuest(plan, T0).instance;
      const noise: QuestEvent[] = [
        { t: 'entered-building', buildingId: 'way/0' }, { t: 'reached-poi', poiId: 'node/0' }, { t: 'interacted', targetId: 'nothing' },
        { t: 'collected', stampKey: 'tunnel:none' }, { t: 'reached-point', zone: 'ucla', pos: [99999, 99999] }, { t: 'checkpoint', index: 7 },
        { t: 'reached-section', sectionId: '__none__' }, { t: 'entered-dorm-room', dormId: 'x', room: '1' }, { t: 'tagged', targetId: 'p9' },
      ];
      for (const ev of noise) {
        const r = advanceQuest(inst, ev, T0 + 10);
        expect(r.instance.status).toBe('active');
        expect(r.instance.index).toBe(0);
        inst = r.instance;
      }
      const revived = JSON.parse(JSON.stringify(inst)) as QuestInstance;
      expect(playThrough(revived, T0 + 10).instance.status).toBe('completed');
    });
  }
});

describe('First Day Schedule details', () => {
  const plan = must(generateFirstDay(data, 101));
  it('on-time run earns the mastery trail; a late class costs points but nothing else', () => {
    const fast = playThrough(startQuest(plan, T0).instance, T0, 5_000);
    expect(fast.instance.lateCount).toBe(0);
    expect(fast.instance.mastery).toBe(true);
    expect(fast.instance.score).toBe(400);
    expect(fast.effects.filter((e) => e.t === 'reward')).toEqual([{ t: 'reward', rewardId: 'title-punctual' }, { t: 'reward', rewardId: 'trail-bell-schedule' }]);

    let inst = startQuest(plan, T0).instance;
    const limit = inst.objectives[0]!.timeLimitMs!;
    expect(questTimeLeft(inst, T0 + 1000)).toBe(limit - 1000);
    const tick = step(inst, { t: 'tick' }, T0 + limit + 1);
    expect(tick.instance.status).toBe('active');             // the bell does not fail the quest
    expect(tick.effects).toHaveLength(1);
    expect(tick.effects[0]).toMatchObject({ t: 'toast', tone: 'warn' });
    expect(step(tick.instance, { t: 'tick' }, T0 + limit + 2000).effects).toEqual([]); // warned once
    inst = step(tick.instance, nextEvent(tick.instance), T0 + limit + 3000).instance;
    expect(inst.lateCount).toBe(1);
    expect(inst.score).toBe(40);
    const end = playThrough(inst, T0 + limit + 3000, 5_000);
    expect(end.instance.status).toBe('completed');
    expect(end.instance.mastery).toBe(false);
    expect(end.instance.score).toBe(340);
    expect(end.effects.filter((e) => e.t === 'reward')).toEqual([{ t: 'reward', rewardId: 'title-punctual' }]);
  });
  it('a wrong room only produces a friendly toast', () => {
    const inst = startQuest(plan, T0).instance;
    const r = step(inst, { t: 'entered-room', classroomId: 'NOT-A-ROOM' }, T0 + 5);
    expect(r.instance.index).toBe(0);
    expect(kinds(r.effects)).toEqual(['toast']);
  });
});

describe('Photo Hunt details', () => {
  const plan = must(generatePhotoHunt(data, 202));
  const firstObj = plan.objectives[0]!;
  if (firstObj.kind !== 'photo-identify') throw new Error('shape');
  const obj: Extract<QuestObjective, { kind: 'photo-identify' }> = firstObj;
  it('no waypoint until the building hint; hints unlock on ticks in order', () => {
    let inst = startQuest(plan, T0).instance;
    expect(waypointFor(inst)).toBeNull();
    let r = step(inst, { t: 'tick' }, T0 + obj.hints[0]!.afterMs - 1);
    expect(r.effects).toEqual([]);
    r = step(r.instance, { t: 'tick' }, T0 + obj.hints[0]!.afterMs);
    expect(r.effects).toEqual([{ t: 'hint', level: 'area', text: obj.hints[0]!.text }]);
    expect(waypointFor(r.instance)).toBeNull();
    r = step(r.instance, { t: 'tick' }, T0 + obj.hints[1]!.afterMs);
    expect(kinds(r.effects)).toEqual(['hint', 'waypoint']);
    expect(waypointFor(r.instance)).toEqual(obj.place);
    inst = r.instance;
    // a long gap unlocks everything that is due, once
    r = step(inst, { t: 'tick' }, T0 + 3_600_000);
    expect(r.effects.filter((e) => e.t === 'hint')).toHaveLength(1);
    expect(step(r.instance, { t: 'tick' }, T0 + 3_600_001).effects).toEqual([]);
    const wrong = step(r.instance, { t: 'entered-room', classroomId: 'X' }, T0 + 3_600_002);
    expect(wrong.instance.status).toBe('active');
    const done = step(wrong.instance, { t: 'entered-room', classroomId: obj.classroomId }, T0 + 3_600_003);
    expect(done.instance.status).toBe('completed');
    expect(done.instance.hintsUsed).toBe(3);
    expect(done.instance.mastery).toBe(false);
    expect(done.instance.score).toBe(75);
  });
  it('found with no hints: full score and the mastery cosmetic', () => {
    const done = step(startQuest(plan, T0).instance, { t: 'entered-room', classroomId: obj.classroomId }, T0 + 10_000);
    expect(done.instance.score).toBe(300);
    expect(done.effects.filter((e) => e.t === 'reward').map((e) => (e.t === 'reward' ? e.rewardId : ''))).toEqual(['title-sharp-eye', 'acc-viewfinder']);
  });
});

describe('Finals Week Delivery details', () => {
  const plan = must(generateFinalsDelivery(data, 303));
  it('pickup -> carry prop -> dropoff, three times', () => {
    let inst = startQuest(plan, T0).instance;
    const o = inst.objectives[0]!;
    if (o.kind !== 'carry' || o.dropoff.kind !== 'classroom') throw new Error('shape');
    expect(waypointFor(inst)).toEqual(o.pickup.place);
    // dropping off before picking up does nothing
    expect(step(inst, { t: 'entered-room', classroomId: o.dropoff.classroomId }, T0 + 1).instance.index).toBe(0);
    let r = step(inst, nextEvent(inst), T0 + 2);
    expect(r.effects[0]).toEqual({ t: 'carry', item: o.item, count: 1 });
    expect(waypointFor(r.instance)).toEqual(o.dropoff.place);
    inst = r.instance;
    r = step(inst, nextEvent(inst), T0 + 3);
    expect(r.effects[0]).toEqual({ t: 'carry', item: null, count: 0 });
    expect(r.instance.index).toBe(1);
    const end = playThrough(r.instance, T0 + 3);
    expect(end.instance.status).toBe('completed');
    expect(end.instance.mastery).toBe(true); // plenty of clock left
  });
  it('a POI inside a building can also be reached by entering the building or walking to it', () => {
    const inst = startQuest(plan, T0).instance;
    const o = inst.objectives[0]!;
    if (o.kind !== 'carry' || o.pickup.kind !== 'poi') throw new Error('shape');
    if (o.pickup.buildingId !== undefined) expect(step(inst, { t: 'entered-building', buildingId: o.pickup.buildingId }, T0 + 1).instance.progress.carrying).toBe(1);
    expect(step(inst, { t: 'reached-point', zone: 'ucla', pos: o.pickup.place.pos }, T0 + 1).instance.progress.carrying).toBe(1);
    expect(step(inst, { t: 'reached-point', zone: 'rosebowl', pos: o.pickup.place.pos }, T0 + 1).instance.progress.carrying).toBe(0);
  });
  it('running out of time ends the run as failed-timeout: no reward, no penalty, restartable', () => {
    let inst = startQuest(plan, T0).instance;
    inst = step(inst, nextEvent(inst), T0 + 1000).instance;          // carrying something
    expect(questTimeLeft(inst, T0 + 1000)).toBe(plan.timeLimitMs! - 1000);
    const r = step(inst, { t: 'tick' }, T0 + plan.timeLimitMs!);
    expect(r.instance.status).toBe('failed-timeout');
    expect(kinds(r.effects)).toEqual(['carry', 'waypoint', 'ended', 'toast']);
    expect(r.effects.some((e) => e.t === 'reward')).toBe(false);
    expect(questTimeLeft(r.instance, T0)).toBeNull();
    expect(startQuest(plan, T0 + plan.timeLimitMs! + 1).instance.status).toBe('active');
  });
  it('finishing with little time left completes without the mastery cosmetic', () => {
    const steps = plan.objectives.length * 2;
    const run = playThrough(startQuest(plan, T0).instance, T0, Math.floor((plan.timeLimitMs! * 0.9) / steps));
    expect(run.instance.status).toBe('completed');
    expect(run.instance.mastery).toBe(false);
  });
});

describe('Game Day details', () => {
  it.skipIf(!W.rosebowl)('kicks are judged by the shared physics', () => {
    const plan = must(generateGameDay(data, 404));
    let inst = startQuest(plan, T0).instance;
    inst = step(inst, { t: 'reached-point', zone: 'rosebowl', pos: [0, 0] }, T0 + 1).instance; // arriving counts as taking the bus
    expect(inst.index).toBe(1);
    const seat = inst.objectives[1]!;
    if (seat.kind !== 'reach-seat-section') throw new Error('shape');
    const wrong = step(inst, { t: 'reached-section', sectionId: seat.sectionId === '1' ? '2' : '1' }, T0 + 2);
    expect(wrong.instance.index).toBe(1);
    expect(wrong.effects[0]).toMatchObject({ t: 'toast' });
    inst = step(inst, { t: 'reached-point', zone: 'rosebowl', pos: seat.place.pos, agl: seat.place.y ?? 0 }, T0 + 3).instance;
    expect(inst.index).toBe(2);
    const kick = inst.objectives[2]!;
    if (kick.kind !== 'kick-field-goal') throw new Error('shape');
    // one deliberate miss (a dribbler), the rest good
    let r = step(inst, { t: 'kicked', power: 0, angle: 10, aimX: 0 }, T0 + 4);
    expect(r.instance.progress).toMatchObject({ kicksTaken: 1, kicksGood: 0 });
    expect(r.effects[0]).toMatchObject({ t: 'toast' });
    inst = r.instance;
    for (let i = 1; i < kick.kicks.length; i++) {
      const k = kick.kicks[i]!;
      const sol = solveKick(k)!;
      expect(isGood(simulateKick(sol.power, sol.angle, sol.aimX, k.wind), k.goal)).toBe(true);
      r = step(inst, { t: 'kicked', ...sol }, T0 + 5 + i);
      inst = r.instance;
    }
    expect(inst.status).toBe('completed');
    expect(inst.score).toBe(100 + 100 + 50 * (kick.kicks.length - 1));
    expect(inst.mastery).toBe(false);
    const perfect = playThrough(startQuest(plan, T0).instance, T0);
    expect(perfect.instance.mastery).toBe(true);
    expect(perfect.effects.some((e) => e.t === 'reward' && e.rewardId === 'trail-confetti-eight-clap')).toBe(true);
  });
});

describe('Dorm Move-In details', () => {
  it.skipIf(!W.dorms)('3 trips on foot, 2 with the cart', () => {
    const plan = must(generateDormMoveIn(data, 505));
    const onFoot = playThrough(startQuest(plan, T0).instance, T0);
    expect(onFoot.steps).toBe(6);
    expect(onFoot.instance.mastery).toBe(false);
    let inst = startQuest(plan, T0).instance;
    const r = step(inst, { t: 'interacted', targetId: 'cart' }, T0 + 1);
    expect(r.instance.progress.cart).toBe(true);
    expect(step(r.instance, { t: 'interacted', targetId: 'cart' }, T0 + 2).effects).toEqual([]);
    inst = r.instance;
    const carted = playThrough(inst, T0 + 2);
    expect(carted.steps).toBe(4);
    expect(carted.instance.mastery).toBe(true);
    // 3 boxes with a 2-box cart: a full load, then the last one
    expect(carted.effects.filter((e) => e.t === 'carry' && e.item !== null).map((e) => (e.t === 'carry' ? e.count : 0))).toEqual([2, 1]);
    // room number matching is forgiving about case / spaces, strict about the dorm
    const o = plan.objectives[0]!;
    if (o.kind !== 'carry' || o.dropoff.kind !== 'dorm-room') throw new Error('shape');
    const carrying = step(startQuest(plan, T0).instance, nextEvent(startQuest(plan, T0).instance), T0 + 1).instance;
    expect(step(carrying, { t: 'entered-dorm-room', dormId: o.dropoff.dormId, room: ` ${o.dropoff.room} ` }, T0 + 2).instance.progress.delivered).toBe(1);
    expect(step(carrying, { t: 'entered-dorm-room', dormId: 'other-hall', room: o.dropoff.room }, T0 + 2).instance.progress.delivered).toBe(0);
    expect(step(carrying, { t: 'entered-dorm-room', dormId: o.dropoff.dormId, room: '9999' }, T0 + 2).instance.progress.delivered).toBe(0);
  });
});

describe('Swing Time Trial details', () => {
  const plan = must(generateSwingTrial(data, 606));
  const first = plan.objectives[0]!;
  if (first.kind !== 'time-trial') throw new Error('shape');
  const o: Extract<QuestObjective, { kind: 'time-trial' }> = first;
  function run(gapMs: number): QuestInstance {
    let inst = startQuest(plan, T0).instance;
    let now = T0 + 60_000; // dawdling before the first ring costs nothing
    for (let i = 0; i < o.checkpoints.length && inst.status === 'active'; i++) {
      inst = step(inst, { t: 'checkpoint', index: inst.progress.checkpoint }, now).instance;
      now += gapMs;
    }
    return inst;
  }
  it('clock starts at the first ring; rings must be taken in order', () => {
    let inst = startQuest(plan, T0).instance;
    expect(step(inst, { t: 'checkpoint', index: 1 }, T0 + 5).instance.progress.checkpoint).toBe(0);
    const c0 = o.checkpoints[0]!;
    expect(step(inst, { t: 'reached-point', zone: 'ucla', pos: c0.pos, agl: c0.y + 40 }, T0 + 5).instance.progress.checkpoint).toBe(0); // far above the ring
    const r = step(inst, { t: 'reached-point', zone: 'ucla', pos: c0.pos, agl: c0.y }, T0 + 5);
    expect(r.instance.progress).toMatchObject({ checkpoint: 1, trialStartedAt: T0 + 5 });
    inst = r.instance;
    expect(waypointFor(inst)).toMatchObject({ pos: o.checkpoints[1]!.pos, y: o.checkpoints[1]!.y });
    expect(step(inst, { t: 'checkpoint', index: 0 }, T0 + 6).instance.progress.checkpoint).toBe(1);
  });
  it('medals follow the generated medal times', () => {
    const n = o.checkpoints.length - 1;
    const gold = run(Math.floor(o.medals.goldMs / n));
    expect(gold.status).toBe('completed');
    expect(gold.medal).toBe('gold');
    expect(gold.mastery).toBe(true);
    expect(gold.resultMs).toBeLessThanOrEqual(o.medals.goldMs);
    expect(run(Math.floor(o.medals.silverMs / n)).medal).toBe('silver');
    expect(run(Math.floor(o.medals.bronzeMs / n)).medal).toBe('bronze');
    const slow = run(Math.ceil(o.medals.bronzeMs / n) + 5000);
    expect(slow.status).toBe('completed');                  // no fail state: a slow run still finishes
    expect(slow.medal).toBe('finisher');
    expect(slow.mastery).toBe(false);
  });
  it('the complete effect reports the gate-to-gate time and medal', () => {
    const end = playThrough(startQuest(plan, T0).instance, T0 + 30_000, 1000);
    const done = end.effects.find((e) => e.t === 'complete');
    expect(done).toMatchObject({ t: 'complete', questId: 'swing-trials', ms: (o.checkpoints.length - 1) * 1000, medal: 'gold' });
  });
});

describe('Landmark Tour details', () => {
  it('optional bus legs can be skipped; required stops cannot', () => {
    const plan = must(generateLandmarkTour(data, 707));
    let inst = startQuest(plan, T0).instance;
    const r0 = step(inst, { t: 'skip' }, T0 + 1);
    expect(r0.instance.index).toBe(0);
    expect(r0.effects).toEqual([]);
    // being near the plaque is not enough: it has to be read
    const o0 = inst.objectives[0]!;
    if (o0.kind !== 'read-plaque') throw new Error('shape');
    expect(step(inst, { t: 'reached-point', zone: o0.place.zone, pos: o0.place.pos }, T0 + 2).instance.index).toBe(0);
    let now = T0 + 2;
    while (inst.status === 'active' && inst.objectives[inst.index]!.optional !== true) inst = step(inst, nextEvent(inst), ++now).instance;
    if (inst.status === 'completed') return; // no bus legs in this data set
    const optionalCount = plan.objectives.filter((o) => o.optional).length;
    for (let i = 0; i < optionalCount; i++) inst = step(inst, { t: 'skip' }, ++now).instance;
    expect(inst.status).toBe('completed');
    expect(inst.skippedCount).toBe(optionalCount);
    expect(inst.mastery).toBe(false);
    const full = playThrough(startQuest(plan, T0).instance, T0);
    expect(full.instance.mastery).toBe(true);
    expect(full.instance.score).toBeGreaterThan(inst.score);
  });
});

describe('Steam Tunnel Survey details', () => {
  it.skipIf(!W.tunnels)('any K distinct stamps from the sheet finish it; the starred one earns mastery', () => {
    const plan = must(generateTunnelSurvey(data, 808));
    const o = plan.objectives[0]!;
    if (o.kind !== 'tunnel-stamps') throw new Error('shape');
    let inst = startQuest(plan, T0).instance;
    const collect = (id: string, t: number): void => { inst = step(inst, { t: 'collected', stampKey: stampKey('tunnel', id) }, t).instance; };
    const offSheet = W.tunnels!.stamps.find((s) => !o.stampIds.includes(s.id))!;
    collect(offSheet.id, T0 + 1);
    expect(inst.progress.collected).toEqual([]);
    const withoutStar = o.stampIds.filter((id) => id !== o.starredStampId);
    collect(withoutStar[0]!, T0 + 2);
    collect(withoutStar[0]!, T0 + 3);                       // duplicates do not count
    expect(inst.progress.collected).toHaveLength(1);
    expect(waypointFor(inst)).toEqual(o.places[o.stampIds.find((id) => id !== withoutStar[0])!]);
    for (const id of withoutStar.slice(1, o.needed)) collect(id, T0 + 4);
    expect(inst.status).toBe('completed');
    expect(inst.mastery).toBe(false);
    expect(playThrough(startQuest(plan, T0).instance, T0).instance.mastery).toBe(true); // sheet order starts with the star
  });
});

describe('multiplayer quests on the client', () => {
  it('the gather step is optional and a cancelled match counts as a no-penalty abandon', () => {
    const plan = must(generateBearTag(data, 909));
    let inst = startQuest(plan, T0).instance;
    inst = step(inst, { t: 'skip' }, T0 + 1).instance;
    expect(inst.index).toBe(1);
    inst = step(inst, { t: 'tagged', targetId: 'p2' }, T0 + 2).instance;
    expect(inst.progress.tags).toBe(1);
    const cancelled = step(inst, { t: 'match-ended', outcome: 'cancelled' }, T0 + 3);
    expect(cancelled.instance.status).toBe('abandoned');
    expect(cancelled.effects.some((e) => e.t === 'reward')).toBe(false);
    const lost = step(inst, { t: 'match-ended', outcome: 'loss', points: 60 }, T0 + 3);
    expect(lost.instance.status).toBe('completed');
    expect(lost.instance.score).toBe(70);
    expect(lost.effects.filter((e) => e.t === 'reward')).toEqual([{ t: 'reward', rewardId: 'trail-honey-paws' }]);
    const won = step(inst, { t: 'match-ended', outcome: 'win', points: 1e9 }, T0 + 3);
    expect(won.instance.score).toBe(10_010); // points are clamped
    expect(won.effects.filter((e) => e.t === 'reward')).toHaveLength(2);
  });
  it('Class Rush as a quest: enter the target before the round ends', () => {
    const plan = must(classRushPlan(data, onCampusRoom.id, T0 + 60_000, T0));
    const inst = startQuest(plan, T0).instance;
    expect(step(inst, { t: 'tick' }, T0 + 60_000).instance.status).toBe('failed-timeout');
    expect(step(inst, { t: 'entered-room', classroomId: onCampusRoom.id }, T0 + 59_999).instance.status).toBe('completed');
  });
});

describe('design guarantees: opt-in, abandonable, cosmetic-only, nothing gated', () => {
  it('no effect type can lock or unlock content', () => {
    expect([...QUEST_EFFECT_KINDS].sort()).toEqual(['carry', 'complete', 'ended', 'hint', 'objective', 'reward', 'toast', 'waypoint']);
    const seen = new Set<string>();
    for (const [, make] of PLANS) {
      const plan = make();
      if (!plan) continue;
      const s = startQuest(plan, T0);
      for (const e of [...s.effects, ...playThrough(s.instance, T0).effects, ...abandonQuest(s.instance, T0 + 1).effects]) {
        seen.add(e.t);
        expect(JSON.stringify(e)).not.toMatch(/\b(unlock\w*|locked|abilit\w+|teleport\w*|access)\b/i);
      }
    }
    for (const k of seen) expect(QUEST_EFFECT_KINDS as readonly string[]).toContain(k);
  });
  it('every reward in the catalogue is cosmetic and every quest reward exists', () => {
    const slots = new Set(['title', 'trail', 'accessory', 'stamp-page', 'line-color']);
    expect(new Set(COSMETIC_REWARDS.map((r) => r.id)).size).toBe(COSMETIC_REWARDS.length);
    for (const r of COSMETIC_REWARDS) {
      expect(r.cosmetic).toBe(true);
      expect(slots.has(r.slot), r.id).toBe(true);
      expect(Object.keys(r).filter((k) => !['id', 'slot', 'name', 'description', 'color', 'cosmetic'].includes(k))).toEqual([]);
      expect(`${r.name} ${r.description}`).not.toMatch(/unlock|speed boost|double jump|access to|ability/i);
    }
    for (const d of QUEST_DEFS) {
      expect(getReward(d.rewardId), d.id).toBeTruthy();
      if (d.masteryRewardId !== undefined) expect(getReward(d.masteryRewardId), d.id).toBeTruthy();
    }
  });
  it('every quest is opt-in, abandonable and gates nothing; no quest requires another', () => {
    expect(QUEST_DEFS.map((d) => d.id).sort()).toEqual(['bear-tag', 'class-rush', 'dorm-move-in', 'explorer-stamps', 'finals-delivery', 'first-day', 'game-day', 'hide-seek', 'landmark-tour', 'photo-hunt', 'swing-trials', 'tunnel-survey']);
    for (const d of QUEST_DEFS) {
      expect(d.abandonable).toBe(true);
      expect(d.gatesContent).toBe(false);
      expect(Object.keys(d)).not.toContain('requires');
      expect(Object.keys(d)).not.toContain('prerequisites');
      expect(d.kind === 'multiplayer' ? d.minPlayers >= 1 && d.maxPlayers > 1 : d.maxPlayers === 1).toBe(true);
      expect(d.blurb.length).toBeGreaterThan(20);
    }
    // generators need no player progress: the same call works for a brand-new player
    const fresh: QuestData = data;
    expect(generateFirstDay(fresh, 1).quest).not.toBeNull();
  });
});
