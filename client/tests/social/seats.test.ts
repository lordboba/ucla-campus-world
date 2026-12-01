import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Poi, PoiFile } from '../../../shared/types.ts';
import { parseC2SSocial } from '../../../shared/social.ts';
import { createPose, poseIsFinite } from '../../src/social/pose.ts';
import {
  SEAT_REACH, SIT_DOWN_S, STAND_UP_S, SeatOccupancy, SitController, seatInteractables, seatNetId, seatedPose, seatedTransform, seatsFromPois,
  selectSeat, sitCameraHint, standUpPosition, type Seat,
} from '../../src/social/seats.ts';

const seat = (id: string, x: number, z: number, y = 0, facing = 0): Seat => ({ id, pos: [x, y, z], facing });

describe('selectSeat', () => {
  const seats = [seat('a', 0, 0), seat('b', 1, 0), seat('c', 5, 0), seat('up', 0.2, 0, 4)];
  it('picks the nearest free seat within reach on the right storey', () => {
    expect(selectSeat(seats, { x: 0.4, z: 0 })?.id).toBe('up');     // without y every storey counts
    expect(selectSeat(seats, { x: 0.4, y: 0, z: 0 })?.id).toBe('a');
    expect(selectSeat(seats, { x: 0.6, y: 0, z: 0 })?.id).toBe('b');
    expect(selectSeat(seats, { x: 5 + SEAT_REACH + 0.1, y: 0, z: 0 })).toBeNull();
    expect(selectSeat(seats, { x: 5 + SEAT_REACH - 0.1, y: 0, z: 0 })?.id).toBe('c');
    expect(selectSeat(seats, { x: 0.1, y: 4.2, z: 0 })?.id).toBe('up');
    expect(selectSeat(seats, { x: 0.1, y: 0, z: 0, reach: 0.05 })).toBeNull();
    expect(selectSeat([seat('a', 0, 0)], { x: 0, z: 0, reach: 0 })?.id).toBe('a');
    expect(selectSeat(seats, { x: 0.1, y: 0, z: 0, occupied: new Set(['a']) })?.id).toBe('b');
    expect(selectSeat(seats, { x: 0.1, y: 0, z: 0, occupied: (id) => id === 'a' || id === 'b' })).toBeNull();
    expect(selectSeat([], { x: 0, z: 0 })).toBeNull();
    expect(selectSeat(seats, { x: NaN, z: 0 })).toBeNull();
  });
  it('prefers the seat in front when two are about equally near, with a stable tie-break', () => {
    const two = [seat('n', 0, -1), seat('s', 0, 1.05)];
    expect(selectSeat(two, { x: 0, z: -0.04 })?.id).toBe('n');
    expect(selectSeat(two, { x: 0, z: -0.04, yaw: Math.PI })?.id).toBe('s');   // facing south
    expect(selectSeat([seat('a', 0, 0)], { x: 0, z: 0, yaw: NaN })?.id).toBe('a');
    expect(selectSeat([seat('z', 1, 0), seat('y', -1, 0)], { x: 0, z: 0 })?.id).toBe('y');
  });
});

