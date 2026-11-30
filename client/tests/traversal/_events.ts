import { loadRealWorld } from './helpers.ts';
import { createSwingBot, runBot } from '../../src/traversal/bot.ts';
import { stepTraversalInto } from '../../src/traversal/step.ts';
import { createState } from '../../src/traversal/types.ts';
import { supportAt } from '../../src/traversal/geom.ts';
import { traversalAnim } from '../../src/traversal/camera.ts';
const { world, zone } = loadRealWorld();
const A = process.argv[2], B = process.argv[3], dt = 1 / Number(process.argv[4] || 60);
const a = zone.buildings.find((b) => b.name === A)!, b = zone.buildings.find((b) => b.name === B)!;
const off = Number(process.argv[5] || 0);
const sx = a.centroid[0], sz = a.centroid[1] + off;
const s = createState(sx, supportAt(world, sx, sz, 1e9), sz);
const bot = createSwingBot({ targetX: b.centroid[0], targetZ: b.centroid[1], arriveRadius: 50 });
let prev = '', seq = 0, t0 = 0, pv = 0;
const res = runBot(bot, s, world, 200, dt, stepTraversalInto, (st, inp) => {
  const an = traversalAnim(st), v = Math.hypot(st.vx, st.vy, st.vz);
  if (st.attachSeq !== seq) { seq = st.attachSeq; const fx = -Math.sin(inp.camYaw), fz = -Math.cos(inp.camYaw); const rx = st.ax - st.x, rz = st.az - st.z;
    console.log(`  ${st.time.toFixed(1)} ATTACH ${world.anchors[st.anchorId].kind} ahead=${(rx * fx + rz * fz).toFixed(0)} side=${(rx * fz - rz * fx).toFixed(0)} up=${(st.ay - st.y).toFixed(0)} L=${st.ropeLen.toFixed(0)} v=${v.toFixed(0)} h=${(st.y - world.groundAt(st.x, st.z)).toFixed(0)}`); }
  if (pv - v > 12 && !st.grounded) console.log(`  ${st.time.toFixed(1)} SMACK ${pv.toFixed(0)}->${v.toFixed(0)} ${an}`);
  if (an !== prev) { if (prev) console.log(`${t0.toFixed(1)}-${st.time.toFixed(1)} ${prev} -> ${an} pos ${st.x.toFixed(0)},${st.y.toFixed(0)},${st.z.toFixed(0)} v=${v.toFixed(0)} vy=${st.vy.toFixed(0)} dist=${Math.hypot(bot.targetX - st.x, bot.targetZ - st.z).toFixed(0)}`); prev = an; t0 = st.time; }
  pv = v;
});
console.log(res);
