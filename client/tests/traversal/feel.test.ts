// Game-feel rules of the traversal simulation (one regression test per rule) and the integrated geometry the
// real game hands it: the scene's collision prisms on the lidar terrain, a landmark's walkable surface (Janss
// Steps) through groundAt(x, z, fromY), anchors from those solids.
import { describe, expect, it } from 'vitest';
import type { Poi, PoiFile, Zone } from '../../../shared/types.ts';
import { createJanssSteps } from '../../src/landmarks/janssSteps.ts';
import { pickAnchor } from '../../src/traversal/aim.ts';
import { FeelTracker, COMBO_GRACE, type FeelEvents } from '../../src/traversal/feel.ts';
import { lastPick, pickSwingAnchor, stepTraversalInto, traversalDebug } from '../../src/traversal/step.ts';
import { measureFoot, runRoute } from '../../src/traversal/sweep.ts';
import { TRAVERSAL as T, createInput, createState } from '../../src/traversal/types.ts';
import type { TraversalState, TraversalWorld } from '../../src/traversal/types.ts';
import { buildAnchorIndexFromSolids } from '../../src/traversal/world.ts';
import { CollisionGrid } from '../../src/world/collision.ts';
import { addTerrainBuildingSolids } from '../../src/world/solids.ts';
import { Terrain, type TerrainMeta } from '../../src/world/terrain.ts';
import { readWorld, readWorldText } from '../terrain/helpers.ts';
import { simpleWorld } from './helpers.ts';

const dt = 1 / 60;
const run = (s: TraversalState, w: TraversalWorld, seconds: number, set: (t: number, i: ReturnType<typeof createInput>) => void, each?: (t: number) => void): void => {
  const inp = createInput();
  for (let k = 0; k < Math.round(seconds / dt); k++) { set(k * dt, inp); stepTraversalInto(s, s, inp, w, dt); each?.(k * dt); }
};
const BOX = (x0: number, z0: number, x1: number, z1: number, top: number): { ring: [number, number][]; bottom: number; top: number } => ({ ring: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], bottom: -5, top });

