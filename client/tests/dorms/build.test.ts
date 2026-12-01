// Colliders, interactables and the mesh builder (runs without DOM/WebGL: no plate atlas in node).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  FIXTURE_DORMS, buildDormFloor, buildFloorCollider, computeWalls, disposeDormAssets, doorInside, floorColliderBoxes, floorInteractables,
  furnitureRect, generateDormBuilding, isSolid,
} from '../../src/dorms/index.ts';
import type { DormLayout } from '../../src/dorms/index.ts';
import { MERGE_CHUNK } from '../../src/dorms/buildFloor.ts';

const R = 0.4; // PLAYER_RADIUS (player/controller.ts)
const layouts: DormLayout[] = FIXTURE_DORMS.map((d) => generateDormBuilding(d));

describe('floor colliders', () => {
  it('every door can be crossed by the player and every room spawn is free', () => {
    for (const layout of layouts) layout.floors.forEach((fl, fi) => {
      const grid = buildFloorCollider(layout, fi);
      for (const d of fl.doors) {
        if (d.kind === 'exit') continue;
        const p = { x: d.x, z: d.z };
        expect(grid.resolveCircle(p, R, 0), `${layout.dormId} ${d.id} blocked`).toBe(false);
        const a = fl.rooms.find((r) => r.id === d.a)!, b = fl.rooms.find((r) => r.id === d.b)!;
        const pa = doorInside(a, d, 0.55), pb = doorInside(b, d, 0.55);
        expect(grid.resolveCircle({ x: pa.x, z: pa.z }, R, 0), `${layout.dormId} ${d.id} side a`).toBe(false);
        expect(grid.resolveCircle({ x: pb.x, z: pb.z }, R, 0), `${layout.dormId} ${d.id} side b`).toBe(false);
        expect(grid.segmentCast(pa.x, pa.z, pb.x, pb.z, 1.5, 1.5), `${layout.dormId} ${d.id} sight line`).toBe(1);
      }
      for (const room of fl.rooms) {
        const s = { x: room.spawn.x, z: room.spawn.z };
        expect(grid.resolveCircle(s, R, 0), `${layout.dormId} spawn ${room.id}`).toBe(false);
      }
      for (const c of fl.connectors) expect(grid.resolveCircle({ x: c.x, z: c.z }, R, 0), `${layout.dormId} connector ${c.id}`).toBe(false);
    });
  });

  it('walls are solid: the exit is closed and neighbouring rooms cannot see each other through a wall', () => {
    for (const layout of layouts) {
      const fl = layout.floors[0];
      const grid = buildFloorCollider(layout, 0);
      const exit = fl.doors.find((d) => d.id === layout.exitDoorId)!;
      const p = { x: exit.x, z: exit.z - 0.2 };
      expect(grid.resolveCircle(p, R, 0)).toBe(true);
      expect(p.z).toBeLessThan(exit.z - 0.4);                 // pushed back inside
      expect(grid.segmentCast(exit.x, exit.z - 1, exit.x, exit.z + 1, 1.5, 1.5)).toBeLessThan(1);
      // outline is closed everywhere: walking outward from the plate centre always hits something
      const cx = layout.width / 2, cz = layout.depth / 2;
      for (let a = 0; a < 16; a++) {
        const t = grid.segmentCast(cx, cz, cx + Math.cos(a) * 200, cz + Math.sin(a) * 200, 1, 1);
        expect(t).toBeLessThan(1);
      }
    }
    const up = layouts[0].floors[1];
    const grid = buildFloorCollider(layouts[0], 1);
    const beds = up.rooms.filter((r) => r.kind === 'bedroom').sort((a, b) => a.rect.z0 - b.rect.z0 || a.rect.x0 - b.rect.x0);
    const a = beds[0], b = beds[1];
    expect(a.rect.x1).toBeCloseTo(b.rect.x0, 3);
    const z = (a.rect.z0 + a.rect.z1) / 2;
    expect(grid.segmentCast(a.rect.x1 - 0.5, z, b.rect.x0 + 0.5, z, 2.5, 2.5)).toBeLessThan(1);
  });

  it('collider boxes = wall segments + solid furniture, and openings match the doors', () => {
    for (const layout of layouts) for (const fl of layout.floors) {
      const boxes = floorColliderBoxes(fl, layout.ceilingHeight);
      const solid = fl.rooms.reduce((s, r) => s + r.furniture.filter((f) => isSolid(f.kind)).length, 0);
      expect(boxes.filter((b) => b.kind === 'furniture')).toHaveLength(solid);
      expect(boxes.filter((b) => b.kind === 'wall')).toHaveLength(computeWalls(fl, true).length);
      // no wall centre-line passes through a door opening
      for (const w of computeWalls(fl)) for (const d of fl.doors) {
        if (d.axis !== w.axis) continue;
        const c = d.axis === 'x' ? d.z : d.x, t = d.axis === 'x' ? d.x : d.z;
        if (Math.abs(c - w.c) > 1e-3) continue;
        expect(w.b <= t - d.width / 2 + 1e-6 || w.a >= t + d.width / 2 - 1e-6, `${layout.dormId} ${d.id}`).toBe(true);
      }
      // furniture never sits in a doorway or inside a wall
      for (const room of fl.rooms) for (const f of room.furniture) {
        if (!isSolid(f.kind)) continue;
        const r = furnitureRect(f);
        expect(r.x0).toBeGreaterThan(room.rect.x0 + 0.06); expect(r.x1).toBeLessThan(room.rect.x1 - 0.06);
        expect(r.z0).toBeGreaterThan(room.rect.z0 + 0.06); expect(r.z1).toBeLessThan(room.rect.z1 - 0.06);
      }
    }
  });
});

