// Wiring of the world content layers (app/features/{pois,landmarks,softBounds}.ts and the small base hooks they
// need): soft boundary push, bus destinations, host display names, the directory's Places tab, the Janss Steps
// option for an uncarved terrain, and the material rule of the lit exterior (no Lambert: it ignores the sky light).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Building } from '../../../shared/types.ts';
import { SOFT_BAND, softPush } from '../../src/app/features/softBounds.ts';
import { BUS_ZONES, busDestinations } from '../../src/bus/destinations.ts';
import { searchDirectory, type DirectoryEntry } from '../../src/data/campus.ts';
import { createJanssSteps } from '../../src/landmarks/janssSteps.ts';
import { createFlagMaterial, createPropMaterial, createWaterMaterial } from '../../src/pois/materials.ts';
import { directoryCounts } from '../../src/ui/directoryPanel.ts';
import { applyDisplayNames } from '../../src/world/loader.ts';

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

describe('bus destinations', () => {
  it('offers every other zone; Rose Bowl is the default from UCLA and UCLA from anywhere else', () => {
    expect(BUS_ZONES).toEqual(['ucla', 'rosebowl', 'jrs']);
    expect(busDestinations('ucla')).toEqual(['rosebowl', 'jrs']);
    expect(busDestinations('rosebowl')).toEqual(['ucla', 'jrs']);
    expect(busDestinations('jrs')).toEqual(['ucla', 'rosebowl']);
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
