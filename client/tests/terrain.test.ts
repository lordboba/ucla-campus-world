import { describe, expect, it } from 'vitest';
import { Terrain, type TerrainMeta } from '../src/world/terrain.ts';

function bumpy(): Terrain {
  const nx = 6, nz = 5, cell = 3;
  const h = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = Math.sin(i * 1.3) * 2 + j * 0.7 + (i * j) % 3;
  const meta: TerrainMeta = { zone: 't', file: 't.bin', cell, x0: -5, z0: 10, nx, nz, h0: 100, scale: 0.01, bases: { 'way/1': 4.5 } };
  return new Terrain(meta, h);
}

describe('Terrain', () => {
  it('passes through the grid nodes and clamps outside', () => {
    const t = bumpy();
    for (let j = 0; j < t.nz; j++) for (let i = 0; i < t.nx; i++) expect(t.heightAt(t.x0 + i * t.cell, t.z0 + j * t.cell)).toBeCloseTo(t.node(i, j), 5);
    expect(t.heightAt(-1000, -1000)).toBeCloseTo(t.node(0, 0), 5);
    expect(t.heightAt(1000, 1000)).toBeCloseTo(t.node(t.nx - 1, t.nz - 1), 5);
  });

  it('is flat inside each triangle (linear along any segment within one)', () => {
    const t = bumpy();
    // lower triangle of cell (1, 1): u >= v
    const x = (u: number) => t.x0 + (1 + u) * t.cell, z = (v: number) => t.z0 + (1 + v) * t.cell;
    const a = t.heightAt(x(0.9), z(0.1)), b = t.heightAt(x(0.5), z(0.3)), m = t.heightAt(x(0.7), z(0.2));
    expect(m).toBeCloseTo((a + b) / 2, 5);
  });

  it('drapes a flat triangle exactly onto the surface, keeping its area', () => {
    const t = bumpy();
    const tri = [-4, 11, 9, 12.5, 2, 21.7];
    const area = (p: number[]) => Math.abs((p[2] - p[0]) * (p[5] - p[1]) - (p[4] - p[0]) * (p[3] - p[1])) / 2;
    let sum = 0, n = 0, worst = 0;
    const corners: number[] = [];
    t.drape(tri, (x, y, z) => {
      worst = Math.max(worst, Math.abs(y - t.heightAt(x, z)));
      corners.push(x, z); n++;
      if (corners.length === 6) { sum += area(corners); corners.length = 0; }
    });
    expect(n % 3).toBe(0);
    expect(n).toBeGreaterThan(9);
    expect(worst).toBeLessThan(1e-4);
    expect(sum).toBeCloseTo(area(tri), 4);
  });

  it('gives building bases from the file, else the ground at a point', () => {
    const t = bumpy();
    expect(t.baseOf('way/1')).toBe(4.5);
    expect(t.baseOf('way/2', [1, 13])).toBeCloseTo(t.heightAt(1, 13), 6);
    expect(Terrain.flat().heightAt(5, 5)).toBe(0);
  });
});
