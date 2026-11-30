import { describe, expect, it } from 'vitest';
import { prismContaining, supportAt } from '../../src/traversal/geom.ts';
import { stepTraversal, stepTraversalInto, traversalDebug } from '../../src/traversal/step.ts';
import { TRAVERSAL as T, createInput, createState } from '../../src/traversal/types.ts';
import type { TraversalState } from '../../src/traversal/types.ts';
import { loadRealWorld, rng } from './helpers.ts';

const { zone, world } = loadRealWorld();
const b = zone.bounds;

function check(s: TraversalState, label: string): void {
  const ok = Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z) && Number.isFinite(s.vx) && Number.isFinite(s.vy) &&
    Number.isFinite(s.vz) && Number.isFinite(s.yaw) && Number.isFinite(s.ropeLen) && Number.isFinite(s.stamina);
  if (!ok) throw new Error(`${label}: non-finite state ${JSON.stringify(s)}`);
  if (s.x < b.minX || s.x > b.maxX || s.z < b.minZ || s.z > b.maxZ) throw new Error(`${label}: out of bounds ${s.x}, ${s.z}`);
  const g = world.groundAt(s.x, s.z);
  if (s.y < g - 1e-6) throw new Error(`${label}: below terrain y=${s.y} ground=${g}`);
  const sp = Math.hypot(s.vx, s.vy, s.vz);
  if (sp > T.MAX_SPEED + 1e-6) throw new Error(`${label}: speed ${sp}`);
  const pi = prismContaining(world, s.x, s.y, s.z, T.HEIGHT, 0.01);
  if (pi >= 0) throw new Error(`${label}: inside building ${zone.buildings[world.prisms[pi].ref]?.id} at ${s.x.toFixed(2)}, ${s.y.toFixed(2)}, ${s.z.toFixed(2)} (top ${world.prisms[pi].top})`);
  if (s.attached && s.ropeLen > T.MAX_LEN + 2.5) throw new Error(`${label}: rope ${s.ropeLen}`);
}

/** Random button-mashing agent: every field of the input changes at random moments. */
function fuzz(seed: number, steps: number, dts: number[], nearBuildings: boolean): TraversalState {
  const r = rng(seed);
  let x: number, z: number;
  if (nearBuildings) {
    const bl = zone.buildings[Math.floor(r() * zone.buildings.length)];
    x = bl.centroid[0] + (r() - 0.5) * 60; z = bl.centroid[1] + (r() - 0.5) * 60;
  } else { x = b.minX + r() * (b.maxX - b.minX); z = b.minZ + r() * (b.maxZ - b.minZ); }
  x = Math.min(b.maxX - 1, Math.max(b.minX + 1, x)); z = Math.min(b.maxZ - 1, Math.max(b.minZ + 1, z));
  const s = createState(x, supportAt(world, x, z, 1e9), z, r() * 6 - 3);
  check(s, `seed ${seed} spawn`);
  const inp = createInput();
  for (let i = 0; i < steps; i++) {
    if (r() < 0.04) { inp.moveX = r() < 0.2 ? 0 : r() * 2 - 1; inp.moveY = r() < 0.15 ? 0 : r() < 0.8 ? 1 : -1; }
    if (r() < 0.03) inp.camYaw = r() * 20 - 10;
    if (r() < 0.02) inp.camPitch = r() * 1.6 - 0.25;
    if (r() < 0.05) inp.run = r() < 0.8;
    if (r() < 0.06) inp.jump = !inp.jump;
    if (r() < 0.05) inp.grapple = inp.grapple ? r() < 0.7 : r() < 0.8;
    if (r() < 0.02) inp.reel = r() < 0.5 ? 0 : r() * 2 - 1;
    if (r() < 0.01) { const a = r() * 6.28, e = r() * 1.5; inp.aimX = Math.cos(a) * Math.cos(e); inp.aimY = Math.sin(e); inp.aimZ = Math.sin(a) * Math.cos(e); }
    const dt = dts[Math.floor(r() * dts.length)];
    stepTraversalInto(s, s, inp, world, dt);
    check(s, `seed ${seed} step ${i} dt ${dt}`);
  }
  return s;
}

