import { describe, expect, it } from 'vitest';
import type { PlayerState } from '../../../shared/types.ts';
import {
  FAVOURITES_MAX, FAVOURITES_STORAGE_KEY, Favourites, MEET_INTERVAL_MS, MEET_LOST_MS, MeetUp, describeWhereabouts,
  friendMarkers, labelledMarkers, normalizeName, type Viewer, type WorldLookup,
} from '../../src/social/friends.ts';
import type { StorageLike } from '../../src/social/appearance.ts';

const player = (id: string, name: string, x: number, z: number, o: Partial<PlayerState> = {}): PlayerState =>
  ({ id, name, color: '#2774ae', zone: 'ucla', interior: null, room: null, p: [x, 0, z], yaw: 0, anim: 'idle', ...o });
const me: Viewer = { zone: 'ucla', interior: null, pos: [0, 0, 0], playerId: 'me' };
const world: WorldLookup = {
  buildingName: (_z, id) => (id === 'way/boelter' ? 'Boelter Hall' : null),
  floorOf: (_z, _id, y) => Math.round(y / 4) + 1,
  entranceOf: (_z, id) => (id === 'way/boelter' ? { x: 300, z: -200 } : null),
  roomName: (id) => (id === 'room-3400' ? 'Room 3400' : null),
};
class MemStorage implements StorageLike {
  data = new Map<string, string>();
  getItem(k: string): string | null { return this.data.get(k) ?? null; }
  setItem(k: string, v: string): void { this.data.set(k, v); }
}

describe('whereabouts text', () => {
  it('describes direction and distance outdoors, buildings, floors, rooms, other zones and the bus', () => {
    const inside = player('a', 'Alice', 5, 5, { interior: 'way/boelter', p: [5, 8, 5] });
    const cases: [PlayerState, WorldLookup | undefined, string][] = [
      [player('a', 'Alice', 85, -85), undefined, 'Alice is 120 m north-east'],
      [player('a', 'Alice', 3, 3), undefined, 'Alice is right here'],
      [player('a', 'Alice', 0, 1500), undefined, 'Alice is 1.5 km south'],
      [player('a', 'Alice', -90, -90), undefined, 'Alice is 125 m north-west'],
      [inside, world, 'Alice is inside Boelter Hall, floor 3'],
      [{ ...inside, room: 'room-3400' }, world, 'Alice is inside Boelter Hall, floor 3, Room 3400'],
      [inside, undefined, 'Alice is inside a building'],
      [player('b', 'Bob', 0, 0, { zone: 'rosebowl' }), undefined, 'Bob is at the Rose Bowl'],
      [player('b', 'Bob', 0, 0, { zone: 'rosebowl', interior: 'way/x' }), undefined, 'Bob is inside a building (the Rose Bowl)'],
      [player('b', 'Bob', 0, 0, { interior: 'bus:ucla-rosebowl' }), undefined, 'Bob is on the bus'],
      [player('c', '<b>x</b>\n', 50, 0), undefined, 'bx/b is 50 m east'],
      [player('c', '', 50, 0), undefined, 'Player is 50 m east'],
    ];
    for (const [p, w, text] of cases) expect(describeWhereabouts(p, me, w)).toBe(text);
  });
});

