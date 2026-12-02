// Test helpers: load the REAL published world files and drive quests to completion.
import type { ClassroomFile, DormFile, FactFile, PoiFile, TunnelFile, Zone } from '../../../shared/types.ts';
import {
  advanceQuest, questDataFromFiles, ringSections, solveKick, stampKey,
} from '../../../shared/quests.ts';
import type { QuestData, QuestEffect, QuestEvent, QuestInstance, QuestTarget } from '../../../shared/quests.ts';

// The client tsconfig has no Node typings; load fs through a non-literal specifier (typed as any).
const fsName = 'node:fs';
const urlName = 'node:url';
const fs = await import(/* @vite-ignore */ fsName);
const url = await import(/* @vite-ignore */ urlName);

function readWorld<T>(name: string): T | null {
  const path: string = url.fileURLToPath(new URL(`../../public/world/${name}`, import.meta.url));
  if (!fs.existsSync(path)) return null;
  try { return JSON.parse(fs.readFileSync(path, 'utf8')) as T; } catch { return null; }
}

export interface World {
  ucla: Zone; rosebowl: Zone | null; classrooms: ClassroomFile; dorms: DormFile | null; dining: { venues: { buildingId?: string | null; entry?: string }[] } | null; facts: FactFile | null;
  pois: PoiFile | null; tunnels: TunnelFile | null; data: QuestData;
}

let cached: World | null = null;
export function loadWorld(): World {
  if (cached) return cached;
  const ucla = readWorld<Zone>('ucla.json');
  const classrooms = readWorld<ClassroomFile>('classrooms.json');
  if (!ucla || !classrooms) throw new Error('ucla.json and classrooms.json are required for the quest tests');
  const rosebowl = readWorld<Zone>('rosebowl.json');
  const dorms = readWorld<DormFile>('dorms.json');
  const facts = readWorld<FactFile>('facts.json');
  const pois = readWorld<PoiFile>('pois.json');
  const tunnels = readWorld<TunnelFile>('tunnels.json');
  const dining = readWorld<{ venues: { buildingId?: string | null; entry?: string }[] }>('dining.json');
  const stadium = rosebowl?.buildings.find((b) => /rose bowl stadium/i.test(b.name ?? ''));
  const data = questDataFromFiles({
    ucla, rosebowl, classrooms, dorms, dining, facts, pois, tunnels,
    ...(stadium ? { seatSections: ringSections(stadium.centroid, 110, 140, 28) } : {}),
  });
  cached = { ucla, rosebowl, classrooms, dorms, dining, facts, pois, tunnels, data };
  return cached;
}

export function eventForTarget(t: QuestTarget): QuestEvent {
  switch (t.kind) {
    case 'point': return { t: 'reached-point', zone: t.place.zone, pos: t.place.pos };
    case 'building': return { t: 'entered-building', buildingId: t.buildingId };
    case 'classroom': return { t: 'entered-room', classroomId: t.classroomId };
    case 'dorm-room': return { t: 'entered-dorm-room', dormId: t.dormId, room: t.room };
    case 'poi': return { t: 'reached-poi', poiId: t.poiId };
  }
}

/** The event an honest player would produce next for the current objective. */
export function nextEvent(inst: QuestInstance): QuestEvent {
  const o = inst.objectives[inst.index]!;
  const p = inst.progress;
  switch (o.kind) {
    case 'go-to': return { t: 'reached-point', zone: o.place.zone, pos: o.place.pos };
    case 'enter-zone': return { t: 'entered-zone', zone: o.zone };
    case 'enter-building': return { t: 'entered-building', buildingId: o.buildingId };
    case 'enter-classroom': return { t: 'entered-room', classroomId: o.classroomId };
    case 'enter-dorm-room': return { t: 'entered-dorm-room', dormId: o.dormId, room: o.room };
    case 'reach-poi': return { t: 'reached-poi', poiId: o.poiId };
    case 'collect-stamp': return { t: 'collected', stampKey: o.stampKey };
    case 'carry': return eventForTarget(p.carrying > 0 ? o.dropoff : o.pickup);
    case 'photo-identify': return { t: 'entered-room', classroomId: o.classroomId };
    case 'read-plaque': return { t: 'interacted', targetId: o.landmarkId };
    case 'tag-player': case 'hide-seek-role': return { t: 'match-ended', outcome: 'win', points: 150 };
    case 'reach-seat-section': return { t: 'reached-section', sectionId: o.sectionId };
    case 'kick-field-goal': { const k = solveKick(o.kicks[p.kicksTaken]!)!; return { t: 'kicked', ...k }; }
    case 'time-trial': {
      const c = o.checkpoints[p.checkpoint]!;
      return p.checkpoint % 2 === 0 ? { t: 'checkpoint', index: p.checkpoint } : { t: 'reached-point', zone: o.zone, pos: c.pos, agl: c.y + 1 };
    }
    case 'tunnel-stamps': return { t: 'collected', stampKey: stampKey('tunnel', o.stampIds.find((id) => !p.collected.includes(id))!) };
  }
}

/** Plays a quest honestly, `stepMs` apart, until it is no longer active. */
export function playThrough(start: QuestInstance, t0: number, stepMs = 1000, maxSteps = 500): { instance: QuestInstance; effects: QuestEffect[]; steps: number; now: number } {
  let instance = start;
  const effects: QuestEffect[] = [];
  let now = t0;
  let steps = 0;
  while (instance.status === 'active' && steps < maxSteps) {
    now += stepMs;
    const r = advanceQuest(instance, nextEvent(instance), now);
    instance = r.instance;
    effects.push(...r.effects);
    steps++;
  }
  return { instance, effects, steps, now };
}

export function deepFreeze<T>(o: T): T {
  if (typeof o === 'object' && o !== null && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v);
  }
  return o;
}
/** Path of the first non-finite number inside `o`, or null. */
export function allFinite(o: unknown, path = ''): string | null {
  if (typeof o === 'number') return Number.isFinite(o) ? null : path;
  if (typeof o === 'object' && o !== null) {
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) { const bad = allFinite(v, `${path}.${k}`); if (bad) return bad; }
  }
  return null;
}
