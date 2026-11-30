import { readFileSync } from 'node:fs';
import { generateDormBuilding } from '../../src/dorms/generate.ts';
import { countDesks, countKind } from '../../src/dorms/validate.ts';
const f = JSON.parse(readFileSync(new URL('../../public/world/dorms.json', import.meta.url), 'utf8'));
const seen = new Map<string, number>();
const stats = new Map<string, number>();
for (const d of f.dorms) {
  const L = generateDormBuilding(d);
  for (const fl of L.floors) {
    for (const u of fl.units) { const rooms = fl.rooms.filter(r => u.roomIds.includes(r.id)); const dk = countDesks(rooms), wd = countKind(rooms, 'wardrobe');
      const bed = rooms.find(r => r.kind === 'bedroom')!;
      if (u.layout === 'room' && (dk < u.occupancy || wd < u.occupancy)) { const k = `${d.housingType} ${u.roomTypeId} occ${u.occupancy} desks${dk} wd${wd} ${(bed.rect.x1 - bed.rect.x0).toFixed(1)}x${(bed.rect.z1 - bed.rect.z0).toFixed(1)}`; seen.set(k, (seen.get(k) ?? 0) + 1); }
      if (u.layout !== 'room') { const k = `${u.layout} beds/desks/wd ${rooms.filter(r=>r.kind==='bedroom').map(r => `${r.beds}/${countDesks([r])}/${countKind([r],'wardrobe')}`).join(' ')}`; stats.set(k, (stats.get(k) ?? 0) + 1); }
    }
    for (const r of fl.rooms) { const k = `${r.kind}: ${[...new Set(r.furniture.map(x => x.kind))].sort().join(',')}`; if (['living','kitchen','bath','lobby','dining','lounge','laundry','communal-bath','mail','study','entry'].includes(r.kind)) stats.set(k, (stats.get(k) ?? 0) + 1); }
  }
}
console.log([...seen].sort()); console.log([...stats].sort());
