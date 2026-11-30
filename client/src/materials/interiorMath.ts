// CPU reference implementation of the window-grid + interior-mapping maths used by the facade shader
// (shaders.ts). Pure; every function here has a line-for-line GLSL twin, so the tests on this file pin
// down the behaviour of the shader.
//
// WALL SPACE: x along the wall (to the viewer's right when looking at the wall from outside), y up,
// z INTO the building. The facade plane is z = 0. A window "cell" is one bay x one floor; its room is the
// box [0, bay] x [0, floorH] x [0, depth] behind the cell.

import { hash01 } from './noise.ts';

/** Window styles (per-vertex `aWinB.w`). Negative / zero styles have no windows. */
export const WindowStyle = {
  /** Not a facade: UV comes from the world position (roofs, ground). */
  World: -1,
  /** Wall with explicit metre UVs but no windows. */
  None: 0,
  /** Punched rectangular windows with frames, a transom and a sill. */
  Punched: 1,
  /** Punched windows with a semicircular head (Romanesque brick halls). */
  Arched: 2,
  /** Wide ribbon windows with regular mullions (concrete buildings). */
  Ribbon: 3,
  /** Floor-to-ceiling curtain-wall glazing. */
  Curtain: 4,
} as const;
export type WindowStyleId = (typeof WindowStyle)[keyof typeof WindowStyle];

/** Wall margin (m) kept free of windows at both ends of a wall segment. */
export const WIN_EDGE = 0.6;
/** Height (m) below the top of the wall that never carries a window row (parapet / cornice). */
export const WIN_PARAPET = 0.9;

export interface WindowGrid {
  /** Bay (cell) width, m. */
  bay: number;
  /** Floor-to-floor height, m. */
  floorH: number;
  /** Wall height, m. */
  wallH: number;
  /** Length of this wall segment, m. */
  segLen: number;
}

export interface WindowCell {
  /** False when the point is outside the window grid (wall margin, parapet, wall too short). */
  inGrid: boolean;
  col: number; row: number;
  cols: number; rows: number;
  /** Position inside the cell, metres from its lower-left corner. */
  x: number; y: number;
}
export function createWindowCell(): WindowCell { return { inGrid: false, col: 0, row: 0, cols: 0, rows: 0, x: 0, y: 0 }; }

/** Number of window columns that fit on a wall segment (centred, WIN_EDGE margin each side). */
export function windowColumns(segLen: number, bay: number): number {
  if (!(bay > 0) || !Number.isFinite(segLen)) return 0;   // also rejects NaN
  return Math.max(0, Math.floor((segLen - 2 * WIN_EDGE) / bay + 1e-3));
}
/** Number of window rows on a wall of height `wallH`. */
export function windowRows(wallH: number, floorH: number): number {
  if (!(floorH > 0) || !Number.isFinite(wallH)) return 0;
  return Math.max(0, Math.floor((wallH - WIN_PARAPET) / floorH + 1e-3));
}

/** Which window cell contains wall point (s along the segment, v above the wall base), and where in it. */
export function windowCell(s: number, v: number, g: WindowGrid, out: WindowCell = createWindowCell()): WindowCell {
  const cols = windowColumns(g.segLen, g.bay), rows = windowRows(g.wallH, g.floorH);
  if (cols < 1 || rows < 1 || !Number.isFinite(s) || !Number.isFinite(v)) {
    // no grid on this wall (too short / too low / degenerate parameters): never divide by a bad bay
    out.cols = cols; out.rows = rows; out.col = 0; out.row = 0; out.inGrid = false; out.x = 0; out.y = 0;
    return out;
  }
  const xs = (s - 0.5 * (g.segLen - cols * g.bay)) / g.bay, ys = v / g.floorH;
  const col = Math.floor(xs), row = Math.floor(ys);
  out.cols = cols; out.rows = rows; out.col = col; out.row = row;
  out.inGrid = cols >= 1 && col >= 0 && col < cols && row >= 0 && row < rows;
  out.x = (xs - col) * g.bay; out.y = (ys - row) * g.floorH;
  return out;
}

