import { readFileSync } from 'node:fs';
import { generateDormBuilding } from '../../src/dorms/generate.ts';
import { validateLayout, countDesks, countKind } from '../../src/dorms/validate.ts';
const f = JSON.parse(readFileSync(new URL('../../public/world/dorms.json', import.meta.url), 'utf8'));
let total = 0; const kinds = new Map<string, number>();
const t0 = Date.now();
for (const d of f.dorms) {
  const L = generateDormBuilding(d);
  const iss = validateLayout(L);
  total += iss.length;
  for (const i of iss) { const k = i.replace(/^\S+ F\d+: /, '').replace(/f\d+\.[\w.\-]+/g, 'ROOM').replace(/\d+/g, 'N'); kinds.set(k, (kinds.get(k) ?? 0) + 1); }
  if (iss.length) console.log(d.id, iss.length, iss.slice(0, 3));
  // desks/wardrobes
  let short = 0, units = 0;
  for (const fl of L.floors) for (const u of fl.units) { units++; const rooms = fl.rooms.filter(r => u.roomIds.includes(r.id)); if (u.layout === 'room' && (countDesks(rooms) < u.occupancy || countKind(rooms, 'wardrobe') < u.occupancy)) short++; }
  if (short) console.log('  short desks/wardrobes', d.id, short, '/', units);
  if (!units) console.log('  NO UNITS', d.id);
}
console.log('total issues', total, Date.now() - t0, 'ms'); console.log([...kinds].sort((a, b) => b[1] - a[1]).slice(0, 30));
