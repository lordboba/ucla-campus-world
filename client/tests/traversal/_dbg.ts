import { loadRealWorld } from './helpers.ts';
import { createSwingBot, runBot } from '../../src/traversal/bot.ts';
import { stepTraversalInto } from '../../src/traversal/step.ts';
import { createState } from '../../src/traversal/types.ts';
import { supportAt } from '../../src/traversal/geom.ts';
import { traversalAnim } from '../../src/traversal/camera.ts';
const { world, zone } = loadRealWorld();
const A = process.argv[2], B = process.argv[3], dt = 1 / Number(process.argv[4] || 60), T0 = Number(process.argv[5] || 0), T1 = Number(process.argv[6] || 30), every = Number(process.argv[7] || 15);
const a = zone.buildings.find((b) => b.name === A)!, b = zone.buildings.find((b) => b.name === B)!;
const s = createState(a.centroid[0], supportAt(world, a.centroid[0], a.centroid[1], 1e9), a.centroid[1]);
const bot = createSwingBot({ targetX: b.centroid[0], targetZ: b.centroid[1], arriveRadius: 50 });
let n = 0;
runBot(bot, s, world, T1, dt, stepTraversalInto, (st, inp) => {
  if (st.time >= T0 && n++ % every === 0) console.log(st.time.toFixed(2), st.x.toFixed(1), st.y.toFixed(1), st.z.toFixed(1), 'v', st.vx.toFixed(1), st.vy.toFixed(1), st.vz.toFixed(1), traversalAnim(st), 'h', (st.y - world.groundAt(st.x, st.z)).toFixed(1), 'L', st.attached ? st.ropeLen.toFixed(0) + '@' + st.ax.toFixed(0) + ',' + st.ay.toFixed(0) + ',' + st.az.toFixed(0) : '-', 'wall', st.wall, st.wallTop.toFixed(0), 'j', inp.jump ? 1 : 0, 'g', inp.grapple ? 1 : 0, 'yaw', inp.camYaw.toFixed(2), 'stall', st.stallT.toFixed(1));
});
