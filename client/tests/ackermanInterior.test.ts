import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { XZ } from '../../shared/types.ts';
import { buildingImportance, importanceContext } from '../../shared/importance.ts';
import { EventBus } from '../src/core/events.ts';
import { InteractionSystem } from '../src/player/interaction.ts';
import { PLAYER_RADIUS } from '../src/player/playerConst.ts';
import {
  ACKERMAN_BUILDING_ID, ACK_D, ACK_ENTRY_FLOOR, ACK_EXITS, ACK_FLOORS, ACK_SHOPS, ACK_STAIRS, ACK_W, AckermanInteriorScene,
  ESPORTS_LOUNGE, buildFloor, exitsOn, furnitureFor, nextFlight, rectsOverlap, shopSpot, shopsOn, signsFor, solidsFor, spotsFor,
  stairSpotsOn, streetEntrances, type Rect,
} from '../src/landmarks/ackermanInterior.ts';
import manifest from '../src/world/landmarks/ackerman_union.json';

const ids = (f: number): string[] => shopsOn(f).map((s) => s.id);

/** Grid flood fill over the floor with the player's radius: which spots can be walked to from (x, z). */
function walkable(f: number): (x: number, z: number) => boolean {
  const solids = solidsFor(f), r = PLAYER_RADIUS;
  return (x, z) => x > r && z > r && x < ACK_W - r && z < ACK_D - r && !solids.some(([x0, z0, x1, z1]) => x > x0 - r && x < x1 + r && z > z0 - r && z < z1 + r);
}
function reach(f: number, from: { x: number; z: number }): (x: number, z: number) => boolean {
  const step = 0.25, nx = Math.ceil(ACK_W / step), nz = Math.ceil(ACK_D / step), ok = walkable(f);
  const seen = new Uint8Array(nx * nz), q: number[] = [];
  const cell = (x: number, z: number): number => Math.floor(z / step) * nx + Math.floor(x / step);
  const start = cell(from.x, from.z);
  seen[start] = 1; q.push(start);
  while (q.length) {
    const c = q.pop()!, cx = c % nx, cz = Math.floor(c / nx);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const ax = cx + dx, az = cz + dz;
      if (ax < 0 || az < 0 || ax >= nx || az >= nz) continue;
      const k = az * nx + ax;
      if (seen[k] || !ok((ax + 0.5) * step, (az + 0.5) * step)) continue;
      seen[k] = 1; q.push(k);
    }
  }
  return (x, z) => !!seen[cell(x, z)];
}