describe('floor interactables', () => {
  it('ground floor: exit + plaque + stairs up + elevator; top floor: only stairs down', () => {
    for (const layout of layouts) {
      const n = layout.floors.length;
      const g = floorInteractables(layout, 0, 'o');
      expect(g.filter((i) => i.kind === 'dorm:exit')).toHaveLength(1);
      expect(g.filter((i) => i.kind === 'dorm:plaque')).toHaveLength(1);
      expect(g.filter((i) => i.kind === 'dorm:elevator')).toHaveLength(1);
      expect(g.filter((i) => i.kind === 'dorm:stairs').map((i) => i.data.type === 'stairs' && i.data.toFloor)).toEqual([1, 1]);
      const top = floorInteractables(layout, n - 1, 'o');
      expect(top.some((i) => i.kind === 'dorm:exit' || i.kind === 'dorm:plaque')).toBe(false);
      expect(top.filter((i) => i.kind === 'dorm:stairs').every((i) => i.data.type === 'stairs' && i.data.toFloor === n - 2)).toBe(true);
      const all = layout.floors.flatMap((_f, i) => floorInteractables(layout, i, 'o'));
      expect(new Set(all.map((i) => i.id)).size).toBe(all.length);
      for (const fi of layout.floors.keys()) {
        const grid = buildFloorCollider(layout, fi);
        for (const it of floorInteractables(layout, fi, 'o')) {
          expect(it.radius).toBeLessThanOrEqual(8);
          expect(it.owner).toBe('o');
          // reachable: standing within reach is possible without being pushed out of range
          const p = { x: it.x, z: it.z };
          grid.resolveCircle(p, R, 0);
          expect(Math.hypot(p.x - it.x, p.z - it.z), `${layout.dormId} ${it.id}`).toBeLessThan(it.radius);
        }
      }
    }
  });
});

