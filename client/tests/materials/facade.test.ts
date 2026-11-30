import { describe, expect, it } from 'vitest';
import type { Building, XZ, Zone } from '../../../shared/types.ts';
import {
  createCampusVertexBuffers, facadeAttributes, facadeStyleFor, fillSurfaceAttributes, footprintWallSegments, hashId, ringArea,
} from '../../src/materials/facade.ts';
import { WindowStyle, windowColumns } from '../../src/materials/interiorMath.ts';
import { Tile } from '../../src/materials/tiles.ts';

const SQUARE: XZ[] = [[0, 0], [10, 0], [10, 6], [0, 6]];
function building(over: Partial<Building> = {}): Building {
  return { id: 'way/1', kind: 'university', footprint: SQUARE, height: 12, levels: 3, centroid: [5, 3], entrances: [], ...over };
}
function pointInRing(x: number, z: number, ring: readonly XZ[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

describe('footprintWallSegments', () => {
  it('gives outward unit normals for either winding', () => {
    for (const ring of [SQUARE, [...SQUARE].reverse()]) {
      const segs = footprintWallSegments(building({ footprint: ring }));
      expect(segs.length).toBe(4);
      for (const s of segs) {
        expect(Math.hypot(s.nx, s.nz)).toBeCloseTo(1, 9);
        const mx = (s.ax + s.bx) / 2, mz = (s.az + s.bz) / 2;
        expect(pointInRing(mx + s.nx * 0.1, mz + s.nz * 0.1, ring)).toBe(false);
        expect(pointInRing(mx - s.nx * 0.1, mz - s.nz * 0.1, ring)).toBe(true);
        expect(s.y0).toBe(0); expect(s.y1).toBe(12);
      }
    }
    expect(Math.sign(ringArea(SQUARE))).toBe(-Math.sign(ringArea([...SQUARE].reverse())));
  });

  it('courtyard (hole) walls face into the courtyard; baseY and minHeight shift the wall', () => {
    const hole: XZ[] = [[3, 2], [7, 2], [7, 4], [3, 4]];
    for (const h of [hole, [...hole].reverse()]) {
      const segs = footprintWallSegments(building({ holes: [h], minHeight: 3 }), 100);
      expect(segs.length).toBe(8);
      for (const s of segs.slice(4)) {
        const mx = (s.ax + s.bx) / 2, mz = (s.az + s.bz) / 2;
        expect(pointInRing(mx + s.nx * 0.1, mz + s.nz * 0.1, h)).toBe(true); // pointing into the hole
        expect(s.y0).toBe(103); expect(s.y1).toBe(112);
      }
    }
  });

  it('skips degenerate edges', () => {
    const segs = footprintWallSegments(building({ footprint: [[0, 0], [10, 0], [10, 0.01], [10, 6], [0, 6]] }));
    expect(segs.length).toBe(4);
  });
});

describe('facadeAttributes', () => {
  const b = building();
  for (const [label, ring] of [['positive winding', SQUARE], ['negative winding', [...SQUARE].reverse()]] as const) {
    it(`builds a consistent prism wall (${label})`, () => {
      const segs = footprintWallSegments({ ...b, footprint: ring as XZ[] });
      const f = facadeAttributes(b, segs);
      expect(f.count).toBe(16);
      expect(f.index.length).toBe(24);
      expect(f.position.length).toBe(48); expect(f.aUv.length).toBe(64); expect(f.aWinA.length).toBe(64);
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i], len = Math.hypot(s.bx - s.ax, s.bz - s.az);
        const v0 = i * 4;
        // vertex order: a-bottom, b-bottom, b-top, a-top
        expect([f.position[v0 * 3], f.position[v0 * 3 + 1], f.position[v0 * 3 + 2]]).toEqual([s.ax, 0, s.az]);
        expect([f.position[(v0 + 2) * 3], f.position[(v0 + 2) * 3 + 1], f.position[(v0 + 2) * 3 + 2]]).toEqual([s.bx, 12, s.bz]);
        // height coordinate and wall height
        expect(f.aUv[v0 * 4 + 1]).toBe(0); expect(f.aUv[(v0 + 3) * 4 + 1]).toBe(12);
        expect(f.aWinA[v0 * 4 + 2]).toBe(12);
        // u increases along T = up x N, by exactly the wall length
        const tx = s.nz, tz = -s.nx;
        const along = (s.bx - s.ax) * tx + (s.bz - s.az) * tz;
        const du = f.aUv[(v0 + 1) * 4] - f.aUv[v0 * 4];
        expect(Math.sign(du)).toBe(Math.sign(along));
        expect(Math.abs(du)).toBeCloseTo(len, 5);
        // local coordinate spans [0, len] in the same direction, segment length is constant on the quad
        const sA = f.aUv[v0 * 4 + 2], sB = f.aUv[(v0 + 1) * 4 + 2];
        expect(Math.min(sA, sB)).toBe(0); expect(Math.max(sA, sB)).toBeCloseTo(len, 5);
        expect(Math.sign(sB - sA)).toBe(Math.sign(along));
        for (let k = 0; k < 4; k++) expect(f.aUv[(v0 + k) * 4 + 3]).toBeCloseTo(len, 5);
        // top vertices repeat the bottom u / s
        expect(f.aUv[(v0 + 3) * 4]).toBe(f.aUv[v0 * 4]); expect(f.aUv[(v0 + 2) * 4 + 2]).toBe(f.aUv[(v0 + 1) * 4 + 2]);
        // triangles are counter-clockwise seen from outside
        for (let t = 0; t < 2; t++) {
          const [i0, i1, i2] = [f.index[i * 6 + t * 3], f.index[i * 6 + t * 3 + 1], f.index[i * 6 + t * 3 + 2]];
          const p = (v: number): [number, number, number] => [f.position[v * 3], f.position[v * 3 + 1], f.position[v * 3 + 2]];
          const [p0, p1, p2] = [p(i0), p(i1), p(i2)];
          const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
          const nx = e1[1] * e2[2] - e1[2] * e2[1], nz = e1[0] * e2[1] - e1[1] * e2[0];
          expect(nx * s.nx + nz * s.nz).toBeGreaterThan(0);
        }
      }
    });

    it(`keeps the perimeter coordinate continuous round corners (${label})`, () => {
      const segs = footprintWallSegments({ ...b, footprint: ring as XZ[] });
      const f = facadeAttributes(b, segs);
      for (let i = 0; i + 1 < segs.length; i++) {
        // b of segment i and a of segment i+1 are the same corner
        expect(f.aUv[(i * 4 + 1) * 4]).toBeCloseTo(f.aUv[((i + 1) * 4) * 4], 5);
      }
    });
  }

  it('writes per-building constants on every vertex and integer seeds below 65536 that differ per wall', () => {
    const segs = footprintWallSegments(b);
    const f = facadeAttributes(b, segs, { wallTile: Tile.BrickRed, trimTile: Tile.Stone, tint: [0.9, 0.8, 0.7], bay: 2.5, floorH: 4, winW: 0.5, winH: 0.4, sill: 0.3, windowStyle: WindowStyle.Arched, seed: 200 });
    const seeds = new Set<number>();
    for (let v = 0; v < f.count; v++) {
      expect(Array.from(f.aSurf.slice(v * 3, v * 3 + 3))).toEqual([Tile.BrickRed, 1, Tile.Stone]);
      expect(f.aTint[v * 3]).toBeCloseTo(0.9, 6); expect(f.aTint[v * 3 + 2]).toBeCloseTo(0.7, 6);
      expect(f.aWinA[v * 4]).toBe(2.5); expect(f.aWinA[v * 4 + 1]).toBe(4);
      expect(Array.from(f.aWinB.slice(v * 4, v * 4 + 4))).toEqual([0.5, Math.fround(0.4), Math.fround(0.3), WindowStyle.Arched]);
      const seed = f.aWinA[v * 4 + 3];
      expect(Number.isInteger(seed)).toBe(true);
      expect(seed).toBeGreaterThanOrEqual(0); expect(seed).toBeLessThan(65536);
      expect(Math.floor(seed / 256)).toBe(200);                                  // building seed is recoverable
      expect(seed).toBe(f.aWinA[(v - (v % 4)) * 4 + 3]);                          // constant on the quad
      seeds.add(seed);
    }
    expect(seeds.size).toBeGreaterThan(1);
    expect(f.normal[1]).toBe(0);
  });

  it('is deterministic', () => {
    const segs = footprintWallSegments(b);
    expect(facadeAttributes(b, segs)).toEqual(facadeAttributes(b, segs));
  });
});