describe('friend markers', () => {
  it('skips the viewer, sorts favourites then distance, puts indoor players at the entrance and labels only nearby players and favourites', () => {
    const players = [player('me', 'Me', 0, 0), player('a', 'Alice', 100, 0), player('b', 'Bob', 10, 0), player('c', 'Cy', 0, 0, { zone: 'rosebowl' }),
      player('d', 'Dee', 1, 1, { interior: 'way/boelter', p: [1, 8, 1] })];
    const m = friendMarkers(players, me, (n) => n === 'Alice', world);
    expect(m.map((x) => x.id)).toEqual(['a', 'b', 'd', 'c']);
    expect(m.map((x) => x.rank)).toEqual([0, 1, 2, 3]);
    expect(m[0]).toMatchObject({ favourite: true, label: '★ Alice', distance: 100, sameZone: true, indoors: false });
    const dee = m.find((x) => x.id === 'd')!;
    expect([dee.x, dee.z]).toEqual([300, -200]);
    expect(dee.indoors).toBe(true); expect(dee.detail).toBe('Dee is inside Boelter Hall, floor 3');
    const cy = m.find((x) => x.id === 'c')!;
    expect(cy.sameZone).toBe(false); expect(cy.distance).toBe(Infinity);
    expect(labelledMarkers(m, 50, 5).map((x) => x.id)).toEqual(['a', 'b']);
    expect(labelledMarkers(m, 1000, 5).map((x) => x.id)).toEqual(['a', 'b', 'd']);
    expect(labelledMarkers(m, 1000, 1).map((x) => x.id)).toEqual(['a']);
    // a favourite in another zone is listed but never labelled on this zone's map
    expect(labelledMarkers(friendMarkers(players, me, (n) => n === 'Cy', world), 1000, 5).map((x) => x.id)).not.toContain('c');
  });
});

describe('meet-up waypoint', () => {
  it('follows the target at 1 Hz, only when they moved, ignores a backwards clock and arrives when close', () => {
    const meet = new MeetUp();
    const alice = player('a', 'Alice', 100, 0);
    const players = new Map([['a', alice]]);
    expect(meet.update(0, players, me).status).toBe('idle');
    meet.start(alice, 0);
    let u = meet.update(0, players, me);
    expect(u).toEqual({ status: 'following', waypoint: { x: 100, z: 0, zone: 'ucla', label: 'Alice' }, text: 'Alice is 100 m east' });
    alice.p = [120, 0, 0];
    expect(meet.update(500, players, me)).toEqual({ status: 'following' });                    // too soon
    expect(meet.update(-99_999, players, me).waypoint).toBeUndefined();                        // backwards clock: no burst of updates
    u = meet.update(MEET_INTERVAL_MS, players, me);
    expect(u.waypoint).toMatchObject({ x: 120, z: 0 });
    expect(u.text).toBeUndefined();                                                            // no toast for a plain move
    expect(meet.update(MEET_INTERVAL_MS * 2, players, me)).toEqual({ status: 'following' });   // did not move
    alice.p = [120.5, 0, 0];
    expect(meet.update(MEET_INTERVAL_MS * 3, players, me)).toEqual({ status: 'following' });   // moved less than the threshold
    let emitted = 0;
    for (let t = 4000; t < 14_000; t += 16) { alice.p = [alice.p[0] + 0.05, 0, 0]; if (meet.update(t, players, me).waypoint) emitted++; }
    expect(emitted).toBeGreaterThanOrEqual(9); expect(emitted).toBeLessThanOrEqual(10);        // ~1 Hz, not per frame
    const near = player('n', 'Ned', 3, 0);
    meet.start(near, 0);
    expect(meet.update(0, new Map([['n', near]]), me).status).toBe('arrived');
  });
  it('points at the building entrance with the floor when the target goes indoors, and announces it', () => {
    const meet = new MeetUp();
    const alice = player('a', 'Alice', 100, 0);
    const lookup = (id: string): PlayerState | undefined => (id === 'a' ? alice : undefined);
    meet.start(alice, 0);
    meet.update(0, lookup, me, world);
    alice.interior = 'way/boelter'; alice.p = [4, 8, 4];
    const u = meet.update(1000, lookup, me, world);
    expect(u.waypoint).toEqual({ x: 300, z: -200, zone: 'ucla', buildingId: 'way/boelter', floor: 3, label: 'Alice · Boelter Hall, floor 3' });
    expect(u.text).toBe('Alice is inside Boelter Hall, floor 3');
    alice.p = [4, 12, 4];
    const v = meet.update(2000, lookup, me, world);
    expect(v.waypoint?.floor).toBe(4); expect(v.text).toBe('Alice is inside Boelter Hall, floor 4');
    // viewer walks into the same building: interior coordinates are compared directly
    const inside: Viewer = { zone: 'ucla', interior: 'way/boelter', pos: [5, 12, 5], playerId: 'me' };
    expect(meet.update(3000, lookup, inside, world)).toEqual({ status: 'arrived', waypoint: null, text: 'You met up with Alice' });
    expect(meet.active).toBe(false);
  });
  it('handles another zone, different storeys, disconnects, a target that never existed and stop()', () => {
    const meet = new MeetUp();
    const bob = player('b', 'Bob', 1, 1, { zone: 'rosebowl' });
    const players = new Map([['b', bob]]);
    meet.start(bob, 0);
    expect(meet.update(0, players, me).waypoint).toEqual({ x: 1, z: 1, zone: 'rosebowl', label: 'Bob · the Rose Bowl' });   // same x/z but another zone: not "arrived"
    bob.zone = 'ucla'; bob.p = [1, 9, 1];
    expect(meet.update(1000, players, me).status).toBe('following');                           // right above us on another storey
    players.delete('b');
    expect(meet.update(2000, players, me)).toEqual({ status: 'following' });                   // brief drop-out: keep the waypoint
    expect(meet.update(1000 + MEET_LOST_MS, players, me)).toEqual({ status: 'lost', waypoint: null, text: 'Bob left' });
    expect(meet.active).toBe(false);
    expect(meet.stop()).toEqual({ status: 'idle' });
    meet.start(bob, 0);
    expect(meet.stop()).toEqual({ status: 'idle', waypoint: null });
    meet.start({ id: 'ghost', name: '' }, 10_000);
    expect(meet.targetName).toBe('Player');
    expect(meet.update(5_000, new Map(), me).status).toBe('following');                       // clock went backwards: keep waiting
    expect(meet.update(10_000 + MEET_LOST_MS, new Map(), me)).toMatchObject({ status: 'lost', waypoint: null });
  });
});