describe('buildDormFloor', () => {
  it('builds every fixture floor in a few draw calls inside the floor plate, disposes cleanly; an invalid floor index throws', () => {
    for (const layout of layouts) layout.floors.forEach((fl, fi) => {
      const phone = buildDormFloor(layout, fi, 'phone');
      // shell, ceiling, decals, windows + the merged furniture split into x-bands of MERGE_CHUNK m (frustum culling)
      expect(phone.drawCalls).toBeLessThanOrEqual(4 + Math.ceil(layout.width / MERGE_CHUNK) + 1);
      expect(phone.group.children.filter((o) => (o as THREE.Mesh).isMesh)).toHaveLength(phone.drawCalls);
      const laptop = buildDormFloor(layout, fi, 'laptop');
      expect(laptop.drawCalls, `${layout.dormId} F${fi}`).toBeLessThanOrEqual(16);
      expect(laptop.triangles).toBeGreaterThanOrEqual(phone.triangles);
      expect(laptop.colliders).toEqual(floorColliderBoxes(fl, layout.ceilingHeight));
      expect(laptop.interactables).toEqual(floorInteractables(layout, fi, `dorm:${layout.dormId}`));
      // instanced + merged furniture together cover every furniture item
      let instanced = 0;
      for (const o of laptop.group.children) if ((o as THREE.InstancedMesh).isInstancedMesh) instanced += (o as THREE.InstancedMesh).count;
      const items = fl.rooms.reduce((s, r) => s + r.furniture.length, 0);
      if (layout.dormId === 'fixture-classic' && fi === 1) expect(instanced).toBeGreaterThan(100);   // beds, desks, chairs, wardrobes ...
      expect(instanced).toBeLessThanOrEqual(items);
      // all geometry is finite and inside the floor plate (plus wall thickness)
      for (const o of laptop.group.children) {
        const m = o as THREE.Mesh;
        if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || m.name === 'scenery') continue;   // scenery: ground beyond a suite walkway
        m.geometry.computeBoundingBox();
        const bb = m.geometry.boundingBox!;
        expect(Number.isFinite(bb.min.x + bb.max.x + bb.min.y + bb.max.y + bb.min.z + bb.max.z)).toBe(true);
        expect(bb.min.x).toBeGreaterThan(-0.2); expect(bb.max.x).toBeLessThan(layout.width + 0.2);
        expect(bb.min.z).toBeGreaterThan(-0.2); expect(bb.max.z).toBeLessThan(layout.depth + 0.2);
        expect(bb.min.y).toBeGreaterThanOrEqual(-1e-6); expect(bb.max.y).toBeLessThanOrEqual(layout.ceilingHeight + 1e-6);
      }
      const parent = new THREE.Group();
      parent.add(laptop.group);
      laptop.dispose(); laptop.dispose(); phone.dispose();
      expect(parent.children).toHaveLength(0);
    });
    expect(() => buildDormFloor(layouts[0], 99, 'laptop')).toThrow();
    disposeDormAssets();
  });

  it('clutter follows the quality preset: phone minimal, laptop more, desktop full — merged, so no extra draw calls', () => {
    const layout = layouts[0];
    const phone = buildDormFloor(layout, 1, 'phone'), laptop = buildDormFloor(layout, 1, 'laptop'), desktop = buildDormFloor(layout, 1, 'desktop');
    expect(laptop.triangles).toBeGreaterThan(phone.triangles);
    expect(desktop.triangles).toBeGreaterThan(laptop.triangles);
    expect(desktop.drawCalls).toBe(laptop.drawCalls);
    // colliders do not depend on the preset (clutter is never solid)
    expect(phone.colliders).toEqual(desktop.colliders);
    phone.dispose(); laptop.dispose(); desktop.dispose();
    disposeDormAssets();
  });

  it('setDaylight changes light intensities / colours but never the number of lights', () => {
    for (const quality of ['phone', 'laptop', 'desktop'] as const) {
      const b = buildDormFloor(layouts[0], 1, quality);
      const count = b.lights.length, types = b.lights.map((l) => l.type).join();
      b.setDaylight(1);
      const day = b.lights.map((l) => l.intensity);
      const winDay = ((b.group.getObjectByName('windows') as THREE.Mesh).material as THREE.MeshBasicMaterial).color.getHex();
      b.setDaylight(0);
      const night = b.lights.map((l) => l.intensity);
      const winNight = ((b.group.getObjectByName('windows') as THREE.Mesh).material as THREE.MeshBasicMaterial).color.getHex();
      expect(b.lights.length).toBe(count);
      expect(b.lights.map((l) => l.type).join()).toBe(types);
      expect(night).not.toEqual(day);
      expect(night[0]).toBeLessThan(day[0]);                     // hemisphere dims at night
      expect(night[1]).toBe(0);                                  // no sun at night
      expect(winNight).not.toBe(winDay);                         // dark windows
      for (const k of [NaN, -1, 2]) b.setDaylight(k);            // garbage is clamped, never throws
      b.dispose();
    }
    disposeDormAssets();
  });

  it('suites: no ceiling over the open-air walkway and a railing on its open side', () => {
    const suite = generateDormBuilding(FIXTURE_DORMS.find((d) => d.housingType === 'suite')!);
    const fl = suite.floors[1];
    const walk = fl.rooms.find((r) => r.kind === 'gallery')!;
    const b = buildDormFloor(suite, 1, 'laptop');
    const pos = b.ceiling.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const inside = x > walk.rect.x0 + 0.01 && x < walk.rect.x1 - 0.01 && z > walk.rect.z0 + 0.01 && z < walk.rect.z1 - 0.01;
      expect(inside).toBe(false);
    }
    // the shell has no full-height wall along the walkway's open edge: sample the top of the plate edge
    const shell = b.group.getObjectByName('shell') as THREE.Mesh;
    const sp = shell.geometry.getAttribute('position');
    let tallAtEdge = 0;
    for (let i = 0; i < sp.count; i++) if (Math.abs(sp.getZ(i) - (walk.rect.z1 + 0.06)) < 0.02 && sp.getY(i) > 2 && sp.getX(i) > 1 && sp.getX(i) < walk.rect.x1 - 1) tallAtEdge++;
    expect(tallAtEdge).toBe(0);
    b.dispose();
    disposeDormAssets();
  });
});
