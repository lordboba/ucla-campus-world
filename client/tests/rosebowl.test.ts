import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Zone } from '../../shared/types.ts';
import { CollisionGrid } from '../src/world/collision.ts';
import {
  FIELD_LEN, FIELD_WID, MOUTH_ROW, MOUTH_T, RIM_H, ROW0_H, ROW_RISE, ROWS, SEAT_END, SEGMENTS, STAIR_T, StadiumModel, TUNNEL_CENTRES,
  TUNNEL_TOP, findPitch, findStadium, fitStadium, prepareStadiumZone, rowHeight, rowT, segmentKind,
} from '../src/rosebowl/model.ts';

const zone = JSON.parse(readFileSync(fileURLToPath(new URL('../public/world/rosebowl.json', import.meta.url)), 'utf8')) as Zone;
const prepared = prepareStadiumZone(zone)!;
const model = new StadiumModel(prepared.frame);
const mid = (i: number): number => StadiumModel.centrePhi(i);
const SEAT_SEG = 18, AISLE_SEG = 4, STAIR_SEG = 12, TUNNEL_SEG = 0;

describe('stadium fit (real rosebowl.json)', () => {
  it('finds the Rose Bowl and its pitch', () => {
    const st = findStadium(zone)!;
    expect(st.name).toMatch(/rose bowl/i);
    expect(st.id).toBe('relation/1640891');
    expect(findPitch(zone, st)?.kind).toBe('pitch');
  });
  it('fits a frame aligned with the pitch that holds a football field', () => {
    const f = prepared.frame;
    expect(Math.hypot(f.lx, f.lz)).toBeCloseTo(1, 6);
    expect(f.lx * f.wx + f.lz * f.wz).toBeCloseTo(0, 6);
    expect(f.lz).toBeGreaterThan(0.95);            // long axis roughly north-south
    expect(f.a0).toBeGreaterThan(FIELD_LEN / 2 + 5);
    expect(f.b0).toBeGreaterThan(FIELD_WID / 2 + 5);
    expect(f.A - f.a0).toBeGreaterThan(40);
    expect(f.B - f.b0).toBeGreaterThan(40);
    expect(f.A).toBeLessThan(160);
    // field corners are inside the field wall
    for (const su of [-1, 1]) for (const sv of [-1, 1]) {
      const p = model.toWorld(su * FIELD_LEN / 2, sv * FIELD_WID / 2);
      expect(model.param(p[0], p[1]).t).toBeLessThan(0);
    }
  });
  it('fitStadium falls back to the hole axis without a pitch', () => {
    const f = fitStadium(findStadium(zone)!, null);
    expect(Math.abs(f.lz)).toBeGreaterThan(0.9);
  });
  it('prepareStadiumZone strips the stadium and pitch but keeps the input intact', () => {
    expect(prepared.zone.buildings.length).toBe(zone.buildings.length - 1);
    expect(prepared.zone.buildings.includes(prepared.stadium)).toBe(false);
    expect(prepared.zone.areas.length).toBe(zone.areas.length - 1);
    expect(zone.buildings.includes(prepared.stadium)).toBe(true);
    expect(prepared.zone.busStops.length).toBeGreaterThanOrEqual(1);
  });
  it('returns null for a zone without a stadium', () => {
    expect(prepareStadiumZone({ ...zone, buildings: zone.buildings.filter((b) => b.kind !== 'stadium') })).toBeNull();
  });
});

