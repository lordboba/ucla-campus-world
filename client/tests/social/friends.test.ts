import { describe, expect, it } from 'vitest';
import type { PlayerState } from '../../../shared/types.ts';
import {
  FAVOURITES_MAX, FAVOURITES_STORAGE_KEY, Favourites, MEET_INTERVAL_MS, MEET_LOST_MS, MeetUp, compassWord, describeWhereabouts, formatDistance,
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
  it('describes direction and distance outdoors', () => {
    expect(describeWhereabouts(player('a', 'Alice', 85, -85), me)).toBe('Alice is 120 m north-east');
    expect(describeWhereabouts(player('a', 'Alice', 3, 3), me)).toBe('Alice is right here');
    expect(describeWhereabouts(player('a', 'Alice', 0, 1500), me)).toBe('Alice is 1.5 km south');
    expect(compassWord(0, -1)).toBe('north'); expect(compassWord(1, 0)).toBe('east'); expect(compassWord(0, 1)).toBe('south'); expect(compassWord(-1, 0)).toBe('west');
    expect(compassWord(-1, -1)).toBe('north-west');
    expect(formatDistance(4)).toBe('right here'); expect(formatDistance(123)).toBe('125 m');
  });
  it('describes buildings, floors, rooms, other zones and the bus', () => {
    const inside = player('a', 'Alice', 5, 5, { interior: 'way/boelter', p: [5, 8, 5] });
    expect(describeWhereabouts(inside, me, world)).toBe('Alice is inside Boelter Hall, floor 3');
    expect(describeWhereabouts({ ...inside, room: 'room-3400' }, me, world)).toBe('Alice is inside Boelter Hall, floor 3, Room 3400');
    expect(describeWhereabouts(inside, me)).toBe('Alice is inside a building');
    expect(describeWhereabouts(player('b', 'Bob', 0, 0, { zone: 'rosebowl' }), me)).toBe('Bob is at the Rose Bowl');
    expect(describeWhereabouts(player('b', 'Bob', 0, 0, { zone: 'rosebowl', interior: 'way/x' }), me)).toBe('Bob is inside a building (the Rose Bowl)');
    expect(describeWhereabouts(player('b', 'Bob', 0, 0, { interior: 'bus:ucla-rosebowl' }), me)).toBe('Bob is on the bus');
    expect(describeWhereabouts(player('c', '<b>x</b>\n', 50, 0), me)).toBe('bx/b is 50 m east');
    expect(describeWhereabouts(player('c', '', 50, 0), me)).toBe('Player is 50 m east');
  });
});

describe('friend markers', () => {
  const players = [player('me', 'Me', 0, 0), player('a', 'Alice', 100, 0), player('b', 'Bob', 10, 0), player('c', 'Cy', 0, 0, { zone: 'rosebowl' }),
    player('d', 'Dee', 1, 1, { interior: 'way/boelter', p: [1, 8, 1] })];
  it('skips the viewer, sorts favourites then distance, and puts indoor players at the entrance', () => {
    const m = friendMarkers(players, me, (n) => n === 'Alice', world);
    expect(m.map((x) => x.id)).toEqual(['a', 'b', 'd', 'c']);
    expect(m.map((x) => x.rank)).toEqual([0, 1, 2, 3]);
    expect(m[0]).toMatchObject({ favourite: true, label: '★ Alice', distance: 100, sameZone: true, indoors: false });
    const dee = m.find((x) => x.id === 'd')!;
    expect([dee.x, dee.z]).toEqual([300, -200]);
    expect(dee.indoors).toBe(true); expect(dee.detail).toBe('Dee is inside Boelter Hall, floor 3');
    const cy = m.find((x) => x.id === 'c')!;
    expect(cy.sameZone).toBe(false); expect(cy.distance).toBe(Infinity);
  });
  it('labels only nearby players and favourites, up to a maximum, never other zones', () => {
    const m = friendMarkers(players, me, (n) => n === 'Alice', world);
    expect(labelledMarkers(m, 50, 5).map((x) => x.id)).toEqual(['a', 'b']);
    expect(labelledMarkers(m, 1000, 5).map((x) => x.id)).toEqual(['a', 'b', 'd']);
    expect(labelledMarkers(m, 1000, 1).map((x) => x.id)).toEqual(['a']);
  });
});

describe('meet-up waypoint', () => {
  it('follows the target at 1 Hz and only when they moved', () => {
    const meet = new MeetUp();
    const alice = player('a', 'Alice', 100, 0);
    const players = new Map([['a', alice]]);
    expect(meet.update(0, players, me).status).toBe('idle');
    meet.start(alice, 0);
    let u = meet.update(0, players, me);
    expect(u).toEqual({ status: 'following', waypoint: { x: 100, z: 0, zone: 'ucla', label: 'Alice' }, text: 'Alice is 100 m east' });
    alice.p = [120, 0, 0];
    expect(meet.update(500, players, me)).toEqual({ status: 'following' });                    // too soon
    u = meet.update(MEET_INTERVAL_MS, players, me);
    expect(u.waypoint).toMatchObject({ x: 120, z: 0 });
    expect(u.text).toBeUndefined();                                                            // no toast for a plain move
    expect(meet.update(MEET_INTERVAL_MS * 2, players, me)).toEqual({ status: 'following' });   // did not move
    alice.p = [120.5, 0, 0];
    expect(meet.update(MEET_INTERVAL_MS * 3, players, me)).toEqual({ status: 'following' });   // moved less than the threshold
    let emitted = 0;
    for (let t = 4000; t < 14_000; t += 16) { alice.p = [alice.p[0] + 0.05, 0, 0]; if (meet.update(t, players, me).waypoint) emitted++; }
    expect(emitted).toBeGreaterThanOrEqual(9); expect(emitted).toBeLessThanOrEqual(10);        // ~1 Hz, not per frame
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
  it('handles another zone, different storeys, disconnects and stop()', () => {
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
  });
  it('arrives when close in the same space', () => {
    const meet = new MeetUp();
    const a = player('a', 'Alice', 3, 0);
    meet.start(a, 0);
    expect(meet.update(0, new Map([['a', a]]), me).status).toBe('arrived');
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
    for (const raw of ['{', '{"v":2,"names":["x"]}', '{"v":1,"names":"x"}', '{"v":1,"names":[1,null,"Ok","ok"]}']) { s.setItem(FAVOURITES_STORAGE_KEY, raw); expect(new Favourites(s).size).toBe(raw.includes('Ok') ? 1 : 0); }
    const throwing: StorageLike = { getItem() { throw new Error('x'); }, setItem() { throw new Error('y'); } };
    const t = new Favourites(throwing);
    expect(t.add('Zed')).toBe(true); expect(t.has('zed')).toBe(true);
  });
});