describe('on-foot feel rules', () => {
  const roof = simpleWorld([], [BOX(-10, -10, 10, 10, 5)]);

  it('coyote time: a jump up to 120 ms after walking off a ledge still jumps, later it does not', () => {
    const jumpAfter = (delay: number): number => {
      const s = createState(0, 5, 8);
      let left = -1, rose = 0;
      run(s, roof, 2, (_t, i) => { i.camYaw = Math.PI; i.moveY = 1; i.run = true; i.jump = left >= 0 && s.time - left >= delay && s.time - left < delay + 0.2; }, () => {
        if (left < 0 && !s.grounded) left = s.time;
        if (left >= 0 && s.vy > rose) rose = s.vy;
      });
      return rose;
    };
    expect(jumpAfter(0.08)).toBeGreaterThan(4);   // within the window: a real jump
    expect(jumpAfter(0.25)).toBe(0);              // too late: just a fall
  });

  it('jump buffer: a press shortly before touching down jumps on landing', () => {
    const flat = simpleWorld();
    const jumps = (early: number): number => {
      const s = createState(0, 2.2, 0); s.grounded = false; s.vy = 0;
      const tLand = Math.sqrt((2 * 2.2) / T.GRAVITY);
      run(s, flat, 1.5, (t, i) => { i.jump = t >= tLand - early && t < tLand - early + 0.05; });
      return s.jumpSeq;
    };
    expect(jumps(0.09)).toBe(1);
    expect(jumps(0.3)).toBe(0);
  });

  it('variable jump height, response curves: tap < hold; short ramp-up, crisp walk stop, a little carry out of a sprint', () => {
    const m = measureFoot(simpleWorld([], [], 2000), 0, 0, 0);
    expect(m.jumpApexTap).toBeLessThan(0.6);
    expect(m.jumpApexHold).toBeGreaterThan(1.0);
    expect(m.timeToWalk).toBeLessThan(0.2);
    expect(m.timeToRun).toBeLessThan(0.3);
    expect(m.stopDistWalk).toBeLessThan(0.3);
    expect(m.stopDistRun).toBeGreaterThan(m.stopDistWalk * 2);
    expect(m.stopDistRun).toBeLessThan(1.3);
    expect(m.turnaroundRun).toBeLessThan(0.4);
  });

  it('climb rule + surfaces: a steep bank is refused and slid along, a ramp is followed, a deck overhead is walked under and landed on from above', () => {
    // bank: the ground jumps 3 m at x = 10; ramp at z > 50: 0.4 m per metre from x = 10
    const bank: TraversalWorld = { ...simpleWorld([], [], 300), groundAt: (x, z) => (z > 50 ? Math.max(0, (x - 10) * 0.4) : x > 10 ? 3 : 0) };
    const a = createState(5, 0, 0);
    run(a, bank, 3, (_t, i) => { i.camYaw = -Math.PI / 2 + 0.5; i.moveY = 1; i.run = true; }); // heading east and a little north
    expect(a.x).toBeLessThan(10.01);
    expect(a.y).toBe(0);
    expect(a.z).toBeLessThan(-5);                // ... but it slid north along the foot of the bank
    const b = createState(5, 0, 60);
    run(b, bank, 3, (_t, i) => { i.camYaw = -Math.PI / 2; i.moveY = 1; i.run = true; });
    expect(b.x).toBeGreaterThan(25);
    expect(b.y).toBeCloseTo((b.x - 10) * 0.4, 1);
    expect(b.grounded).toBe(true);
    // deck 6 m up over x in [20, 30], reported only within step-up reach of the feet (as ZoneWorld.groundAt does)
    const deck: TraversalWorld = { ...simpleWorld([], [], 300), groundAt: (x, _z, fromY) => (x > 20 && x < 30 && fromY !== undefined && fromY >= 5.4 ? 6 : 0) };
    const under = createState(15, 0, 0);
    run(under, deck, 2, (_t, i) => { i.camYaw = -Math.PI / 2; i.moveY = 1; });
    expect(under.x).toBeGreaterThan(22);
    expect(under.y).toBe(0);
    const above = createState(25, 9, 0); above.grounded = false;
    run(above, deck, 1.5, () => { /* fall */ });
    expect(above.y).toBe(6);
    expect(above.grounded).toBe(true);
  });
});

