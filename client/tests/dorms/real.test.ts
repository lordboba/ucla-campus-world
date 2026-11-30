// Every dorm of the real world/dorms.json must generate cleanly (skipped when the file is absent).
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DormFile, Zone } from '../../../shared/types.ts';
import { footprintHintFromRing, generateDormBuilding, listEnterableRooms, validateLayout } from '../../src/dorms/index.ts';
import type { FootprintHint } from '../../src/dorms/index.ts';
import { checkStyleRules } from './rules.ts';

const dormsUrl = new URL('../../public/world/dorms.json', import.meta.url);
const zoneUrl = new URL('../../public/world/ucla.json', import.meta.url);
const present = existsSync(dormsUrl);
const readJson = <T>(url: URL): T => JSON.parse(new TextDecoder().decode(readFileSync(url))) as T;
const file: DormFile = present ? readJson<DormFile>(dormsUrl) : { generatedAt: '', sources: [], dorms: [] };

const hints = new Map<string, FootprintHint>();
if (present && existsSync(zoneUrl)) {
  const zone = readJson<Zone>(zoneUrl);
  const byId = new Map(zone.buildings.map((b) => [b.id, b]));
  for (const d of file.dorms) {
    const b = byId.get(d.primaryOsmBuildingId ?? d.osmBuildingIds[0] ?? '');
    const h = b && footprintHintFromRing(b.footprint);
    if (h) hints.set(d.id, h);
  }
}

describe.skipIf(!present)('real dorms.json', () => {
  it('lists dorms of every housing type', () => {
    expect(file.dorms.length).toBeGreaterThan(20);
    expect(new Set(file.dorms.map((d) => d.housingType)).size).toBe(5);
  });

  it.each(file.dorms.map((d) => [d.id, d] as const))('%s generates a valid building in its housing style', (_id, dorm) => {
    const layout = generateDormBuilding(dorm);
    expect(validateLayout(layout)).toEqual([]);
    expect(checkStyleRules(dorm, layout)).toEqual([]);
    expect(layout.floors).toHaveLength(dorm.floors);
    expect(JSON.stringify(generateDormBuilding(dorm))).toBe(JSON.stringify(layout));
    expect(listEnterableRooms(layout).length).toBe(layout.floors.reduce((s, f) => s + f.rooms.length, 0));
    expect(layout.plaque.name).toBe(dorm.name);
    expect(layout.plaque.sourceUrl).toMatch(/^https?:\/\//);
  });

  it('every dorm with a mapped OSM building also validates with its real footprint hint', () => {
    let n = 0;
    for (const dorm of file.dorms) {
      const hint = hints.get(dorm.id);
      if (!hint) continue;
      n++;
      const layout = generateDormBuilding(dorm, { footprintHint: hint });
      expect(validateLayout(layout), dorm.id).toEqual([]);
      expect(checkStyleRules(dorm, layout), dorm.id).toEqual([]);
      expect(layout.width).toBeGreaterThanOrEqual(40);
      expect(layout.width).toBeLessThanOrEqual(76);
    }
    if (existsSync(zoneUrl)) expect(n).toBeGreaterThan(10);
  });
});