describe('favourites', () => {
  it('adds, toggles and persists by normalised name', () => {
    const s = new MemStorage();
    const f = new Favourites(s);
    expect(f.add('Alice')).toBe(true);
    expect(f.add('  ALICE ')).toBe(false);
    expect(f.has('alice')).toBe(true);
    expect(f.toggle('Bob')).toBe(true); expect(f.toggle('bob')).toBe(false);
    expect(f.add('')).toBe(false); expect(f.add('<>')).toBe(false);
    expect(JSON.parse(s.data.get(FAVOURITES_STORAGE_KEY)!)).toEqual({ v: 1, names: ['Alice'] });
    expect(new Favourites(s).list()).toEqual(['Alice']);
    expect(normalizeName(' A  b ')).toBe('a b');
    const has = f.has; expect(has('Alice')).toBe(true);        // usable as a bare callback
  });
  it('is capped, survives corrupt storage and works without storage', () => {
    const f = new Favourites(null);
    for (let i = 0; i < FAVOURITES_MAX + 10; i++) f.add(`p${i}`);
    expect(f.size).toBe(FAVOURITES_MAX);
    const s = new MemStorage();
    for (const raw of ['{', '{"v":2,"names":["x"]}', '{"v":1,"names":"x"}']) { s.setItem(FAVOURITES_STORAGE_KEY, raw); expect(new Favourites(s).size, raw).toBe(0); }
    s.setItem(FAVOURITES_STORAGE_KEY, '{"v":1,"names":[1,null,"  ","<b>",{"x":1},"Al"]}');
    expect(new Favourites(s).list()).toEqual(['Al', 'b']);
    const throwing: StorageLike = { getItem() { throw new Error('x'); }, setItem() { throw new Error('y'); } };
    const t = new Favourites(throwing);
    expect(t.add('Zed')).toBe(true); expect(t.has('zed')).toBe(true);
  });
});
