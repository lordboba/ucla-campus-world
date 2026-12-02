/**
 * Club easter eggs: a tabling booth on Bruin Walk per club (plain hand-lettered sign, no logos), members in
 * character, a collectible "club sticker" and one hidden extra per club. Everything here is DATA + pure placement;
 * clubsView.ts draws it and feature.ts wires the E key / stickers.
 *
 * Facts: only what RESEARCH.md verified is said in character (UPE is the computing honor society; Design/Build/Fly
 * is the AIAA radio-controlled aircraft competition; VEST is UCLA's startup and builder community, per vestucla.com).
 * See CLUB_CONFIRM for what the owner should confirm or supply.
 *
 * ADDING A FOURTH CLUB is a data change: append one entry to CLUBS, e.g.
 *
 *   { id: 'acm', name: 'ACM at UCLA', booth: 3, color: 0x4c6fbf,
 *     lines: ['Come build something with us this quarter!'],
 *     member: { spot: 'engr4', prop: 'clipboard', lines: ['Workshop tonight - bring a laptop!'] },
 *     extra: { spot: 'boelter', dx: 6, dz: -3, kind: 'note', text: 'A sticky note: "print(\\"hi\\")"' } },
 *
 * (booth = the next free Bruin Walk slot; spot = a key of Places.spots; prop = a PROPS name; kind = 'note' | 'glider' | 'paperplane').
 */

import type { XZ } from '../../../shared/types.ts';
import type { Prop } from './crowd.ts';

export interface ClubDef {
  id: string;
  /** Plain text for the hand-lettered sign. */
  name: string;
  /** Bruin Walk booth slot (0 = nearest the bear, going east). */
  booth: number;
  /** Table-skirt colour (a plain colour, not a logo). */
  color: number;
  /** What the members at the booth say (E). */
  lines: readonly string[];
  /** One member somewhere fitting, in character. */
  member: { spot: string; prop: Prop; lines: readonly string[]; dx?: number; dz?: number };
  /** The hidden extra for players who look closely. */
  extra: { spot: string; dx: number; dz: number; kind: 'note' | 'glider' | 'paperplane'; text: string };
}

export const CLUBS: readonly ClubDef[] = [
  {
    id: 'upe', name: 'UPE at UCLA', booth: 0, color: 0x6b2737,
    lines: [
      "Upsilon Pi Epsilon - the honor society for computing. Come say hi!",
      "Stuck on a bug? Grab a sticker and tell us about it.",
      "Fun fact: our chapter here is Beta of California. Sticker?",
    ],
    member: { spot: 'engr4', prop: 'clipboard', dx: 4, dz: 3, lines: [
      "Hi! I'm with UPE, the computing honor society. Come find our table on Bruin Walk!",
      "What are you building this quarter? I love hearing about side projects.",
      "Off-by-one again? Check the loop bound - happens to everyone.",
    ] },
    extra: { spot: 'boelter', dx: 5, dz: 4, kind: 'note', text: 'A sticky note: "01010101 01010000 01000101". Decodes to... three familiar letters.' },
  },
  {
    id: 'dbf', name: 'Design Build Fly at UCLA', booth: 1, color: 0x2f5d8a,
    lines: [
      "We design, build and fly an RC plane for the AIAA Design/Build/Fly contest!",
      "The rules change every year, so the design starts over every year. Sticker?",
      "Teams fly the missions and write a design report too. Want a sticker?",
    ],
    member: { spot: 'engr4', prop: 'rcplane', dx: -6, dz: -4, lines: [
      "Careful - fresh epoxy on this wing!",
      "Test flight later if the wind behaves. Keep an eye on the sky.",
      "Center of gravity looks good. Mostly. Probably.",
    ] },
    extra: { spot: 'imField', dx: 14, dz: -10, kind: 'glider', text: 'A little foam glider in the grass. On the wing: "If found, bring back to the Design Build Fly table!"' },
  },
  {
    id: 'vest', name: 'VEST at UCLA', booth: 2, color: 0x3f7f5f,
    lines: [
      "VEST is UCLA's startup and builder community. Building something? Tell us!",
      "Speaker sessions, office visits, workshops - come build with us. Sticker?",
      "Looking for co-founders or teammates? You're at the right table.",
    ],
    member: { spot: 'powell', prop: 'flyers', dx: -14, dz: 12, lines: [
      "Flyer? VEST at UCLA - we connect students with startups and VC firms.",
      "Engineers, designers, founders - all builders welcome. Let's take flight!",
    ] },
    extra: { spot: 'bear', dx: -5, dz: 6, kind: 'paperplane', text: 'A paper airplane folded from a flyer. On the wing: "VEST at UCLA - Let\'s take flight."' },
  },
];