describe('facadeStyleFor', () => {
  it('picks looks from kind / colour / name', () => {
    const royce = facadeStyleFor(building({ name: 'Royce Hall', color: '#c98f66', height: 35.6 }));
    expect(royce.wallTile).toBe(Tile.BrickBlend); expect(royce.trimTile).toBe(Tile.Stone);
    expect(royce.windowStyle).toBe(WindowStyle.Arched); expect(royce.roofTile).toBe(Tile.RoofTile);
    const hall = facadeStyleFor(building({ name: 'Boelter Hall', color: '#c98f66' }));
    expect([Tile.BrickBlend, Tile.BrickRed, Tile.BrickBuff]).toContain(hall.wallTile);
    expect(hall.windowStyle).toBe(WindowStyle.Punched);
    expect(facadeStyleFor(building({ kind: 'parking', color: '#a9a9a4' })).windowStyle).toBe(WindowStyle.None);
    const office = facadeStyleFor(building({ kind: 'office', color: '#c5bfb3' }));
    expect(office.wallTile).toBe(Tile.Glass); expect(office.windowStyle).toBe(WindowStyle.Curtain);
    const house = facadeStyleFor(building({ kind: 'house', color: '#e0d2ba', height: 6, levels: 2 }));
    expect(house.wallTile).toBe(Tile.Stucco);
    expect(house.tint[0]).toBeGreaterThanOrEqual(house.tint[2]);                   // warm colour -> warm tint
    expect(facadeStyleFor(building({ kind: 'hospital', color: '#cfc8ba' })).windowStyle).toBe(WindowStyle.Ribbon);
    expect(facadeStyleFor(building({ height: 2 })).windowStyle).toBe(WindowStyle.None); // too low for a window row
  });

  it('is deterministic per id, varies between ids, and keeps parameters sane', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const b = building({ id: `way/${i}`, color: '#c98f66', height: 8 + (i % 30), levels: 1 + (i % 9) });
      const s = facadeStyleFor(b);
      expect(s).toEqual(facadeStyleFor(b));
      expect(s.seed).toBe(hashId(b.id) & 255);
      expect(s.floorH).toBeGreaterThanOrEqual(2.9); expect(s.floorH).toBeLessThanOrEqual(5.2);
      expect(s.bay).toBeGreaterThan(2); expect(s.winW).toBeLessThan(1); expect(s.sill + s.winH).toBeLessThan(1);
      for (const c of s.tint) { expect(c).toBeGreaterThan(0.4); expect(c).toBeLessThan(1.2); }
      seen.add(s.seed);
    }
    expect(seen.size).toBeGreaterThan(100);
  });
});

