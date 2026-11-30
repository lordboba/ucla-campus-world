// Edge cases added by the adversarial review: states handed in from outside, degenerate data, exploit checks,
// the line renderer's buffers (three.js geometry works without WebGL) and the driver at odd frame times.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Zone } from '../../../shared/types.ts';
import { pickAnchor } from '../../src/traversal/aim.ts';
import { createSwingBot, runBot } from '../../src/traversal/bot.ts';
import { TraversalDriver } from '../../src/traversal/driver.ts';
import { prismContaining } from '../../src/traversal/geom.ts';
import { GrappleLineRenderer } from '../../src/traversal/lineRenderer.ts';
import { attachTo, stepTraversal, stepTraversalInto, traversalDebug } from '../../src/traversal/step.ts';
import { TRAVERSAL as T, createInput, createState } from '../../src/traversal/types.ts';
import type { TraversalState } from '../../src/traversal/types.ts';
import { buildAnchorIndex } from '../../src/traversal/world.ts';
import { loadRealWorld, simpleWorld } from './helpers.ts';

const speed = (s: TraversalState): number => Math.hypot(s.vx, s.vy, s.vz);
const finite = (s: TraversalState): boolean => [s.x, s.y, s.z, s.vx, s.vy, s.vz, s.yaw, s.ropeLen, s.stamina, s.time].every(Number.isFinite);

describe('states handed in from outside', () => {
  const { zone, world } = loadRealWorld();

  it('a spawn / teleport inside a building is moved out instead of being pinned there for ever', () => {
    let tried = 0, moved = 0;
    for (let k = 0; k < zone.buildings.length && tried < 60; k += 11) {
      const b = zone.buildings[k];
      const x = b.centroid[0], z = b.centroid[1], y = world.groundAt(x, z);
      if (prismContaining(world, x, y, z, T.HEIGHT, 0.01) < 0) continue;
      tried++;
      const s = createState(x, y, z);
      const inp = createInput(); inp.moveY = 1; inp.run = true;
      stepTraversalInto(s, s, inp, world, 1 / 60);
      expect(prismContaining(world, s.x, s.y, s.z, T.HEIGHT, 0.01)).toBe(-1);
      expect(finite(s)).toBe(true);
      // ...and can move on from there
      const x0 = s.x, z0 = s.z;
      for (let i = 0; i < 120; i++) {
        stepTraversalInto(s, s, inp, world, 1 / 60);
        expect(prismContaining(world, s.x, s.y, s.z, T.HEIGHT, 0.01)).toBe(-1);
      }
      if (Math.hypot(s.x - x0, s.z - z0) > 3) moved++;
    }
    expect(tried).toBeGreaterThan(30);
    expect(moved).toBeGreaterThan(tried * 0.8); // a few end up facing a taller neighbour's wall
  });

  it('just inside a wall it is pushed out sideways; deep inside it is put on the roof; a line is dropped', () => {
    const box = { ring: [[-10, -10], [10, -10], [10, 10], [-10, 10]] as [number, number][], bottom: -5, top: 12 };
    const w = simpleWorld([[0, 30, -30]], [box]);
    const shallow = stepTraversal(createState(9.2, 0, 0), createInput(), w, 1 / 60);
    expect(shallow.x).toBeGreaterThan(10 + T.RADIUS - 0.01);
    expect(shallow.y).toBeLessThan(1);
    const deepStart = createState(0, 0, 0);
    deepStart.attached = true; deepStart.anchorId = 0; deepStart.ax = 0; deepStart.ay = 30; deepStart.az = -30; deepStart.ropeLen = 40;
    const deep = stepTraversal(deepStart, createInput(), w, 1 / 60);
    expect(deep.y).toBe(12);
    expect(deep.grounded).toBe(true);
    expect(deep.attached).toBe(false);
    expect(deep.releaseSeq).toBe(1);
    // an ordinary step never needs it
    const before = traversalDebug.unsticks;
    const s = createState(30, 0, 0);
    const inp = createInput(); inp.moveX = -1; inp.camYaw = 0; inp.run = true;
    for (let i = 0; i < 300; i++) { inp.jump = i % 20 < 2; stepTraversalInto(s, s, inp, w, 1 / 60); }
    expect(traversalDebug.unsticks).toBe(before);
    expect(s.x).toBeGreaterThan(10); // stopped by the wall
  });

  it('a non-finite state recovers to finite numbers and stays usable', () => {
    const w = simpleWorld([[0, 30, -20]]);
    const s = createState(NaN, Infinity, -Infinity);
    s.vx = NaN; s.vy = -Infinity; s.yaw = NaN; s.ropeLen = NaN;
    const inp = createInput(); inp.moveY = 1; inp.grapple = true;
    for (let i = 0; i < 30; i++) { stepTraversalInto(s, s, inp, w, 1 / 60); expect(finite(s)).toBe(true); }
  });

  it('attachTo ignores unknown or broken anchor ids', () => {
    const w = simpleWorld([[0, 30, -20], [NaN, 30, 0]]);
    const s = createState();
    for (const id of [-1, 2, 99, NaN, 1]) attachTo(s, w, id);
    expect(s.attached).toBe(false);
    expect(s.attachSeq).toBe(0);
    attachTo(s, w, 0);
    expect(s.attached).toBe(true);
  });
});

