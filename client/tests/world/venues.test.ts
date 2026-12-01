// What the venue models offer gameplay (world/venues.ts, world/tracks.ts), against the real manifests.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Zone } from '../../../shared/types.ts';
import { selectSeat, standUpPosition, type Seat } from '../../src/social/seats.ts';
import { loadZoneLandmarks, LANDMARKS } from '../../src/world/landmarks.ts';
import { DRAKE_TRACK, landmarkSeats, landmarkStatues, modelledTrack, statueStandIn, trackLoop } from '../../src/world/venues.ts';

// LANDMARKS is complete only after this (the generated models and the roof collision are lazily loaded chunks)
await loadZoneLandmarks('ucla');

const WORLD = new URL('../../public/world/', import.meta.url);
const json = <T>(name: string): T => JSON.parse(new TextDecoder().decode(readFileSync(new URL(name, WORLD) as unknown as string))) as T;
const zone = json<Zone>('ucla.json'), bases = json<{ bases: Record<string, number> }>('ucla.terrain.json').bases;
const baseOf = (b: { id: string }): number => bases[b.id];
const lm = (slug: string) => LANDMARKS.find((l) => l.slug === slug)!;

describe('seats of the stadium models', () => {
  const seats = landmarkSeats(zone, baseOf);
  it('every bench and chair of Drake Stadium and Wallis Annenberg Stadium, on its row', () => {
    const drake = seats.filter((s) => s.id.startsWith('drake_stadium:')), wallis = seats.filter((s) => s.id.startsWith('wallis_annenberg_stadium:'));
    expect(drake.length).toBe(12509);
    expect(wallis.length).toBe(2846);
    expect(seats.length).toBe(drake.length + wallis.length);
    expect(new Set(seats.map((s) => s.id)).size).toBe(seats.length);
    expect(wallis.filter((s) => s.kind === 'chair').length).toBeGreaterThan(100);
    for (const [slug, list] of [['drake_stadium', drake], ['wallis_annenberg_stadium', wallis]] as const) {
      const l = lm(slug), base = bases[l.buildingId];
      for (let i = 0; i < list.length; i += 7) {
        const s = list[i];
        // feet on the model's walkable row, the seat a bench height above it, the sitter facing the field
        expect(l.groundAt(s.pos[0], s.pos[2]), s.id).toBeCloseTo(s.pos[1] - base, 2);
        expect(s.height).toBeGreaterThan(0.38); expect(s.height).toBeLessThan(0.5);
        const fx = -Math.sin(s.facing), fz = -Math.cos(s.facing);
        expect(Math.abs(fx)).toBeCloseTo(1, 5); expect(Math.abs(fz)).toBeLessThan(1e-5);
        // the west stand looks east, the east one west
        const mid = slug === 'drake_stadium' ? -393 : -134;
        expect(Math.sign(fx)).toBe(s.pos[0] < mid ? 1 : -1);
        // standing up leaves the player on the model (same row or the next one down: a step off a bench row), not in the air
        const up = standUpPosition(s as Seat), g = l.groundAt(up[0], up[2]);
        expect(g, s.id).not.toBeNull();
        expect(up[1] - base - g!).toBeGreaterThan(-0.01); expect(up[1] - base - g!).toBeLessThan(0.9);   // (Drake's east bleachers step 0.8 m between rows 2 and 3)
      }
    }
  });

  it('are social/seats.ts seats: the nearest free one in reach is picked', () => {
    const s = seats.find((q) => q.id === 'drake_stadium:0:10')!;
    const pick = selectSeat(seats as Seat[], { x: s.pos[0] + 0.4, y: s.pos[1], z: s.pos[2] + 0.1, reach: 1.9 });
    expect(pick?.id).toBe(s.id);
    const taken = new Set([s.id]);
    const next = selectSeat(seats as Seat[], { x: s.pos[0] + 0.4, y: s.pos[1], z: s.pos[2] + 0.1, reach: 1.9, occupied: taken })!;
    expect(next.id).not.toBe(s.id);
    expect(Math.hypot(next.pos[0] - s.pos[0], next.pos[2] - s.pos[2])).toBeLessThan(0.9);   // the neighbour on the same bench (0.46 m) or the row in front / behind
    expect(selectSeat(seats as Seat[], { x: -393, y: 2.1, z: -109 })).toBeNull();             // the middle of the pitch
  });
});