describe('seats from POIs', () => {
  const pois: Poi[] = [
    { id: 'node/1', kind: 'bench', zone: 'ucla', pos: [10, 20] },
    { id: 'node/2', kind: 'picnic_table', zone: 'ucla', pos: [30, 40] },
    { id: 'node/3', kind: 'outdoor_seating', zone: 'ucla', pos: [50, 60] },
    { id: 'node/4', kind: 'bench', zone: 'rosebowl', pos: [0, 0] },
    { id: 'node/5', kind: 'cafe', zone: 'ucla', pos: [0, 0], name: 'Cafe' },
    { id: 'way/6', kind: 'outdoor_seating', zone: 'ucla', pos: [70, 80], ring: [[69, 79], [71, 79], [71, 81], [69, 81]] },
  ];
  it('makes 2 seats per bench, 4 per picnic table, 2 per seating set, 1 per area, only for the zone, rotated with the bench yaw', () => {
    const seats = seatsFromPois(pois, { zone: 'ucla', groundAt: (x) => x / 10, placement: () => ({ yaw: 0 }) });
    expect(seats.map((s) => s.id)).toEqual(['node/1:l', 'node/1:r', 'node/2:a0', 'node/2:a1', 'node/2:b0', 'node/2:b1', 'node/3:a', 'node/3:b', 'way/6:0']);
    const [l, r] = seats;
    expect(l.pos[0]).toBeCloseTo(10 - 0.42, 6); expect(r.pos[0]).toBeCloseTo(10 + 0.42, 6);
    expect(l.pos[2]).toBeCloseTo(20 - 0.3, 6);             // in front (north) of the bench at yaw 0
    expect(l.pos[1]).toBeCloseTo(l.pos[0] / 10, 6);        // seated on the ground height
    expect(l.facing).toBe(0);
    const a0 = seats[2], b0 = seats[4];                    // picnic sitters face each other across the table
    expect(Math.abs(a0.facing - b0.facing)).toBeCloseTo(Math.PI, 6);
    expect(a0.pos[2]).toBeGreaterThan(40); expect(b0.pos[2]).toBeLessThan(40);
    expect(seatsFromPois(pois, { zone: 'rosebowl' })).toHaveLength(2);
    const [wl, wr] = seatsFromPois([pois[0]], { zone: 'ucla', placement: () => ({ yaw: Math.PI / 2 }) });   // facing west
    expect(wl.pos[0]).toBeCloseTo(10 - 0.3, 6); expect(wr.pos[0]).toBeCloseTo(10 - 0.3, 6);
    expect(Math.abs(wl.pos[2] - wr.pos[2])).toBeCloseTo(0.84, 6);
    const nanGround = seatsFromPois([pois[0]], { zone: 'ucla', groundAt: () => NaN, placement: () => null });
    expect(nanGround).toHaveLength(2); expect(nanGround.every((x) => x.pos.every(Number.isFinite))).toBe(true);
  });
  it('covers the real pois.json: every seat is finite, unique and has a valid network id', () => {
    let file: PoiFile;
    try { file = JSON.parse(readFileSync(fileURLToPath(new URL('../../public/world/pois.json', import.meta.url)), 'utf8')) as PoiFile; } catch { return; }
    const seats = seatsFromPois(file.pois, { zone: 'ucla' });
    expect(seats.length).toBeGreaterThan(100);
    const ids = new Set<string>();
    for (const s of seats) {
      expect(s.pos.every(Number.isFinite) && Number.isFinite(s.facing)).toBe(true);
      const net = seatNetId('ucla', null, s.id);
      expect(parseC2SSocial({ t: 'social:sit', seat: net })).toEqual({ t: 'social:sit', seat: net });
      ids.add(net);
    }
    expect(ids.size).toBe(seats.length);
  });
});

