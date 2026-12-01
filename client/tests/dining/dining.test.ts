// Dining venues: data contract, deterministic layouts, reachability, meal periods, plate activity, NPC hooks, disposal.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { DiningFile, DiningHours } from '../../../shared/dining.ts';
import {
  DINING_ITEMS, DiningScene, FIXTURE_VENUES, diningNpcHooks, generateDiningLayout, grabTray, isSolidItem, itemRect, newPlate,
  plateStyle, returnTray, scheduleText, takeDish, validateDiningLayout, venueStatus, PLATE_MAX,
} from '../../src/dining/index.ts';

const W = (f: string): string => fileURLToPath(new URL(`../../public/world/${f}`, import.meta.url));
const file = JSON.parse(readFileSync(W('dining.json'), 'utf8')) as DiningFile;
const dorms = JSON.parse(readFileSync(W('dorms.json'), 'utf8')) as { dorms: { id: string; osmBuildingIds: string[] }[] };
const zone = JSON.parse(readFileSync(W('ucla.json'), 'utf8')) as { buildings: { id: string }[] };
const real = file.venues.filter((v) => v.entry !== 'none');
/** LA wall-clock instant on Tue 2026-12-01 (PST, UTC-8) / Sat 2026-12-05. */
const tue = (hm: string): number => Date.parse(`2026-12-01T${hm}:00-08:00`);
const sat = (hm: string): number => Date.parse(`2026-12-05T${hm}:00-08:00`);

describe('world/dining.json', () => {
  it('lists the verified Hill venues with sources', () => {
    const ids = file.venues.map((v) => v.id).sort();
    expect(ids).toEqual(['bruin-bowl', 'bruin-cafe', 'bruin-plate', 'cafe-1919', 'de-neve', 'epicuria-covel', 'feast-rieber', 'rendezvous', 'the-drey', 'the-study']);
    for (const v of file.venues) {
      expect(v.claims.some((c) => /^https:\/\/(dining|housing|portal\.housing|reslife|www|newsroom)\.ucla\.edu|wikipedia/.test(c.source))).toBe(true);
      expect(['ayce', 'quick-service']).toContain(v.style);
    }
    expect(file.venues.filter((v) => v.style === 'ayce').map((v) => v.id).sort()).toEqual(['bruin-plate', 'de-neve', 'epicuria-covel', 'feast-rieber']);
  });
  it('every enterable venue points at a real building / host dorm', () => {
    const zoneIds = new Set(zone.buildings.map((b) => b.id));
    for (const v of real) {
      expect(v.buildingId && zoneIds.has(v.buildingId)).toBe(true);
      if (v.entry === 'dorm') {
        const d = dorms.dorms.find((x) => x.id === v.hostDormId);
        expect(d, v.id).toBeTruthy();
        expect(d!.osmBuildingIds).toContain(v.buildingId);
      }
      expect(v.stations.length).toBeGreaterThan(0);
      expect(v.stations.every((s) => s.named)).toBe(true);
    }
  });
});

