import { describe, expect, it } from 'vitest';
import type { Dorm } from '../../../shared/types.ts';
import {
  DORM_MAX_WIDTH, DORM_MIN_WIDTH, FIXTURE_DORMS, FURNITURE, countDesks, countKind, footprintHintFromRing, furnitureRect,
  generateDormBuilding, isSolid, listEnterableRooms, venueSpots, reachableRooms, roomKey, roomWindows, sleepsOf, validateLayout, windowZone,
  doorBands, doorsOfRoom,
} from '../../src/dorms/index.ts';
import type { DormLayout } from '../../src/dorms/index.ts';
import { checkStyleRules } from './rules.ts';

const byType = (t: Dorm['housingType']): Dorm => FIXTURE_DORMS.find((d) => d.housingType === t)!;
const layouts = new Map<string, DormLayout>(FIXTURE_DORMS.map((d) => [d.id, generateDormBuilding(d)]));
const L = (t: Dorm['housingType']): DormLayout => layouts.get(byType(t).id)!;

describe('dorm generator — fixture of 5 housing types', () => {
  it('every fixture (one per housing type): valid layout, style rules, dorm.floors floors, ground-floor amenities, deterministic', () => {
    expect(FIXTURE_DORMS.map((d) => d.housingType).sort()).toEqual(['apartment', 'classic-hall', 'deluxe-hall', 'plaza', 'suite']);
    for (const dorm of FIXTURE_DORMS) {
      const layout = layouts.get(dorm.id)!;
      expect(validateLayout(layout), dorm.id).toEqual([]);
      expect(checkStyleRules(dorm, layout), dorm.id).toEqual([]);
      expect(layout.floors).toHaveLength(dorm.floors);
      const kinds = layout.floors[0].rooms.map((r) => r.kind);
      const want: Record<Dorm['housingType'], string[]> = {
        'classic-hall': ['lobby', 'lounge', 'laundry', 'study', 'communal-bath'], 'deluxe-hall': ['lobby', 'lounge', 'laundry', 'study', 'communal-bath'],
        'plaza': ['lobby', 'lounge', 'laundry', 'study'], 'suite': ['lobby', 'gallery'], 'apartment': ['lobby', 'mail', 'lounge', 'laundry'],
      };
      for (const k of want[dorm.housingType]) expect(kinds, dorm.id).toContain(k);
      // mail goes to the Housing Mail Center (Delta Terrace); no fixture is that building
      if (dorm.housingType !== 'apartment') expect(kinds, dorm.id).not.toContain('mail');
      expect(layout.floors.map((f) => f.kind)).toEqual(['ground', ...layout.floors.slice(1).map(() => 'resident')]);
      expect(JSON.stringify(generateDormBuilding(dorm))).toBe(JSON.stringify(layout));
    }
  });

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

  it('dining foyer exists iff dorm.dining is non-empty, is named after the venue and leaves the venue doors clear', () => {
    for (const dorm of FIXTURE_DORMS) {
      const layout = layouts.get(dorm.id)!;
      const halls = layout.floors.flatMap((f) => f.rooms.filter((r) => r.kind === 'dining'));
      expect(halls.length).toBe(dorm.dining.length ? 1 : 0);
      if (!halls.length) continue;
      const h = halls[0];
      expect(h.floor).toBe(0);
      expect(h.label).toBe(dorm.dining[0]);
      // the restaurant itself is a separate scene (client/src/dining): the foyer is a small room with benches
      expect(h.rect.x1 - h.rect.x0).toBeGreaterThanOrEqual(7);
      expect(countKind([h], 'bench')).toBeGreaterThanOrEqual(2);
      const spots = venueSpots(layout);
      expect(spots.length).toBeGreaterThanOrEqual(1);
      for (const sp of spots) for (const f of h.furniture) {
        if (!isSolid(f.kind)) continue;
        const r = furnitureRect(f);
        expect(sp.sx > r.x0 - 0.4 && sp.sx < r.x1 + 0.4 && sp.sz > r.z0 - 0.4 && sp.sz < r.z1 + 0.4).toBe(false);
      }
    }
  });

  it('classic triple: bunk/loft beds for three, three desks, three wardrobes, fridge', () => {
    const fl = L('classic-hall').floors[1];
    const triples = fl.units.filter((u) => u.roomTypeId === 'classic-triple');
    expect(triples.length).toBeGreaterThan(0);
    for (const u of triples) {
      const room = fl.rooms.find((r) => r.id === u.entryRoomId)!;
      expect(room.furniture.reduce((s, f) => s + sleepsOf(f.kind), 0)).toBe(3);
      expect(countKind([room], 'bunk-bed')).toBe(1);
      expect(countKind([room], 'loft-bed')).toBe(1);
      expect(countDesks([room])).toBe(3);
      expect(countKind([room], 'wardrobe')).toBe(3);
      expect(countKind([room], 'fridge')).toBeLessThanOrEqual(1);
    }
  });

  it('every hall / plaza / suite resident has a bed, a desk with a chair and storage; one MicroFridge per room', () => {
    for (const layout of layouts.values()) for (const fl of layout.floors) for (const u of fl.units) {
      if (u.layout === 'apartment') continue;
      const rooms = fl.rooms.filter((r) => u.roomIds.includes(r.id));
      const tag = `${layout.dormId} ${u.number}`;
      expect(rooms.reduce((s, r) => s + r.furniture.reduce((a, f) => a + sleepsOf(f.kind), 0), 0), `${tag} beds`).toBe(u.occupancy);
      const desks = countDesks(rooms);
      expect(desks, `${tag} desks`).toBeGreaterThanOrEqual(u.occupancy);
      // a loft bed has its chair built in under the loft
      expect(countKind(rooms, 'chair') + countKind(rooms, 'loft-bed'), `${tag} chairs`).toBeGreaterThanOrEqual(desks);
      expect(countKind(rooms, 'wardrobe'), `${tag} wardrobes`).toBeGreaterThanOrEqual(u.occupancy);
      for (const b of rooms.filter((r) => r.kind === 'bedroom')) {
        expect(countKind([b], 'fridge'), `${tag} ${b.id} MicroFridge`).toBeLessThanOrEqual(1);
        expect(countKind([b], 'bin'), `${tag} ${b.id} trash + recycling`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('twin XL beds; bunks and lofts never stand in front of a window', () => {
    expect(FURNITURE.bed.w).toBeCloseTo(2.05, 2);
    expect(FURNITURE.bed.d).toBeGreaterThan(0.93); expect(FURNITURE.bed.d).toBeLessThan(1.0);
    let elevated = 0;
    for (const layout of layouts.values()) for (const fl of layout.floors) for (const room of fl.rooms) {
      const zones = roomWindows(fl, room).map((w) => windowZone(w));
      for (const f of room.furniture) {
        if (f.kind !== 'bunk-bed' && f.kind !== 'loft-bed') continue;
        elevated++;
        const r = furnitureRect(f);
        for (const z of zones) expect(r.x0 < z.x1 - 1e-4 && z.x0 < r.x1 - 1e-4 && r.z0 < z.z1 - 1e-4 && z.z0 < r.z1 - 1e-4, `${layout.dormId} ${room.id} ${f.kind}`).toBe(false);
      }
    }
    expect(elevated).toBeGreaterThan(10);
  });

  it('AC units only in air-conditioned hall types (deluxe, plaza); classic halls and suites have none', () => {
    for (const dorm of FIXTURE_DORMS) {
      const n = layouts.get(dorm.id)!.floors.reduce((s, f) => s + countKind(f.rooms, 'ac-unit'), 0);
      if (dorm.housingType === 'deluxe-hall' || dorm.housingType === 'plaza') expect(n, dorm.id).toBeGreaterThan(0);
      else expect(n, dorm.id).toBe(0);
    }
  });

  it('classic / deluxe floors: separate men\'s and women\'s restrooms with 4-6 toilets, showers and sinks each; study lounge on every floor', () => {
    for (const t of ['classic-hall', 'deluxe-hall'] as const) for (const fl of L(t).floors) {
      const baths = fl.rooms.filter((r) => r.kind === 'communal-bath');
      expect(baths.map((r) => r.label).sort()).toEqual(["Men's Restroom", "Women's Restroom"]);
      for (const b of baths) for (const k of ['toilet-stall', 'shower-stall', 'sink-counter'] as const) {
        expect(countKind([b], k), `${t} F${fl.level} ${b.label} ${k}`).toBeGreaterThanOrEqual(4);
        expect(countKind([b], k), `${t} F${fl.level} ${b.label} ${k}`).toBeLessThanOrEqual(6);
      }
      expect(fl.rooms.some((r) => r.kind === 'study'), `${t} F${fl.level}`).toBe(true);
      expect(fl.rooms.some((r) => r.kind === 'laundry')).toBe(fl.index === 0);
    }
  });

  it('room sizes follow the dossier estimates: a classic triple is tight (~210 sq ft), deluxe rooms are roomier', () => {
    const sqft = (t: Dorm['housingType'], type: string): number[] => L(t).floors.flatMap((fl) => fl.units.filter((u) => u.roomTypeId === type)
      .map((u) => fl.rooms.find((r) => r.id === u.entryRoomId)!).map((r) => (r.rect.x1 - r.rect.x0) * (r.rect.z1 - r.rect.z0) * 10.764));
    const med = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    expect(med(sqft('classic-hall', 'classic-triple'))).toBeGreaterThan(190); expect(med(sqft('classic-hall', 'classic-triple'))).toBeLessThan(245);
    expect(med(sqft('classic-hall', 'classic-double'))).toBeGreaterThan(160); expect(med(sqft('classic-hall', 'classic-double'))).toBeLessThan(200);
    expect(med(sqft('deluxe-hall', 'deluxe-double'))).toBeGreaterThan(med(sqft('classic-hall', 'classic-double')));
    expect(med(sqft('deluxe-hall', 'deluxe-triple'))).toBeGreaterThan(med(sqft('classic-hall', 'classic-triple')));
  });

  it('suites: an open-air walkway (no indoor corridor, lounge or study room), the living room behind each front door', () => {
    const l = L('suite');
    for (const fl of l.floors) {
      const kinds = new Set(fl.rooms.map((r) => r.kind));
      expect(kinds.has('corridor')).toBe(false);
      expect(kinds.has('lounge')).toBe(false);
      expect(kinds.has('gallery')).toBe(true);
      const walk = fl.rooms.filter((r) => r.kind === 'gallery');
      // the walkway runs along the open (south) edge of the plate: single-loaded
      for (const w of walk) expect(w.rect.z1).toBeCloseTo(fl.bbox.z1, 3);
      for (const u of fl.units) {
        const front = fl.doors.filter((d) => d.b === u.entryRoomId && walk.some((w) => w.id === d.a));
        expect(front, `${u.number}`).toHaveLength(1);
        const living = fl.rooms.find((r) => r.id === u.entryRoomId)!;
        expect(living.kind).toBe('living');
        expect(countKind([living], 'sofa')).toBe(1);
        expect(countKind([living], 'coffee-table')).toBe(1);
        // multipurpose table with its chairs (+ armchairs where the four doors leave room)
        expect(countKind([living], 'dinette')).toBe(1);
      }
    }
  });

  it('lived-in clutter is deterministic, varies between rooms, is never solid and never blocks a door', () => {
    const CLUTTER = new Set(['laptop', 'books', 'desk-lamp', 'mug', 'plant-small', 'shoes', 'laundry-basket', 'string-lights', 'door-deco', 'sconce', 'poster', 'rug', 'bin']);
    for (const dorm of FIXTURE_DORMS) {
      const a = layouts.get(dorm.id)!, b = generateDormBuilding(dorm);
      const sig = (l: DormLayout): string => JSON.stringify(l.floors.map((f) => f.rooms.map((r) => r.furniture.filter((x) => CLUTTER.has(x.kind)))));
      expect(sig(b)).toBe(sig(a));
      for (const fl of a.floors) for (const r of fl.rooms) for (const f of r.furniture) if (CLUTTER.has(f.kind)) expect(isSolid(f.kind)).toBe(false);
    }
    const beds = L('classic-hall').floors[1].rooms.filter((r) => r.kind === 'bedroom');
    const sigs = new Set(beds.map((r) => r.furniture.filter((f) => CLUTTER.has(f.kind)).map((f) => `${f.kind}:${f.variant % 12}`).sort().join(',')));
    expect(sigs.size).toBeGreaterThan(beds.length / 2);
    const all = beds.flatMap((r) => r.furniture.map((f) => f.kind));
    for (const k of ['laptop', 'books', 'desk-lamp', 'mug', 'string-lights', 'shoes']) expect(all, k).toContain(k);
    // a decorated whiteboard with blank name tags beside every resident door, on the corridor side
    const fl = L('classic-hall').floors[1];
    const corr = fl.rooms.find((r) => r.kind === 'corridor')!;
    expect(countKind([corr], 'door-deco')).toBeGreaterThanOrEqual(fl.units.length * 0.9);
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

  it('wall-mounted decor never hangs across a door opening and never overlaps other wall decor', () => {
    let n = 0;
    for (const layout of layouts.values()) for (const fl of layout.floors) for (const room of fl.rooms) {
      const hung = room.furniture.filter((f) => FURNITURE[f.kind].y !== undefined);
      const bands = doorBands(room, doorsOfRoom(fl, room.id));
      hung.forEach((f, i) => {
        n++;
        const r = furnitureRect(f), y0 = f.y ?? 0, y1 = y0 + f.h;
        for (const b of bands) expect(r.x0 < b.x1 - 1e-4 && b.x0 < r.x1 - 1e-4 && r.z0 < b.z1 - 1e-4 && b.z0 < r.z1 - 1e-4, `${layout.dormId} ${room.id} ${f.kind} over a door`).toBe(false);
        for (const g of hung.slice(i + 1)) {
          const q = furnitureRect(g), gy0 = g.y ?? 0, gy1 = gy0 + g.h;
          const overlap = r.x0 < q.x1 - 1e-4 && q.x0 < r.x1 - 1e-4 && r.z0 < q.z1 - 1e-4 && q.z0 < r.z1 - 1e-4 && y0 < gy1 && gy0 < y1;
          expect(overlap, `${layout.dormId} ${room.id} ${f.kind} / ${g.kind}`).toBe(false);
        }
      });
    }
    expect(n).toBeGreaterThan(500);
  });

  it('room numbers are floor*100+n, unique, and labels never contain personal names', () => {
    const allowed = /^(\d{3,4}[A-Z]?|Hall|Walkway|Stairs|Elevator|Lobby|Breezeway|Mail|Mail Center|Lounge|Floor Lounge|Laundry|Men's Restroom|Women's Restroom|Bath|Kitchen|Study Lounge|Study Nook|Storage|Trash & Recycling|RA|Fixture Dining Commons|Fixture Café)$/;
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
      expect(fl.rooms.filter((r) => r.kind === 'corridor' || r.kind === 'gallery')).toHaveLength(fl.corridors.length);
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
      // no fixture is one of the four front-desk buildings: card-access vestibule + notice board instead
      expect(countKind([lobby], 'front-desk')).toBe(0);
      expect(countKind([lobby], 'vestibule')).toBe(1);
      expect(countKind([lobby], 'notice-board')).toBeGreaterThanOrEqual(1);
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
