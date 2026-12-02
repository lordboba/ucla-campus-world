// Test helpers: read the published world files (when present) without needing @types/node.
import type { ClassroomFile, DormFile, FactFile, PoiFile, TunnelFile, Zone } from '../../../shared/types.ts';
import type { StorageLike } from '../../src/facts/almanac.ts';

interface Fs { readFileSync(p: URL, enc: string): string; existsSync(p: URL): boolean }
const NODE_FS = ['node', 'fs'].join(':');

export async function world<T>(name: string): Promise<T | null> {
  const fs = (await import(/* @vite-ignore */ NODE_FS)) as Fs;
  const url = new URL(`../../public/world/${name}`, import.meta.url);
  if (!fs.existsSync(url)) return null;
  try { return JSON.parse(fs.readFileSync(url, 'utf8')) as T; } catch { return null; }
}

export interface WorldFiles {
  facts: FactFile | null; pois: PoiFile | null; dorms: DormFile | null; classrooms: ClassroomFile | null;
  dining: { venues: { buildingId?: string | null; entry?: string }[] } | null;
  tunnels: TunnelFile | null; ucla: Zone | null; rosebowl: Zone | null; jrs: Zone | null;
}
let cache: Promise<WorldFiles> | null = null;
export function worldFiles(): Promise<WorldFiles> {
  cache ??= (async () => ({
    facts: await world<FactFile>('facts.json'), pois: await world<PoiFile>('pois.json'), dorms: await world<DormFile>('dorms.json'), dining: await world('dining.json'),
    classrooms: await world<ClassroomFile>('classrooms.json'), tunnels: await world<TunnelFile>('tunnels.json'),
    ucla: await world<Zone>('ucla.json'), rosebowl: await world<Zone>('rosebowl.json'), jrs: await world<Zone>('jrs.json'),
  }))();
  return cache;
}

/** In-memory Storage with switches to simulate quota errors and disabled storage. */
export class MemoryStorage implements StorageLike {
  data = new Map<string, string>();
  failWrites = false;
  failReads = false;
  writes = 0;
  getItem(key: string): string | null {
    if (this.failReads) throw new Error('SecurityError');
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('QuotaExceededError');
    this.writes++;
    this.data.set(key, value);
  }
  removeItem(key: string): void { this.data.delete(key); }
}