describe('fillSurfaceAttributes', () => {
  it('marks vertices as world-projected with a tile, tint and AO', () => {
    const buf = createCampusVertexBuffers(5);
    fillSurfaceAttributes(buf, 1, 3, Tile.RoofTile, [0.5, 0.6, 0.7], 0.8);
    expect(Array.from(buf.aSurf.slice(3, 6))).toEqual([Tile.RoofTile, Math.fround(0.8), -1]);
    expect(buf.aWinB[1 * 4 + 3]).toBe(WindowStyle.World);
    expect(buf.aTint[3 * 3 + 1]).toBeCloseTo(0.6, 6);
    expect(buf.aWinB[0 * 4 + 3]).toBe(0); expect(buf.aWinB[4 * 4 + 3]).toBe(0); // untouched outside the range
  });
});

// Read the published zone without needing @types/node (the client tsconfig has none).
interface Fs { readFileSync(p: URL, enc: string): string; existsSync(p: URL): boolean }
const NODE_FS = ['node', 'fs'].join(':');
async function loadZone(): Promise<Zone | null> {
  const fs = (await import(/* @vite-ignore */ NODE_FS)) as Fs;
  const url = new URL('../../public/world/ucla.json', import.meta.url);
  return fs.existsSync(url) ? JSON.parse(fs.readFileSync(url, 'utf8')) as Zone : null;
}

describe('real data (world/ucla.json)', () => {
  it('every building yields finite, outward-facing wall data', async (ctx) => {
    const zone = await loadZone();
    if (!zone) { ctx.skip(); return; }
    let walls = 0, windowed = 0;
    const styles = new Set<number>(), tiles = new Set<number>();
    for (const b of zone.buildings) {
      const segs = footprintWallSegments(b);
      const style = facadeStyleFor(b);
      styles.add(style.windowStyle); tiles.add(style.wallTile);
      const f = facadeAttributes(b, segs, style);
      expect(f.count).toBe(segs.length * 4);
      for (const arr of [f.position, f.normal, f.aUv, f.aSurf, f.aTint, f.aWinA, f.aWinB]) {
        for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) throw new Error(`non-finite value in ${b.id}`);
      }
      for (const s of segs) {
        walls++;
        if (Math.abs(Math.hypot(s.nx, s.nz) - 1) > 1e-6) throw new Error(`normal not unit in ${b.id}`);
        if (style.windowStyle > 0 && windowColumns(Math.hypot(s.bx - s.ax, s.bz - s.az), style.bay) > 0) windowed++;
      }
    }
    expect(walls).toBeGreaterThan(5000);
    expect(windowed).toBeGreaterThan(1000);
    expect(styles.size).toBeGreaterThanOrEqual(4);   // none, punched, arched, ribbon (+ curtain)
    expect(tiles.size).toBeGreaterThanOrEqual(5);
  });
});
