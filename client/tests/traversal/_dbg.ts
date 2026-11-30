import { loadRealWorld } from './helpers.ts';
import { createSwingBot, runBot } from '../../src/traversal/bot.ts';
import { stepTraversalInto } from '../../src/traversal/step.ts';
import { createState } from '../../src/traversal/types.ts';
const { world, zone } = loadRealWorld();
const royce = zone.buildings.find((b) => b.name === 'Royce Hall')!, pauley = zone.buildings.find((b) => /Pauley Pavilion/.test(b.name || ''))!;
const sx = royce.centroid[0] - 10, sz = royce.centroid[1] + 60;
const s = createState(sx, world.groundAt(sx, sz), sz);
const bot = createSwingBot({ targetX: pauley.centroid[0], targetZ: pauley.centroid[1], arriveRadius: 60 });
let n = 0;
runBot(bot, s, world, 13.2, 1 / 60, stepTraversalInto, (st, inp) => {
  if (st.time > 9.2 && st.time < 13.2 && n++ % 6 === 0) console.log(st.time.toFixed(2), st.x.toFixed(2), st.y.toFixed(2), st.z.toFixed(2), 'v', st.vx.toFixed(2), st.vy.toFixed(2), st.vz.toFixed(2), 'wall', st.wall, 'n', st.wnx.toFixed(2), st.wnz.toFixed(2), 'ws', st.wallSpeed.toFixed(2), 'top', st.wallTop.toFixed(1), 'cd', st.wallCooldown.toFixed(2), 'g', st.grounded, inp.jump, 'grap', inp.grapple, st.attached, 'yaw', inp.camYaw.toFixed(2));
});