describe('anchor choice and the zip', () => {
  // a 30 m wide, 20 m tall block north of the player; anchors: one on its south roof edge (facade facing the
  // player) and one free point up and to the side of the path
  const block = BOX(-15, -60, 15, -30, 20);
  const world = (free: boolean): TraversalWorld => simpleWorld(free ? [[0, 20, -29.6], [36, 20, -24]] : [[0, 20, -29.6]], [block]);
  const approaching = (): { s: TraversalState; i: ReturnType<typeof createInput> } => {
    const s = createState(4, 0, -4); s.vz = -10;
    const i = createInput(); i.moveY = 1; i.run = true;
    return { s, i };
  };

  it('arc scoring: the facade-facing roof edge loses to an anchor with a clear arc along the travel direction', () => {
    const { s, i } = approaching(), w = world(true);
    expect(pickAnchor(s, i, w)).toBe(0);          // the plain aim-assist likes the anchor straight ahead ...
    expect(pickSwingAnchor(s, i, w)).toBe(1);      // ... the predicted swing does not: it ends in the wall
    expect(lastPick.blocked).toBe(false);
  });

  it('zip: with only the facade anchor in reach the line reels the player over the roof edge — no wall impact, no haul-up', () => {
    const { s, i } = approaching(), w = world(false);
    const before = { ...traversalDebug };
    let zipped = false, climbed = false, onRoof = false;
    const inp = createInput();
    for (let k = 0; k < 60 * 6 && !onRoof; k++) {
      Object.assign(inp, i, { grapple: k < 6 });   // a tap is enough
      stepTraversalInto(s, s, inp, w, dt);
      zipped ||= s.zip; climbed ||= s.wall === 2;
      onRoof = s.grounded && s.y === 20;
    }
    expect(zipped).toBe(true);
    expect(onRoof).toBe(true);
    expect(climbed).toBe(false);
    expect(s.impactSeq).toBe(0);
    expect(traversalDebug.reverts).toBe(before.reverts);
    // the pre-feel-pass behaviour, for contrast: same press, a wall hit and a haul-up
    traversalDebug.legacyAim = true;
    const o = approaching();
    let oldClimb = false;
    for (let k = 0; k < 60 * 4; k++) { Object.assign(inp, o.i, { grapple: true }); stepTraversalInto(o.s, o.s, inp, w, dt); oldClimb ||= o.s.wall === 2; }
    traversalDebug.legacyAim = false;
    expect(o.s.impactSeq).toBeGreaterThan(0);
    expect(oldClimb).toBe(true);
  });

  it('early press: a swing button held before anything is in reach attaches as soon as an anchor comes into range', () => {
    const w = simpleWorld([[0, 22, -70]]);
    const s = createState(0, 0, 0);
    run(s, w, 5, (_t, i) => { i.moveY = 1; i.run = true; i.grapple = true; });
    expect(s.attachSeq).toBe(1);
  });
});

describe('feel tracker: events and the swing combo', () => {
  it('counts chained swings, forgives a short touch-down, ends the chain on the ground and reports steps / landings', () => {
    const f = new FeelTracker(), s = createState(0, 0, 0);
    const got: Array<[keyof FeelEvents, unknown]> = [];
    const emit = <K extends keyof FeelEvents>(t: K, p: FeelEvents[K]): void => { got.push([t, p]); };
    const tick = (n: number): void => { for (let k = 0; k < n; k++) f.update(s, dt, emit); };
    const count = (t: keyof FeelEvents): number => got.filter((g) => g[0] === t).length;
    // running: footfalls at the avatar's cadence
    s.vx = T.RUN_SPEED; tick(60);
    expect(count('player:step')).toBeGreaterThanOrEqual(4);
    expect(count('player:step')).toBeLessThanOrEqual(6);
    // three swings in the air
    s.grounded = false;
    for (let k = 0; k < 3; k++) { s.attached = true; s.attachSeq++; tick(20); s.attached = false; s.releaseSeq++; s.lastBoost = k === 2 ? 1.1 : 1; tick(10); }
    expect(f.combo).toBe(3);
    expect(got.filter((g) => g[0] === 'traversal:combo').map((g) => (g[1] as { count: number }).count)).toEqual([2, 3]);
    expect((got.filter((g) => g[0] === 'traversal:release').pop()![1] as { boost: boolean }).boost).toBe(true);
    // a skim shorter than the grace keeps the chain, a real landing ends it (count 0, best kept)
    s.grounded = true; s.landSeq++; s.landImpact = 9; tick(Math.floor((COMBO_GRACE - 0.1) / dt));
    expect(f.combo).toBe(3);
    expect((got.find((g) => g[0] === 'player:land')![1] as { speed: number }).speed).toBe(9);
    tick(30);
    expect(f.combo).toBe(0);
    expect(got.filter((g) => g[0] === 'traversal:combo').pop()![1]).toEqual({ count: 0, best: 3 });
  });
});

