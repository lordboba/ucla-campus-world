import { describe, expect, it } from 'vitest';
import {
  CellSalt, RoomWall, WIN_EDGE, WIN_PARAPET, cellHash, createRoomHit, createWindowCell, intersectRoom, litAmount, wallSpaceDir,
  windowCell, windowColumns, windowRows, windowSdf,
} from '../../src/materials/interiorMath.ts';

const W = 3.2, H = 3.6, D = 5;
// Regression pins for cellHash (24-bit fractions; the GLSL twin campusHash must give the same numbers).
const PINS = [0.8689521551132202, 0.9067406058311462, 0.04900944232940674];

describe('window grid', () => {
  const g = { bay: 3, floorH: 3.5, wallH: 15, segLen: 20 };

  it('fits whole bays between the edge margins and whole floors under the parapet', () => {
    expect(windowColumns(20, 3)).toBe(Math.floor((20 - 2 * WIN_EDGE) / 3));   // 6
    expect(windowColumns(3 + 2 * WIN_EDGE, 3)).toBe(1);
    expect(windowColumns(3 + 2 * WIN_EDGE - 0.05, 3)).toBe(0);
    expect(windowColumns(0.5, 3)).toBe(0);
    expect(windowRows(15, 3.5)).toBe(Math.floor((15 - WIN_PARAPET) / 3.5));   // 4
    expect(windowRows(3.5 + WIN_PARAPET, 3.5)).toBe(1);
    expect(windowRows(2, 3.5)).toBe(0);
  });

  it('centres the grid on the wall segment and reports cell-local metres', () => {
    const c = windowCell(10, 1, g);
    // 6 columns of 3 m on a 20 m wall: 1 m spare on each side; s = 10 is the boundary of columns 2|3
    expect(c.cols).toBe(6); expect(c.rows).toBe(4);
    expect(c.inGrid).toBe(true);
    expect(c.col).toBe(3); expect(c.row).toBe(0);
    expect(c.x).toBeCloseTo(0, 9); expect(c.y).toBeCloseTo(1, 9);
    const mid = windowCell(1 + 1.5, 3.5 * 2 + 1.75, g);
    expect([mid.col, mid.row]).toEqual([0, 2]);
    expect(mid.x).toBeCloseTo(1.5, 9); expect(mid.y).toBeCloseTo(1.75, 9);
    // symmetric: mirrored s lands in the mirrored column at the mirrored x
    const a = windowCell(4.3, 5, g), b = windowCell(20 - 4.3, 5, g);
    expect(a.col + b.col).toBe(a.cols - 1);
    expect(a.x + b.x).toBeCloseTo(g.bay, 9);
  });

  it('is outside the grid in the margins, above the last full floor and on short walls', () => {
    expect(windowCell(0.5, 1, g).inGrid).toBe(false);
    expect(windowCell(19.5, 1, g).inGrid).toBe(false);
    expect(windowCell(10, 14.2, g).inGrid).toBe(false);          // 4 floors = 14 m; above is parapet
    expect(windowCell(10, 13.9, g).inGrid).toBe(true);
    expect(windowCell(1, 1, { ...g, segLen: 2.5 }).inGrid).toBe(false);
    const out = createWindowCell();
    expect(windowCell(10, 1, g, out)).toBe(out);                 // no allocation when a target is passed
  });
});

describe('cell hashing', () => {
  it('is stable: pinned values (the shader must reproduce these bit for bit)', () => {
    expect(cellHash(0, 0, 0, 0)).toBe(0);
    const pins = [cellHash(1, 2, 3, 4), cellHash(5, 0, 40000, CellSalt.Lit), cellHash(0, 7, 65535, CellSalt.Depth)];
    expect(pins).toEqual(PINS);
    // same inputs -> same output, every time
    for (let i = 0; i < 50; i++) expect(cellHash(i, i + 1, 777, 2)).toBe(cellHash(i, i + 1, 777, 2));
  });

  it('decorrelates neighbouring cells, seeds and salts', () => {
    const seen = new Set<number>();
    for (let c = 0; c < 12; c++) for (let r = 0; r < 8; r++) for (const seed of [1, 2, 513]) for (const salt of [1, 2]) seen.add(cellHash(c, r, seed, salt));
    expect(seen.size).toBeGreaterThan(12 * 8 * 3 * 2 - 3);
    // neighbouring columns are not correlated (lag-1 correlation near 0)
    let sxy = 0, sx = 0, sxx = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) { const a = cellHash(i, 3, 99, 1), b = cellHash(i + 1, 3, 99, 1); sxy += a * b; sx += a; sxx += a * a; }
    const mean = sx / n, cov = sxy / n - mean * mean, varr = sxx / n - mean * mean;
    expect(Math.abs(cov / varr)).toBeLessThan(0.06);
    expect(mean).toBeGreaterThan(0.47); expect(mean).toBeLessThan(0.53);
  });
});

