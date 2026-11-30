// Adversarial edge cases: degenerate / out-of-range inputs must still generate a valid building.
import { describe, expect, it } from 'vitest';
import type { Dorm, DormRoomType } from '../../../shared/types.ts';
import { FIXTURE_DORMS, generateDormBuilding, validateLayout } from '../../src/dorms/index.ts';

const base = FIXTURE_DORMS[0];
const rt = (extra: Partial<DormRoomType>): DormRoomType => ({ id: 't', label: 'T', occupancy: 2, bath: 'communal', layout: 'room', floorPlans: [], photos: [], sourceUrl: 'https://x/', ...extra });
const mk = (extra: Partial<Dorm>): Dorm => ({ ...base, id: 'edge', dining: [], ...extra });

const HT: Dorm['housingType'][] = ['classic-hall', 'deluxe-hall', 'plaza', 'suite', 'apartment'];
const BATH: DormRoomType['bath'][] = ['communal', 'shared', 'private'];
const LAYOUT: DormRoomType['layout'][] = ['room', 'suite', 'apartment'];
const HINTS = [undefined, { width: 1, depth: 1 }, { width: 40, depth: 12 }, { width: 47.3, depth: 19.1 }, { width: 500, depth: 300 }, { width: 12, depth: 90 }, { width: NaN, depth: 5 }, { width: -4, depth: -4 }, { width: Infinity, depth: Infinity }];

