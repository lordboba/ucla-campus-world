// The quest reducer: (instance, event, now) -> { instance, effects }. Pure and deterministic: no clock,
// no randomness, no I/O. The client feeds it events and applies the returned presentation effects.
import type { XZ } from '../types.ts';
import { getQuestDef, isQuestId } from './catalog.ts';
import { judgeKick, simulateKick } from './kick.ts';
import type {
  Medal, MedalTimes, ObjectiveProgress, QuestEffect, QuestEvent, QuestInstance, QuestObjective, QuestPlace,
  QuestPlan, QuestStep, QuestTarget,
} from './types.ts';

export const SCORE = {
  objective: 100,
  lateFactor: 0.4,
  photoBase: 300,
  photoHintCost: 75,
  kickGood: 50,
  tag: 10,
  medal: { gold: 300, silver: 200, bronze: 120, finisher: 60 } as Record<Medal, number>,
} as const;

const AGL_TOLERANCE = 4;
const OBJECTIVE_KINDS = [
  'go-to', 'enter-zone', 'enter-building', 'enter-classroom', 'enter-dorm-room', 'reach-poi', 'collect-stamp', 'carry',
  'photo-identify', 'read-plaque', 'tag-player', 'hide-seek-role', 'reach-seat-section', 'kick-field-goal', 'time-trial', 'tunnel-stamps',
] as const satisfies readonly QuestObjective['kind'][];

export function freshProgress(): ObjectiveProgress {
  return {
    carrying: 0, delivered: 0, cart: false, hintsUnlocked: 0, checkpoint: 0, trialStartedAt: 0,
    kicksTaken: 0, kicksGood: 0, collected: [], tags: 0, lateNotified: false,
  };
}

export function currentObjective(instance: QuestInstance): QuestObjective | null {
  return instance.status === 'active' ? instance.objectives[instance.index] ?? null : null;
}

/** Milliseconds left on the whole-run clock, or on the current objective's soft deadline; null when untimed. */
export function questTimeLeft(instance: QuestInstance, now: number): number | null {
  if (instance.status !== 'active') return null;
  if (instance.deadline !== undefined) return Math.max(0, instance.deadline - now);
  const obj = instance.objectives[instance.index];
  if (obj?.timeLimitMs !== undefined) return Math.max(0, instance.objectiveStartedAt + obj.timeLimitMs - now);
  return null;
}

export function medalFor(ms: number, medals: MedalTimes): Medal {
  if (ms <= medals.goldMs) return 'gold';
  if (ms <= medals.silverMs) return 'silver';
  if (ms <= medals.bronzeMs) return 'bronze';
  return 'finisher';
}

const dist2 = (a: XZ, b: XZ): number => (a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]);
const normRoom = (s: string): string => s.replace(/\s+/g, '').toUpperCase();

function nearPlace(place: QuestPlace, ev: QuestEvent): boolean {
  if (ev.t !== 'reached-point' || ev.zone !== place.zone) return false;
  if (dist2(ev.pos, place.pos) > place.radius * place.radius) return false;
  if (place.y !== undefined && ev.agl !== undefined && Math.abs(ev.agl - place.y) > Math.max(place.radius, AGL_TOLERANCE)) return false;
  return true;
}

/** Does this event satisfy the target? */
export function targetHit(target: QuestTarget, ev: QuestEvent): boolean {
  switch (target.kind) {
    case 'point':
      return nearPlace(target.place, ev) || (ev.t === 'interacted' && ev.targetId === target.id);
    case 'building':
      return ev.t === 'entered-building' && ev.buildingId === target.buildingId;
    case 'classroom':
      return ev.t === 'entered-room' && ev.classroomId === target.classroomId;
    case 'dorm-room':
      return ev.t === 'entered-dorm-room' && ev.dormId === target.dormId && normRoom(ev.room) === normRoom(target.room);
    case 'poi':
      return (ev.t === 'reached-poi' && ev.poiId === target.poiId)
        || (ev.t === 'interacted' && ev.targetId === target.poiId)
        || (target.buildingId !== undefined && ev.t === 'entered-building' && ev.buildingId === target.buildingId)
        || nearPlace(target.place, ev);
  }
}