describe('window opening shape', () => {
  it('rectangular sdf: negative inside, zero on the edge, positive outside, in metres', () => {
    expect(windowSdf(0.6, 0.9, 1.2, 1.8, false)).toBeCloseTo(-0.6, 9);
    expect(windowSdf(0, 0.9, 1.2, 1.8, false)).toBeCloseTo(0, 9);
    expect(windowSdf(-0.25, 0.9, 1.2, 1.8, false)).toBeCloseTo(0.25, 9);
    expect(windowSdf(0.6, 2.0, 1.2, 1.8, false)).toBeCloseTo(0.2, 9);
    expect(windowSdf(0.6, -0.1, 1.2, 1.8, false)).toBeCloseTo(0.1, 9);
  });

  it('arched sdf: semicircular head of radius w/2, straight jambs below the springline', () => {
    const w = 1.2, h = 2.0, r = 0.6;
    expect(windowSdf(0.6, h, w, h, true)).toBeCloseTo(0, 9);                  // crown of the arch
    expect(windowSdf(0.0, h, w, h, true)).toBeGreaterThan(0);                 // the corner is cut away
    expect(windowSdf(0.0, h, w, h, false)).toBeCloseTo(0, 9);
    expect(windowSdf(0.6 + r * Math.SQRT1_2, h - r + r * Math.SQRT1_2, w, h, true)).toBeCloseTo(0, 9); // on the arc
    expect(windowSdf(0.3, 0.5, w, h, true)).toBeCloseTo(windowSdf(0.3, 0.5, w, h, false), 9);          // below springline
    expect(windowSdf(0.6, h - r, w, h, true)).toBeLessThan(0);
  });
});

describe('wall-space ray', () => {
  it('maps world view directions into (right, up, into-wall)', () => {
    // south-facing wall (outward normal +z); viewer south of it looking north
    expect(wallSpaceDir(0, 0, -1, 0, 1)).toEqual([0, 0, 1].map((v) => v + 0));
    // looking north-east: travelling right (+x) along the wall
    const d = wallSpaceDir(Math.SQRT1_2, 0, -Math.SQRT1_2, 0, 1);
    expect(d[0]).toBeCloseTo(Math.SQRT1_2, 9); expect(d[2]).toBeCloseTo(Math.SQRT1_2, 9);
    // east-facing wall (normal +x), viewer east of it: right is -z (north)
    const e = wallSpaceDir(-0.8, 0.6, 0, 1, 0);
    expect(e[0]).toBeCloseTo(0, 9); expect(e[1]).toBeCloseTo(0.6, 9); expect(e[2]).toBeCloseTo(0.8, 9);
    const n = wallSpaceDir(0, 0, -1, 1, 0);
    expect(n[0]).toBeCloseTo(1, 9); expect(n[2]).toBeCloseTo(0, 9);
    // length is preserved (orthonormal frame), also for a non-unit normal
    const q = wallSpaceDir(0.3, -0.5, -0.81, 3, 4);
    expect(Math.hypot(q[0], q[1], q[2])).toBeCloseTo(Math.hypot(0.3, 0.5, 0.81), 9);
  });
});