describe('statues of the landmark models', () => {
  it('the John Wooden statue on Pauley Pavilion\'s north plaza', () => {
    const list = landmarkStatues(zone, baseOf);
    expect(list.length).toBe(1);
    const s = list[0];
    expect(s.name).toBe('John Wooden statue');
    expect([s.slug, s.buildingId]).toEqual(['pauley_pavilion', 'way/422876622']);
    expect([s.x, s.z]).toEqual([-223.5, 10.3]);
    expect(s.groundY).toBe(-1.42);
    expect(s.feetY).toBeCloseTo(-0.52, 6);
    expect(s.topY).toBeCloseTo(1.92, 6);
    expect(s.yaw).toBeCloseTo(0, 6);                           // faces north, towards Bruin Walk
    expect(s.front(2)).toEqual([-223.5, 8.3]);
    expect([s.sculptor, s.year]).toEqual(['Blair Buswell', 2012]);
    // its plinth is the manifest's one solid; the reading spot in front of it is outside it and on the levelled plaza
    const [x0, x1, z0, z1, top] = lm('pauley_pavilion').solids[0];
    expect(s.x).toBeGreaterThan(x0); expect(s.x).toBeLessThan(x1); expect(s.z).toBeGreaterThan(z0); expect(s.z).toBeLessThan(z1);
    expect(top).toBeCloseTo(s.y + s.height, 1);
    expect(s.front(2)[1]).toBeLessThan(z0 - 0.5);
    // the map's own statue node (pois.json node/8039231557 "John R. Wooden") is on the same plaza: no second figure there
    const poi = json<{ pois: { id: string; pos: [number, number] }[] }>('pois.json').pois.find((p) => p.id === 'node/8039231557')!;
    expect(statueStandIn(zone, poi.pos[0], poi.pos[1])?.slug).toBe('pauley_pavilion');
    expect(statueStandIn(zone, -93.4, 6.5)).toBeUndefined();   // the Bruin Bear
    expect(statueStandIn(zone, poi.pos[0], poi.pos[1], LANDMARKS.filter((l) => l.structural))).toBeUndefined();   // models off: the stand-in stays
  });
});

describe('Drake Stadium\'s track', () => {
  it('the constants match the model: every lane is on the blue surface, the loop is a 400 m track', () => {
    const l = lm('drake_stadium'), t = DRAKE_TRACK;
    expect(modelledTrack(-394.5, -108.6)).toBe(t);              // the map's track POI (Betsy & Rafer Johnson Track)
    expect(modelledTrack(-266, -120)).toBeUndefined();          // the Intramural Field
    for (const r of [t.inner + 0.2, t.inner + t.lane * 4.5, t.outer - 4, t.outer - 2.3, t.outer - 0.6]) {
      for (const [x, z] of trackLoop(t, r, 24, 48)) expect(l.groundAt(x, z), `r ${r.toFixed(1)} at ${x.toFixed(1)}, ${z.toFixed(1)}`).toBeCloseTo(t.surface, 3);
    }
    // inside lane 1 is the infield (turf: not the track's height everywhere), outside the last lane the track ends
    const len = (pts: [number, number][]): number => pts.reduce((s, p, i) => s + (i ? Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);
    expect(len(trackLoop(t, t.inner + 0.3, 12, 96))).toBeGreaterThan(397);
    expect(len(trackLoop(t, t.inner + 0.3, 12, 96))).toBeLessThan(401);
    const loop = trackLoop(t, t.outer - 2.3);
    expect(Math.hypot(loop[0][0] - loop[loop.length - 1][0], loop[0][1] - loop[loop.length - 1][1])).toBeLessThan(1e-6);   // closed
    expect(loop[1][1]).toBeLessThan(loop[0][1]);                // the east straight is run northwards
    expect(loop[0][0]).toBeGreaterThan(t.cx);
  });
});