function simpleTarget(obj: QuestObjective): QuestTarget | null {
  switch (obj.kind) {
    case 'go-to': return { kind: 'point', id: obj.pointId, place: obj.place };
    case 'enter-building': return { kind: 'building', buildingId: obj.buildingId, place: obj.place };
    case 'enter-classroom': return { kind: 'classroom', classroomId: obj.classroomId, buildingId: obj.buildingId, place: obj.place };
    case 'enter-dorm-room': return { kind: 'dorm-room', dormId: obj.dormId, buildingIds: obj.buildingIds, room: obj.room, floor: obj.floor, place: obj.place };
    case 'reach-poi': return obj.buildingId === undefined
      ? { kind: 'poi', poiId: obj.poiId, place: obj.place }
      : { kind: 'poi', poiId: obj.poiId, buildingId: obj.buildingId, place: obj.place };
    default: return null;
  }
}

/** Where the waypoint marker should be right now (null = no marker, e.g. a photo hunt before the building hint). */
export function waypointFor(instance: QuestInstance): QuestPlace | null {
  const obj = currentObjective(instance);
  if (!obj) return null;
  const p = instance.progress;
  switch (obj.kind) {
    case 'carry': return p.carrying > 0 ? obj.dropoff.place : obj.pickup.place;
    case 'photo-identify': {
      const revealed = obj.hints.slice(0, p.hintsUnlocked).some((h) => h.level === 'building' || h.level === 'floor');
      return revealed ? obj.place : null;
    }
    case 'time-trial': {
      const c = obj.checkpoints[p.checkpoint];
      return c ? { zone: obj.zone, pos: c.pos, y: c.y, radius: c.radius, label: c.label ?? `Ring ${p.checkpoint + 1}` } : null;
    }
    case 'tunnel-stamps': {
      const next = obj.stampIds.find((id) => !p.collected.includes(id));
      return next !== undefined ? obj.places[next] ?? null : null;
    }
    case 'collect-stamp': case 'enter-zone': case 'kick-field-goal': return obj.place ?? null;
    case 'tag-player': return null;
    // the round started before this player got to the building (the gather step was skipped, not done): keep pointing
    // at it (fun review r1: the hider had no waypoint). Once inside, the guide is free for whatever else is running.
    case 'hide-seek-role': return instance.skippedCount > 0 ? obj.place ?? null : null;
    default: return obj.place;
  }
}

/** Turns a generated plan into a running instance. Starting is always the player's choice (quest board). */
export function startQuest(plan: QuestPlan, now: number): QuestStep {
  const instance: QuestInstance = {
    questId: plan.questId, seed: plan.seed, title: plan.title,
    status: plan.objectives.length > 0 ? 'active' : 'completed',
    objectives: plan.objectives, index: 0, progress: freshProgress(),
    startedAt: now, objectiveStartedAt: now,
    score: 0, lateCount: 0, skippedCount: 0, hintsUsed: 0, mastery: false,
  };
  if (plan.timeLimitMs !== undefined) instance.deadline = now + plan.timeLimitMs;
  const effects: QuestEffect[] = [{ t: 'toast', text: `${plan.title}: ${plan.summary}`, tone: 'info' }];
  const first = plan.objectives[0];
  if (first) {
    effects.push({ t: 'objective', index: 0, label: first.label }, { t: 'waypoint', place: waypointFor(instance) });
  } else {
    instance.finishedAt = now;
  }
  return { instance, effects };
}

function endRun(inst: QuestInstance, status: 'abandoned' | 'failed-timeout', now: number, fx: QuestEffect[]): void {
  if (inst.progress.carrying > 0) fx.push({ t: 'carry', item: null, count: 0 });
  inst.status = status;
  inst.finishedAt = now;
  fx.push({ t: 'waypoint', place: null }, { t: 'ended', questId: inst.questId, status });
  fx.push(status === 'abandoned'
    ? { t: 'toast', text: `${inst.title} dropped. No penalty - pick it up again any time.`, tone: 'info' }
    : { t: 'toast', text: `Time is up for ${inst.title}. Nothing lost - try again whenever you like.`, tone: 'warn' });
}