describe('interior mapping (ray / room box)', () => {
  it('a ray straight into the wall hits the back wall at the room depth', () => {
    const h = intersectRoom(1.0, 1.5, 0, 0, 1, W, H, D);
    expect(h.wall).toBe(RoomWall.Back);
    expect(h.t).toBeCloseTo(D, 9);
    expect(h.x).toBeCloseTo(1.0, 3); expect(h.y).toBeCloseTo(1.5, 3); expect(h.z).toBeCloseTo(D, 9);
  });

  it('hits the wall the ray is heading for', () => {
    const n = (x: number, y: number, z: number): [number, number, number] => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; };
    const cases: [[number, number, number], number][] = [
      [n(2, 0, 1), RoomWall.Right], [n(-2, 0, 1), RoomWall.Left], [n(0, 2, 1), RoomWall.Ceiling], [n(0, -2, 1), RoomWall.Floor],
      [n(0.1, 0.1, 1), RoomWall.Back], [n(3, 1, 1), RoomWall.Right], [n(-1, -3, 1), RoomWall.Floor],
    ];
    for (const [d, wall] of cases) {
      const h = intersectRoom(W / 2, H / 2, d[0], d[1], d[2], W, H, D);
      expect(h.wall, `dir ${d}`).toBe(wall);
    }
    // from near the left edge a shallow rightward ray still reaches the back wall; from near the right edge it does not
    expect(intersectRoom(0.2, 1.8, 0.4, 0, 0.9165, W, H, D).wall).toBe(RoomWall.Back);
    expect(intersectRoom(3.0, 1.8, 0.4, 0, 0.9165, W, H, D).wall).toBe(RoomWall.Right);
  });

  it('every hit lies on the surface of the room box, in front of the glass', () => {
    const out = createRoomHit();
    for (let i = 0; i < 2000; i++) {
      const px = cellHash(i, 0, 1, 1) * W, py = cellHash(i, 0, 1, 2) * H;
      const a = (cellHash(i, 0, 1, 3) - 0.5) * 3, b = (cellHash(i, 0, 1, 4) - 0.5) * 3;
      const l = Math.hypot(a, b, 1);
      const h = intersectRoom(px, py, a / l, b / l, 1 / l, W, H, D, out);
      expect(h.t).toBeGreaterThan(0);
      expect(h.x).toBeGreaterThanOrEqual(-1e-6); expect(h.x).toBeLessThanOrEqual(W + 1e-6);
      expect(h.y).toBeGreaterThanOrEqual(-1e-6); expect(h.y).toBeLessThanOrEqual(H + 1e-6);
      expect(h.z).toBeGreaterThanOrEqual(0); expect(h.z).toBeLessThanOrEqual(D + 1e-6);
      const onFace = [Math.abs(h.z - D), Math.abs(h.x), Math.abs(h.x - W), Math.abs(h.y), Math.abs(h.y - H)];
      expect(onFace[h.wall]).toBeLessThan(1e-6);
      expect(Math.min(...onFace)).toBeLessThan(1e-6);
    }
  });

  it('depth is continuous as the view sweeps across wall boundaries (no parallax seams)', () => {
    // sweep the horizontal view angle from -80 to +80 degrees in fine steps and the entry point across the window
    const steps = 4000;
    for (const py of [0.4, 1.8, 3.3]) {
      for (const pitch of [-0.5, 0, 0.35]) {
        let prev = intersectRoom(1.6, py, Math.sin(-1.4), pitch, Math.cos(-1.4), W, H, D);
        let prevT = prev.t, prevX = prev.x, prevY = prev.y, prevZ = prev.z;
        const walls = new Set<number>([prev.wall]);
        for (let i = 1; i <= steps; i++) {
          const a = -1.4 + (2.8 * i) / steps;
          const h = intersectRoom(1.6, py, Math.sin(a), pitch, Math.cos(a), W, H, D);
          walls.add(h.wall);
          expect(Math.abs(h.t - prevT)).toBeLessThan(0.05);
          expect(Math.hypot(h.x - prevX, h.y - prevY, h.z - prevZ)).toBeLessThan(0.05);
          prevT = h.t; prevX = h.x; prevY = h.y; prevZ = h.z;
        }
        // the level sweep through the middle of the room really crosses both vertical corners
        if (pitch === 0) expect([...walls].sort()).toEqual([RoomWall.Back, RoomWall.Left, RoomWall.Right]);
      }
    }
    // and across the entry point (moving along the window at a fixed oblique view)
    let prev = intersectRoom(0, 1.2, 0.6, 0.1, 0.79, W, H, D).t;
    for (let i = 1; i <= 1000; i++) {
      const t = intersectRoom((W * i) / 1000, 1.2, 0.6, 0.1, 0.79, W, H, D).t;
      expect(Math.abs(t - prev)).toBeLessThan(0.02);
      prev = t;
    }
  });

  it('parallax: at a grazing view the hit point shifts sideways much more than at a frontal view', () => {
    const frontal = intersectRoom(1.6, 1.8, 0.05, 0, 0.9987, W, H, D);
    const grazing = intersectRoom(1.6, 1.8, 0.9, 0, 0.4359, W, H, D);
    expect(frontal.x - 1.6).toBeLessThan(0.3);
    expect(grazing.wall).toBe(RoomWall.Right);
    expect(grazing.x - 1.6).toBeCloseTo(1.6, 6);
    expect(grazing.z).toBeLessThan(frontal.z);
  });

  it('degenerate directions do not produce NaN', () => {
    for (const d of [[0, 0, 1], [1, 0, 0], [0, 1, 0], [0, 0, 0], [1e-9, -1e-9, 1e-9]]) {
      const h = intersectRoom(1, 1, d[0], d[1], d[2], W, H, D);
      for (const v of [h.t, h.x, h.y, h.z]) expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe('lights at night', () => {
  it('no window is lit by day; windows switch on monotonically; about 73 % are lit at full night', () => {
    let litNight = 0, litDusk = 0;
    const n = 5000;
    for (let i = 0; i < n; i++) {
      const h = cellHash(i % 40, Math.floor(i / 40), 4242, CellSalt.Lit);
      expect(litAmount(h, 0)).toBe(0);
      let prev = 0;
      for (let k = 0; k <= 10; k++) { const v = litAmount(h, k / 10); expect(v).toBeGreaterThanOrEqual(prev); prev = v; }
      if (litAmount(h, 1) > 0.5) litNight++;
      if (litAmount(h, 0.5) > 0.5) litDusk++;
    }
    expect(litNight / n).toBeGreaterThan(0.6); expect(litNight / n).toBeLessThan(0.75);
    expect(litDusk).toBeLessThan(litNight);
    expect(litDusk / n).toBeGreaterThan(0.2);
  });
});
