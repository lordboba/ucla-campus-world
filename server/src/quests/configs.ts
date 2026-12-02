// ActivityConfigs implementations. `activityConfigsFromQuestData` is pure (shared generators);
// `loadQuestData` is the only place in this module that touches the file system.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  generateBearTag, generateHideSeek, getQuestDef, questDataFromFiles, type HideSeekConfig, type QuestData, type TagConfig,
} from '../../../shared/quests.ts';
import type { ClassroomFile, DormFile, Zone } from '../../../shared/types.ts';
import type { ActivityConfigs } from './lobbies.ts';

/** Real configs from the published world data (Bruin Bear POI, buildings with >= 4 classrooms). */
export function activityConfigsFromQuestData(data: QuestData | (() => QuestData | null)): ActivityConfigs {
  const get = typeof data === 'function' ? data : () => data;
  return {
    bearTag(seed) {
      const d = get();
      if (!d) return 'world data is not loaded yet';
      const g = generateBearTag(d, seed);
      return g.quest ? g.config : g.reason;
    },
    hideSeek(seed, buildingId) {
      const d = get();
      if (!d) return 'world data is not loaded yet';
      const g = generateHideSeek(d, seed, buildingId !== undefined ? { buildingId } : {});
      return g.quest ? g.config : g.reason;
    },
  };
}

/**
 * Stand-in configs for tests and for running without world files: Bear Tag around `bearPos`
 * (default: the zone origin) and Hide and Seek in the given buildings.
 */
export function fixtureActivityConfigs(opts: {
  bearPos?: [number, number];
  buildings?: readonly { id: string; name: string; classroomIds: readonly string[] }[];
  tag?: Partial<TagConfig>;
  hideSeek?: Partial<HideSeekConfig>;
} = {}): ActivityConfigs {
  const tagDef = getQuestDef('bear-tag'), hsDef = getQuestDef('hide-seek');
  return {
    bearTag: (seed) => ({
      zone: 'ucla', bearPoiId: null, bearPos: opts.bearPos ?? [0, 0], plinthRadius: 3.5, safeMs: 5_000, safeCooldownMs: 20_000,
      tagRadius: 2.5, durationMs: 180_000, countdownMs: 5_000, itFreezeMs: 3_000,
      minPlayers: tagDef.minPlayers, maxPlayers: tagDef.maxPlayers, seed, ...opts.tag,
    }),
    hideSeek: (seed, buildingId) => {
      const list = opts.buildings ?? [];
      const pool = buildingId === undefined ? list : list.filter((b) => b.id === buildingId);
      if (pool.length === 0) return 'hide-seek: no such building with classrooms';
      const b = pool[seed % pool.length]!;
      return {
        buildingId: b.id, buildingName: b.name, classroomIds: [...b.classroomIds], hideMs: 45_000, seekMs: 120_000,
        minPlayers: hsDef.minPlayers, maxPlayers: hsDef.maxPlayers, seed, ...opts.hideSeek,
      };
    },
  };
}

/** Reads the published world files from `worldDir` (client/public/world or the built dist/world). Null when the required ones are missing. */
export function loadQuestData(worldDir: string, log: (m: string) => void = () => {}): QuestData | null {
  const read = (name: string): unknown => {
    try { return JSON.parse(readFileSync(join(worldDir, name), 'utf8')); } catch { return null; }
  };
  const ucla = read('ucla.json') as Zone | null;
  const classrooms = read('classrooms.json') as ClassroomFile | null;
  if (!ucla || !Array.isArray(ucla.buildings) || !classrooms || !Array.isArray(classrooms.classrooms)) {
    log(`quests: ${worldDir} has no usable ucla.json + classrooms.json`);
    return null;
  }
  const pois = read('pois.json') as Parameters<typeof questDataFromFiles>[0]['pois'];
  // dorms + dining too: THE ENTERABLE RULE decides which classrooms are reachable (shared/quests/data.ts indexQuestData)
  return questDataFromFiles({ ucla, classrooms, pois: pois ?? null, dorms: read('dorms.json') as DormFile | null, dining: read('dining.json') as { venues: { buildingId?: string | null; entry?: string }[] } | null });
}