/** What the owner should confirm / supply (reported in the hand-off). */
export const CLUB_CONFIRM = [
  'VEST at UCLA: lines use only vestucla.com (startup and builder community; connects students with VC firms and startups; speaker sessions, office visits, workshops; "Let\'s take flight."). What the letters V-E-S-T stand for is not stated there.',
  'UPE at UCLA: whether the chapter offers tutoring / office hours (the member near Engineering IV is written as a friendly peer, not an official service).',
  'UPE: "Beta of California" comes from the Wikipedia chapter list (cites upe.seas.ucla.edu/about, not reachable here).',
  'Design Build Fly at UCLA: team name, colours, build space, what the plane looks like; the RC flights over the Intramural Field and down Janss Steps are playful fiction.',
  'VEST: the hidden extra is a paper airplane by the Bruin Bear, a nod to the site\'s "Let\'s take flight." tagline and plane imagery (no logo used).',
  'Booth hours (weekdays 10-3) and Bruin Walk as the tabling spot are assumptions, not verified.',
  'All clubs: booth placement on Bruin Walk and plain-colour table skirts are invented (no logos used); sign text is the plain club name only.',
];

/**
 * Booth spots beside Bruin Walk: walk along the polyline from its west end, take the first point east of the bear
 * (x > bearX + 8), then every `gap` metres; put the table `off` metres to the side of the walk that is clear of
 * footprints (and of any extra blocker such as stairs / solids). Returns position + yaw facing the walk.
 */
export function boothSpots(walk: readonly XZ[], n: number, blocked: (x: number, z: number) => boolean, startX = -80, gap = 9, off = 3.6): Array<{ x: number; z: number; yaw: number }> {
  const out: Array<{ x: number; z: number; yaw: number }> = [];
  if (walk.length < 2) return out;
  // order the polyline west -> east
  const pts = walk[0][0] <= walk[walk.length - 1][0] ? walk : [...walk].reverse();
  let acc = 0, nextAt = -1;
  for (let i = 1; i < pts.length && out.length < n; i++) {
    const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
    if (!L) continue;
    for (let s = 0; s < L && out.length < n; s += 0.5) {
      const x = a[0] + (dx * s) / L, z = a[1] + (dz * s) / L;
      if (x < startX) continue;
      if (nextAt < 0) nextAt = acc + s;
      if (acc + s < nextAt) continue;
      const ux = dx / L, uz = dz / L;
      let placed = false;
      for (const side of [-1, 1]) {
        const nx = -uz * side, nz = ux * side, bx = x + nx * off, bz = z + nz * off;
        let ok = true;
        for (const [ox, oz] of [[0, 0], [1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2], [nx * 1.5, nz * 1.5]]) if (blocked(bx + ox, bz + oz)) ok = false;
        if (!ok) continue;
        out.push({ x: bx, z: bz, yaw: Math.atan2(nx, nz) }); // table front (-z of the prop) faces the walk
        placed = true; break;
      }
      nextAt = acc + s + (placed ? gap : 2);
    }
    acc += L;
  }
  return out;
}

/** Spot of a club member / extra from Places.spots (null when the zone lacks that spot). */
export function spotOf(spots: Record<string, XZ>, key: string, dx = 0, dz = 0): XZ | null {
  const s = spots[key];
  return s ? [s[0] + dx, s[1] + dz] : null;
}

/** RC flight schedule: a 3-minute window every 20 minutes in daylight; even windows lap the IM field, odd ones glide down Janss Steps. */
export function rcFlight(tSec: number, hour: number): { kind: 'lap' | 'glide' | null; u: number } {
  if (hour < 8 || hour >= 18) return { kind: null, u: 0 };
  const P = 1200, W = 180, c = Math.floor(tSec / P), age = tSec - c * P;
  if (age > W) return { kind: null, u: 0 };
  return { kind: c % 2 === 0 ? 'lap' : 'glide', u: age / W };
}
