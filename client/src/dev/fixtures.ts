// Development fixtures: a tiny synthetic Zone used ONLY when world/<zone>.json
// cannot be fetched (data pipeline not run yet). Never used when real data exists.

import type { Building, Polyline, XZ, Zone, ZoneId } from '../../../shared/types.ts';
import { mulberry32 } from '../core/math.ts';

function rect(cx: number, cz: number, w: number, d: number): XZ[] {
  // counter-clockwise in the x/z shoelace sense (positive signed area)
  return [[cx - w / 2, cz - d / 2], [cx + w / 2, cz - d / 2], [cx + w / 2, cz + d / 2], [cx - w / 2, cz + d / 2]];
}

export function makeFixtureZone(id: ZoneId): Zone {
  const rnd = mulberry32(id === 'ucla' ? 1 : 2);
  const names = id === 'ucla'
    ? ['Boelter Hall', 'Royce Hall', 'Powell Library', 'Kerckhoff Hall', 'Moore Hall', 'Young Hall', 'Math Sciences', 'Bunche Hall']
    : ['Rose Bowl Stadium', 'Brookside Clubhouse', 'Aquatic Center'];
  const buildings: Building[] = [];
  let n = 0;
  for (let gx = -2; gx <= 2; gx++) {
    for (let gz = -2; gz <= 2; gz++) {
      if (gx === 0 && gz === 0) continue; // spawn plaza
      const cx = gx * 90 + (rnd() - 0.5) * 10, cz = gz * 90 + (rnd() - 0.5) * 10;
      const w = 30 + rnd() * 30, d = 24 + rnd() * 24, levels = 1 + Math.floor(rnd() * 7);
      const name = names[n];
      const b: Building = {
        id: `fixture/${id}-${n}`, kind: name ? 'university' : n % 3 === 0 ? 'house' : 'yes',
        footprint: rect(cx, cz, w, d), height: levels * 3.6, levels, centroid: [cx, cz],
        entrances: [[cx, cz + d / 2]],
      };
      if (name) { b.name = name; b.code = name.split(' ')[0].toUpperCase(); }
      if (n === 1) { // courtyard building
        b.holes = [rect(cx, cz, w * 0.4, d * 0.4).reverse() as XZ[]];
      }
      buildings.push(b); n++;
    }
  }
  const roads: Polyline[] = [
    { id: 'fixture/r1', kind: 'tertiary', name: 'Fixture Avenue', width: 7, points: [[-260, 45], [260, 45]] },
    { id: 'fixture/r2', kind: 'service', width: 4.5, points: [[45, -260], [45, -60], [50, 0], [45, 260]] },
  ];
  const paths: Polyline[] = [
    { id: 'fixture/p1', kind: 'footway', width: 2.5, points: [[-240, -45], [0, -45], [240, -45]] },
    { id: 'fixture/p2', kind: 'footway', width: 2.5, points: [[-45, -240], [-45, 0], [-45, 240]] },
    { id: 'fixture/p3', kind: 'steps', width: 3, points: [[-20, -20], [20, 20]] },
  ];
  const trees: XZ[] = [];
  for (let i = 0; i < 40; i++) trees.push([(rnd() - 0.5) * 60, (rnd() - 0.5) * 60 - 135]);
  return {
    id, name: id === 'ucla' ? 'UCLA (fixture)' : 'Rose Bowl (fixture)',
    origin: id === 'ucla' ? { lat: 34.0689, lon: -118.4452 } : { lat: 34.1613, lon: -118.1676 },
    bounds: { minX: -280, maxX: 280, minZ: -280, maxZ: 280 },
    spawn: [0, 0], buildings, roads, paths,
    areas: [
      { id: 'fixture/a1', kind: 'grass', ring: rect(0, -135, 70, 70) },
      { id: 'fixture/a2', kind: 'plaza', ring: rect(0, 0, 50, 50) },
      { id: 'fixture/a3', kind: 'water', ring: rect(135, 135, 30, 30) },
    ],
    trees,
    busStops: [{ id: `fixture/${id}-bus`, name: id === 'ucla' ? 'Fixture Plaza' : 'Rose Bowl Shuttle', pos: [20, 40], routes: ['Fixture Line'] }],
    attribution: '© OpenStreetMap contributors (ODbL) — fixture data',
  };
}
