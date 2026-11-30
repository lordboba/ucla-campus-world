import { loadRealWorld, rng } from './helpers.ts';
import { createSwingBot, runBot } from '../../src/traversal/bot.ts';
import { stepTraversalInto, traversalDebug } from '../../src/traversal/step.ts';
import { createState } from '../../src/traversal/types.ts';
import { supportAt } from '../../src/traversal/geom.ts';
import { traversalAnim } from '../../src/traversal/camera.ts';
const share: Record<string, number> = {}; const prog: Record<string, number> = {}; let smacks = 0; let allT = 0; let spSum = 0;
const { world, zone } = loadRealWorld();
const named = zone.buildings.filter((b) => b.name && b.kind !== 'part' && Math.abs(b.centroid[0]) < 500 && Math.abs(b.centroid[1]) < 600);
const r = rng(7);
let ok = 0, tot = 0, sumV = 0; const fails: string[] = [];
const pairs: Array<[number, number, number, number, string]> = [];
const royce = zone.buildings.find((b) => b.name === 'Royce Hall')!, pauley = zone.buildings.find((b) => /Pauley Pavilion/.test(b.name || ''))!;
pairs.push([royce.centroid[0] - 10, royce.centroid[1] + 60, pauley.centroid[0], pauley.centroid[1], 'royce->pauley']);
for (let i = 0; i < 14; i++) {
  const a = named[Math.floor(r() * named.length)], b = named[Math.floor(r() * named.length)];
  if (Math.hypot(a.centroid[0] - b.centroid[0], a.centroid[1] - b.centroid[1]) < 200) { i--; continue; }
  pairs.push([a.centroid[0], a.centroid[1], b.centroid[0], b.centroid[1], `${a.name}->${b.name}`]);
}
for (const [sx, sz, tx, tz, label] of pairs) for (const dt of [1 / 60, 1 / 30, 1 / 120]) {
  const s = createState(sx, supportAt(world, sx, sz, 1e9), sz);
  const bot = createSwingBot({ targetX: tx, targetZ: tz, arriveRadius: 50 });
  const d = Math.hypot(tx - sx, tz - sz);
  let pd = d, pv = 0;
  const res = runBot(bot, s, world, 180, dt, stepTraversalInto, (st) => { const a = traversalAnim(st); share[a] = (share[a] || 0) + dt; const nd = Math.hypot(tx - st.x, tz - st.z); prog[a] = (prog[a] || 0) + (pd - nd); pd = nd; const v = Math.hypot(st.vx, st.vy, st.vz); if (pv - v > 12 && !st.grounded) smacks++; pv = v; allT += dt; spSum += v * dt; });
  tot++; if (res.arrived) { ok++; sumV += d / res.time; } else fails.push(`${label} dt=${dt.toFixed(4)} end=${s.x.toFixed(0)},${s.z.toFixed(0)} y=${s.y.toFixed(0)}`);
  if (process.env.V) console.log(label, dt.toFixed(4), res.arrived, 't', res.time.toFixed(1), 'd', d.toFixed(0), 'avg', (d / res.time).toFixed(1), 'swings', res.swings, 'att', res.attachedTime.toFixed(0), 'air', res.airTime.toFixed(0));
}
console.log('OK', ok, '/', tot, 'meanSpeed', (sumV / ok).toFixed(1), 'reverts', traversalDebug.reverts, 'nan', traversalDebug.nanResets);
console.log(fails.join('\n'));
console.log('share', Object.entries(share).map(([k, v]) => `${k} ${(100 * v / allT).toFixed(0)}% (${(prog[k] / v).toFixed(1)} m/s)`).join('  '), 'smacks/min', (smacks / allT * 60).toFixed(1), 'meanAbsSpeed', (spSum / allT).toFixed(1));
