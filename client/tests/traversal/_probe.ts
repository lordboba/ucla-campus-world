import { loadRealWorld } from './helpers.ts';
import { createInput, createState, TRAVERSAL as T } from '../../src/traversal/types.ts';
import { pickAnchor, lineClear, swingBlocked } from '../../src/traversal/aim.ts';
import { insidePrismXZ } from '../../src/traversal/geom.ts';
const { world, zone } = loadRealWorld();
const [x, y, z, yaw] = process.argv.slice(2).map(Number);
const s = createState(x, y, z); s.grounded = false;
const inp = createInput(); inp.camYaw = yaw; inp.moveY = 1;
console.log('pick', pickAnchor(s, inp, world));
const out: number[] = []; const n = world.queryAnchors(x, z, 45, out);
const rows: string[] = [];
for (let i = 0; i < n; i++) { const a = world.anchors[out[i]]; const d = Math.hypot(a.x - x, a.y - y - 1.2, a.z - z); if (d > 45 || a.y - y - 1.2 < 3) continue;
  rows.push(`${d.toFixed(0)} ${a.kind} ${a.x.toFixed(1)},${a.y.toFixed(1)},${a.z.toFixed(1)} los=${lineClear(world, x, y + T.HAND, z, a.x, a.y, a.z)} blk=${swingBlocked(world, x, y + T.HAND, z, a.x, a.y, a.z)}`); }
console.log(rows.sort((a, b) => parseFloat(a) - parseFloat(b)).slice(0, 14).join('\n'));
const ps: number[] = []; const m = world.queryPrisms(x - 3, z - 3, x + 3, z + 3, ps);
for (let i = 0; i < m; i++) { const p = world.prisms[ps[i]]; const b = zone.buildings[p.ref]; console.log('prism', b.id, b.name, b.kind, 'top', p.top.toFixed(1), 'bottom', p.bottom.toFixed(1), 'inside', insidePrismXZ(p, x, z), 'holes', b.holes?.length); }