describe('Ackerman Union walk-in interior: layout data', () => {
  it('has three floors (B-Level, A-Level, 1st Floor) and the real shops on each', () => {
    expect(ACK_FLOORS.map((f) => f.label)).toEqual(['B-Level', 'A-Level', '1st Floor']);
    expect(ids(0)).toEqual(expect.arrayContaining(['bearwear', 'tech', 'supplies', 'checkout']));
    expect(ids(1)).toEqual(expect.arrayContaining(['bookzone', 'textbooks', 'esports', 'post-office', 'bruin-buzz', 'taco-bell', 'carls-jr', 'kikka']));
    expect(ids(2)).toEqual(expect.arrayContaining(['panda', 'epicuria', 'veggie-grill', 'jamba']));
    for (const f of ACK_FLOORS) expect(shopsOn(f.floor).length, f.label).toBeGreaterThan(0);
    expect(new Set(ACK_SHOPS.map((s) => s.id)).size).toBe(ACK_SHOPS.length);
  });

  it('BookZone and Textbooks sit side by side; the esports lounge is next to the post office', () => {
    const bz = ACK_SHOPS.find((s) => s.id === 'bookzone')!.rect, tb = ACK_SHOPS.find((s) => s.id === 'textbooks')!.rect;
    expect(bz[2]).toBe(tb[0]);
    const es = ACK_SHOPS.find((s) => s.id === 'esports')!.rect, po = ACK_SHOPS.find((s) => s.id === 'post-office')!.rect;
    expect(po[0] - es[2]).toBeLessThan(5);
  });

  it('shop rects lie inside the floor and never overlap each other or the stair core', () => {
    for (const f of ACK_FLOORS) {
      const shops = shopsOn(f.floor);
      for (const s of shops) {
        const [x0, z0, x1, z1] = s.rect;
        expect(x0 < x1 && z0 < z1, s.id).toBe(true);
        expect(x0 >= 0 && z0 >= 0 && x1 <= ACK_W && z1 <= ACK_D, s.id).toBe(true);
        for (const st of ACK_STAIRS) expect(rectsOverlap(s.rect, st.rect), `${s.id} / stairs`).toBe(false);
      }
      for (let i = 0; i < shops.length; i++) for (let j = i + 1; j < shops.length; j++) {
        expect(rectsOverlap(shops[i]!.rect, shops[j]!.rect), `${shops[i]!.id} / ${shops[j]!.id}`).toBe(false);
      }
    }
    expect(rectsOverlap([0, 0, 2, 2] as Rect, [1, 1, 3, 3] as Rect)).toBe(true);
    expect(rectsOverlap([0, 0, 2, 2] as Rect, [2, 0, 4, 2] as Rect)).toBe(false);
  });

  it('stairs connect consecutive floors both ways; every floor can reach the ground', () => {
    for (const s of ACK_STAIRS) expect(s.to - s.from).toBe(1);
    expect(stairSpotsOn(0).map((s) => s.dir)).toEqual(['up']);
    expect(stairSpotsOn(1).map((s) => s.dir).sort()).toEqual(['down', 'up']);
    expect(stairSpotsOn(2).map((s) => s.dir)).toEqual(['down']);
    for (const a of ACK_FLOORS) for (const b of ACK_FLOORS) {
      let f: number = a.floor, hops = 0;
      while (f !== b.floor && hops < 5) { const n = nextFlight(f, b.floor); expect(n, `${a.floor} -> ${b.floor}`).not.toBeNull(); f = n!.to; hops++; }
      expect(f).toBe(b.floor);
    }
  });

  it('has street exits (Bruin Plaza on the entry floor, Westwood Plaza) and the upper floors door', () => {
    const street = ACK_EXITS.filter((e) => e.kind === 'street');
    expect(street.map((e) => e.id).sort()).toEqual(['bruin-plaza', 'westwood-plaza']);
    expect(exitsOn(ACK_ENTRY_FLOOR).some((e) => e.id === 'bruin-plaza')).toBe(true);
    expect(ACK_EXITS.some((e) => e.kind === 'upper')).toBe(true);
  });

  it('every E spot on every floor is walkable and reachable from where the player arrives', () => {
    for (const f of ACK_FLOORS) {
      const arrive = stairSpotsOn(f.floor).length ? ACK_STAIRS[0]!.arrive : exitsOn(f.floor)[0]!.spawn;
      const ok = walkable(f.floor), reached = reach(f.floor, arrive);
      for (const e of exitsOn(f.floor)) expect(reached(e.spawn.x, e.spawn.z), `${f.label} spawn ${e.id}`).toBe(true);
      for (const s of spotsFor(f.floor)) {
        expect(ok(s.x, s.z), `${f.label} ${s.id} walkable`).toBe(true);
        expect(reached(s.x, s.z), `${f.label} ${s.id} reachable`).toBe(true);
      }
    }
  });

  it('the esports lounge has the published 30 PCs and three console stations', () => {
    const all = furnitureFor(1);
    expect(all.filter((b) => b.tag === 'pc').length).toBe(ESPORTS_LOUNGE.pcs);
    expect(all.filter((b) => b.tag === 'console').length).toBe(3);
    // furniture stays inside the floor
    for (const f of ACK_FLOORS) for (const b of furnitureFor(f.floor)) {
      expect(b.x - b.w / 2 >= -0.01 && b.x + b.w / 2 <= ACK_W + 0.01 && b.z - b.d / 2 >= -0.01 && b.z + b.d / 2 <= ACK_D + 0.01, `${f.label} ${b.tag ?? ''}`).toBe(true);
    }
    // counters and shelves collide
    expect(furnitureFor(2).filter((b) => b.tag === 'counter').every((b) => b.solid)).toBe(true);
  });

  it('every shop has a sign, every floor a floor label and every shop an E spot in front of it', () => {
    for (const f of ACK_FLOORS) {
      const texts = signsFor(f.floor).map((s) => s.text);
      expect(texts).toContain(f.sign);
      for (const s of shopsOn(f.floor)) {
        expect(texts, s.id).toContain(s.name);
        const [x, z] = shopSpot(s);
        expect(spotsFor(f.floor).some((p) => p.id === `shop:${s.id}` && p.x === x && p.z === z)).toBe(true);
      }
    }
  });

  it('player-facing text has no em dashes', () => {
    const text = [
      ...ACK_SHOPS.flatMap((s) => [s.name, s.sub, s.prompt, s.toast]), ...ACK_EXITS.map((e) => e.prompt),
      ...ACK_FLOORS.flatMap((f) => [0, 1, 2].includes(f.floor) ? signsFor(f.floor).flatMap((s) => [s.text, s.sub]) : []),
    ].join(' ');
    expect(text.includes('—')).toBe(false);
  });
});

