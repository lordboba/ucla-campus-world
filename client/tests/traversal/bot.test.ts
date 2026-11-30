import { describe, expect, it } from 'vitest';
import { createSwingBot, runBot } from '../../src/traversal/bot.ts';
import { prismContaining } from '../../src/traversal/geom.ts';
import { stepTraversalInto } from '../../src/traversal/step.ts';
import { TRAVERSAL as T, createState } from '../../src/traversal/types.ts';
import { loadRealWorld } from './helpers.ts';

const { zone, world } = loadRealWorld();
const royce = zone.buildings.find((b) => b.name === 'Royce Hall')!;
const pauley = zone.buildings.find((b) => /Pauley Pavilion/.test(b.name ?? ''))!;
// start on the quad in front (south) of Royce Hall; finish within 60 m of the centre of Pauley Pavilion
const startX = royce.centroid[0] - 10, startZ = royce.centroid[1] + 60;
const crow = Math.hypot(pauley.centroid[0] - startX, pauley.centroid[1] - startZ);

describe('scripted swing bot', () => {
  for (const hz of [60, 30]) {
    it(`swings from Royce Hall to Pauley Pavilion using only the input API (dt 1/${hz})`, () => {
      const s = createState(startX, world.groundAt(startX, startZ), startZ);
      const bot = createSwingBot({ targetX: pauley.centroid[0], targetZ: pauley.centroid[1], arriveRadius: 60 });
      let worstStall = 0, stallStart = s.time, sx = s.x, sy = s.y, sz = s.z, bad = '';
      const res = runBot(bot, s, world, 150, 1 / hz, stepTraversalInto, (st) => {
        if (Math.hypot(st.x - sx, st.y - sy, st.z - sz) > 6) { sx = st.x; sy = st.y; sz = st.z; stallStart = st.time; }
        worstStall = Math.max(worstStall, st.time - stallStart);
        if (!bad && prismContaining(world, st.x, st.y, st.z, T.HEIGHT, 0.01) >= 0) bad = `inside a building at t=${st.time}`;
        if (!bad && Math.hypot(st.vx, st.vy, st.vz) > T.MAX_SPEED + 1e-6) bad = `over the speed cap at t=${st.time}`;
      });
      expect(bad).toBe('');
      expect(crow).toBeGreaterThan(400);
      expect(res.arrived).toBe(true);
      expect(res.time).toBeLessThan(120);            // budget; running the straight line alone would take ~45 s with no obstacles
      expect(res.swings).toBeGreaterThanOrEqual(5);
      expect(res.attachedTime).toBeGreaterThan(5);
      expect(worstStall).toBeLessThan(12);           // never stuck: always moved 6 m within 12 s
      expect(Math.hypot(s.x - pauley.centroid[0], s.z - pauley.centroid[1])).toBeLessThan(60);
    }, 60000);
  }

  it('is deterministic', () => {
    const run = () => {
      const s = createState(startX, world.groundAt(startX, startZ), startZ);
      const bot = createSwingBot({ targetX: pauley.centroid[0], targetZ: pauley.centroid[1], arriveRadius: 60 });
      runBot(bot, s, world, 20, 1 / 60, stepTraversalInto);
      return JSON.stringify(s);
    };
    expect(run()).toBe(run());
  });

  it('with swing disabled it never fires a line', () => {
    const s = createState(startX, world.groundAt(startX, startZ), startZ);
    const bot = createSwingBot({ targetX: startX - 80, targetZ: startZ, arriveRadius: 10, swing: false });
    const res = runBot(bot, s, world, 30, 1 / 60, stepTraversalInto);
    expect(res.swings).toBe(0);
    expect(s.attachSeq).toBe(0);
    expect(res.attachedTime).toBe(0);
  });
});