function masteryMet(inst: QuestInstance, now: number): boolean {
  switch (inst.questId) {
    case 'first-day': return inst.lateCount === 0;
    case 'photo-hunt': return inst.hintsUsed === 0;
    case 'finals-delivery': return inst.deadline !== undefined && (inst.deadline - now) >= 0.25 * (inst.deadline - inst.startedAt);
    case 'landmark-tour': return inst.skippedCount === 0 && inst.objectives.some((o) => o.optional === true);
    default: return inst.mastery; // set by the objective handlers (kicks, medal, cart, starred stamp, match win)
  }
}

/** Moves to the next objective, or completes the run. */
function finishObjective(inst: QuestInstance, now: number, fx: QuestEffect[], points: number, skipped = false): void {
  const obj = inst.objectives[inst.index]!;
  if (skipped) {
    inst.skippedCount += 1;
  } else {
    const late = obj.timeLimitMs !== undefined && now - inst.objectiveStartedAt > obj.timeLimitMs;
    if (late) inst.lateCount += 1;
    inst.score += Math.round(late ? points * SCORE.lateFactor : points);
  }
  inst.index += 1;
  inst.progress = freshProgress();
  inst.objectiveStartedAt = now;
  const next = inst.objectives[inst.index];
  if (next) {
    fx.push({ t: 'objective', index: inst.index, label: next.label }, { t: 'waypoint', place: waypointFor(inst) });
    return;
  }
  inst.status = 'completed';
  inst.finishedAt = now;
  inst.mastery = masteryMet(inst, now);
  const def = getQuestDef(inst.questId);
  fx.push({ t: 'waypoint', place: null });
  fx.push({ t: 'reward', rewardId: def.rewardId });
  if (inst.mastery && def.masteryRewardId !== undefined) fx.push({ t: 'reward', rewardId: def.masteryRewardId });
  const done: QuestEffect = { t: 'complete', questId: inst.questId, ms: inst.resultMs ?? Math.max(0, now - inst.startedAt), score: inst.score, mastery: inst.mastery };
  if (inst.medal !== undefined) done.medal = inst.medal;
  fx.push(done, { t: 'toast', text: `${inst.title} complete!`, tone: 'good' });
}

