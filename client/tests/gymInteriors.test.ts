import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Building, DormFile, Zone } from '../../shared/types.ts';
import { FEATURE_INTERIOR_BUILDINGS } from '../../shared/importance.ts';
import { EventBus } from '../src/core/events.ts';
import { InteractionSystem } from '../src/player/interaction.ts';
import { PLAYER_RADIUS } from '../src/player/playerConst.ts';
import {
  BFIT_BUILDING_ID,
  EQUIP_SIZE,
  GYM_LAYOUTS,
  GymScene,
  WALL_T,
  WOODEN_BUILDING_ID,
  bfitStorefrontDoor,
  buildBfitStorefront,
  equipRect,
  rectContains,
  rectsOverlap,
  wallRect,
  woodenPlazaDoor,
  zoneAt,
  type GymLayout,
  type GymRect,
} from '../src/landmarks/gymInteriors.ts';

const world = (name: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(`../public/world/${name}`, import.meta.url)), 'utf8'));
const ucla = world('ucla.json') as Zone;
const byId = new Map(ucla.buildings.map((b) => [b.id, b]));
const layouts = Object.values(GYM_LAYOUTS);

/** Solids a player bumps into: the outer shell, partitions and solid equipment. */
function solidsOf(L: GymLayout): GymRect[] {
  const t = WALL_T;
  return [
    { x0: 0, z0: 0, x1: L.width, z1: t }, { x0: 0, z0: L.depth - t, x1: L.width, z1: L.depth },
    { x0: 0, z0: 0, x1: t, z1: L.depth }, { x0: L.width - t, z0: 0, x1: L.width, z1: L.depth },
    ...L.walls.map(wallRect),
    ...L.equipment.filter((e) => EQUIP_SIZE[e.kind].solid).map(equipRect),
  ];
}

/** Cells (0.25 m) a player of PLAYER_RADIUS can walk to from the spawn point. */
function walkable(L: GymLayout): { step: number; cols: number; reached: Uint8Array } {
  const step = 0.25, cols = Math.ceil(L.width / step), rows = Math.ceil(L.depth / step);
  const solids = solidsOf(L), r = PLAYER_RADIUS;
  const free = (x: number, z: number): boolean => !solids.some((s) => x > s.x0 - r && x < s.x1 + r && z > s.z0 - r && z < s.z1 + r);
  const reached = new Uint8Array(cols * rows);
  const c0 = Math.floor(L.spawn.x / step), r0 = Math.floor(L.spawn.z / step);
  const queue = [r0 * cols + c0];
  reached[queue[0]!] = 1;
  while (queue.length) {
    const i = queue.pop()!, c = i % cols, rr = (i - c) / cols;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nc = c + dc, nr = rr + dr;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const j = nr * cols + nc;
      if (reached[j] || !free((nc + 0.5) * step, (nr + 0.5) * step)) continue;
      reached[j] = 1;
      queue.push(j);
    }
  }
  return { step, cols, reached };
}

