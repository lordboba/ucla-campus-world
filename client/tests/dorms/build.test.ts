// Colliders, interactables and the mesh builder (runs without DOM/WebGL: no plate atlas in node).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  FIXTURE_DORMS, buildDormFloor, buildFloorCollider, computeWalls, disposeDormAssets, doorInside, floorColliderBoxes, floorInteractables,
  furnitureRect, generateDormBuilding, isSolid,
} from '../../src/dorms/index.ts';
import type { DormLayout } from '../../src/dorms/index.ts';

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
  it('builds every fixture floor in a few draw calls and disposes cleanly', () => {
    for (const layout of layouts) layout.floors.forEach((fl, fi) => {
      const phone = buildDormFloor(layout, fi, 'phone');
      expect(phone.drawCalls).toBeLessThanOrEqual(4);
      expect(phone.group.children.filter((o) => (o as THREE.Mesh).isMesh)).toHaveLength(phone.drawCalls);
      expect(phone.lights.filter((l) => (l as THREE.PointLight).isPointLight)).toHaveLength(0);
      const laptop = buildDormFloor(layout, fi, 'laptop');
      expect(laptop.drawCalls, `${layout.dormId} F${fi}`).toBeLessThanOrEqual(16);
      expect(laptop.lights.filter((l) => (l as THREE.PointLight).isPointLight)).toHaveLength(3);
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
        if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh) continue;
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
    disposeDormAssets();
  });

  it('desktop uses more lights, same geometry; invalid floor index throws', () => {
    const d = buildDormFloor(layouts[0], 1, 'desktop');
    expect(d.lights.filter((l) => (l as THREE.PointLight).isPointLight)).toHaveLength(5);
    expect(d.ceiling.name).toBe('ceiling');
    d.dispose();
    expect(() => buildDormFloor(layouts[0], 99, 'laptop')).toThrow();
  });
});
