// Every dorm of the real world/dorms.json must generate cleanly (skipped when the file is absent).
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DormFile, Zone } from '../../../shared/types.ts';
import { FRONT_DESK_DORMS, LLC_BY_DORM, MAIL_CENTER_DORM, countKind, footprintHintFromRing, generateDormBuilding, listEnterableRooms, validateLayout } from '../../src/dorms/index.ts';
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

  it('every room type listed for a Hill building appears in its generated floors', () => {
    for (const dorm of file.dorms.filter((d) => d.onHill)) {
      const used = new Set(generateDormBuilding(dorm).floors.flatMap((f) => f.units.map((u) => u.roomTypeId)));
      for (const t of dorm.roomTypes) expect(used.has(t.id), `${dorm.id} ${t.id}`).toBe(true);
    }
  });

  it('staffed front desks only in Sproul, Rieber and Hedrick Hall (De Neve\'s is in De Neve Commons); every other Hill lobby has a card-access vestibule and a "Front desk: …" sign', () => {
    expect(FRONT_DESK_DORMS.sort()).toEqual(['hedrick-hall', 'rieber-hall', 'sproul-hall']);
    let signs = 0;
    for (const dorm of file.dorms) {
      const l = generateDormBuilding(dorm);
      const desks = l.floors.reduce((n, f) => n + countKind(f.rooms, 'front-desk'), 0);
      expect(desks, dorm.id).toBe(FRONT_DESK_DORMS.includes(dorm.id) ? 1 : 0);
      if (!dorm.onHill || FRONT_DESK_DORMS.includes(dorm.id)) continue;
      const lobby = l.floors[0].rooms.find((r) => r.kind === 'lobby')!;
      expect(countKind([lobby], 'vestibule'), dorm.id).toBe(1);
      expect(countKind([lobby], 'notice-board'), dorm.id).toBeGreaterThanOrEqual(1);
      const sign = (l.floors[0].signs ?? []).find((sg) => sg.style === 'desk');
      expect(sign?.text, dorm.id).toMatch(/^Front desk: (De Neve Commons|Hedrick Hall|Rieber Hall|Sproul Hall)$/);
      expect(sign?.text).toBe(`Front desk: ${l.frontDesk!.name}`);
      signs++;
    }
    expect(signs).toBe(file.dorms.filter((d) => d.onHill).length - 3);
  });

  it('no mail rooms on the Hill except the Housing Mail Center in Delta Terrace', () => {
    for (const dorm of file.dorms.filter((d) => d.onHill)) {
      const mail = generateDormBuilding(dorm).floors.flatMap((f) => f.rooms.filter((r) => r.kind === 'mail'));
      expect(mail.length, dorm.id).toBe(dorm.id === MAIL_CENTER_DORM ? 1 : 0);
    }
  });

  it('one theme-floor banner per Living Learning Community, in the corridor, text = the LLC name', () => {
    let n = 0;
    for (const dorm of file.dorms) {
      const l = generateDormBuilding(dorm);
      const banners = l.floors.flatMap((f) => (f.signs ?? []).filter((sg) => sg.style === 'llc').map((sg) => ({ sg, f })));
      expect(banners.map((b) => b.sg.text).sort(), dorm.id).toEqual([...(LLC_BY_DORM[dorm.id] ?? [])].sort());
      for (const { sg, f } of banners) {
        expect(f.rooms.find((r) => r.id === sg.roomId)?.kind).toBe('corridor');
        expect(f.index).toBeGreaterThan(0);
        n++;
      }
    }
    expect(n).toBe(Object.values(LLC_BY_DORM).reduce((s, v) => s + v.length, 0));
  });
});