describe('gym layouts (pure data)', () => {
  it('BFit has the FitWell desk, cardio, strength, selectorized and stretching zones on one open floor', () => {
    const ids = GYM_LAYOUTS.bfit.zones.map((z) => z.id);
    for (const id of ['fitwell', 'cardio', 'strength', 'selectorized', 'stretch', 'spine']) expect(ids).toContain(id);
    expect(GYM_LAYOUTS.bfit.walls).toEqual([]);
    expect(GYM_LAYOUTS.bfit.garageDoor).toBeDefined();
    // the cardio zone is the one along the glass garage door (south wall)
    const cardio = GYM_LAYOUTS.bfit.zones.find((z) => z.id === 'cardio')!;
    expect(cardio.rect.z1).toBe(GYM_LAYOUTS.bfit.depth);
    const g = GYM_LAYOUTS.bfit.garageDoor!;
    expect(g.x0 >= cardio.rect.x0 && g.x1 <= cardio.rect.x1).toBe(true);
    // ~14,000 sq ft at game scale
    const area = GYM_LAYOUTS.bfit.width * GYM_LAYOUTS.bfit.depth;
    expect(area).toBeGreaterThan(1000);
    expect(area).toBeLessThan(1600);
    const kinds = new Set(GYM_LAYOUTS.bfit.equipment.map((e) => e.kind));
    for (const k of ['treadmill', 'bike', 'elliptical', 'squatRack', 'platform', 'dumbbellRack', 'selectorized', 'frontDesk', 'lockerBank', 'stretchMat'] as const) expect(kinds.has(k), k).toBe(true);
  });

  it('the Wooden Center has Collins Court, the Rock Wall, weight and cardio rooms, Pardee Gym and the Blue & Gold studio', () => {
    const zones = GYM_LAYOUTS.wooden.zones;
    for (const id of ['collins-court', 'rock-wall', 'weight-room', 'cardio', 'pardee-gym', 'blue-gold-studio', 'lobby', 'concourse']) expect(zones.map((z) => z.id)).toContain(id);
    const court = GYM_LAYOUTS.wooden.equipment.filter((e) => e.zone === 'collins-court');
    expect(court.filter((e) => e.kind === 'hoop').length).toBe(4);
    expect(court.some((e) => e.kind === 'bleacher')).toBe(true);
    expect(GYM_LAYOUTS.wooden.courts.length).toBe(2);
    expect(GYM_LAYOUTS.wooden.equipment.filter((e) => e.kind === 'climbWall').length).toBe(1);
    expect(GYM_LAYOUTS.wooden.equipment.filter((e) => e.kind === 'crashPad').length).toBe(1);
    // the dossier puts the weight and cardio rooms on the west side
    const west = (id: string): boolean => zones.find((z) => z.id === id)!.rect.x1 <= GYM_LAYOUTS.wooden.width / 2;
    expect(west('weight-room') && west('cardio')).toBe(true);
  });

  for (const L of layouts) {
    describe(L.title, () => {
      const bounds: GymRect = { x0: 0, z0: 0, x1: L.width, z1: L.depth };
      const inner: GymRect = { x0: WALL_T, z0: WALL_T, x1: L.width - WALL_T, z1: L.depth - WALL_T };

      it('zone rects lie inside the building and do not overlap', () => {
        for (const z of L.zones) expect(rectContains(bounds, z.rect), z.id).toBe(true);
        for (let i = 0; i < L.zones.length; i++) for (let j = i + 1; j < L.zones.length; j++) {
          expect(rectsOverlap(L.zones[i]!.rect, L.zones[j]!.rect), `${L.zones[i]!.id} / ${L.zones[j]!.id}`).toBe(false);
        }
        expect(new Set(L.zones.map((z) => z.id)).size).toBe(L.zones.length);
      });

      it('every piece of equipment stands inside its zone and the walls, and solid pieces do not overlap', () => {
        const zones = new Map(L.zones.map((z) => [z.id, z]));
        for (const e of L.equipment) {
          const z = zones.get(e.zone);
          expect(z, `${e.kind} zone ${e.zone}`).toBeDefined();
          const r = equipRect(e);
          expect(rectContains(z!.rect, r), `${e.kind} at ${e.x},${e.z} in ${e.zone}`).toBe(true);
          expect(rectContains(inner, r), `${e.kind} at ${e.x},${e.z} inside the walls`).toBe(true);
          for (const w of L.walls) expect(rectsOverlap(wallRect(w), r), `${e.kind} at ${e.x},${e.z} hits a wall`).toBe(false);
        }
        const solid = L.equipment.filter((e) => EQUIP_SIZE[e.kind].solid);
        for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
          expect(rectsOverlap(equipRect(solid[i]!), equipRect(solid[j]!)), `${solid[i]!.kind}@${solid[i]!.x},${solid[i]!.z} / ${solid[j]!.kind}@${solid[j]!.x},${solid[j]!.z}`).toBe(false);
        }
      });

      it('has an exit on the outer wall with an exit spot by the spawn point', () => {
        expect(L.exits.length).toBeGreaterThan(0);
        for (const e of L.exits) {
          const onWall = e.x === 0 || e.x === L.width || e.z === 0 || e.z === L.depth;
          expect(onWall, e.id).toBe(true);
        }
        const exitSpot = L.spots.find((s) => s.action === 'exit');
        expect(exitSpot).toBeDefined();
        expect(Math.hypot(exitSpot!.x - L.spawn.x, exitSpot!.z - L.spawn.z)).toBeLessThan(2.2);
        expect(zoneAt(L, L.spawn.x, L.spawn.z)?.walkIn).toBe(true);
        for (const s of L.spots) if (s.action === 'toast') expect(s.toast, s.id).toBeTruthy();
      });

      it('walls and signs stay inside the building', () => {
        for (const w of L.walls) expect(rectContains(bounds, wallRect(w))).toBe(true);
        for (const s of L.signs) {
          expect(s.x > WALL_T - 1e-6 && s.x < L.width - WALL_T + 1e-6 && s.z > WALL_T - 1e-6 && s.z < L.depth - WALL_T + 1e-6, s.text).toBe(true);
          expect(s.y).toBeLessThan(L.height);
        }
      });

      it('every walk-in zone and every spot can be reached on foot from the spawn point; frontages cannot', () => {
        const { step, cols, reached } = walkable(L);
        const reachedIn = (r: GymRect): boolean => {
          for (let z = r.z0 + step / 2; z < r.z1; z += step) for (let x = r.x0 + step / 2; x < r.x1; x += step) {
            if (reached[Math.floor(z / step) * cols + Math.floor(x / step)]) return true;
          }
          return false;
        };
        for (const z of L.zones) expect(reachedIn(z.rect), `${z.id} reachable`).toBe(z.walkIn);
        for (const s of L.spots) {
          const near: GymRect = { x0: s.x - 1.5, z0: s.z - 1.5, x1: s.x + 1.5, z1: s.z + 1.5 };
          expect(reachedIn(near), `spot ${s.id}`).toBe(true);
        }
      });
    });
  }
});