describe('layouts', () => {
  for (const v of [...real, ...FIXTURE_VENUES]) {
    it(`${v.id}: deterministic, valid, every station / seat / queue reachable`, () => {
      const a = generateDiningLayout(v), b = generateDiningLayout(v);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      expect(validateDiningLayout(a)).toEqual([]);
      expect(a.stations.length).toBeGreaterThanOrEqual(v.stations.length);
      for (const s of v.stations) expect(a.stations.some((x) => x.id === s.id), s.id).toBe(true);
      expect(a.seats.length).toBeGreaterThan(v.style === 'ayce' ? 100 : 20);
      expect(a.queues.length).toBeGreaterThan(1);
      // menu boards carry published station names
      const boards = a.items.filter((i) => i.kind === 'menu-board').map((i) => i.label);
      expect(boards.length).toBeGreaterThan(0);
      for (const label of boards) expect(v.stations.some((s) => s.name === label) || label === 'Beverages').toBe(true);
    });
  }
  it('all-you-care-to-eat halls have the swipe podium, trays, a sneeze-guarded counter per staffed station and a dish return', () => {
    for (const v of real.filter((x) => x.style === 'ayce')) {
      const l = generateDiningLayout(v);
      const k = (kind: string): number => l.items.filter((i) => i.kind === kind).length;
      expect(k('host-podium'), v.id).toBe(1);
      expect(k('tray-stack'), v.id).toBe(1);
      expect(k('dish-return'), v.id).toBe(1);
      expect(k('beverage-wall'), v.id).toBe(1);
      expect(k('station-counter'), v.id).toBeGreaterThanOrEqual(3);
      expect(k('salad-island') + k('dessert-case') + k('soft-serve') + k('cereal-bar'), v.id).toBeGreaterThanOrEqual(2);
      expect(new Set(l.seats.map((s) => s.zone)).size, v.id).toBeGreaterThanOrEqual(2);   // varied seating
    }
  });
  it('quick-service spots have an order counter, pickup shelf and a grab-and-go cooler', () => {
    for (const v of real.filter((x) => x.style === 'quick-service')) {
      const l = generateDiningLayout(v);
      expect(l.items.filter((i) => i.kind === 'pos-counter').length, v.id).toBe(1);
      expect(l.items.filter((i) => i.kind === 'pickup-shelf').length, v.id).toBe(1);
      expect(l.items.some((i) => i.kind === 'grab-cooler'), v.id).toBe(true);
    }
  });
  it('patios are outside the hall and reachable through glass doors', () => {
    for (const v of real.filter((x) => x.seating.patio)) {
      const l = generateDiningLayout(v);
      expect(l.patio).toBeTruthy();
      expect(l.openings.some((o) => o.kind === 'patio')).toBe(true);
      expect(l.seats.some((s) => s.zone === 'patio')).toBe(true);
    }
  });
  it('nothing solid is outside the walkable bounds and items have sane sizes', () => {
    for (const v of real) {
      const l = generateDiningLayout(v);
      for (const it of l.items) {
        if (!isSolidItem(it.kind)) continue;
        const r = itemRect(it);
        expect(r.x0 >= l.bounds.x0 - 1e-6 && r.x1 <= l.bounds.x1 + 1e-6 && r.z0 >= l.bounds.z0 - 1e-6 && r.z1 <= l.bounds.z1 + 1e-6, `${v.id} ${it.kind}`).toBe(true);
        expect(it.w > 0 && it.d > 0 && it.h > 0 && (it.kind === 'railing' || it.w <= DINING_ITEMS[it.kind].w * 3), `${v.id} ${it.kind} w=${it.w}`).toBe(true);
      }
    }
  });
});

describe('meal periods', () => {
  const de = file.venues.find((v) => v.id === 'de-neve')!.hours;
  it('De Neve on a weekday: breakfast, gap, lunch, dinner, extended dinner', () => {
    expect(venueStatus(de, tue('07:30'))).toMatchObject({ open: true, period: 'breakfast' });
    const gap = venueStatus(de, tue('10:30'));
    expect(gap.open).toBe(false);
    expect(gap.next).toMatchObject({ period: 'lunch', dayOffset: 0 });
    expect(gap.label).toMatch(/lunch opens at 11:00 am/);
    expect(venueStatus(de, tue('12:00')).period).toBe('lunch');
    expect(venueStatus(de, tue('18:00')).period).toBe('dinner');
    expect(venueStatus(de, tue('23:30')).period).toBe('late-night');
    expect(venueStatus(de, tue('05:00')).open).toBe(false);
  });
  it('weekends use the weekend list (brunch)', () => {
    expect(venueStatus(de, sat('11:00')).period).toBe('brunch');
    expect(venueStatus(de, sat('08:00')).open).toBe(false);
  });
  it('periods past midnight count for the day they opened; next opening can be tomorrow', () => {
    const h: DiningHours = { weekday: [{ period: 'late-night', open: '21:00', close: '26:00' }], weekend: [], sourced: false };
    expect(venueStatus(h, tue('01:30'))).toMatchObject({ open: true, period: 'late-night' });   // Monday night's period
    const s = venueStatus(h, tue('03:00'));
    expect(s.open).toBe(false);
    expect(s.next?.dayOffset).toBe(0);
    const fri = venueStatus(h, Date.parse('2026-12-05T03:00:00-08:00'));                      // Sat 3 am: Friday's ended
    expect(fri.open).toBe(false);
    expect(fri.next?.dayOffset).toBe(2);                                                       // Monday
  });
  it('The Drey has no dinner; schedule text lists the day', () => {
    const drey = file.venues.find((v) => v.id === 'the-drey')!.hours;
    expect(venueStatus(drey, tue('18:00')).open).toBe(false);
    expect(scheduleText(drey, tue('12:00'))).toMatch(/Breakfast 7:00 am–11:00 am · Lunch 11:00 am–3:00 pm/);
  });
});