describe('seat helpers', () => {
  it('interactables skip occupied seats and carry the seat; net ids are namespaced per zone and interior', () => {
    const seats = [seat('a', 1, 2), { ...seat('b', 3, 4), label: 'bench' }];
    expect(seatInteractables(seats, 'scene-x', new Set(['a']))).toEqual([{ id: 'seat:b', kind: 'seat', x: 3, z: 4, radius: SEAT_REACH, prompt: 'Sit — bench', owner: 'scene-x', data: { seat: seats[1] } }]);
    expect(seatInteractables(seats, 'o')[0].prompt).toBe('Sit');
    expect(seatNetId('ucla', null, 'node/1:l')).toBe('ucla#-#node/1:l');
    expect(seatNetId('ucla', 'way/9', 'row 2 seat 3')).toBe('ucla#way/9#row_2_seat_3');
    expect(seatNetId('ucla', null, 'x')).not.toBe(seatNetId('rosebowl', null, 'x'));
  });
  it('stand-up position is in front of the seat; transform and camera hint follow the seat', () => {
    const s = seat('a', 10, 10, 2, Math.PI / 2);          // facing west (-x)
    const p = standUpPosition(s);
    expect(p[0]).toBeCloseTo(10 - 0.55, 6); expect(p[2]).toBeCloseTo(10, 6); expect(p[1]).toBe(2);
    expect(seatedTransform(s)).toEqual({ x: 10, y: 2, z: 10, yaw: Math.PI / 2 });
    const h = sitCameraHint(s);
    expect(h.targetYOffset).toBeLessThan(-0.2); expect(h.distance).toBeGreaterThan(2);
  });
  it('seated pose lowers the hips to the seat height and is finite for any height', () => {
    const p = createPose();
    for (const h of [0, 0.2, 0.45, 0.6, 2, -1]) expect(poseIsFinite(seatedPose(p, h))).toBe(true);
    seatedPose(p, 0.45);
    expect(0.88 + p.bodyY).toBeCloseTo(0.45 + 0.085, 6);  // hip joint just above the seat surface
    expect(p.legLX).toBeCloseTo(1.5, 6);
    seatedPose(p, 0.45, 0);
    expect(p.bodyY).toBeCloseTo(0, 9); expect(p.legLX).toBeCloseTo(0, 9);
    seatedPose(p, 0.2);
    expect(p.legLX).toBeGreaterThan(1.5);                 // knees up on a low seat
  });
});

describe('SitController', () => {
  it('sits down, stays, stands up on movement after the grace period; NaN / negative frame times cannot get it stuck', () => {
    const c = new SitController(), s = seat('a', 0, 0);
    expect(c.blend).toBe(0);
    expect(c.request(s)).toBe(true);
    expect(c.request(s)).toBe(false);
    expect(c.update(NaN, false)).toBeNull(); expect(c.update(-5, false)).toBeNull();
    expect(Number.isFinite(c.blend)).toBe(true);
    expect(c.update(SIT_DOWN_S / 2, true)).toBeNull();
    expect(c.blend).toBeGreaterThan(0); expect(c.blend).toBeLessThan(1);
    expect(c.update(SIT_DOWN_S, true)).toBe('seated');
    expect(c.blend).toBe(1);
    c.update(0.1, true);                                   // grace: still seated
    expect(c.phase).toBe('seated');
    c.update(0.3, true);
    expect(c.phase).toBe('standing-up');
    expect(c.sitting).toBe(false);
    expect(c.update(STAND_UP_S + 0.01, false)).toBe('stood');
    expect(c.phase).toBe('standing');
    expect(c.blend).toBe(0);
    expect(c.stand()).toBe(false);
  });
  it('a denial stands the player back up quickly', () => {
    const c = new SitController();
    c.request(seat('a', 0, 0));
    c.update(0.1, false);
    c.denied();
    expect(c.phase).toBe('standing-up');
    expect(c.update(STAND_UP_S, false)).toBe('stood');
  });
});

describe('SeatOccupancy', () => {
  it('tracks one seat per player and exposes a per-space predicate', () => {
    const o = new SeatOccupancy();
    o.set('p1', seatNetId('ucla', null, 'a'));
    o.set('p2', seatNetId('ucla', 'way/1', 'a'));
    expect(o.owner(seatNetId('ucla', null, 'a'))).toBe('p1');
    const outdoors = o.takenIn('ucla', null, 'me');
    expect(outdoors('a')).toBe(true); expect(outdoors('b')).toBe(false);
    expect(o.takenIn('ucla', null, 'p1')('a')).toBe(false);          // my own seat is not "taken"
    expect(o.takenIn('rosebowl', null, 'me')('a')).toBe(false);
    o.set('p1', seatNetId('ucla', null, 'b'));
    expect(outdoors('a')).toBe(false); expect(outdoors('b')).toBe(true);
    o.remove('p1');
    expect(o.seatOf('p1')).toBeNull();
    o.clear();
    expect(o.owner(seatNetId('ucla', 'way/1', 'a'))).toBeNull();
  });
});