describe('buttons', () => {
  it('a press that arrives on a dt = 0 call is not swallowed', () => {
    const w = simpleWorld([[0, 25, -20]]);
    const s = createState();
    const inp = createInput(); inp.grapple = true;
    stepTraversalInto(s, s, inp, w, 0);
    expect(s.attached).toBe(false);
    stepTraversalInto(s, s, inp, w, 1 / 60);
    expect(s.attached).toBe(true);
    const j = createState();
    const ji = createInput(); ji.jump = true;
    stepTraversalInto(j, j, ji, simpleWorld(), NaN);
    stepTraversalInto(j, j, ji, simpleWorld(), 1 / 60);
    expect(j.grounded).toBe(false);
    expect(j.vy).toBeGreaterThan(5);
  });

  it('tapping the swing button cannot farm the release boost: it needs time on the line', () => {
    const w = simpleWorld([[0, 40, -15]]);
    // rising at the ideal launch angle, fast enough for a boost
    const mk = (): TraversalState => {
      const s = createState(0, 10, 0);
      s.grounded = false; s.launched = true;
      s.vz = -14 * Math.cos(T.BOOST_ANGLE); s.vy = 14 * Math.sin(T.BOOST_ANGLE);
      return s;
    };
    const press = createInput(); press.grapple = true;
    const free = createInput();
    // tap: attach, let go on the next tick
    const tap = mk(), v0 = speed(tap);
    stepTraversalInto(tap, tap, press, w, 1 / 60);
    expect(tap.attached).toBe(true);
    stepTraversalInto(tap, tap, free, w, 1 / 60);
    expect(tap.attached).toBe(false);
    expect(tap.lastBoost).toBe(1);
    expect(speed(tap)).toBeLessThanOrEqual(v0 + 1e-6);
    // repeated tapping while rising never gains speed either
    const spam = mk();
    let maxSp = speed(spam);
    for (let i = 0; i < 60 && spam.vy > 0; i++) {
      stepTraversalInto(spam, spam, i % 2 === 0 ? press : free, w, 1 / 120);
      maxSp = Math.max(maxSp, speed(spam));
    }
    expect(spam.attachSeq).toBeGreaterThan(1);
    expect(maxSp).toBeLessThanOrEqual(v0 + 1e-6);
    // the same release after a real hold is boosted
    const held = mk();
    attachTo(held, w, 0); held.prevGrapple = true; held.attachAge = T.BOOST_MIN_HOLD + T.BOOST_FULL_HOLD;
    stepTraversalInto(held, held, free, w, 1 / 120);
    expect(held.lastBoost).toBeGreaterThan(1.08);
  });
});

