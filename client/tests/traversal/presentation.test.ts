import { describe, expect, it } from 'vitest';
import { createPoseHint, poseHint, speedFx, suggestCamDist, suggestFov, suggestLookAhead, traversalAnim } from '../../src/traversal/camera.ts';
import { TraversalDriver } from '../../src/traversal/driver.ts';
import { ribbonPoint, RIBBON_THROW_TIME } from '../../src/traversal/ribbon.ts';
import { attachTo, stepTraversalInto } from '../../src/traversal/step.ts';
import { TRAVERSAL as T, createInput, createState } from '../../src/traversal/types.ts';
import { simpleWorld } from './helpers.ts';

describe('camera suggestions', () => {
  it('fov and boom grow monotonically with speed and stay bounded', () => {
    let pf = 0, pd = 0;
    for (let v = 0; v <= 60; v += 2) {
      const f = suggestFov(60, v), d = suggestCamDist(7, v, false);
      expect(f).toBeGreaterThanOrEqual(pf); expect(d).toBeGreaterThanOrEqual(pd);
      pf = f; pd = d;
    }
    expect(suggestFov(60, 0)).toBe(60);
    expect(suggestFov(60, T.RUN_SPEED)).toBe(60);       // unchanged on foot
    expect(suggestFov(60, 60)).toBeCloseTo(76, 6);
    expect(suggestCamDist(7, 0, false)).toBe(7);
    expect(suggestCamDist(7, 0, true)).toBeGreaterThan(7);
    expect(speedFx(5)).toBe(0); expect(speedFx(40)).toBe(1);
  });

  it('look-ahead leads the motion, capped at 5 m, and is zero when walking', () => {
    const s = createState();
    const out: [number, number, number] = [9, 9, 9];
    s.vx = 3; expect(suggestLookAhead(s, out)).toEqual([0, 0, 0]);
    s.grounded = false; s.vx = 30; s.vz = -10; s.vy = -20;
    suggestLookAhead(s, out);
    expect(Math.hypot(out[0], out[2])).toBeCloseTo(5, 6);
    expect(out[0]).toBeGreaterThan(0); expect(out[2]).toBeLessThan(0); expect(out[1]).toBeLessThan(0);
  });
});

describe('animation names and pose hints', () => {
  const world = simpleWorld([[0, 30, -10]]);
  it('maps states to the protocol anim names', () => {
    const s = createState();
    expect(traversalAnim(s)).toBe('idle');
    s.vx = 4; expect(traversalAnim(s)).toBe('walk');
    s.vx = 10; expect(traversalAnim(s)).toBe('run');
    s.rollT = 0.2; expect(traversalAnim(s)).toBe('roll');
    s.grounded = false; s.rollT = 0; expect(traversalAnim(s)).toBe('fall');
    s.wall = 1; expect(traversalAnim(s)).toBe('wallrun');
    s.wall = 2; expect(traversalAnim(s)).toBe('climb');
    s.wall = 0; attachTo(s, world, 0); expect(traversalAnim(s)).toBe('swing');
  });

  it('swing pose leans with the rope and raises the arm; roll spins once', () => {
    const s = createState(0, 5, 0); s.grounded = false;
    attachTo(s, world, 0); // anchor is ahead (north), yaw 0 faces north
    const p = poseHint(s, createPoseHint());
    expect(p.anim).toBe('swing'); expect(p.armRaise).toBe(1); expect(p.lean).toBeGreaterThan(0.1);
    expect(p.handY).toBeGreaterThan(s.y + T.HAND);
    s.z = -20; // now past the anchor: it is behind
    expect(poseHint(s, p).lean).toBeLessThan(-0.1);
    const r = createState(); r.rollT = T.ROLL_TIME;
    expect(poseHint(r, p).spin).toBeCloseTo(0, 6);
    r.rollT = T.ROLL_TIME / 2; expect(poseHint(r, p).spin).toBeCloseTo(Math.PI, 6);
    for (const v of Object.values(p)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
  });
});

describe('TraversalDriver (fixed step)', () => {
  const world = simpleWorld([[0, 25, -18]]);
  it('runs whole ticks, interpolates the render position and gives frame-rate independent results', () => {
    const run = (fps: number) => {
      const d = new TraversalDriver(world, 1 / 60);
      const inp = createInput(); inp.moveY = 1; inp.run = true;
      let ticks = 0;
      for (let i = 0; i < fps * 3; i++) ticks += d.update(1 / fps, inp);
      return { d, ticks };
    };
    const a = run(60), b = run(144), c = run(33);
    expect(Math.abs(a.ticks - 180)).toBeLessThanOrEqual(1);
    expect(Math.abs(a.d.state.z - b.d.state.z)).toBeLessThan(0.4);
    expect(Math.abs(a.d.state.z - c.d.state.z)).toBeLessThan(0.4);
    // render position lies between the last two ticks
    expect(b.d.render.z).toBeGreaterThanOrEqual(b.d.state.z - 1e-9);
    expect(b.d.render.z - b.d.state.z).toBeLessThan(10.5 / 60 + 1e-6);
  });

  it('latches a tap that starts and ends between ticks', () => {
    const d = new TraversalDriver(world, 1 / 60);
    const inp = createInput();
    d.update(1 / 60, inp);
    inp.jump = true; expect(d.update(0.004, inp)).toBe(0);  // too short for a tick
    inp.jump = false;
    for (let i = 0; i < 3 && d.state.grounded; i++) d.update(0.016, inp);
    expect(d.state.grounded).toBe(false);
    expect(d.state.vy).toBeGreaterThan(5);
  });

  it('teleport resets motion but keeps counters', () => {
    const d = new TraversalDriver(world, 1 / 60);
    const inp = createInput(); inp.grapple = true;
    for (let i = 0; i < 30; i++) d.update(1 / 60, inp);
    expect(d.state.attached).toBe(true);
    d.teleport(50, 0, 50, 1);
    expect(d.state.attached).toBe(false);
    expect([d.state.x, d.state.y, d.state.z, d.state.vx, d.state.vy, d.state.vz]).toEqual([50, 0, 50, 0, 0, 0]);
    expect(d.state.attachSeq).toBe(1);
    expect(d.render.x).toBe(50);
    void stepTraversalInto;
  });
});

describe('line ribbon shape', () => {
  it('runs from the hand to the anchor, sags when slack, and extends during the throw', () => {
    const out = [0, 0, 0];
    ribbonPoint(out, 0, 0, 0, 0, 10, 20, 0, 0, 1, 0, 0);
    expect(out).toEqual([0, 0, 0]);
    ribbonPoint(out, 1, 0, 0, 0, 10, 20, 0, 0, 1, 0, 0);
    expect(out[0]).toBeCloseTo(10, 9); expect(out[1]).toBeCloseTo(20, 9);
    ribbonPoint(out, 0.5, 0, 0, 0, 10, 20, 0, 0, 1, 0, 0);
    expect(out[1]).toBeCloseTo(10, 9);                      // taut: straight
    ribbonPoint(out, 0.5, 0, 0, 0, 10, 20, 0, 3, 1, 0, 0);
    expect(out[1]).toBeLessThan(10 - 0.5);                  // slack: sags
    ribbonPoint(out, 1, 0, 0, 0, 10, 20, 0, 0, 0.5, 0, 0);
    expect(out[0]).toBeLessThan(10);                        // mid-throw: tip has not arrived
    expect(RIBBON_THROW_TIME).toBeGreaterThan(0.05);
  });
});