describe('gym buildings and street doors (from ucla.json)', () => {
  it('the Wooden Center is its OSM way and is enterable by the bespoke-interior registry', () => {
    expect(byId.get(WOODEN_BUILDING_ID)?.name).toBe('John Wooden Center');
    expect(FEATURE_INTERIOR_BUILDINGS[WOODEN_BUILDING_ID]).toBe('John Wooden Center');
  });

  it('the Wooden Center E door is on the facade facing Bruin Plaza', () => {
    const b = byId.get(WOODEN_BUILDING_ID)!;
    const d = woodenPlazaDoor(b)!;
    expect(d).toBeTruthy();
    expect(d.nz).toBeGreaterThan(0.7); // south-facing
    const pois = (world('pois.json') as { pois: Array<{ name?: string; pos: [number, number] }> }).pois;
    const plaza = pois.find((p) => p.name === 'Bruin Plaza')!;
    expect(plaza).toBeDefined();
    expect(Math.hypot(plaza.pos[0] - d.x, plaza.pos[1] - d.z)).toBeLessThan(45);
    // far from the mapped north door: this is the Bruin Plaza side
    const north = b.entrances[0]!;
    expect(Math.hypot(north[0] - d.x, north[1] - d.z)).toBeGreaterThan(60);
  });

  it('BFit is hosted by Carnesale Commons (the outline next to Sproul Hall), with its storefront on a free street edge', () => {
    const b = byId.get(BFIT_BUILDING_ID)!;
    expect(b.name).toBe('Carnesale Commons');
    // the same outline belongs to the Sproul Hall dorm (dorms.json), so it stays enterable through its mapped door
    const dorms = world('dorms.json') as DormFile;
    expect(dorms.dorms.some((d) => d.osmBuildingIds.includes(BFIT_BUILDING_ID))).toBe(true);
    const d = bfitStorefrontDoor(b, ucla.buildings as Building[])!;
    expect(d).toBeTruthy();
    // not a party wall: 2 m outside the door is no building
    const ox = d.x + d.nx * 2, oz = d.z + d.nz * 2;
    const inside = (p: [number, number], ring: ReadonlyArray<[number, number]>): boolean => {
      let r = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i]!, c = ring[j]!;
        if ((a[1] > p[1]) !== (c[1] > p[1]) && p[0] < ((c[0] - a[0]) * (p[1] - a[1])) / (c[1] - a[1]) + a[0]) r = !r;
      }
      return r;
    };
    for (const o of ucla.buildings) if (o.footprint.length >= 3) expect(inside([ox, oz], o.footprint), o.id).toBe(false);
    // away from the mapped dorm door
    for (const e of b.entrances) expect(Math.hypot(e[0] - d.x, e[1] - d.z)).toBeGreaterThan(8);
  });
});

describe('gym scenes (three.js)', () => {
  for (const L of layouts) {
    it(`${L.title}: builds with instanced equipment, collision and working spots`, () => {
      const interactions = new InteractionSystem(new EventBus());
      let exited = 0;
      const toasts: string[] = [];
      const scene = new GymScene(L, interactions, () => { exited++; }, (m) => toasts.push(m));
      try {
        scene.enter();
        // repeated equipment is instanced: far fewer meshes than equipment pieces
        expect(scene.stats.instances).toBeGreaterThan(L.equipment.length);
        expect(scene.stats.meshes).toBeLessThan(110);
        expect(scene.stats.solids).toBeGreaterThan(L.equipment.filter((e) => EQUIP_SIZE[e.kind].solid).length);
        // the collider blocks a treadmill / bench but not the spawn point
        const p = { x: L.spawn.x, z: L.spawn.z };
        expect(scene.collider.resolveCircle(p, PLAYER_RADIUS, 0)).toBe(false);
        const solid = L.equipment.find((e) => EQUIP_SIZE[e.kind].solid && EQUIP_SIZE[e.kind].h > 0.4)!;
        const q = { x: solid.x, z: solid.z };
        expect(scene.collider.resolveCircle(q, PLAYER_RADIUS, 0)).toBe(true);
        for (const s of L.spots) {
          const t = interactions.nearest(s.x, s.z);
          expect(t?.id, s.id).toBe(`gym:${L.id}:${s.id}`);
          expect(scene.handleInteract(t!)).toBe(true);
        }
        expect(exited).toBe(1);
        expect(toasts.length).toBe(L.spots.length - 1);
        for (const m of toasts) expect(m).not.toMatch(/—/);
      } finally {
        scene.dispose();
      }
      expect(interactions.nearest(L.spawn.x, L.spawn.z)).toBeNull();
    });
  }

  it('builds and disposes the BFit storefront', () => {
    const d = bfitStorefrontDoor(byId.get(BFIT_BUILDING_ID)!, ucla.buildings as Building[])!;
    const h = buildBfitStorefront(d, 12.5);
    expect(h.group.position.y).toBe(12.5);
    expect(h.group.children.length).toBeGreaterThan(5);
    h.dispose();
  });
});