function handleObjective(inst: QuestInstance, obj: QuestObjective, ev: QuestEvent, now: number, fx: QuestEffect[]): void {
  const p = inst.progress;
  const pts = obj.points ?? SCORE.objective;
  switch (obj.kind) {
    case 'go-to': case 'enter-building': case 'enter-classroom': case 'enter-dorm-room': case 'reach-poi': {
      if (targetHit(simpleTarget(obj)!, ev)) {
        const late = obj.timeLimitMs !== undefined && now - inst.objectiveStartedAt > obj.timeLimitMs;
        fx.push({ t: 'toast', text: late ? `${obj.label} - made it, a little late.` : `${obj.label} - done.`, tone: late ? 'info' : 'good' });
        finishObjective(inst, now, fx, pts);
      } else if (obj.kind === 'enter-classroom' && ev.t === 'entered-room') {
        fx.push({ t: 'toast', text: 'Wrong room - check the room number on your schedule.', tone: 'info' });
      }
      return;
    }
    case 'enter-zone':
      if ((ev.t === 'entered-zone' || ev.t === 'reached-point') && ev.zone === obj.zone) finishObjective(inst, now, fx, pts);
      return;
    case 'collect-stamp':
      if (ev.t === 'collected' && ev.stampKey === obj.stampKey) finishObjective(inst, now, fx, pts);
      return;
    case 'read-plaque':
      if (ev.t === 'interacted' && ev.targetId === obj.landmarkId) {
        fx.push({ t: 'toast', text: `Tour stop: ${obj.plaqueTitle}`, tone: 'good' });
        finishObjective(inst, now, fx, pts);
      }
      return;
    case 'reach-seat-section':
      if ((ev.t === 'reached-section' && ev.sectionId === obj.sectionId) || nearPlace(obj.place, ev)) {
        fx.push({ t: 'toast', text: `Found your seats in section ${obj.sectionId}.`, tone: 'good' });
        finishObjective(inst, now, fx, pts);
      } else if (ev.t === 'reached-section') {
        fx.push({ t: 'toast', text: `This is section ${ev.sectionId}; your ticket says ${obj.sectionId}.`, tone: 'info' });
      }
      return;
    case 'carry': {
      if (!(obj.items > 0)) { finishObjective(inst, now, fx, 0); return; } // nothing to carry: never get stuck
      if (ev.t === 'interacted' && ev.targetId === 'cart' && obj.cartAvailable === true && !p.cart) {
        p.cart = true;
        fx.push({ t: 'toast', text: `Cart acquired: ${obj.cartCapacity ?? 2} ${obj.item.plural} per trip.`, tone: 'good' });
        return;
      }
      if (p.carrying === 0) {
        if (!targetHit(obj.pickup, ev)) return;
        const cap = p.cart ? Math.max(1, obj.cartCapacity ?? 2) : 1;
        p.carrying = Math.min(cap, obj.items - p.delivered);
        fx.push({ t: 'carry', item: obj.item, count: p.carrying }, { t: 'waypoint', place: obj.dropoff.place });
        fx.push({ t: 'toast', text: `Picked up ${p.carrying === 1 ? obj.item.label : `${p.carrying} ${obj.item.plural}`}. Deliver to ${obj.dropoff.place.label}.`, tone: 'info' });
        return;
      }
      if (!targetHit(obj.dropoff, ev)) return;
      p.delivered += p.carrying;
      p.carrying = 0;
      fx.push({ t: 'carry', item: null, count: 0 });
      if (p.delivered >= obj.items) {
        if (inst.questId === 'dorm-move-in' && p.cart) inst.mastery = true;
        fx.push({ t: 'toast', text: `Delivered to ${obj.dropoff.place.label}.`, tone: 'good' });
        finishObjective(inst, now, fx, pts);
      } else {
        fx.push({ t: 'waypoint', place: obj.pickup.place });
        fx.push({ t: 'toast', text: `${p.delivered}/${obj.items} delivered. Back to ${obj.pickup.place.label}.`, tone: 'info' });
      }
      return;
    }
    case 'photo-identify': {
      const elapsed = now - inst.objectiveStartedAt;
      while (p.hintsUnlocked < obj.hints.length && obj.hints[p.hintsUnlocked]!.afterMs <= elapsed) {
        const h = obj.hints[p.hintsUnlocked]!;
        p.hintsUnlocked += 1;
        inst.hintsUsed += 1;
        fx.push({ t: 'hint', level: h.level, text: h.text });
        if (h.level === 'building') fx.push({ t: 'waypoint', place: obj.place });
      }
      if (ev.t !== 'entered-room') return;
      if (ev.classroomId === obj.classroomId) {
        fx.push({ t: 'toast', text: 'That is the room in the photo!', tone: 'good' });
        finishObjective(inst, now, fx, Math.max(SCORE.photoHintCost, SCORE.photoBase - SCORE.photoHintCost * p.hintsUnlocked));
      } else {
        fx.push({ t: 'toast', text: 'Not the room in the photo - keep looking.', tone: 'info' });
      }
      return;
    }
    case 'tag-player': case 'hide-seek-role': {
      if (ev.t === 'tagged') {
        p.tags += 1;
        inst.score += SCORE.tag;
        return;
      }
      if (ev.t !== 'match-ended') return;
      if (ev.outcome === 'cancelled') {
        endRun(inst, 'abandoned', now, fx);
        return;
      }
      inst.mastery = ev.outcome === 'win';
      finishObjective(inst, now, fx, Math.max(0, Math.min(10_000, Math.round(ev.points ?? pts))));
      return;
    }
    case 'kick-field-goal': {
      if (ev.t !== 'kicked' && obj.kicks.length > 0) return;
      if (ev.t !== 'kicked') { finishObjective(inst, now, fx, 0); return; }
      const setup = obj.kicks[p.kicksTaken];
      if (!setup) { finishObjective(inst, now, fx, 0); return; } // no kicks (left) in the plan: never get stuck
      const outcome = judgeKick(simulateKick(ev.power, ev.angle, ev.aimX, setup.wind), setup.goal);
      p.kicksTaken += 1;
      if (outcome === 'good') {
        p.kicksGood += 1;
        inst.score += SCORE.kickGood;
      }
      const words: Record<typeof outcome, string> = {
        good: 'It is good!', short: 'Short of the posts.', under: 'Under the crossbar.', 'wide-left': 'Wide left.', 'wide-right': 'Wide right.',
      };
      fx.push({ t: 'toast', text: `${setup.label}: ${words[outcome]} (${p.kicksGood}/${p.kicksTaken})`, tone: outcome === 'good' ? 'good' : 'info' });
      if (p.kicksTaken >= obj.kicks.length) {
        inst.mastery = p.kicksGood === obj.kicks.length;
        fx.push({ t: 'toast', text: p.kicksGood >= obj.needed ? `${p.kicksGood} of ${obj.kicks.length} - the crowd approves.` : `${p.kicksGood} of ${obj.kicks.length} - the band plays anyway.`, tone: 'good' });
        finishObjective(inst, now, fx, 0);
      }
      return;
    }
    case 'time-trial': {
      const c = obj.checkpoints[p.checkpoint];
      if (!c) { finishObjective(inst, now, fx, 0); return; } // no rings in the plan: never get stuck
      const hit = (ev.t === 'checkpoint' && ev.index === p.checkpoint)
        || nearPlace({ zone: obj.zone, pos: c.pos, y: c.y, radius: c.radius, label: '' }, ev);
      if (!hit) return;
      const sim = ev.t === 'reached-point' && ev.sim !== undefined && Number.isFinite(ev.sim) ? ev.sim : undefined;
      if (p.checkpoint === 0) {
        p.trialStartedAt = now;
        if (sim !== undefined) p.trialSimStart = sim; else delete p.trialSimStart;
        fx.push({ t: 'toast', text: 'Go!', tone: 'good' });
      }
      p.checkpoint += 1;
      if (p.checkpoint < obj.checkpoints.length) {
        fx.push({ t: 'waypoint', place: waypointFor(inst) });
        return;
      }
      // simulation time when both ends of the run have it (same clock as the activity's RunTimer); wall clock otherwise
      const ms = Math.round(sim !== undefined && p.trialSimStart !== undefined && sim >= p.trialSimStart ? sim - p.trialSimStart : Math.max(0, now - p.trialStartedAt));
      const medal = medalFor(ms, obj.medals);
      inst.medal = medal;
      inst.resultMs = ms;
      inst.mastery = medal === 'gold';
      fx.push({ t: 'toast', text: `Finished in ${(ms / 1000).toFixed(1)} s - ${medal === 'finisher' ? 'no medal this time' : `${medal} medal`}.`, tone: 'good' });
      finishObjective(inst, now, fx, SCORE.medal[medal]);
      return;
    }
    case 'tunnel-stamps': {
      // a sheet can never ask for more stamps than it lists
      const needed = Math.min(obj.needed, obj.stampIds.length);
      if (!(needed > 0)) { finishObjective(inst, now, fx, 0); return; }
      if (ev.t !== 'collected' || !ev.stampKey.startsWith('tunnel:')) return;
      const id = ev.stampKey.slice('tunnel:'.length);
      if (!obj.stampIds.includes(id) || p.collected.includes(id)) return;
      p.collected.push(id);
      inst.score += 40;
      if (p.collected.length >= needed) {
        inst.mastery = obj.starredStampId !== undefined && p.collected.includes(obj.starredStampId);
        finishObjective(inst, now, fx, 0);
      } else {
        fx.push({ t: 'toast', text: `Survey sheet: ${p.collected.length}/${needed} stamped.`, tone: 'info' }, { t: 'waypoint', place: waypointFor(inst) });
      }
      return;
    }
  }
}

