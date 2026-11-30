// Jackie Robinson Stadium site description for the client landmark model (client/src/landmarks/jackieRobinson.ts):
// home plate and the direction home plate -> centre field, derived from the OSM baseball pitch polygon
// ("Steele Field", way/232920643) as published in client/public/world/jrs.json. Writes
//   data/jrs-site.json  and  client/public/world/jrs-site.json   (identical)
// No network. Run: npm run jrs-site   (after `npm run osm`)
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { XZ, Zone } from '../../shared/types.ts';
import { writeFileAtomic } from './atomic.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const JRS_ZONE_FILE = join(ROOT, 'client/public/world/jrs.json');
export const JRS_SITE_FILES = [join(ROOT, 'data/jrs-site.json'), join(ROOT, 'client/public/world/jrs-site.json')];
export const JRS_STADIUM_ID = 'way/232920641';   // leisure=stadium "Jackie Robinson Stadium"
export const JRS_PITCH_ID = 'way/232920643';     // leisure=pitch sport=baseball "Steele Field"
export const JRS_GRANDSTAND_ID = 'relation/6335719'; // building=grandstand behind home plate

export interface BaseballSiteGeometry {
  home: XZ;                 // back point of home plate = intersection of the two foul lines
  facingRad: number;        // three.js yaw of home -> centre field: atan2(-dx, -dz); 0 = north (-z), negative = towards east
  bearingDeg: number;       // the same direction as a compass bearing (clockwise from north)
  centerField: XZ;          // where the symmetry axis leaves the pitch polygon (the centre-field fence)
  centerFieldDistance: number;
  foulPoleLeft: XZ; foulPoleRight: XZ; // outfield ends of the third-base / first-base foul lines
  foulLineLeft: number; foulLineRight: number; // metres home -> pole
  foulLineAngleDeg: number; // angle between the two foul lines (90 on a real diamond)
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const sub = (a: XZ, b: XZ): XZ => [a[0] - b[0], a[1] - b[1]];
const len = (a: XZ) => Math.hypot(a[0], a[1]);
const cross = (a: XZ, b: XZ) => a[0] * b[1] - a[1] * b[0];

/**
 * Home plate and orientation of a baseball field from its pitch polygon (zone metres, x east / z south).
 * A baseball pitch is mapped as a quarter-disc: its two longest straight edges are the foul lines. They meet
 * (when extended - mappers usually cut the corner behind the plate) at home plate; the bisector of the two
 * lines is the home plate -> second base -> centre field axis.
 */
export function deriveBaseballSite(ring: XZ[]): BaseballSiteGeometry {
  if (ring.length < 4) throw new Error('pitch polygon needs >= 4 vertices');
  const edges = ring.map((a, i) => ({ a, b: ring[(i + 1) % ring.length] })).map(e => ({ ...e, l: len(sub(e.b, e.a)) })).sort((p, q) => q.l - p.l);
  const [e1, e2, e3] = edges;
  if (e3 && e2.l < 1.5 * e3.l) throw new Error('pitch polygon has no two dominant straight edges (foul lines)');
  const d1 = sub(e1.b, e1.a), d2 = sub(e2.b, e2.a);
  const den = cross(d1, d2);
  if (Math.abs(den) < 1e-6 * e1.l * e2.l) throw new Error('foul lines are parallel');
  const t = cross(sub(e2.a, e1.a), d2) / den;
  const home: XZ = [e1.a[0] + d1[0] * t, e1.a[1] + d1[1] * t];
  // the outfield end of each foul line is its endpoint farther from home plate
  const far = (e: { a: XZ; b: XZ }): XZ => (len(sub(e.a, home)) > len(sub(e.b, home)) ? e.a : e.b);
  const p1 = far(e1), p2 = far(e2);
  const u1 = sub(p1, home), u2 = sub(p2, home);
  const l1 = len(u1), l2 = len(u2);
  const axis: XZ = [u1[0] / l1 + u2[0] / l2, u1[1] / l1 + u2[1] / l2];
  const al = len(axis);
  axis[0] /= al; axis[1] /= al;
  // centre field: farthest crossing of the axis ray with the polygon boundary
  let cfD = 0;
  for (const e of edges) {
    const d = sub(e.b, e.a), dn = cross(axis, d);
    if (Math.abs(dn) < 1e-9) continue;
    const s = cross(sub(e.a, home), d) / dn, k = cross(sub(e.a, home), axis) / dn;
    if (k >= -1e-9 && k <= 1 + 1e-9 && s > cfD) cfD = s;
  }
  if (!(cfD > 0)) throw new Error('symmetry axis does not cross the pitch polygon');
  // left = third-base side: on the left when looking from home plate to centre field (x east, z south => cross > 0 is right)
  const firstIsRight = cross(axis, u1) > 0;
  const facingRad = Math.atan2(-axis[0], -axis[1]);
  return {
    home, facingRad, bearingDeg: ((Math.atan2(axis[0], -axis[1]) * 180) / Math.PI + 360) % 360,
    centerField: [home[0] + axis[0] * cfD, home[1] + axis[1] * cfD], centerFieldDistance: cfD,
    foulPoleLeft: firstIsRight ? p2 : p1, foulPoleRight: firstIsRight ? p1 : p2,
    foulLineLeft: firstIsRight ? l2 : l1, foulLineRight: firstIsRight ? l1 : l2,
    foulLineAngleDeg: (Math.acos(Math.max(-1, Math.min(1, (u1[0] * u2[0] + u1[1] * u2[1]) / (l1 * l2)))) * 180) / Math.PI,
  };
}

export function buildJrsSite(zone: Zone) {
  const pitch = zone.areas.find(a => a.id === JRS_PITCH_ID && a.kind === 'pitch');
  if (!pitch) throw new Error(`[jrs-site] ${JRS_PITCH_ID} (leisure=pitch sport=baseball) is not in world/jrs.json`);
  const g = deriveBaseballSite(pitch.ring);
  const stadium = zone.buildings.find(b => b.id === JRS_STADIUM_ID);
  const pt = (p: XZ): XZ => [r1(p[0]), r1(p[1])];
  const facing = Math.round(g.facingRad * 1e4) / 1e4;
  return {
    zone: zone.id,
    name: 'Jackie Robinson Stadium',
    field: pitch.name ?? 'Steele Field',
    home: pt(g.home),
    // `facing` is the name client/src/landmarks/jackieRobinson.ts (BaseballSite) reads; facingRad is the same value
    facing, facingRad: facing,
    bearingDeg: r1(g.bearingDeg),
    centerField: pt(g.centerField),
    centerFieldDistanceM: r1(g.centerFieldDistance),
    foulPoleLeft: pt(g.foulPoleLeft), foulPoleRight: pt(g.foulPoleRight),
    foulLineLeftM: r1(g.foulLineLeft), foulLineRightM: r1(g.foulLineRight),
    foulLineAngleDeg: r1(g.foulLineAngleDeg),
    ...(stadium ? { footprint: stadium.footprint } : {}),
    replaces: zone.buildings.filter(b => b.id === JRS_STADIUM_ID || b.id === JRS_GRANDSTAND_ID).map(b => b.id),
    method: 'Pitch polygon of OSM way/232920643 (leisure=pitch, sport=baseball, "Steele Field") as published in world/jrs.json: '
      + 'its two longest straight edges are the foul lines; home plate = their intersection (the mapped polygon cuts the corner '
      + 'a few metres short of the plate); facing = bisector of the two foul lines (home plate -> centre field) as a three.js yaw '
      + 'atan2(-dx, -dz) (0 = north, negative = towards east); centerField = where that axis crosses the outfield edge of the polygon. '
      + 'footprint = outline of the stadium grounds (OSM way/232920641).',
    osmIds: { stadium: JRS_STADIUM_ID, pitch: JRS_PITCH_ID, grandstand: JRS_GRANDSTAND_ID },
    approximate: true,
    approximateNote: 'OSM has no home-plate node; the position is derived from the mapped pitch outline (traced from imagery), so expect a few metres of error.',
    origin: zone.origin,
    attribution: zone.attribution,
  };
}

function main() {
  const zone = JSON.parse(readFileSync(JRS_ZONE_FILE, 'utf8')) as Zone;
  const site = buildJrsSite(zone);
  const text = JSON.stringify(site, null, 1) + '\n';
  for (const f of JRS_SITE_FILES) { mkdirSync(dirname(f), { recursive: true }); writeFileAtomic(f, text); console.log(`[jrs-site] wrote ${f}`); }
  console.log(`[jrs-site] home ${site.home}, facing ${site.facing} rad (bearing ${site.bearingDeg} deg), centre field ${site.centerField} at ${site.centerFieldDistanceM} m; `
    + `foul lines ${site.foulLineLeftM} / ${site.foulLineRightM} m, ${site.foulLineAngleDeg} deg apart`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
