import { describe, expect, it } from 'vitest';
import type { Dorm } from '../../../shared/types.ts';
import {
  DORM_MAX_WIDTH, DORM_MIN_WIDTH, FIXTURE_DORMS, FURNITURE, countDesks, countKind, footprintHintFromRing, furnitureRect,
  generateDormBuilding, listEnterableRooms, reachableRooms, roomKey, sleepsOf, validateLayout,
} from '../../src/dorms/index.ts';
import type { DormLayout } from '../../src/dorms/index.ts';
import { checkStyleRules } from './rules.ts';

const byType = (t: Dorm['housingType']): Dorm => FIXTURE_DORMS.find((d) => d.housingType === t)!;
const layouts = new Map<string, DormLayout>(FIXTURE_DORMS.map((d) => [d.id, generateDormBuilding(d)]));
const L = (t: Dorm['housingType']): DormLayout => layouts.get(byType(t).id)!;

describe('dorm generator — fixture of 5 housing types', () => {
  it('has one fixture per housing type', () => {
    expect(FIXTURE_DORMS.map((d) => d.housingType).sort()).toEqual(['apartment', 'classic-hall', 'deluxe-hall', 'plaza', 'suite']);
  });

  for (const dorm of FIXTURE_DORMS) {
    describe(dorm.id, () => {
      const layout = layouts.get(dorm.id)!;
      it('passes every layout invariant (no overlaps, furniture inside rooms, doors on walls, reachable, walkable)', () => {
        expect(validateLayout(layout)).toEqual([]);
      });
      it('follows the style rules of its housing type', () => {
        expect(checkStyleRules(dorm, layout)).toEqual([]);
      });
      it('has dorm.floors floors and a ground floor with lobby, mail, lounge and laundry', () => {
        expect(layout.floors).toHaveLength(dorm.floors);
        const kinds = layout.floors[0].rooms.map((r) => r.kind);
        for (const k of ['lobby', 'mail', 'lounge', 'laundry']) expect(kinds).toContain(k);
        expect(layout.floors[0].kind).toBe('ground');
        for (const fl of layout.floors.slice(1)) expect(fl.kind).toBe('resident');
      });
      it('is deterministic', () => {
        expect(JSON.stringify(generateDormBuilding(dorm))).toBe(JSON.stringify(layout));
      });
    });
  }

  it('different dorms of the same type get different seeds and room variants', () => {
    const a = byType('classic-hall');
    const b: Dorm = { ...a, id: 'another-classic', name: 'Another Classic' };
    const la = generateDormBuilding(a), lb = generateDormBuilding(b);
    expect(la.seed).not.toBe(lb.seed);
    const sig = (l: DormLayout): string => JSON.stringify(l.floors[1].rooms.map((r) => r.furniture.map((f) => [f.kind, f.x, f.z, f.variant])));
    expect(sig(la)).not.toBe(sig(lb));
  });

  it('rooms on a floor are not all identical (variants)', () => {
    const fl = L('classic-hall').floors[1];
    const triples = fl.rooms.filter((r) => r.kind === 'bedroom' && r.beds === 3);
    expect(triples.length).toBeGreaterThan(3);
    const sigs = new Set(triples.map((r) => r.furniture.filter((f) => FURNITURE[f.kind].solid).map((f) => f.kind).sort().join(',')));
    expect(sigs.size).toBeGreaterThan(1);
  });

  it('dining hall exists iff dorm.dining is non-empty, is large, named after the venue and furnished', () => {
    for (const dorm of FIXTURE_DORMS) {
      const layout = layouts.get(dorm.id)!;
      const halls = layout.floors.flatMap((f) => f.rooms.filter((r) => r.kind === 'dining'));
      expect(halls.length).toBe(dorm.dining.length ? 1 : 0);
      if (!halls.length) continue;
      const h = halls[0];
      expect(h.floor).toBe(0);
      expect(h.label).toBe(dorm.dining[0]);
      expect((h.rect.x1 - h.rect.x0) * (h.rect.z1 - h.rect.z0)).toBeGreaterThan(150);
      expect(countKind([h], 'serving-counter')).toBeGreaterThanOrEqual(2);
      expect(countKind([h], 'dining-set')).toBeGreaterThanOrEqual(8);
      expect(countKind([h], 'tray-return')).toBe(1);
    }
  });

  it('classic triple: bunk/loft beds for three, three desks, three wardrobes, fridge', () => {
    const fl = L('classic-hall').floors[1];
    const triples = fl.units.filter((u) => u.roomTypeId === 'classic-triple');
    expect(triples.length).toBeGreaterThan(0);
    for (const u of triples) {
      const room = fl.rooms.find((r) => r.id === u.entryRoomId)!;
      expect(room.furniture.reduce((s, f) => s + sleepsOf(f.kind), 0)).toBe(3);
      expect(countKind([room], 'bunk-bed') + countKind([room], 'loft-bed')).toBeGreaterThanOrEqual(1);
      expect(countDesks([room])).toBe(3);
      expect(countKind([room], 'wardrobe')).toBe(3);
      expect(countKind([room], 'fridge')).toBe(1);
    }
  });

  it('room-style units always have a desk and a wardrobe per resident', () => {
    for (const layout of layouts.values()) for (const fl of layout.floors) for (const u of fl.units) {
      if (u.layout !== 'room') continue;
      const rooms = fl.rooms.filter((r) => u.roomIds.includes(r.id));
      expect(countDesks(rooms), `${layout.dormId} ${u.number} desks`).toBeGreaterThanOrEqual(u.occupancy);
      expect(countKind(rooms, 'wardrobe'), `${layout.dormId} ${u.number} wardrobes`).toBeGreaterThanOrEqual(u.occupancy);
    }
  });

  it('every bed lies inside its room and every bedroom has exactly its designed number of sleeping places', () => {
    for (const layout of layouts.values()) for (const fl of layout.floors) for (const room of fl.rooms) {
      let sleeps = 0;
      for (const f of room.furniture) {
        if (!sleepsOf(f.kind)) continue;
        sleeps += sleepsOf(f.kind);
        const r = furnitureRect(f);
        expect(r.x0).toBeGreaterThanOrEqual(room.rect.x0); expect(r.x1).toBeLessThanOrEqual(room.rect.x1);
        expect(r.z0).toBeGreaterThanOrEqual(room.rect.z0); expect(r.z1).toBeLessThanOrEqual(room.rect.z1);
      }
      expect(sleeps).toBe(room.beds);
      if (room.kind === 'bedroom' || room.kind === 'ra') expect(room.beds).toBeGreaterThan(0);
    }
  });

  it('room numbers are floor*100+n, unique, and labels never contain personal names', () => {
    const allowed = /^(\d{3,4}[A-Z]?|Hall|Stairs|Elevator|Lobby|Mail|Lounge|Floor Lounge|Laundry|Restroom|Bathroom|Bath|Kitchen|Study Room|Study Nook|Storage|Trash & Recycling|RA|Fixture Dining Commons|Fixture Café)$/;
    for (const layout of layouts.values()) {
      const seen = new Set<number>();
      for (const fl of layout.floors) {
        for (const u of fl.units) {
          expect(Math.floor(u.number / 100)).toBe(fl.level);
          expect(u.number % 100).toBeGreaterThan(0);
          expect(seen.has(u.number)).toBe(false);
          seen.add(u.number);
        }
        for (const r of fl.rooms) expect(r.label, `${layout.dormId} ${r.id}`).toMatch(allowed);
      }
    }
  });

  it('every room is reachable from the entrance through doors, corridors, stairs and the elevator', () => {
    for (const layout of layouts.values()) {
      const reach = reachableRooms(layout);
      let n = 0;
      for (const fl of layout.floors) for (const r of fl.rooms) { n++; expect(reach.has(roomKey(fl.index, r.id)), `${layout.dormId} ${r.id}`).toBe(true); }
      expect(reach.size).toBe(n);
      expect(listEnterableRooms(layout)).toHaveLength(n);
    }
  });

  it('stairs and elevator exist on every floor at the same position; corridors are listed', () => {
    for (const layout of layouts.values()) for (const fl of layout.floors) {
      expect(fl.connectors.map((c) => c.id).sort()).toEqual(['elevator', 'stairs-e', 'stairs-w']);
      for (const c of fl.connectors) {
        const c0 = layout.floors[0].connectors.find((k) => k.id === c.id)!;
        expect([c.x, c.z]).toEqual([c0.x, c0.z]);
      }
      expect(fl.corridors.length).toBeGreaterThanOrEqual(1);
      for (const ring of fl.corridors) expect(ring).toHaveLength(4);
      expect(fl.rooms.filter((r) => r.kind === 'corridor')).toHaveLength(fl.corridors.length);
    }
  });

  it('the entrance is just inside the exit door of the lobby and the plaque carries the dorm facts', () => {
    for (const dorm of FIXTURE_DORMS) {
      const layout = layouts.get(dorm.id)!;
      const f0 = layout.floors[0];
      const exit = f0.doors.find((d) => d.id === layout.exitDoorId)!;
      expect(exit.kind).toBe('exit');
      expect(exit.a).toBe('outside');
      const lobby = f0.rooms.find((r) => r.id === exit.b)!;
      expect(lobby.kind).toBe('lobby');
      expect(Math.hypot(layout.entrance.x - exit.x, layout.entrance.z - exit.z)).toBeLessThan(1.2);
      expect(countKind([lobby], 'front-desk')).toBe(1);
      expect(countKind([lobby], 'plaque')).toBe(1);
      const p = layout.plaque;
      expect(p.name).toBe(dorm.name);
      expect(p.housingTypeLabel.length).toBeGreaterThan(5);
      expect(p.roomTypes).toEqual(dorm.roomTypes.map((t) => t.label));
      expect(p.dining).toEqual(dorm.dining);
      expect(p.capacity).toBe(dorm.capacity);
      expect(p.yearOpened).toBe(dorm.yearOpened);
      expect(p.sourceUrl).toBe(dorm.sourceUrls[0]);
      expect(p.disclaimer).toMatch(/not a real floor plan/);
      expect(p.x).toBeGreaterThan(lobby.rect.x0); expect(p.x).toBeLessThan(lobby.rect.x1);
      expect(p.z).toBeGreaterThan(lobby.rect.z0); expect(p.z).toBeLessThan(lobby.rect.z1);
    }
  });
});