describe('degenerate worlds', () => {
  const emptyZone: Zone = {
    id: 'ucla', name: 'empty', origin: [0, 0], bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 }, spawn: [0, 0, 0],
    buildings: [], roads: [], areas: [], trees: [],
  } as unknown as Zone;

  it('an empty zone gives a usable world: walking, jumping and pressing swing do nothing odd', () => {
    const w = buildAnchorIndex(emptyZone);
    expect(w.prisms.length).toBe(0);
    expect(w.anchors.length).toBe(0);
    const s = createState();
    const inp = createInput(); inp.moveY = 1; inp.run = true; inp.grapple = true;
    for (let i = 0; i < 900; i++) { inp.jump = i % 30 === 0; stepTraversalInto(s, s, inp, w, 1 / 60); expect(finite(s)).toBe(true); }
    expect(s.attached).toBe(false);
    expect(pickAnchor(s, inp, w)).toBe(-1);
    // ran north into the edge of the 100 m zone and stayed inside
    expect(s.z).toBeGreaterThanOrEqual(-50 + 0.5 - 1e-9);
    expect(s.z).toBeLessThan(-40);
  });

  it('broken footprints (too few points, zero area, repeated vertices, NaN heights) are skipped or harmless', () => {
    const mk = (id: string, footprint: [number, number][], height: number): unknown => ({ id, name: id, footprint, height, centroid: [footprint[0]?.[0] ?? 0, footprint[0]?.[1] ?? 0] });
    const zone = {
      ...emptyZone,
      buildings: [
        mk('two', [[0, 0], [5, 0]], 10),
        mk('line', [[0, 0], [5, 0], [10, 0]], 10),
        mk('dup', [[20, 20], [20, 20], [30, 20], [30, 20], [30, 30], [20, 30], [20, 20]], 10),
        mk('nan', [[-20, -20], [-10, -20], [-10, -10], [-20, -10]], NaN),
        mk('flat', [[-40, 20], [-30, 20], [-30, 30], [-40, 30]], 0),
      ],
      trees: [[NaN, 0], [5, 5]],
    } as unknown as Zone;
    const w = buildAnchorIndex(zone, { landmarkPoints: [[NaN, 1, 2], [0, 20, -20]] });
    for (const a of w.anchors) expect(Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z)).toBe(true);
    for (const p of w.prisms) expect(p.top).toBeGreaterThan(p.bottom);
    expect(w.anchors.some((a) => a.kind === 'landmark')).toBe(true);
    expect(w.anchors.some((a) => a.kind === 'corner' && a.prism >= 0)).toBe(true); // the 'dup' box still gets its corners
    const s = createState(0, 0, 40);
    const inp = createInput(); inp.moveY = 1; inp.run = true;
    for (let i = 0; i < 1200; i++) {
      inp.camYaw = i * 0.004; inp.grapple = i % 120 < 80; inp.jump = i % 45 === 0;
      stepTraversalInto(s, s, inp, w, 1 / 60);
      expect(finite(s)).toBe(true);
      expect(prismContaining(w, s.x, s.y, s.z, T.HEIGHT, 0.01)).toBe(-1);
    }
  });
});

describe('driver at odd frame times', () => {
  it('huge, zero, negative and NaN frame times are bounded and harmless', () => {
    const d = new TraversalDriver(simpleWorld([[0, 25, -20]]));
    const inp = createInput(); inp.moveY = 1;
    expect(d.update(0, inp)).toBe(0);
    expect(d.update(-1, inp)).toBe(0);
    expect(d.update(NaN, inp)).toBe(0);
    expect(d.update(100, inp)).toBe(d.maxTicksPerFrame);
    expect(d.update(Infinity, inp)).toBe(d.maxTicksPerFrame);
    expect(Number.isFinite(d.render.x + d.render.y + d.render.z + d.render.yaw)).toBe(true);
    expect(d.state.time).toBeCloseTo(2 * d.maxTicksPerFrame * d.fixedDt, 9);
  });
});

