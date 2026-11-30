import { loadRealWorld } from './helpers.ts';
import { createSwingBot, runBot } from '../../src/traversal/bot.ts';
import { stepTraversalInto, traversalDebug } from '../../src/traversal/step.ts';
import { createState } from '../../src/traversal/types.ts';
import { traversalAnim } from '../../src/traversal/camera.ts';
const t0 = performance.now();
const { world, zone } = loadRealWorld();
console.log('build ms', (performance.now() - t0).toFixed(0), 'prisms', world.prisms.length, 'anchors', world.anchors.length,
  Object.entries(world.anchors.reduce((m: Record<string, number>, a) => { m[a.kind] = (m[a.kind] || 0) + 1; return m; }, {})));
const royce = zone.buildings.find((b) => b.name === 'Royce Hall')!, pauley = zone.buildings.find((b) => /Pauley Pavilion/.test(b.name || ''))!;
for (const swing of [true, false]) for (const dt of [1 / 60, 1 / 30]) {
  const sx = royce.centroid[0] - 10, sz = royce.centroid[1] + 60;   // on the quad south of Royce
  const s = createState(sx, world.groundAt(sx, sz), sz);
  const bot = createSwingBot({ targetX: pauley.centroid[0], targetZ: pauley.centroid[1], arriveRadius: 60, swing });
  const anims: Record<string, number> = {};
  const trace: string[] = [];
  let i = 0;
  const t1 = performance.now();
  const r = runBot(bot, s, world, 240, dt, stepTraversalInto, (st) => {
    const a = traversalAnim(st); anims[a] = (anims[a] || 0) + 1;
    if (swing && dt === 1 / 60 && i++ % 30 === 0) trace.push(`${st.time.toFixed(1)} ${st.x.toFixed(0)},${st.y.toFixed(1)},${st.z.toFixed(0)} v=${Math.hypot(st.vx, st.vy, st.vz).toFixed(1)} h=${(st.y - world.groundAt(st.x, st.z)).toFixed(1)} ${a} L=${st.attached ? st.ropeLen.toFixed(0) : '-'}`);
  });
  console.log(swing ? 'SWING' : 'FOOT', 'dt', dt.toFixed(4), r, 'usPerStep', ((performance.now() - t1) * 1000 / r.steps).toFixed(1), anims, 'reverts', traversalDebug.reverts, 'pos', s.x.toFixed(0), s.z.toFixed(0));
  if (process.env.TRACE && trace.length) console.log(trace.join('\n'));
}