describe('footprint hint', () => {
  const classic = byType('classic-hall');
  it('the floor plate follows the hint, longer side = width', () => {
    const a = generateDormBuilding(classic, { footprintHint: { width: 64, depth: 14 } });
    const b = generateDormBuilding(classic, { footprintHint: { width: 14, depth: 64 } });
    expect(a.width).toBe(64);
    expect(b.width).toBe(64);
    expect(a.depth).toBeLessThanOrEqual(14 + 1e-6);
    for (const fl of a.floors) expect(fl.bbox).toEqual({ x0: 0, z0: 0, x1: a.width, z1: a.depth });
    expect(validateLayout(a)).toEqual([]);
  });
  it('clamps silly sizes and still validates', () => {
    for (const hint of [{ width: 5, depth: 3 }, { width: 400, depth: 300 }, { width: 41.37, depth: 23.9 }, { width: 0, depth: 0 }]) {
      for (const dorm of FIXTURE_DORMS) {
        const l = generateDormBuilding(dorm, { footprintHint: hint });
        expect(l.width).toBeGreaterThanOrEqual(DORM_MIN_WIDTH);
        expect(l.width).toBeLessThanOrEqual(DORM_MAX_WIDTH);
        expect(l.depth).toBeLessThan(24);
        expect(validateLayout(l), `${dorm.id} ${JSON.stringify(hint)}`).toEqual([]);
        expect(l.floors.flatMap((f) => f.units).length).toBeGreaterThan(0);
      }
    }
  });
  it('sweeps widths without ever producing an invalid layout', () => {
    for (const dorm of FIXTURE_DORMS) for (let w = 40; w <= 76; w += 4.5) {
      const l = generateDormBuilding(dorm, { footprintHint: { width: w, depth: 18 }, maxFloors: 2 });
      expect(validateLayout(l), `${dorm.id} w=${w}`).toEqual([]);
    }
  });
  it('footprintHintFromRing finds the oriented bounding box', () => {
    const c = Math.cos(0.5), s = Math.sin(0.5);
    const ring = ([[0, 0], [60, 0], [60, 15], [0, 15]] as [number, number][]).map(([x, z]) => [x * c - z * s, x * s + z * c] as [number, number]);
    const h = footprintHintFromRing(ring)!;
    expect(h.width).toBeCloseTo(60, 5);
    expect(h.depth).toBeCloseTo(15, 5);
    expect(footprintHintFromRing([[0, 0], [1, 1]])).toBeUndefined();
  });
  it('maxFloors clamps the floor count; a one-storey dorm still has homes and a lobby', () => {
    expect(generateDormBuilding(classic, { maxFloors: 2 }).floors).toHaveLength(2);
    const single = generateDormBuilding({ ...byType('apartment'), id: 'one-storey', floors: 1 });
    expect(single.floors).toHaveLength(1);
    expect(single.floors[0].units.length).toBeGreaterThan(0);
    expect(single.floors[0].rooms.some((r) => r.kind === 'lobby')).toBe(true);
    expect(validateLayout(single)).toEqual([]);
  });
});