describe('GrappleLineRenderer buffers', () => {
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  cam.position.set(0, 10, 30); cam.updateMatrixWorld(true);
  const drawCount = (r: GrappleLineRenderer, name: string): number => (r.group.getObjectByName(name) as THREE.Mesh).geometry.drawRange.count;

  it('draws local + remote lines, fades released ones, survives pool exhaustion and bad input', () => {
    for (const quality of ['phone', 'laptop', 'desktop'] as const) {
      const seg = quality === 'phone' ? 8 : quality === 'laptop' ? 12 : 16;
      const r = new GrappleLineRenderer({ maxLines: 3, quality });
      expect(r.group.children.length).toBe(2); // two meshes = two draw calls, whatever the player count
      r.update(1 / 60, cam);
      expect(drawCount(r, 'grapple-lines')).toBe(0);
      const s = createState(0, 5, 0); s.grounded = false;
      attachTo(s, simpleWorld([[0, 30, -10]]), 0);
      r.setLocal(s);
      r.setRemote('a', [5, 0, 0], [5, 20, -10], 0xff0000);
      r.setRemote('b', [9, 0, 0], [9, 20, -10]);
      r.setRemote('c', [12, 0, 0], [12, 20, -10]); // pool of 3 is full: silently skipped
      r.setRemote('d', [1, 0, 0], null);           // no line
      r.update(1 / 60, cam);
      expect(r.activeLines).toBe(3);
      expect(drawCount(r, 'grapple-lines')).toBe(3 * seg * 6);
      const lines = r.group.getObjectByName('grapple-lines') as THREE.Mesh;
      const pos = lines.geometry.attributes.position.array as Float32Array;
      for (let i = 0; i < 3 * (seg + 1) * 2 * 3; i++) expect(Number.isFinite(pos[i])).toBe(true);
      // not refreshed: they fade out and free their slots
      for (let i = 0; i < 30; i++) r.update(1 / 60, cam);
      expect(r.activeLines).toBe(0);
      expect(drawCount(r, 'grapple-lines')).toBe(0);
      // retain() drops players that left even if the caller keeps refreshing others
      r.setRemote('a', [5, 0, 0], [5, 20, -10]); r.setRemote('b', [9, 0, 0], [9, 20, -10]);
      r.retain((k) => k === 'a');
      r.update(1, cam);
      expect(r.activeLines).toBe(1);
      // a degenerate line (hand on the anchor, camera on the line) still gives finite vertices
      r.setLine('z', 0, 10, 30, 0, 10, 30);
      r.update(1 / 60, cam);
      for (let i = 0; i < 2 * (seg + 1) * 2 * 3; i++) expect(Number.isFinite(pos[i])).toBe(true);
      const parent = new THREE.Group(); parent.add(r.group);
      r.dispose();
      expect(parent.children.length).toBe(0);
      expect(r.activeLines).toBe(0);
    }
  });

  it('the cast and the anchor flash of the local line follow simulation time', () => {
    const r = new GrappleLineRenderer({ maxLines: 2 });
    const s = createState(0, 5, 0); s.grounded = false;
    attachTo(s, simpleWorld([[0, 30, -10]]), 0);
    s.attachAge = 0.25; // already well past the cast although the renderer has never drawn this line
    r.setLocal(s);
    r.update(1 / 60, cam);
    expect(drawCount(r, 'grapple-flashes')).toBeGreaterThan(0);
    s.attachAge = 5;
    r.setLocal(s);
    r.update(1 / 60, cam);
    expect(drawCount(r, 'grapple-flashes')).toBe(0);
    r.dispose();
  });
});

describe('bot', () => {
  it('reaches Pauley from Royce in well under a minute at 30, 60 and 120 Hz', () => {
    const { zone, world } = loadRealWorld();
    const royce = zone.buildings.find((b) => b.name === 'Royce Hall')!;
    const pauley = zone.buildings.find((b) => /Pauley Pavilion/.test(b.name ?? ''))!;
    const sx = royce.centroid[0] - 10, sz = royce.centroid[1] + 60;
    for (const hz of [30, 60, 120]) {
      const s = createState(sx, world.groundAt(sx, sz), sz);
      const bot = createSwingBot({ targetX: pauley.centroid[0], targetZ: pauley.centroid[1], arriveRadius: 60 });
      const res = runBot(bot, s, world, 90, 1 / hz, stepTraversalInto);
      expect(res.arrived).toBe(true);
      expect(res.time).toBeLessThan(55);
    }
  }, 60000);
});