/**
 * Advance a quest by one client event. Finished runs (completed / abandoned / failed-timeout) are
 * returned untouched with no effects, so late events are harmless.
 */
export function advanceQuest(instance: QuestInstance, event: QuestEvent, now: number): QuestStep {
  if (instance.status !== 'active' || !Number.isFinite(now)) return { instance, effects: [] };
  const inst: QuestInstance = { ...instance, progress: { ...instance.progress, collected: instance.progress.collected.slice() } };
  const fx: QuestEffect[] = [];
  if (event.t === 'abandon') {
    endRun(inst, 'abandoned', now, fx);
    return { instance: inst, effects: fx };
  }
  if (inst.deadline !== undefined && now >= inst.deadline) {
    endRun(inst, 'failed-timeout', now, fx);
    return { instance: inst, effects: fx };
  }
  const obj = inst.objectives[inst.index];
  if (!obj) return { instance, effects: [] };
  if (obj.timeLimitMs !== undefined && now - inst.objectiveStartedAt > obj.timeLimitMs) {
    if (obj.onTimeout === 'fail') {
      endRun(inst, 'failed-timeout', now, fx);
      return { instance: inst, effects: fx };
    }
    if (!inst.progress.lateNotified) {
      inst.progress.lateNotified = true;
      fx.push({ t: 'toast', text: `The bell rang for "${obj.label}" - you can still make it, it just counts as late.`, tone: 'warn' });
    }
  }
  if (event.t === 'skip') {
    if (obj.optional === true) {
      fx.push({ t: 'toast', text: `Skipped: ${obj.label}`, tone: 'info' });
      finishObjective(inst, now, fx, 0, true);
    }
    return { instance: inst, effects: fx };
  }
  handleObjective(inst, obj, event, now, fx);
  return { instance: inst, effects: fx };
}