describe('Ackerman Union walk-in interior: map data and enterable rule', () => {
  const zone = JSON.parse(readFileSync(fileURLToPath(new URL('../public/world/ucla.json', import.meta.url)), 'utf8')) as { buildings: Array<{ id: string; entrances: XZ[]; footprint: XZ[]; name?: string; kind?: string }> };
  const ack = zone.buildings.find((b) => b.id === ACKERMAN_BUILDING_ID)!;

  it('is enterable (a feature interior) with a usable door', () => {
    expect(ack).toBeTruthy();
    expect(buildingImportance(ack, importanceContext({})).enterable).toBe(true);
  });

  it('picks the Bruin Plaza door by the UCLA Store stair plaza and the Westwood Plaza door on the east side', () => {
    const d = streetEntrances(ack.entrances, manifest.ramps);
    expect(d.bruinPlaza).not.toBe(d.westwoodPlaza);
    const bp = ack.entrances[d.bruinPlaza]!, ww = ack.entrances[d.westwoodPlaza]!;
    const xs = ack.footprint.map((p) => p[0]), zs = ack.footprint.map((p) => p[1]);
    const midX = (Math.min(...xs) + Math.max(...xs)) / 2, midZ = (Math.min(...zs) + Math.max(...zs)) / 2;
    expect(bp[1]).toBeLessThan(midZ); // north half, towards Bruin Plaza
    expect(ww[0]).toBeGreaterThan(midX); // east side, Westwood Plaza
  });
});

describe('Ackerman Union walk-in interior: scene', () => {
  it('builds each floor in three draw calls and collides with counters and shelves', () => {
    for (const f of ACK_FLOORS) {
      const b = buildFloor(f.floor);
      expect(b.group.children.length).toBe(3);
      expect(b.collider.polys.length).toBe(solidsFor(f.floor).length);
      const counter = furnitureFor(f.floor).find((x) => x.solid && (x.tag === 'counter' || x.tag === 'shelf'))!;
      const p = { x: counter.x, z: counter.z };
      expect(b.collider.resolveCircle(p, PLAYER_RADIUS, 0)).toBe(true);
    }
  });

  it('registers the floor spots, switches floors and resolves actions', () => {
    const interactions = new InteractionSystem(new EventBus());
    const sc = new AckermanInteriorScene(interactions, 1);
    sc.enter();
    const es = spotsFor(1).find((s) => s.id === 'shop:esports')!;
    const near = interactions.nearest(es.x, es.z)!;
    expect(sc.actionOf(near)).toMatchObject({ type: 'shop', shop: { id: 'esports' } });
    const up = stairSpotsOn(1).find((s) => s.dir === 'up')!;
    expect(sc.actionOf(interactions.nearest(up.spot[0], up.spot[1])!)).toMatchObject({ type: 'stairs', to: 2 });
    expect(sc.setFloor(2)).toBe(true);
    const panda = spotsFor(2).find((s) => s.id === 'shop:panda')!;
    expect(sc.actionOf(interactions.nearest(panda.x, panda.z)!)).toMatchObject({ type: 'shop', shop: { id: 'panda' } });
    expect(sc.setFloor(7)).toBe(false);
    expect(sc.stats().drawCalls).toBe(3);
    sc.exit();
    expect(interactions.nearest(panda.x, panda.z)).toBeNull();
    sc.dispose();
  });
});
