import { describe, expect, it } from 'vitest';
import { CLUBS, CLUB_CONFIRM, boothSpots, rcFlight } from '../../src/life/clubs.ts';
import { placeClubs } from '../../src/life/clubsView.ts';
import { PROPS } from '../../src/life/crowd.ts';
import { uclaPlaces, uclaPois, uclaWalk } from './_data.ts';

const blockedOf = () => {
  const walk = uclaWalk(), stairs = uclaPois().filter((p) => p.kind === 'stairs').map((p) => p.pos);
  return (x: number, z: number): boolean => walk.buildings.inside(x, z) || stairs.some((p) => Math.abs(p[0] - x) < 3 && Math.abs(p[1] - z) < 3);
};

describe('club easter eggs', () => {
  it('data: the three clubs, valid props/spots, unique booths, owner checklist', () => {
    expect(CLUBS.map((c) => c.id)).toEqual(['upe', 'dbf', 'vest']);
    const pl = uclaPlaces();
    for (const c of CLUBS) {
      expect(PROPS).toContain(c.member.prop);
      expect(pl.spots[c.member.spot], c.member.spot).toBeTruthy();
      expect(pl.spots[c.extra.spot], c.extra.spot).toBeTruthy();
      expect(c.lines.length).toBeGreaterThan(0);
      for (const l of [...c.lines, ...c.member.lines, c.extra.text]) expect(l.length).toBeLessThanOrEqual(110);
    }
    expect(new Set(CLUBS.map((c) => c.booth)).size).toBe(CLUBS.length);
    expect(CLUB_CONFIRM.length).toBeGreaterThan(2);
  });
  it('booths, members and extras are placed on Bruin Walk / their spots and never inside a footprint or on stairs', () => {
    const blocked = blockedOf(), placed = placeClubs(uclaPlaces(), blocked);
    for (const p of placed) {
      expect(p.booth, p.club.id).toBeTruthy();
      expect(p.member, p.club.id).toBeTruthy();
      expect(p.extra, p.club.id).toBeTruthy();
      const b = p.booth!;
      for (const [dx, dz] of [[0, 0], [0.9, 0], [-0.9, 0], [0, 0.4], [0, -0.4]]) expect(blocked(b.x + dx, b.z + dz)).toBe(false);
      expect(blocked(p.member![0], p.member![1])).toBe(false);
      expect(blocked(p.extra![0], p.extra![1])).toBe(false);
      // on Bruin Walk: within 6 m of its centre line
      const bw = uclaPlaces().bruinWalk;
      let best = Infinity;
      for (let i = 1; i < bw.length; i++) {
        const [ax, az] = bw[i - 1], [bx, bz] = bw[i], dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
        const u = Math.max(0, Math.min(1, ((b.x - ax) * dx + (b.z - az) * dz) / l2));
        best = Math.min(best, Math.hypot(b.x - ax - dx * u, b.z - az - dz * u));
      }
      expect(best).toBeLessThan(6);
    }
    // booths do not overlap
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++)
      expect(Math.hypot(placed[i].booth!.x - placed[j].booth!.x, placed[i].booth!.z - placed[j].booth!.z)).toBeGreaterThan(4);
  });
  it('a fourth club is a data change: one more entry gets a booth of its own', () => {
    const extra = { ...CLUBS[0], id: 'acm', name: 'ACM at UCLA', booth: 3 };
    const placed = placeClubs(uclaPlaces(), blockedOf(), [...CLUBS, extra]);
    expect(placed).toHaveLength(4);
    expect(placed[3].booth).toBeTruthy();
  });
  it('booth spots on a straight walk alternate cleanly; RC flights are scheduled in daylight only', () => {
    const s = boothSpots([[0, 0], [100, 0]], 3, () => false, 0, 10);
    expect(s).toHaveLength(3);
    expect(s[1].x - s[0].x).toBeCloseTo(10, 0);
    expect(rcFlight(1200 * 10 + 30, 12).kind).toBe('lap');
    expect(rcFlight(1200 * 11 + 30, 12).kind).toBe('glide');
    expect(rcFlight(1200 * 10 + 600, 12).kind).toBeNull();
    expect(rcFlight(1200 * 10 + 30, 21).kind).toBeNull();
  });
});
