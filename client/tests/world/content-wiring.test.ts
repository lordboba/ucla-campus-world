// Wiring of the world content layers (app/features/{pois,landmarks,softBounds}.ts and the small base hooks they
// need): soft boundary push, host display names, the directory's Places tab, the Janss Steps
// option for an uncarved terrain, and the material rule of the lit exterior (no Lambert: it ignores the sky light).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Building } from '../../../shared/types.ts';
import { SOFT_BAND, softPush } from '../../src/app/features/softBounds.ts';
import { searchDirectory, type DirectoryEntry } from '../../src/data/campus.ts';
import { createJanssSteps } from '../../src/landmarks/janssSteps.ts';
import { createFlagMaterial, createPropMaterial, createWaterMaterial } from '../../src/pois/materials.ts';
import { directoryCounts } from '../../src/ui/directoryPanel.ts';
import { applyDisplayNames } from '../../src/world/loader.ts';
import { GLB_RULES, glbFor, seatGrapplePoints } from '../../src/landmarks/supersede.ts';
import { MAX_STAIR_SLOPE, buildPoiPlan } from '../../src/pois/plan.ts';
import type { Poi } from '../../../shared/types.ts';

describe('soft boundary push', () => {
  it('always moves back toward the line, never past it, and never lets the overshoot exceed the band', () => {
    for (const over of [0.01, 0.5, 3, SOFT_BAND, 40]) for (const dt of [1 / 120, 1 / 60, 1 / 10, 0.5, 1]) {
      const next = softPush(over, dt);
      expect(next).toBeGreaterThan(0);
      expect(next).toBeLessThan(over);
      expect(next).toBeLessThanOrEqual(SOFT_BAND);
    }
  });
  it('out-pushes a sprinting player well inside the band (7 m/s at 60 fps and at 5 fps)', () => {
    for (const dt of [1 / 60, 1 / 5]) {
      let over = 0.01, max = 0;
      for (let t = 0; t < 20; t += dt) { over = softPush(over + 7 * dt, dt); max = Math.max(max, over); }
      expect(max).toBeLessThan(SOFT_BAND);
      // ...and brings them back once they stop
      for (let t = 0; t < 4; t += dt) over = softPush(over, dt);
      expect(over).toBeLessThan(0.05);
    }
  });
});

describe('host display names', () => {
  const b = (id: string, name: string | undefined, kind: string, entrances: [number, number][]): Building =>
    ({ id, name, kind, footprint: [[0, 0], [10, 0], [10, 10]], height: 10, levels: 3, centroid: [5, 5], entrances } as Building);
  it('labels the Parking 5 outline as Marion Anderson Hall and drops the label of the non-enterable part', () => {
    const zone = { buildings: [b('way/30724960', 'Parking 5', 'yes', [[1, 1]]), b('way/1067733260', 'Marion Anderson Hall', 'part', []), b('way/1', 'Other Hall', 'yes', [[2, 2]])] };
    applyDisplayNames(zone);
    expect(zone.buildings.map((x) => x.name)).toEqual(['Marion Anderson Hall', undefined, 'Other Hall']);
  });
  it('leaves zones without the host untouched', () => {
    const zone = { buildings: [b('way/2', 'Marion Anderson Hall', 'part', [])] };
    applyDisplayNames(zone);
    expect(zone.buildings[0].name).toBe('Marion Anderson Hall');
  });
});

describe('directory: places', () => {
  const e = (kind: DirectoryEntry['kind'], id: string, title: string, category?: string): DirectoryEntry => ({ kind, id, title, sub: '', hay: title.toLowerCase(), buildingId: '', category });
  const entries = [e('building', 'b1', 'Royce Hall'), e('classroom', 'c1', 'Royce Hall 190'), e('place', 'landmark:royce-hall', 'Royce Hall', 'Landmarks'), e('place', 'poi:n1', 'Kerckhoff Coffee House', 'Dining')];
  it('counts places separately from buildings and classrooms', () => {
    expect(directoryCounts(entries)).toEqual({ buildings: 1, namedBuildings: 1, classrooms: 1, places: 2 });
  });
  it('lists places after buildings and classrooms, and alone in their own tab', () => {
    expect(searchDirectory(entries, 'royce').map((x) => x.kind)).toEqual(['building', 'classroom', 'place']);
    expect(searchDirectory(entries, '', 'place').map((x) => x.id)).toEqual(['poi:n1', 'landmark:royce-hall']);
    expect(searchDirectory(entries, '', 'building').map((x) => x.id)).toEqual(['b1']);
  });
});

describe('Janss Steps on a terrain that cannot be carved', () => {
  const groundAt = (x: number): number => 4 + Math.max(0, Math.min(1, (x - 42) / 62)) * 13.4;
  it('shoulders: false drops only the grass strips; the walkable surface is unchanged', () => {
    const input = { quality: 'laptop' as const, buildings: [], pois: [], groundAt };
    const full = createJanssSteps(input), bare = createJanssSteps(input, { shoulders: false });
    expect(bare.triangles).toBeLessThan(full.triangles);
    for (let s = 0; s <= full.profile.length; s += 1.7) {
      const [x, z] = full.profile.toZone(s, 3);
      expect(bare.surfaceAt!(x, z)).toBe(full.surfaceAt!(x, z));
    }
    expect(bare.solids.length).toBe(full.solids.length);
    full.dispose(); bare.dispose();
  });
});