describe('integrated geometry: the scene\'s collision prisms on the lidar terrain', () => {
  const zone = JSON.parse(readWorldText('ucla.json')) as Zone;
  const meta = JSON.parse(readWorldText('ucla.terrain.json')) as TerrainMeta;
  const bytes = readWorld(meta.file);
  const raw = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const heights = new Float32Array(raw.length);
  for (let k = 0; k < raw.length; k++) heights[k] = raw[k] * meta.scale;
  const terrain = new Terrain(meta, heights);
  // exactly what world/exteriorScene.ts puts into its CollisionGrid, plus a landmark's surface (Janss Steps)
  const grid = new CollisionGrid(16);
  addTerrainBuildingSolids(grid, zone, terrain);
  const pois = (JSON.parse(readWorldText('pois.json')) as PoiFile).pois.filter((p: Poi) => p.zone === 'ucla');
  const janss = createJanssSteps({ quality: 'phone', buildings: [], pois, groundAt: (x, z) => terrain.heightAt(x, z) }, { shoulders: false });
  const ground = (x: number, z: number): number => { const t = terrain.heightAt(x, z), s = janss.surfaceAt?.(x, z); return s !== undefined && Number.isFinite(s) && s > t ? s : t; };
  const world = buildAnchorIndexFromSolids(zone.bounds, grid.polys.map((p) => ({ ring: p.rings[0], holes: p.rings.slice(1), bottom: p.bottom, top: p.top, ref: p.ref })), { groundAt: ground });

  it('prisms are the collider\'s (seated on the terrain), anchors sit on their roofs and outside every solid', () => {
    expect(world.prisms.length).toBe(grid.polys.length);
    expect(world.anchors.length).toBeGreaterThan(5000);
    let buried = 0;
    for (const a of world.anchors) if (world.insideSolid(a.x, a.y - 0.5, a.z, a.prism)) buried++;
    expect(buried).toBe(0);
    const royce = zone.buildings.findIndex((b) => b.name === 'Royce Hall');
    const prism = world.prisms.find((p) => p.ref === royce)!;
    expect(prism.top).toBeCloseTo(terrain.baseOf(zone.buildings[royce].id, zone.buildings[royce].centroid) + zone.buildings[royce].height, 3);
  });

  it('Janss Steps: sprinting down and walking up the flight never stalls or leaves the surface', () => {
    const p = janss.profile, top = p.toZone(1, 0), bottom = p.toZone(p.length - 1, 0);
    const walk = (from: [number, number], to: [number, number], sprint: boolean): { stalls: number; maxAir: number; arrived: boolean } => {
      const s = createState(from[0], ground(from[0], from[1]), from[1]);
      const yaw = Math.atan2(-(to[0] - from[0]), -(to[1] - from[1]));
      let stalls = 0, air = 0, maxAir = 0, t = 0;
      const inp = createInput(); inp.camYaw = yaw; inp.moveY = 1; inp.run = sprint;
      while (t < 60 && Math.hypot(to[0] - s.x, to[1] - s.z) > 3) {
        stepTraversalInto(s, s, inp, world, dt); t += dt;
        if (t > 0.5 && s.grounded && Math.hypot(s.vx, s.vz) < 1) stalls++;
        air = s.grounded ? 0 : air + dt; if (air > maxAir) maxAir = air;
      }
      return { stalls, maxAir, arrived: t < 60 };
    };
    const down = walk(top, bottom, true), up = walk(bottom, top, false);
    expect(down.arrived && up.arrived).toBe(true);
    expect(down.stalls + up.stalls).toBe(0);
    expect(up.maxAir).toBe(0);
    expect(down.maxAir).toBeLessThan(0.5); // a sprint may skip a riser or two, never a long fall
    janss.dispose();
  });

  it('a cross-campus bot run on this world arrives without NaN resets or guard reverts', () => {
    const before = { ...traversalDebug };
    const r = runRoute(world, { id: 'janss', name: '', from: [140, -135], to: [-129, -9] });
    expect(r.arrived).toBe(true);
    expect(r.nanResets).toBe(0);
    expect(traversalDebug.nanResets).toBe(before.nanResets);
    expect(r.progressSpeed).toBeGreaterThan(6);
  });
});