/**
 * Stable per-window random number in [0, 1). `seed` is the per-wall integer seed (0..65535) from
 * `facadeAttributes`; `salt` selects independent values (lit threshold, depth, blinds, ...).
 * Bit-identical to GLSL `campusHash(col, row, seed, salt)`.
 */
export function cellHash(col: number, row: number, seed: number, salt: number): number {
  return hash01(col, row, seed, salt);
}

/** Salts used by the shader, exported so tools/tests can reproduce a given window's look. */
export const CellSalt = { Lit: 1, Depth: 2, WallColor: 3, FloorColor: 4, BackFeature: 5, Furniture: 6, BlindOn: 7, BlindHeight: 8, LightTone: 9, TiltX: 10, TiltY: 11 } as const;

/**
 * Signed distance (m, negative inside) from p = (x, y) measured from the opening's lower-left corner to the
 * edge of a w x h window opening; `arched` gives it a semicircular head of radius w / 2.
 */
export function windowSdf(x: number, y: number, w: number, h: number, arched: boolean): number {
  const px = x - 0.5 * w;
  const r = 0.5 * w;
  if (arched && y > h - r) {
    return Math.max(Math.hypot(px, y - (h - r)) - r, -y);
  }
  return Math.max(Math.abs(px) - r, Math.max(-y, y - h));
}

/** Room faces, in the order the shader tests them. */
export const RoomWall = { Back: 0, Left: 1, Right: 2, Floor: 3, Ceiling: 4 } as const;
export type RoomWallId = (typeof RoomWall)[keyof typeof RoomWall];

export interface RoomHit { t: number; wall: RoomWallId; x: number; y: number; z: number; }
export function createRoomHit(): RoomHit { return { t: 0, wall: 0, x: 0, y: 0, z: 0 }; }

/**
 * World-space view direction -> wall-space ray direction. `view` points from the eye to the surface,
 * `normal` is the outward wall normal (horizontal). Tangent T = up x N, bitangent = up; z = -N.
 */
export function wallSpaceDir(vx: number, vy: number, vz: number, nx: number, nz: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const il = 1 / (Math.hypot(nx, nz) || 1);
  const ux = nx * il, uz = nz * il;
  out[0] = vx * uz - vz * ux;     // dot(view, T), T = (nz, 0, -nx)
  out[1] = vy;
  out[2] = -(vx * ux + vz * uz);  // into the wall
  return out;
}

/**
 * Interior mapping: intersect the ray starting on the glass at (px, py, 0) with direction (dx, dy, dz),
 * dz > 0, with the inside of the room box [0,w] x [0,h] x [0,depth]. Returns the nearest wall hit.
 * The ray parameter t is continuous in the ray (it is a min of three plane distances), which is what makes
 * the parallax free of seams where two walls meet.
 */
export function intersectRoom(px: number, py: number, dx: number, dy: number, dz: number, w: number, h: number, depth: number, out: RoomHit = createRoomHit()): RoomHit {
  const EPS = 1e-4;
  const ddx = Math.abs(dx) < EPS ? EPS : dx, ddy = Math.abs(dy) < EPS ? EPS : dy, ddz = Math.max(dz, EPS);
  const tx = ((ddx > 0 ? w : 0) - px) / ddx;
  const ty = ((ddy > 0 ? h : 0) - py) / ddy;
  const tz = depth / ddz;
  let t = tz, wall: RoomWallId = RoomWall.Back;
  if (tx < t) { t = tx; wall = ddx > 0 ? RoomWall.Right : RoomWall.Left; }
  if (ty < t) { t = ty; wall = ddy > 0 ? RoomWall.Ceiling : RoomWall.Floor; }
  out.t = t; out.wall = wall;
  out.x = px + ddx * t; out.y = py + ddy * t; out.z = ddz * t;
  return out;
}

/**
 * How lit a window is (0..1) for a given night factor: windows switch on one by one as `night` rises,
 * each at its own threshold; about 73 % end up lit at full night.
 */
export function litAmount(litHash: number, night: number): number {
  const e0 = litHash * 0.85;
  const t = Math.min(1, Math.max(0, (night * 0.62 - e0) / 0.1));
  return t * t * (3 - 2 * t);
}