describe('materials under the lit exterior rig', () => {
  it('POI materials are MeshStandardMaterial (Lambert gets no sky light from scene.environment)', () => {
    const u = { night: { value: 0 }, time: { value: 0 }, wind: { dir: { value: new THREE.Vector2(1, 0) }, strength: { value: 0 }, time: { value: 0 } } };
    for (const m of [createPropMaterial(u), createPropMaterial(u, true), createWaterMaterial(u), createFlagMaterial(u)]) {
      expect(m.type).toBe('MeshStandardMaterial');
      expect(m.metalness).toBe(0);
      m.dispose();
    }
  });
});

describe('our procedural landmarks step aside for the exterior layer\'s GLB landmarks', () => {
  const glb = (buildingId: string, slug: string, zone = 'ucla') => ({ zone, buildingId, url: `models/${slug}.glb` });
  it('matches by building / POI id, or by slug', () => {
    const list = [glb('way/422876626', 'powell_library'), glb('way/422876632', 'royce_hall'), glb('poi-or-anything', 'janss_steps'), glb('x', 'bruin-bear'), glb('y', 'murphy_sculpture_garden')];
    expect(glbFor('royce-hall', 'ucla', list)?.url).toBe('models/royce_hall.glb');
    expect(glbFor('janss-steps', 'ucla', list)?.url).toBe('models/janss_steps.glb');
    expect(glbFor('bruin-bear', 'ucla', list)?.url).toBe('models/bruin-bear.glb');
    expect(glbFor('sculptures', 'ucla', list)?.url).toBe('models/murphy_sculpture_garden.glb');
  });
  it('does not match other landmarks, other zones or unknown ids', () => {
    const list = [glb('way/422876626', 'powell_library'), glb('way/1', 'bruin_plaza'), glb('way/665447306', 'drake_stadium', 'rosebowl')];
    for (const id of Object.keys(GLB_RULES)) expect(glbFor(id, 'ucla', list)).toBeUndefined();
    expect(glbFor('nope', 'ucla', list)).toBeUndefined();
    expect(glbFor('bruin-theater', 'ucla', [glb('x', 'bruin_bear')])).toBeUndefined();
  });
  it('grapple points of a superseded model come down onto the drawn model\'s collision, not left at our heights', () => {
    // a drawn arena: a 40 x 40 m box with its roof at 18.5 m on ground at -1.4 m, a 27 m light tower beside it, a kerb
    const topAt = (x: number, z: number): number | undefined => (x >= 0 && x <= 40 && z >= 0 && z <= 40 ? 18.5 : x >= 50 && x <= 52 && z >= 0 && z <= 2 ? 27 : x >= 60 && x <= 62 ? 0.4 : undefined);
    const seated = seatGrapplePoints([
      [20, 22.8, 20],      // our arch crown, 4.3 m above the drawn roof: comes down onto it
      [20.4, 22.8, 20.3],  // a second crown at the same spot: one anchor
      [-0.6, 21, 20],      // our parapet corner just outside the drawn wall and above it: the roof edge within reach
      [-0.6, 9, 20.5],     // our concourse roof on the wall face, below the drawn roof: stays where it is (never raised)
      [51, 30, 0.2],       // our light tower top: the drawn tower's
      [51.9, 27.3, 1.9],   // within the slack of the drawn top: untouched
      [100, 12, 100],      // nothing drawn there any more: gone, not left hanging in the air
      [61, 6, 5],          // 5.6 m over a drawn kerb: down to it, and that is nothing to swing from
    ], topAt, () => -1.4);
    expect(seated.map((p) => p.map((v) => Math.round(v * 100) / 100))).toEqual([[20, 18.5, 20], [0.15, 18.5, 20], [-0.6, 9, 20.5], [51, 27, 0.2], [51.9, 27.3, 1.9]]);
    expect(seatGrapplePoints([], topAt, () => 0)).toEqual([]);
  });
});

describe('mapped stairs across a terrain step', () => {
  // a 9.7 m terrain step (building edge / retaining wall) under a 4 m stairs line, and a real flight next to it
  const cliff = (x: number, z: number): number => (x < 100 ? (z > 2 ? 9.7 : 0) : Math.max(0, Math.min(1, z / 10)) * 4);
  const stairs = (id: string, x: number, len: number): Poi => ({ id, kind: 'stairs', zone: 'ucla', pos: [x, len / 2], line: [[x, 0], [x, len]] });
  it('a flight steeper than MAX_STAIR_SLOPE is not built (no walkable wedge); a normal one is', () => {
    const plan = buildPoiPlan([stairs('way/steep', 0, 4), stairs('way/ok', 200, 10)], { zone: 'ucla', quality: 'desktop', groundAt: cliff });
    expect(plan.corridors.map((c) => c.id)).toEqual(['way/ok']);
    expect(plan.dispositions.get('way/steep')?.status).toBe('no-geometry');
    const ok = plan.corridors[0];
    expect(Math.abs(ok.y1 - ok.y0) / ok.length).toBeLessThan(MAX_STAIR_SLOPE);
  });
});
