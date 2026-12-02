import { indexQuestData } from '../../../shared/quests/data.ts';
import { describe, expect, it } from 'vitest';
import {
  COSMETIC_REWARDS, QUEST_DEFS, QUEST_EFFECT_KINDS, abandonQuest, advanceQuest, currentObjective, generateBearTag,
  generateDormMoveIn, generateFinalsDelivery, generateFirstDay, generateGameDay, generateHideSeek, generateLandmarkTour,
  generatePhotoHunt, generateSwingTrial, generateTunnelSurvey, classRushPlan, getQuestDef, getReward, questTimeLeft,
  simulateKick, isGood, solveKick, stampKey, startQuest, waypointFor, mulberry32, reviveQuestInstance,
} from '../../../shared/quests.ts';
import type { QuestEffect, QuestEvent, QuestInstance, QuestObjective, QuestPlan } from '../../../shared/quests.ts';
import { allFinite, deepFreeze, loadWorld, nextEvent, playThrough } from './helpers.ts';

const W = loadWorld();
const data = W.data;
const T0 = 1_700_000_000_000;

function must(r: { quest: QuestPlan | null; reason?: string }): QuestPlan {
  if (!r.quest) throw new Error(r.reason);
  return r.quest;
}
const onCampusRoom = indexQuestData(data).rooms[0]!;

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
    it(`${id} can be completed by an honest player, deterministically`, () => {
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
      // deterministic: the same plan and inputs replay identically
      const again = playThrough(startQuest(plan, T0).instance, T0);
      expect(again.instance).toEqual(run.instance);
      expect(again.effects).toEqual(run.effects);
    });
  }

  it('every quest can be abandoned at any point with no penalty', () => {
    for (const [id, make] of PLANS) {
      const plan = make();
      if (!plan) continue;
      let inst = startQuest(plan, T0).instance;
      const frozen = JSON.stringify(inst);
      // abandon immediately
      const a0 = abandonQuest(inst, T0 + 1);
      expect(a0.instance.status, id).toBe('abandoned');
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
    }
  });

  it('every quest ignores unrelated events and survives JSON persistence', () => {
    for (const [id, make] of PLANS) {
      const plan = make();
      if (!plan) continue;
      let inst = startQuest(plan, T0).instance;
      const noise: QuestEvent[] = [
        { t: 'entered-building', buildingId: 'way/0' }, { t: 'reached-poi', poiId: 'node/0' }, { t: 'interacted', targetId: 'nothing' },
        { t: 'collected', stampKey: 'tunnel:none' }, { t: 'reached-point', zone: 'ucla', pos: [99999, 99999] }, { t: 'checkpoint', index: 7 },
        { t: 'reached-section', sectionId: '__none__' }, { t: 'entered-dorm-room', dormId: 'x', room: '1' }, { t: 'tagged', targetId: 'p9' },
      ];
      for (const ev of noise) {
        const r = advanceQuest(inst, ev, T0 + 10);
        expect(r.instance.status).toBe('active');
        expect(r.instance.index, `${id} ${ev.t}`).toBe(0);
        inst = r.instance;
      }
      const revived = JSON.parse(JSON.stringify(inst)) as QuestInstance;
      expect(playThrough(revived, T0 + 10).instance.status, id).toBe('completed');
    }
  });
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
  // regression (fun review r1): the quest trial was timed on the wall clock, the activity on simulation time
  it('is timed on the simulation clock when the position events carry one: a slow frame rate does not cost time', () => {
    let inst = startQuest(plan, T0).instance;
    let now = T0 + 1000, sim = 500_000;
    for (const c of o.checkpoints) {
      inst = step(inst, { t: 'reached-point', zone: 'ucla', pos: c.pos, agl: c.y, sim }, now).instance;
      now += 20_000; sim += 2_000;      // 2 s of simulation per leg took 20 s of wall time (a 2 fps machine)
    }
    expect(inst.status).toBe('completed');
    expect(inst.resultMs).toBe(2_000 * (o.checkpoints.length - 1));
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
});