describe('build-a-plate', () => {
  const st = { id: 'grill', kind: 'grill' as const, name: 'Grill', dishes: ['burgers', 'fries'] };
  it('needs a tray, an open station, caps at PLATE_MAX, rotates dishes, returns with a style', () => {
    const p = newPlate();
    expect(takeDish(p, st, true).ok).toBe(false);
    expect(grabTray(p).ok).toBe(true);
    expect(takeDish(p, st, false).ok).toBe(false);
    const a = takeDish(p, st, true), b = takeDish(p, st, true);
    expect(a.ok && a.item?.dish).toBe('burgers');
    expect(b.ok && b.item?.dish).toBe('fries');
    while (p.items.length < PLATE_MAX) takeDish(p, st, true);
    expect(takeDish(p, st, true).ok).toBe(false);
    const r = returnTray(p);
    expect(r.ok && r.style?.name).toBe('Stacked tray');
    expect(p.tray).toBe(false);
    expect(plateStyle([{ stationId: 'd', kind: 'dessert', dish: 'cookie' }]).name).toBe('Dessert first');
  });
});

describe('NPC hooks + scene', () => {
  const v = real.find((x) => x.id === 'feast-rieber')!;
  const l = generateDiningLayout(v);
  it('exposes seats, queues, staff spots (open only) and wander points', () => {
    const open = diningNpcHooks(v, l, { open: true, period: 'lunch' });
    expect(open.seats.length).toBe(l.seats.length);
    expect(open.queues.find((q) => q.kind === 'entry')).toBeTruthy();
    expect(open.staff.length).toBeGreaterThan(0);
    expect(open.wander.length).toBeGreaterThan(10);
    expect(diningNpcHooks(v, l, { open: false, period: null }).staff).toEqual([]);
  });
  it('scene builds headless, registers interactables, follows the clock, disposes', () => {
    let now = tue('12:30');
    const items = new Map<string, { owner: string; kind: string }>();
    const toasts: string[] = [];
    const scene = new DiningScene(v, l, {
      quality: 'phone', now: () => now, daylight: () => 1, emit: (_t, p) => toasts.push(p.text),
      interactions: { add: (i) => items.set(i.id, i), removeByOwner: (o) => { for (const [k, i] of items) if (i.owner === o) items.delete(k); } },
    });
    expect(scene.id).toBe('room:dining:feast-rieber');
    expect(scene.open).toBe(true);
    scene.enter(null);
    expect([...items.values()].filter((i) => i.kind === 'dining:station').length).toBe(l.stations.length);
    const podium = scene.interactables().find((i) => i.data.type === 'podium')!;
    expect(scene.handleInteract(podium)).toBe(true);
    expect(toasts.at(-1)).toMatch(/Swiped in for lunch/);
    now = tue('16:00');
    scene.refreshStatus();
    expect(scene.open).toBe(false);
    expect(scene.current.group.getObjectByName('shutters')?.visible).toBe(true);
    scene.handleInteract(podium);
    expect(toasts.at(-1)).toMatch(/dinner opens at 5:00 pm/);
    expect(scene.collider.resolveCircle({ x: l.spawn.x, z: l.spawn.z }, 0.3, 0)).toBe(false);
    scene.exit(null);
    expect(items.size).toBe(0);
    scene.dispose();
    scene.dispose();
    expect(scene.handleInteract(podium)).toBe(false);
  });
});
