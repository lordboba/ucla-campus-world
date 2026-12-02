// Node-side install of THE ENTERABLE RULE (shared/importance.ts) from the published world files, for the data
// checks and the tests: after this, data/campus.ts isEnterable() answers exactly as it does in the game.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ImportanceCtx } from '../../shared/importance.ts';
import type { ClassroomFile, DormFile, FactFile, PoiFile, TunnelFile, Zone, ZoneId } from '../../shared/types.ts';
import { importanceInputFromFiles, installImportance, type DiningVenues } from '../src/data/importance.ts';

export const WORLD_DIR = fileURLToPath(new URL('../public/world', import.meta.url));

export interface WorldFiles {
  zones: Partial<Record<ZoneId, Zone>>; classrooms: ClassroomFile | null; dorms: DormFile | null; dining: DiningVenues | null; tunnels: TunnelFile | null; facts: FactFile | null; pois: PoiFile | null;
}
export function readWorldFiles(dir = WORLD_DIR): WorldFiles {
  const read = <T>(name: string): T | null => (existsSync(`${dir}/${name}`) ? (JSON.parse(readFileSync(`${dir}/${name}`, 'utf8')) as T) : null);
  const zones: Partial<Record<ZoneId, Zone>> = {};
  for (const id of ['ucla', 'rosebowl', 'jrs'] as ZoneId[]) { const z = read<Zone>(`${id}.json`); if (z) zones[id] = z; }
  return { zones, classrooms: read('classrooms.json'), dorms: read('dorms.json'), dining: read('dining.json'), tunnels: read('tunnels.json'), facts: read('facts.json'), pois: read('pois.json') };
}
/** Install the rule from the files in `dir` (default: client/public/world) and return the context. */
export function installImportanceFromWorld(dir = WORLD_DIR, files: WorldFiles = readWorldFiles(dir)): ImportanceCtx {
  return installImportance(importanceInputFromFiles(files));
}