// ================================================================ edge cases, fuzzing and regressions
// ---------------------------------------------------------------- reducer
const SOLO: [string, (seed: number) => QuestPlan | null][] = [
  ['first-day', (s) => generateFirstDay(data, s).quest],
  ['photo-hunt', (s) => generatePhotoHunt(data, s).quest],
  ['finals-delivery', (s) => generateFinalsDelivery(data, s).quest],
  ['game-day', (s) => generateGameDay(data, s).quest],
  ['dorm-move-in', (s) => generateDormMoveIn(data, s).quest],
  ['swing-trials', (s) => generateSwingTrial(data, s).quest],
  ['landmark-tour', (s) => generateLandmarkTour(data, s).quest],
  ['tunnel-survey', (s) => generateTunnelSurvey(data, s).quest],
  ['bear-tag', (s) => generateBearTag(data, s).quest],
  ['hide-seek', (s) => generateHideSeek(data, s).quest],
];
const available = SOLO.filter(([, g]) => g(1) !== null);

describe('advanceQuest: hostile inputs', () => {

  it('a clock that jumps backwards never yields a negative time or a free medal-by-underflow', () => {
    const plan = generateSwingTrial(data, 4).quest!;
    let inst = startQuest(plan, T0).instance;
    inst = advanceQuest(inst, nextEvent(inst), T0 + 60_000).instance; // first ring at +60 s
    let fx = [] as ReturnType<typeof advanceQuest>['effects'];
    let guard = 0;
    while (inst.status === 'active' && guard++ < 50) { const r = advanceQuest(inst, nextEvent(inst), T0 + 1000); inst = r.instance; fx = r.effects; }
    expect(inst.status).toBe('completed');
    const done = fx.find((e) => e.t === 'complete');
    expect(done && done.t === 'complete' && done.ms).toBe(0);
    expect(inst.resultMs).toBe(0);
    const day = playThrough(startQuest(generateLandmarkTour(data, 1).quest!, T0).instance, T0, -1000);
    const dd = day.effects.find((e) => e.t === 'complete');
    expect(dd && dd.t === 'complete' && dd.ms).toBe(0);
  });

  it('degenerate objectives finish instead of trapping the player', () => {
    const base = { id: 'x', label: 'degenerate' };
    const place = { zone: 'ucla' as const, pos: [0, 0] as [number, number], radius: 5, label: 'p' };
    const point = { kind: 'point' as const, id: 'pt', place };
    const cases: QuestObjective[] = [
      { ...base, kind: 'kick-field-goal', kicks: [], needed: 3 },
      { ...base, kind: 'time-trial', checkpoints: [], zone: 'ucla', medals: { goldMs: 1, silverMs: 2, bronzeMs: 3 }, distance: 0 },
      { ...base, kind: 'tunnel-stamps', stampIds: [], needed: 5, places: {} },
      { ...base, kind: 'carry', item: { id: 'i', label: 'an i', plural: 'is' }, items: 0, pickup: point, dropoff: point },
    ];
    for (const obj of cases) {
      const inst = startQuest({ questId: 'landmark-tour', seed: 0, title: 't', summary: 's', objectives: [obj] }, T0).instance;
      const r = advanceQuest(inst, { t: 'tick' }, T0 + 1000);
      expect(r.instance.status, obj.kind).toBe('completed');
      expect(r.effects.some((e) => e.t === 'complete')).toBe(true);
    }
    // a sheet that asks for more stamps than it lists finishes when every listed stamp is in
    const few: QuestObjective = { ...base, kind: 'tunnel-stamps', stampIds: ['a', 'b'], needed: 9, places: {} };
    let inst = startQuest({ questId: 'tunnel-survey', seed: 0, title: 't', summary: 's', objectives: [few] }, T0).instance;
    inst = advanceQuest(inst, { t: 'collected', stampKey: 'tunnel:a' }, T0 + 1).instance;
    expect(inst.status).toBe('active');
    inst = advanceQuest(inst, { t: 'collected', stampKey: 'tunnel:b' }, T0 + 2).instance;
    expect(inst.status).toBe('completed');
    // an empty plan is complete at once and inert afterwards
    const empty = startQuest({ questId: 'first-day', seed: 0, title: 't', summary: 's', objectives: [] }, T0);
    expect(empty.instance.status).toBe('completed');
    expect(advanceQuest(empty.instance, { t: 'tick' }, T0 + 5).effects).toEqual([]);
  });

  it('carrying is cleared from the avatar when a run is abandoned or times out mid-carry', () => {
    const plan = generateFinalsDelivery(data, 5).quest;
    if (!plan) return;
    let inst = startQuest(plan, T0).instance;
    inst = advanceQuest(inst, nextEvent(inst), T0 + 1000).instance;
    expect(inst.progress.carrying).toBe(1);
    expect(abandonQuest(inst, T0 + 2000).effects).toContainEqual({ t: 'carry', item: null, count: 0 });
    const out = advanceQuest(inst, { t: 'tick' }, T0 + plan.timeLimitMs! + 1);
    expect(out.instance.status).toBe('failed-timeout');
    expect(out.effects).toContainEqual({ t: 'carry', item: null, count: 0 });
    expect(out.effects.some((e) => e.t === 'reward' || e.t === 'complete')).toBe(false);
  });

  it('fuzz: random event storms on every quest never throw, never mutate, keep state sane and terminal states final', () => {
    const b0 = W.ucla.buildings[0]!.id;
    for (const [name, gen] of available) {
      for (let seed = 0; seed < 3; seed++) {
        const plan = deepFreeze(gen(seed)!);
        const rng = mulberry32(seed * 31 + 5);
        let inst = startQuest(plan, T0).instance;
        let now = T0;
        let lastIndex = 0;
        let lastScore = 0;
        let rewards = 0;
        let completes = 0;
        for (let i = 0; i < 300; i++) {
          const r = rng();
          now += rng() < 0.05 ? Math.floor(rng() * 600_000) : Math.floor(rng() * 3000);
          const obj = inst.objectives[Math.min(inst.index, inst.objectives.length - 1)]!;
          const place = 'place' in obj && obj.place ? obj.place : null;
          let ev: QuestEvent;
          if (r < 0.2 && inst.status === 'active') ev = nextEvent(inst);
          else if (r < 0.3) ev = { t: 'tick' };
          else if (r < 0.4) ev = { t: 'reached-point', zone: rng() < 0.8 ? 'ucla' : 'rosebowl', pos: place ? [place.pos[0] + (rng() * 2 - 1) * 30, place.pos[1] + (rng() * 2 - 1) * 30] : [rng() * 100, rng() * 100], agl: rng() * 60 };
          else if (r < 0.45) ev = { t: 'reached-point', zone: 'ucla', pos: [NaN, NaN] };
          else if (r < 0.5) ev = { t: 'entered-building', buildingId: b0 };
          else if (r < 0.55) ev = { t: 'entered-room', classroomId: 'NOPE-1' };
          else if (r < 0.6) ev = { t: 'entered-dorm-room', dormId: 'nope', room: ' 1 0 1 ' };
          else if (r < 0.65) ev = { t: 'kicked', power: rng() * 3 - 1, angle: rng() < 0.2 ? NaN : rng() * 90, aimX: rng() * 4 - 2 };
          else if (r < 0.7) ev = { t: 'checkpoint', index: Math.floor(rng() * 14) - 1 };
          else if (r < 0.75) ev = { t: 'collected', stampKey: rng() < 0.5 ? 'tunnel:' : 'garbage' };
          else if (r < 0.8) ev = { t: 'interacted', targetId: rng() < 0.5 ? 'cart' : 'nothing' };
          else if (r < 0.85) ev = { t: 'skip' };
          else if (r < 0.9) ev = { t: 'tagged', targetId: 'x' };
          else if (r < 0.93) ev = { t: 'match-ended', outcome: 'draw', points: rng() < 0.5 ? NaN : -50 };
          else if (r < 0.96) ev = { t: 'reached-section', sectionId: 'zzz' };
          else if (r < 0.98) ev = { t: 'reached-poi', poiId: 'nope' };
          else ev = { t: 'entered-zone', zone: 'ucla' };
          const before = deepFreeze(inst);
          const step = advanceQuest(before, ev, now);
          const next = step.instance;
          if (before.status !== 'active') { expect(next).toBe(before); expect(step.effects).toEqual([]); }
          expect(allFinite(next), `${name} seed ${seed} ${ev.t}`).toBeNull();
          expect(next.index).toBeGreaterThanOrEqual(lastIndex);
          expect(next.index).toBeLessThanOrEqual(next.objectives.length);
          expect(next.score).toBeGreaterThanOrEqual(lastScore);
          expect(next.status === 'completed').toBe(next.index === next.objectives.length);
          expect(next.progress.carrying).toBeGreaterThanOrEqual(0);
          for (const fx of step.effects) {
            expect(QUEST_EFFECT_KINDS).toContain(fx.t);
            if (fx.t === 'reward') rewards++;
            if (fx.t === 'complete') { completes++; expect(fx.ms).toBeGreaterThanOrEqual(0); expect(Number.isFinite(fx.score)).toBe(true); }
          }
          lastIndex = next.index;
          lastScore = next.score;
          inst = next;
        }
        expect(completes).toBeLessThanOrEqual(1);
        expect(rewards).toBeLessThanOrEqual(2);
        if (inst.status !== 'completed') expect(rewards).toBe(0);
      }
    }
  });

  it('wrong-order and replayed progress events cannot skip ahead', () => {
    const plan = generateSwingTrial(data, 9).quest!;
    const obj = plan.objectives[0]!;
    if (obj.kind !== 'time-trial') throw new Error('expected a time trial');
    let inst = startQuest(plan, T0).instance;
    const last = obj.checkpoints.length - 1;
    inst = advanceQuest(inst, { t: 'checkpoint', index: last }, T0 + 1).instance;
    inst = advanceQuest(inst, { t: 'reached-point', zone: 'ucla', pos: obj.checkpoints[last]!.pos, agl: obj.checkpoints[last]!.y }, T0 + 2).instance;
    expect(inst.progress.checkpoint).toBe(0);
    // right spot on the ground far below a rooftop ring does not count when agl is reported
    const high = obj.checkpoints.findIndex((c) => c.y >= 25);
    if (high === 0) {
      inst = advanceQuest(inst, { t: 'reached-point', zone: 'ucla', pos: obj.checkpoints[0]!.pos, agl: 0 }, T0 + 3).instance;
      expect(inst.progress.checkpoint).toBe(0);
    }
    inst = advanceQuest(inst, { t: 'checkpoint', index: 0 }, T0 + 4).instance;
    inst = advanceQuest(inst, { t: 'checkpoint', index: 0 }, T0 + 5).instance;
    expect(inst.progress.checkpoint).toBe(1);
    // wrong zone at the right coordinates
    inst = advanceQuest(inst, { t: 'reached-point', zone: 'rosebowl', pos: obj.checkpoints[1]!.pos, agl: obj.checkpoints[1]!.y }, T0 + 6).instance;
    expect(inst.progress.checkpoint).toBe(1);
  });
});