describe('ellipse parametrisation', () => {
  it('param inverts point', () => {
    for (const t of [-0.3, 0, 0.2, 0.5, 0.84, 1, 1.4]) for (const phi of [0.1, 1.2, 2.5, 3.3, 4.4, 6.0]) {
      const p = model.point(t, phi), r = model.param(p[0], p[1]);
      expect(r.t).toBeCloseTo(t, 4);
      expect(r.phi).toBeCloseTo(phi, 4);
    }
  });
  it('segment layout: 4 tunnels of 3 wedges, 24 aisles of which 8 have field stairs', () => {
    const kinds = Array.from({ length: SEGMENTS }, (_, i) => segmentKind(i));
    expect(kinds.filter((k) => k === 'tunnel').length).toBe(12);
    expect(kinds.filter((k) => k === 'stairs').length).toBe(8);
    expect(kinds.filter((k) => k === 'aisle').length).toBe(16);
    for (const c of TUNNEL_CENTRES) expect(segmentKind(c)).toBe('tunnel');
    expect(segmentKind(SEGMENTS - 1)).toBe('tunnel');
    expect([segmentKind(SEAT_SEG), segmentKind(AISLE_SEG), segmentKind(STAIR_SEG), segmentKind(TUNNEL_SEG)]).toEqual(['seats', 'aisle', 'stairs', 'tunnel']);
  });
});

describe('height field', () => {
  const at = (t: number, seg: number, y = 0): number => { const p = model.point(t, mid(seg)); return model.groundAt(p[0], p[1], y); };
  it('field, outside and rim', () => {
    expect(model.groundAt(prepared.frame.cx, prepared.frame.cz)).toBe(0);
    expect(at(-0.2, SEAT_SEG)).toBe(0);
    expect(at(1.05, SEAT_SEG)).toBe(0);
    expect(at(0.9, SEAT_SEG)).toBeCloseTo(RIM_H, 6);
    expect(RIM_H).toBeGreaterThan(18);
    expect(RIM_H).toBeLessThan(24);
  });
  it('rows rise monotonically in steps of ROW_RISE', () => {
    let prev = -1;
    for (let k = 0; k < ROWS; k++) {
      const h = at((rowT(k) + rowT(k + 1)) / 2, SEAT_SEG);
      expect(h).toBeCloseTo(rowHeight(k), 6);
      if (k > 0) expect(h - prev).toBeCloseTo(ROW_RISE, 6);
      prev = h;
    }
    expect(at(0.001, SEAT_SEG)).toBeCloseTo(ROW0_H, 6);
  });
  it('field stairs climb to the first row in small steps', () => {
    const hs = [0.05, 0.4, 0.7, 0.95].map((q) => at(STAIR_T * (1 - q), STAIR_SEG));
    expect(hs[0]).toBeGreaterThan(0);
    expect(hs[3]).toBeCloseTo(ROW0_H, 6);
    for (let i = 1; i < hs.length; i++) expect(hs[i] - hs[i - 1]).toBeLessThanOrEqual(0.45);
    expect(at(STAIR_T * 0.5, SEAT_SEG)).toBe(0); // no stairs in front of a seat wedge
  });
  it('tunnels: ground level below, stands above', () => {
    expect(at(0.05, TUNNEL_SEG, 0)).toBe(0);                 // open cut
    expect(at(0.5, TUNNEL_SEG, 0)).toBe(0);                  // walking through
    expect(at(0.95, TUNNEL_SEG, 0)).toBe(0);
    expect(at(0.5, TUNNEL_SEG, 10)).toBeGreaterThan(TUNNEL_TOP); // on the stands over it
    expect(at(0.95, TUNNEL_SEG, RIM_H)).toBeCloseTo(RIM_H, 6);
    expect(rowHeight(MOUTH_ROW)).toBeGreaterThanOrEqual(TUNNEL_TOP);
    expect(at(MOUTH_T - 0.01, TUNNEL_SEG, 10)).toBe(0);      // the cut is open to the sky
  });
  it('describes locations', () => {
    const p = model.point(0.4, mid(SEAT_SEG));
    expect(model.describe(p[0], p[1], 8)).toMatch(/^Section 3 · Row \d+$/);
    expect(model.describe(prepared.frame.cx, prepared.frame.cz)).toBe('On the field');
    const q = model.point(0.5, 0);
    expect(model.describe(q[0], q[1], 0)).toBe('South tunnel');
    const out = model.point(1.3, 1);
    expect(model.describe(out[0], out[1])).toBeNull();
  });
});