describe('robustness over the real campus', () => {
  it('no penetration, no NaN, in bounds, above terrain, under the speed cap: 24 agents x 1500 random steps', () => {
    traversalDebug.nanResets = 0;
    let attached = 0, airborne = 0;
    for (let seed = 1; seed <= 24; seed++) {
      const s = fuzz(seed, 1500, [1 / 30, 1 / 60, 1 / 120], seed % 4 !== 0);
      attached += s.attachSeq; airborne += s.landSeq;
    }
    // the fuzz really exercised the system
    expect(attached).toBeGreaterThan(100);
    expect(airborne).toBeGreaterThan(100);
    expect(traversalDebug.nanResets).toBe(0);
  }, 60000);

  it('dt extremes (0, tiny, huge, negative, NaN, Infinity) and garbage input never break the state', () => {
    const weird = [0, 1e-9, 1e-5, 1 / 240, 1 / 15, 0.25, 1, 50, -1, NaN, Infinity];
    for (let seed = 100; seed < 108; seed++) fuzz(seed, 600, weird, true);
    const s = createState(0, world.groundAt(0, 0), 0);
    const inp = createInput();
    const bad = [NaN, Infinity, -Infinity, 1e30, -1e30];
    for (let i = 0; i < 400; i++) {
      inp.moveX = bad[i % 5]; inp.moveY = bad[(i + 1) % 5]; inp.camYaw = bad[(i + 2) % 5]; inp.camPitch = bad[(i + 3) % 5];
      inp.reel = bad[(i + 4) % 5]; inp.aimX = bad[i % 5]; inp.aimY = bad[(i + 2) % 5]; inp.aimZ = bad[(i + 1) % 5];
      inp.grapple = i % 7 < 4; inp.jump = i % 5 < 2; inp.run = true;
      stepTraversalInto(s, s, inp, world, 1 / 60);
      check(s, `garbage ${i}`);
    }
    expect(traversalDebug.nanResets).toBe(0);
    // dt = 0 and dt = NaN leave position and velocity untouched
    const t = createState(10, world.groundAt(10, 10) + 30, 10); t.grounded = false; t.vx = 5;
    for (const dt of [0, NaN, -1]) {
      const r = stepTraversal(t, createInput(), world, dt);
      expect([r.x, r.y, r.z, r.vx, r.vy, r.vz, r.time]).toEqual([t.x, t.y, t.z, t.vx, t.vy, t.vz, t.time]);
    }
  }, 60000);

  it('never leaves the zone: running and swinging hard at every edge', () => {
    const edges: Array<[number, number, number]> = [[b.minX + 20, 0, Math.PI / 2], [b.maxX - 20, 0, -Math.PI / 2], [0, b.minZ + 20, 0], [0, b.maxZ - 20, Math.PI]];
    for (const [x, z, yaw] of edges) {
      const s = createState(x, supportAt(world, x, z, 1e9), z);
      const inp = createInput(); inp.camYaw = yaw; inp.moveY = 1; inp.run = true;
      for (let i = 0; i < 600; i++) { inp.grapple = i % 90 < 60; inp.jump = i % 40 === 0; stepTraversalInto(s, s, inp, world, 1 / 60); check(s, `edge ${x},${z} step ${i}`); }
      // flying at the edge at top speed
      s.grounded = false; s.y += 30; s.vx = -Math.sin(yaw) * 38; s.vz = -Math.cos(yaw) * 38; s.launched = true;
      for (let i = 0; i < 300; i++) { stepTraversalInto(s, s, inp, world, 1 / 30); check(s, `edge-fly ${x},${z} step ${i}`); }
      const d = Math.min(s.x - b.minX, b.maxX - s.x, s.z - b.minZ, b.maxZ - s.z);
      expect(d).toBeGreaterThanOrEqual(0.5 - 1e-9);
      expect(d).toBeLessThan(12); // held at the soft boundary, not thrown back across the map
    }
  });

  it('fast projectiles do not tunnel through buildings (38 m/s into walls at dt 1/30)', () => {
    const r = rng(5);
    let hits = 0;
    for (let k = 0; k < 60; k++) {
      const bl = zone.buildings[Math.floor(r() * zone.buildings.length)];
      const pi = world.prisms.findIndex((p) => zone.buildings[p.ref] === bl);
      const p = world.prisms[pi];
      if (p.top - world.groundAt(bl.centroid[0], bl.centroid[1]) < 6) continue;
      const a = r() * Math.PI * 2, dist = 40;
      const x = bl.centroid[0] + Math.cos(a) * dist, z = bl.centroid[1] + Math.sin(a) * dist;
      if (x < b.minX + 2 || x > b.maxX - 2 || z < b.minZ + 2 || z > b.maxZ - 2) continue;
      const y = Math.max(supportAt(world, x, z, 1e9), world.groundAt(bl.centroid[0], bl.centroid[1])) + 2.5;
      if (prismContaining(world, x, y, z, T.HEIGHT, 0) >= 0) continue;
      const s = createState(x, y, z);
      s.grounded = false; s.launched = true; s.vx = -Math.cos(a) * 38; s.vz = -Math.sin(a) * 38; s.vy = 4;
      const inp = createInput();
      for (let i = 0; i < 45; i++) { stepTraversalInto(s, s, inp, world, 1 / 30); check(s, `shot ${k} step ${i}`); }
      hits++;
    }
    expect(hits).toBeGreaterThan(25);
  });

  it('is deterministic and does not mutate its input', () => {
    const a = fuzz(4242, 1200, [1 / 60, 1 / 30], true);
    const c = fuzz(4242, 1200, [1 / 60, 1 / 30], true);
    expect(JSON.stringify(a)).toBe(JSON.stringify(c));
    const s = createState(20, world.groundAt(20, 20) + 10, 20); s.grounded = false; s.vx = 3;
    const frozen = JSON.stringify(s);
    const inp = createInput(); inp.grapple = true; inp.moveY = 1;
    const inputFrozen = JSON.stringify(inp);
    const r1 = stepTraversal(s, inp, world, 1 / 60), r2 = stepTraversal(s, inp, world, 1 / 60);
    expect(JSON.stringify(s)).toBe(frozen);
    expect(JSON.stringify(inp)).toBe(inputFrozen);
    expect(r1).not.toBe(s);
    expect(JSON.stringify(r1)).toBe(JSON.stringify(r2));
    // the allocation-free variant gives the same answer
    const into = stepTraversalInto({ ...s }, s, inp, world, 1 / 60);
    expect(JSON.stringify(into)).toBe(JSON.stringify(r1));
  });
});