describe('reviveQuestInstance (persisted runs)', () => {
  it('accepts every real instance at every step after a JSON round trip', () => {
    for (const [name, gen] of available) {
      let inst = startQuest(gen(2)!, T0).instance;
      let now = T0;
      let guard = 0;
      for (;;) {
        const revived = reviveQuestInstance(JSON.parse(JSON.stringify(inst)));
        expect(revived, name).toEqual(inst);
        if (inst.status !== 'active' || guard++ > 200) break;
        now += 1000;
        inst = advanceQuest(revived!, nextEvent(revived!), now).instance;
      }
      expect(inst.status).toBe('completed');
    }
  });

  it('rejects junk and stale shapes instead of letting advanceQuest crash on them', () => {
    const good = JSON.parse(JSON.stringify(startQuest(generateFirstDay(data, 1).quest!, T0).instance)) as QuestInstance & Record<string, unknown>;
    expect(reviveQuestInstance(good)).not.toBeNull();
    const broken: unknown[] = [
      null, undefined, 5, 'x', [], {},
      { ...good, questId: 'not-a-quest' },
      { ...good, status: 'locked' },
      { ...good, objectives: 'no' },
      { ...good, objectives: [{ kind: 'unlock-door', label: 'x' }] },
      { ...good, index: 99 },
      { ...good, index: -1 },
      { ...good, index: 1.5 },
      { ...good, progress: undefined },
      { ...good, progress: { ...good.progress, collected: undefined } },
      { ...good, progress: { ...good.progress, collected: [1] } },
      { ...good, progress: { ...good.progress, carrying: '1' } },
      { ...good, startedAt: null },
      { ...good, score: 'lots' },
      { ...good, deadline: 'soon' },
      { ...good, mastery: 1 },
      { ...good, status: 'active', index: good.objectives.length },
    ];
    for (const b of broken) expect(reviveQuestInstance(b)).toBeNull();
  });
});