describe('collision walls (CollisionGrid form)', () => {
  const grid = new CollisionGrid(16);
  const walls = model.walls();
  walls.forEach((w, i) => grid.add(w.ring, undefined, w.bottom, w.top, i));
  /** Walk in a straight line with the controller's sub-step; returns the final t. */
  const walk = (t0: number, t1: number, seg: number, y: (t: number) => number): number => {
    const a = model.point(t0, mid(seg)), b = model.point(t1, mid(seg));
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(len / 0.3);
    const pos = { x: a[0], z: a[1] };
    for (let i = 0; i < n; i++) {
      pos.x += (b[0] - a[0]) / n; pos.z += (b[1] - a[1]) / n;
      grid.resolveCircle(pos, 0.4, y(model.param(pos.x, pos.z).t));
    }
    return model.param(pos.x, pos.z).t;
  };
  it('every wall is a valid ring', () => {
    expect(walls.length).toBeGreaterThan(SEGMENTS);
    for (const w of walls) { expect(w.ring.length).toBe(4); expect(w.top).toBeGreaterThan(w.bottom); }
  });
  it('the field wall stops players at seat wedges, from both sides', () => {
    expect(walk(-0.1, 0.1, SEAT_SEG, () => 0)).toBeLessThan(0);
    expect(walk(0.05, -0.1, SEAT_SEG, () => ROW0_H)).toBeGreaterThan(0);
  });
  it('field stairs and tunnels are open', () => {
    expect(walk(-0.1, 0.1, STAIR_SEG, (t) => (t > 0 ? ROW0_H : 0))).toBeCloseTo(0.1, 2);
    expect(walk(1.1, -0.1, TUNNEL_SEG, () => 0)).toBeCloseTo(-0.1, 2);
    for (const c of TUNNEL_CENTRES) expect(walk(-0.1, 1.1, c, () => 0)).toBeCloseTo(1.1, 2);
  });
  it('the facade is closed elsewhere, also at rim height', () => {
    expect(walk(1.1, 0.9, SEAT_SEG, () => 0)).toBeGreaterThan(1);
    expect(walk(0.9, 1.1, SEAT_SEG, () => RIM_H)).toBeLessThan(1);
    expect(walk(0.9, 1.1, TUNNEL_SEG, () => RIM_H)).toBeLessThan(1);
  });
  it('people on the stands can cross over a tunnel but not fall into the open cut', () => {
    // sideways across the south tunnel at t = 0.5 (high above it)
    const a = model.point(0.5, mid(4)), b = model.point(0.5, mid(SEGMENTS - 4));
    const pos = { x: a[0], z: a[1] }, n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.3);
    for (let i = 0; i < n; i++) { pos.x += (b[0] - a[0]) / n; pos.z += (b[1] - a[1]) / n; grid.resolveCircle(pos, 0.4, 12); }
    expect(Math.hypot(pos.x - b[0], pos.z - b[1])).toBeLessThan(0.01);
    // down the stands towards the mouth: stopped by the head wall
    expect(walk(0.4, 0.0, TUNNEL_SEG, (t) => model.groundAt(...model.point(t, 0), 10))).toBeGreaterThanOrEqual(MOUTH_T - 0.001);
    // from a low row sideways into the cut: stopped by the tunnel side wall
    const s0 = model.point(0.05, mid(5)), s1 = model.point(0.05, mid(0));
    const q = { x: s0[0], z: s0[1] }, m = Math.ceil(Math.hypot(s1[0] - s0[0], s1[1] - s0[1]) / 0.3);
    for (let i = 0; i < m; i++) { q.x += (s1[0] - s0[0]) / m; q.z += (s1[1] - s0[1]) / m; grid.resolveCircle(q, 0.4, rowHeight(2)); }
    expect(segmentKind(StadiumModel.segmentOf(model.param(q.x, q.z).phi))).not.toBe('tunnel');
  });
  it('seat geometry is sane', () => { expect(SEAT_END).toBeLessThan(1); expect(ROW0_H + ROWS * ROW_RISE).toBeCloseTo(RIM_H, 9); });
});