describe('generator edge cases', () => {
  it('survives the full cross product of housing type x layout x bath x occupancy x bedrooms x hint', () => {
    const fails: string[] = [];
    let n = 0;
    for (const ht of HT) for (const layout of LAYOUT) for (const bath of BATH) for (const occ of [0, 1, 3, 4, 12])
      for (const bedrooms of [undefined, 0, 1, 3, 6]) for (const scope of [undefined, 'unit'] as const) for (const shared of [undefined, 1, 3, 8]) {
        if (bath !== 'shared' && shared !== undefined) continue;
        if (layout === 'room' && (bedrooms !== undefined || scope)) continue;
        const hint = HINTS[n % HINTS.length];
        const dining = n % 3 === 0 ? ['Venue'] : [];
        const d = mk({ housingType: ht, floors: 1 + (n % 2), dining, roomTypes: [rt({ layout, bath, occupancy: occ, bedrooms, occupancyScope: scope, bathSharedByRooms: shared, livingRoom: n % 2 === 0, kitchen: layout === 'apartment' })] });
        n++;
        let issues: string[];
        // the per-room flood fill is the slow part: run it on every third combination
        try { issues = validateLayout(generateDormBuilding(d, { footprintHint: hint }), { skipWalkable: n % 3 !== 0 }); } catch (e) { issues = [`THROW ${(e as Error).message}`]; }
        if (issues.length && fails.length < 40) fails.push(`${ht}/${layout}/${bath}/occ${occ}/bd${bedrooms}/${scope}/sh${shared}/hint${JSON.stringify(hint)}/din${dining.length}: ${issues[0]} (+${issues.length - 1})`);
      }
    expect(fails).toEqual([]);
    expect(n).toBeGreaterThan(400);
  });

  it('every hint x fixture combination validates', () => {
    const fails: string[] = [];
    for (const d of FIXTURE_DORMS) for (const hint of HINTS) for (const dining of [[], ['A', 'B']]) {
      let issues: string[];
      try { issues = validateLayout(generateDormBuilding({ ...d, dining }, { footprintHint: hint })); } catch (e) { issues = [`THROW ${(e as Error).message}`]; }
      if (issues.length) fails.push(`${d.id} ${JSON.stringify(hint)} din${dining.length}: ${issues[0]} (+${issues.length - 1})`);
    }
    expect(fails).toEqual([]);
  });

  it('clamps silly floor counts and tolerates empty room types / source urls', () => {
    for (const floors of [0, -3, NaN, 0.4, 2.6, 1e9, Infinity]) {
      const l = generateDormBuilding(mk({ floors }), { maxFloors: 6 });
      expect(l.floors.length).toBeGreaterThanOrEqual(1);
      expect(l.floors.length).toBeLessThanOrEqual(6);
      expect(validateLayout(l)).toEqual([]);
    }
    for (const maxFloors of [0, -1, NaN]) expect(generateDormBuilding(mk({ floors: 3 }), { maxFloors }).floors.length).toBeGreaterThanOrEqual(1);
    const empty = generateDormBuilding(mk({ roomTypes: [], sourceUrls: [] }));
    expect(validateLayout(empty)).toEqual([]);
    expect(empty.floors.some((f) => f.units.length > 0)).toBe(true);
  });

  it('mixed room types of every kind in one building validate', () => {
    const types = [rt({ id: 'a', occupancy: 3 }), rt({ id: 'b', bath: 'private', occupancy: 2 }), rt({ id: 'c', bath: 'shared', bathSharedByRooms: 2 }), rt({ id: 'd', bath: 'shared', bathSharedByRooms: 5, occupancy: 1 }),
      rt({ id: 'e', layout: 'suite', bath: 'shared', bedrooms: 3 }), rt({ id: 'f', layout: 'apartment', bath: 'private', bedrooms: 3, occupancy: 6, occupancyScope: 'unit' }), rt({ id: 'g', layout: 'apartment', bath: 'private', occupancy: 1 })];
    for (const ht of HT) for (const hint of HINTS) {
      const l = generateDormBuilding(mk({ housingType: ht, floors: 4, roomTypes: types, dining: ['X'] }), { footprintHint: hint });
      expect(validateLayout(l), `${ht} ${JSON.stringify(hint)}`).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------- real data: physical door crossing

import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import type { DormFile } from '../../../shared/types.ts';
import { DormInteriorScene, buildFloorCollider, doorInside, floorInteractables } from '../../src/dorms/index.ts';
import type { DormInteractable, DormSceneDeps } from '../../src/dorms/index.ts';

const dormsUrl = new URL('../../public/world/dorms.json', import.meta.url);
const present = existsSync(dormsUrl);

describe.skipIf(!present)('real dorms: collision', () => {
  it('every door of every floor of every real dorm can be walked through at player radius 0.4', () => {
    const file = JSON.parse(new TextDecoder().decode(readFileSync(dormsUrl))) as DormFile;
    const blocked: string[] = [];
    let doors = 0;
    for (const d of file.dorms) {
      const l = generateDormBuilding(d);
      for (const fl of l.floors) {
        const grid = buildFloorCollider(l, fl.index);
        const byId = new Map(fl.rooms.map((r) => [r.id, r]));
        for (const dr of fl.doors) {
          if (dr.kind === 'exit') continue;
          doors++;
          const pa = doorInside(byId.get(dr.a)!, dr, 0.55), pb = doorInside(byId.get(dr.b)!, dr, 0.55);
          const bad = grid.resolveCircle({ x: dr.x, z: dr.z }, 0.4, 0) || grid.resolveCircle({ x: pa.x, z: pa.z }, 0.4, 0)
            || grid.resolveCircle({ x: pb.x, z: pb.z }, 0.4, 0) || grid.segmentCast(pa.x, pa.z, pb.x, pb.z, 1, 1) < 1;
          if (bad && blocked.length < 10) blocked.push(`${d.id} ${dr.id}`);
        }
        // interactables can be reached: their centre is within reach of a free standing spot
        for (const it of floorInteractables(l, fl.index, 'o')) {
          const p = { x: it.x, z: it.z };
          grid.resolveCircle(p, 0.4, 0);
          if (Math.hypot(p.x - it.x, p.z - it.z) >= it.radius && blocked.length < 10) blocked.push(`${d.id} ${it.id} unreachable`);
        }
      }
    }
    expect(blocked).toEqual([]);
    expect(doors).toBeGreaterThan(5000);
  });
});

// ---------------------------------------------------------------- scene robustness

function rig(extra: Partial<DormSceneDeps> = {}) {
  const layout = generateDormBuilding(FIXTURE_DORMS[0]);
  const items = new Map<string, DormInteractable>();
  const placed: number[] = [];
  const scene = new DormInteriorScene(layout, {
    quality: 'phone',
    interactions: { add: (it) => { items.set(it.id, it); }, removeByOwner: (o) => { for (const [k, v] of items) if (v.owner === o) items.delete(k); } },
    placePlayer: (x) => { placed.push(x); },
    ...extra,
  });
  return { scene, items, layout, placed };
}

describe('DormInteriorScene edge cases', () => {
  it('rejects out-of-range / non-integer floors without changing state', () => {
    const { scene, placed } = rig();
    for (const bad of [-1, 99, 1.5, NaN, Infinity]) expect(scene.setFloor(bad)).toBe(false);
    expect(scene.floorIndex).toBe(0);
    expect(placed).toEqual([]);
    expect(scene.teleportToRoom('no-such-room')).toBeNull();
    expect(scene.roomAt(-50, -50)).toBeNull();
    scene.dispose();
  });

  it('ignores foreign interact targets and survives targets without data', () => {
    const { scene } = rig();
    scene.enter(null);
    expect(scene.handleInteract({ kind: 'dorm:exit', owner: 'dorm:other', data: { type: 'exit', dormId: 'x' } })).toBe(false);
    expect(scene.handleInteract({ kind: 'entrance', owner: scene.id, data: {} })).toBe(false);
    expect(scene.handleInteract({ kind: 'dorm:exit', owner: scene.id })).toBe(false);
    expect(scene.handleInteract({ kind: 'dorm:stairs', owner: scene.id, data: { type: 'stairs', dormId: 'x', connectorId: 'stairs-w', toFloor: 99 } })).toBe(true);
    expect(scene.floorIndex).toBe(0);
    scene.dispose();
  });

  it('a late or failing elevator picker never moves a scene that changed floor, was exited or disposed', async () => {
    let resolve: (v: number | null) => void = () => undefined;
    const { scene, items } = rig({ pickFloor: () => new Promise<number | null>((r) => { resolve = r; }) });
    scene.enter(null);
    const lift = (): DormInteractable => [...items.values()].find((i) => i.kind === 'dorm:elevator')!;
    scene.handleInteract(lift());
    scene.setFloor(2, null, false);                    // player took the stairs while the picker was open
    resolve(1); await Promise.resolve(); await Promise.resolve();
    expect(scene.floorIndex).toBe(2);
    scene.handleInteract(lift());
    resolve(3); await Promise.resolve(); await Promise.resolve();
    expect(scene.floorIndex).toBe(3);                  // normal case still works
    scene.handleInteract(lift());
    scene.exit(null);
    resolve(0); await Promise.resolve(); await Promise.resolve();
    expect(scene.floorIndex).toBe(3);
    scene.enter(null);
    scene.handleInteract(lift());
    scene.dispose();
    resolve(0); await Promise.resolve(); await Promise.resolve();
    expect(scene.current).toBeNull();
    expect(items.size).toBe(0);
    // picker that throws / rejects / answers nonsense
    for (const pickFloor of [() => { throw new Error('ui'); }, () => Promise.reject(new Error('ui')), () => 42, () => NaN] as DormSceneDeps['pickFloor'][]) {
      const r = rig({ pickFloor });
      r.scene.enter(null);
      expect(r.scene.handleInteract([...r.items.values()].find((i) => i.kind === 'dorm:elevator')!)).toBe(true);
      await Promise.resolve(); await Promise.resolve();
      expect(r.scene.floorIndex).toBe(0);
      r.scene.dispose();
    }
  });

  it('dispose is idempotent, inert afterwards, and two scenes can coexist', () => {
    const a = rig(), b = rig();
    // b owns live meshes: the shared material must not be disposed under it when a goes away
    const mesh = b.scene.current!.group.children.find((o) => (o as THREE.Mesh).isMesh) as THREE.Mesh;
    let disposedEvents = 0;
    (mesh.material as THREE.Material).addEventListener('dispose', () => { disposedEvents++; });
    a.scene.enter(null);
    a.scene.dispose(); a.scene.dispose();
    expect(disposedEvents).toBe(0);
    expect(a.items.size).toBe(0);
    expect(a.scene.setFloor(1)).toBe(false);
    expect(a.scene.handleInteract({ kind: 'dorm:exit', owner: a.scene.id, data: { type: 'exit', dormId: 'x' } })).toBe(false);
    expect(b.scene.setFloor(1, 'stairs-w')).toBe(true);
    expect(disposedEvents).toBe(0);
    b.scene.dispose();
    expect(disposedEvents).toBe(1);
  });

  it('update() tolerates zero / huge / NaN dt and toggles only the ceiling', () => {
    const { scene } = rig();
    const cam = new THREE.PerspectiveCamera();
    for (const dt of [0, 1e-9, 5, 1e6, NaN]) { cam.position.set(3, 1.6, 3); scene.update(dt, cam, 3, 3); expect(scene.current!.ceiling.visible).toBe(true); }
    cam.position.y = 20; scene.update(0.016, cam, 3, 3);
    expect(scene.current!.ceiling.visible).toBe(false);
    scene.dispose();
    scene.update(0.016, cam, 3, 3);
  });
});