/**
 * Validates a persisted instance (e.g. JSON from localStorage written by an older build) before it is fed
 * back into `advanceQuest`. Returns the instance when its shape is usable, otherwise null (start fresh).
 */
export function reviveQuestInstance(raw: unknown): QuestInstance | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const q = raw as Partial<QuestInstance>;
  const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!isQuestId(q.questId) || typeof q.title !== 'string') return null;
  if (q.status !== 'active' && q.status !== 'completed' && q.status !== 'abandoned' && q.status !== 'failed-timeout') return null;
  if (!Array.isArray(q.objectives) || !q.objectives.every((o) => typeof o === 'object' && o !== null && (OBJECTIVE_KINDS as readonly string[]).includes(o.kind) && typeof o.label === 'string')) return null;
  if (!fin(q.index) || !Number.isInteger(q.index) || q.index < 0 || q.index > q.objectives.length) return null;
  if (q.status === 'active' && q.index >= q.objectives.length) return null;
  if (!fin(q.startedAt) || !fin(q.objectiveStartedAt) || !fin(q.score) || !fin(q.lateCount) || !fin(q.skippedCount) || !fin(q.hintsUsed)) return null;
  if (q.deadline !== undefined && !fin(q.deadline)) return null;
  if (typeof q.mastery !== 'boolean') return null;
  const p = q.progress as Partial<ObjectiveProgress> | undefined;
  if (typeof p !== 'object' || p === null) return null;
  const fresh = freshProgress();
  for (const k of Object.keys(fresh) as (keyof ObjectiveProgress)[]) if (typeof p[k] !== typeof fresh[k]) return null;
  if (!Array.isArray(p.collected) || !p.collected.every((x) => typeof x === 'string')) return null;
  return raw as QuestInstance;
}

/** Convenience: drop the quest. Always allowed, never penalised. */
export function abandonQuest(instance: QuestInstance, now: number): QuestStep {
  return advanceQuest(instance, { t: 'abandon' }, now);
}
