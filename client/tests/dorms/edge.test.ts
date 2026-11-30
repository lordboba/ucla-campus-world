// Adversarial edge cases: degenerate / out-of-range inputs must still generate a valid building.
import { describe, expect, it } from 'vitest';
import type { Dorm, DormRoomType } from '../../../shared/types.ts';
import { FIXTURE_DORMS, generateDormBuilding, validateLayout } from '../../src/dorms/index.ts';

const base = FIXTURE_DORMS[0];
const rt = (extra: Partial<DormRoomType>): DormRoomType => ({ id: 't', label: 'T', occupancy: 2, bath: 'communal', layout: 'room', floorPlans: [], photos: [], sourceUrl: 'https://x/', ...extra });
const mk = (extra: Partial<Dorm>): Dorm => ({ ...base, id: 'edge', dining: [], ...extra });

const HT: Dorm['housingType'][] = ['classic-hall', 'deluxe-hall', 'plaza', 'suite', 'apartment'];
const BATH: DormRoomType['bath'][] = ['communal', 'shared', 'private'];
const LAYOUT: DormRoomType['layout'][] = ['room', 'suite', 'apartment'];
const HINTS = [undefined, { width: 1, depth: 1 }, { width: 40, depth: 12 }, { width: 47.3, depth: 19.1 }, { width: 500, depth: 300 }, { width: 12, depth: 90 }, { width: NaN, depth: 5 }, { width: -4, depth: -4 }, { width: Infinity, depth: Infinity }];

describe('generator edge cases', () => {
  it('survives the full cross product of housing type x layout x bath x occupancy x bedrooms x hint', () => {
    const fails: string[] = [];
    let n = 0;
    for (const ht of HT) for (const layout of LAYOUT) for (const bath of BATH) for (const occ of [0, 1, 2, 3, 4, 6, 12])
      for (const bedrooms of [undefined, 0, 1, 2, 3, 4, 6]) for (const scope of [undefined, 'unit'] as const) for (const shared of [undefined, 1, 2, 3, 5, 8]) {
        if (bath !== 'shared' && shared !== undefined) continue;
        if (layout === 'room' && (bedrooms !== undefined || scope)) continue;
        const hint = HINTS[n % HINTS.length];
        const dining = n % 3 === 0 ? ['Venue'] : [];
        const d = mk({ housingType: ht, floors: 1 + (n % 3), dining, roomTypes: [rt({ layout, bath, occupancy: occ, bedrooms, occupancyScope: scope, bathSharedByRooms: shared, livingRoom: n % 2 === 0, kitchen: layout === 'apartment' })] });
        n++;
        let issues: string[];
        try { issues = validateLayout(generateDormBuilding(d, { footprintHint: hint })); } catch (e) { issues = [`THROW ${(e as Error).message}`]; }
        if (issues.length && fails.length < 40) fails.push(`${ht}/${layout}/${bath}/occ${occ}/bd${bedrooms}/${scope}/sh${shared}/hint${JSON.stringify(hint)}/din${dining.length}: ${issues[0]} (+${issues.length - 1})`);
      }
    expect(fails).toEqual([]);
    expect(n).toBeGreaterThan(1000);
  });

  it('every hint x fixture combination validates', () => {
    const fails: string[] = [];
    for (const d of FIXTURE_DORMS) for (const hint of HINTS) for (const dining of [[], ['A', 'B']]) {
      let issues: string[];
      try { issues = validateLayout(generateDormBuilding({ ...d, dining }, { footprintHint: hint })); } catch (e) { issues = [`THROW ${(e as Error).message}`]; }
      if (issues.length) fails.push(`${d.id} ${JSON.stringify(hint)} din${dining.length}: ${issues[0]} (+${issues.length - 1})`);
    }
    expect(fails).toEqual([]);
  });

  it('clamps silly floor counts and tolerates empty room types / source urls', () => {
    for (const floors of [0, -3, NaN, 0.4, 2.6, 1e9, Infinity]) {
      const l = generateDormBuilding(mk({ floors }), { maxFloors: 6 });
      expect(l.floors.length).toBeGreaterThanOrEqual(1);
      expect(l.floors.length).toBeLessThanOrEqual(6);
      expect(validateLayout(l)).toEqual([]);
    }
    for (const maxFloors of [0, -1, NaN]) expect(generateDormBuilding(mk({ floors: 3 }), { maxFloors }).floors.length).toBeGreaterThanOrEqual(1);
    const empty = generateDormBuilding(mk({ roomTypes: [], sourceUrls: [] }));
    expect(validateLayout(empty)).toEqual([]);
    expect(empty.floors.some((f) => f.units.length > 0)).toBe(true);
  });

  it('mixed room types of every kind in one building validate', () => {
    const types = [rt({ id: 'a', occupancy: 3 }), rt({ id: 'b', bath: 'private', occupancy: 2 }), rt({ id: 'c', bath: 'shared', bathSharedByRooms: 2 }), rt({ id: 'd', bath: 'shared', bathSharedByRooms: 5, occupancy: 1 }),
      rt({ id: 'e', layout: 'suite', bath: 'shared', bedrooms: 3 }), rt({ id: 'f', layout: 'apartment', bath: 'private', bedrooms: 3, occupancy: 6, occupancyScope: 'unit' }), rt({ id: 'g', layout: 'apartment', bath: 'private', occupancy: 1 })];
    for (const ht of HT) for (const hint of HINTS) {
      const l = generateDormBuilding(mk({ housingType: ht, floors: 4, roomTypes: types, dining: ['X'] }), { footprintHint: hint });
      expect(validateLayout(l), `${ht} ${JSON.stringify(hint)}`).toEqual([]);
    }
  });
});
