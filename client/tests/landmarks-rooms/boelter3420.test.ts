import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ROOM_3420, buildBoelter3420, type RoomCollider } from '../../src/landmarks/boelter3420.ts';
import { pointInRing } from '../../src/landmarks/_rooms_util.ts';


function blocked(cols: RoomCollider[], x: number, z: number, y = 1.0): boolean {
  return cols.some((c) => c.bottom <= y && c.top > y && pointInRing(x, z, c.ring));
}
/** Distance-inflated test: is a circle of radius r at (x,z) clear of every collider a standing player can hit? */
function clear(cols: RoomCollider[], x: number, z: number, r: number): boolean {
  for (const c of cols) {
    if (c.bottom >= 1.8) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of c.ring) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    const dx = Math.max(minX - x, 0, x - maxX), dz = Math.max(minZ - z, 0, z - maxZ);
    if (Math.hypot(dx, dz) < r) return false;
  }
  return true;
}

describe('Boelter 3420 room', () => {
  const room = buildBoelter3420({ quality: 'laptop' });

  it('wall colliders enclose the room with exactly one door gap', () => {
    const walls = room.colliders.filter((c) => c.tag === 'wall');
    const { minX, maxX, minZ, maxZ } = room.bounds;
    const off = ROOM_3420.wall / 2;              // sample down the middle of the wall thickness
    const L = minX - off, R = maxX + off, N = minZ - off, S = maxZ + off;
    const pts: [number, number][] = [];
    const step = 0.02;
    for (let x = L; x < R; x += step) pts.push([x, S]);
    for (let z = S; z > N; z -= step) pts.push([R, z]);
    for (let x = R; x > L; x -= step) pts.push([x, N]);
    for (let z = N; z < S; z += step) pts.push([L, z]);
    const open = pts.map(([x, z]) => !blocked(walls, x, z));
    let gaps = 0;
    const gapPts: [number, number][] = [];
    for (let i = 0; i < pts.length; i++) {
      if (open[i]) { gapPts.push(pts[i]!); if (!open[(i - 1 + pts.length) % pts.length]) gaps++; }
    }
    expect(gaps).toBe(1);
    const xs = gapPts.map((p) => p[0]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(ROOM_3420.doorWidth - 0.06);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(ROOM_3420.doorWidth + 0.001);
    expect((Math.max(...xs) + Math.min(...xs)) / 2).toBeCloseTo(room.door.pos[0], 1);
    for (const p of gapPts) expect(p[1]).toBeCloseTo(S);
    // the lintel closes the gap above head height
    expect(blocked(walls, 0, S, ROOM_3420.doorHeight + 0.2)).toBe(true);
  });

  it('spawn and every interactable are inside the room; interactables are reachable from the spawn', () => {
    const { minX, maxX, minZ, maxZ, minY, maxY } = room.bounds;
    const r = 0.3, cell = 0.1;
    const nx = Math.round((maxX - minX) / cell), nz = Math.round((maxZ - minZ) / cell);
    const free = new Uint8Array(nx * nz), seen = new Uint8Array(nx * nz);
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) free[i + j * nx] = clear(room.colliders, minX + (i + 0.5) * cell, minZ + (j + 0.5) * cell, r) ? 1 : 0;
    const [sx, , sz] = room.spawn;
    expect(sx).toBeGreaterThan(minX); expect(sx).toBeLessThan(maxX); expect(sz).toBeGreaterThan(minZ); expect(sz).toBeLessThan(maxZ);
    const si = Math.floor((sx - minX) / cell), sj = Math.floor((sz - minZ) / cell);
    expect(free[si + sj * nx]).toBe(1);
    const queue = [si + sj * nx]; seen[queue[0]!] = 1;
    while (queue.length) {
      const k = queue.pop()!; const i = k % nx, j = (k - i) / nx;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const a = i + di, b2 = j + dj;
        if (a < 0 || b2 < 0 || a >= nx || b2 >= nz) continue;
        const kk = a + b2 * nx;
        if (free[kk] && !seen[kk]) { seen[kk] = 1; queue.push(kk); }
      }
    }
    expect(room.interactables.map((i) => i.kind).sort()).toEqual(['imp', 'plaque', 'stamp', 'teletype']);
    expect(new Set(room.interactables.map((i) => i.id)).size).toBe(room.interactables.length);
    const walls = room.colliders.filter((c) => c.tag === 'wall');
    const shell = new THREE.Box3().setFromObject(room.group.getObjectByName('room')!);
    for (const it of room.interactables) {
      const [x, y, z] = it.pos;
      expect(x).toBeGreaterThanOrEqual(minX); expect(x).toBeLessThanOrEqual(maxX);
      expect(z).toBeGreaterThanOrEqual(minZ); expect(z).toBeLessThanOrEqual(maxZ);
      expect(y).toBeGreaterThanOrEqual(minY); expect(y).toBeLessThanOrEqual(maxY);
      expect(blocked(walls, x, z, y)).toBe(false);
      // anchored on visible geometry, not floating outside it
      expect(shell.containsPoint(new THREE.Vector3(x, y, z)), it.id).toBe(true);
      expect(it.radius).toBeGreaterThan(0); expect(it.radius).toBeLessThanOrEqual(8);
      expect(it.prompt.length).toBeGreaterThan(3);
      let best = Infinity;
      for (let k = 0; k < seen.length; k++) {
        if (!seen[k]) continue;
        const i = k % nx, j = (k - i) / nx;
        best = Math.min(best, Math.hypot(minX + (i + 0.5) * cell - x, minZ + (j + 0.5) * cell - z));
      }
      // a standing spot comfortably inside the interaction radius, reachable on foot from the door
      expect(best, it.id).toBeLessThan(it.radius * 0.6);
    }
  });

  it('the door threshold is walkable and the spawn stands one metre inside, facing into the room', () => {
    for (let z = -1; z <= 0.4; z += 0.05) expect(clear(room.colliders, 0, z, 0.3)).toBe(true);
    const [sx, , sz] = room.spawn;
    expect(sx).toBeCloseTo(room.door.pos[0] - Math.sin(room.door.facing));
    expect(sz).toBeCloseTo(room.door.pos[2] - Math.cos(room.door.facing));
  });

  it('stamp token bobs and hides when collected; lights option removes the lights; dispose detaches and later calls are harmless', () => {
    const r = buildBoelter3420({ quality: 'phone', lights: false, plaqueText: 'Injected text.' });
    let lightCount = 0;
    r.group.traverse((o) => { if ((o as THREE.Light).isLight) lightCount++; });
    expect(lightCount).toBe(0);
    const token = r.group.getObjectByName('stamp-token')!;
    const y0 = token.position.y;
    r.update(0.016, 0.4);
    expect(token.position.y).not.toBe(y0);
    r.setStampCollected(true);
    expect(token.visible).toBe(false);
    const parent = new THREE.Group(); parent.add(r.group);
    r.dispose();
    expect(r.group.parent).toBeNull();
    r.update(0.016, 1); r.setPlaqueText('x'); r.setStampCollected(false); r.dispose();
    let withLights = 0;
    room.group.traverse((o) => { if ((o as THREE.Light).isLight) withLights++; });
    expect(withLights).toBeGreaterThan(0);
  });
});
