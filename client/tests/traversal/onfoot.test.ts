import { describe, expect, it } from 'vitest';
import { stepTraversal, stepTraversalInto } from '../../src/traversal/step.ts';
import { TRAVERSAL as T, createInput, createState } from '../../src/traversal/types.ts';
import type { TraversalInput } from '../../src/traversal/types.ts';
import { traversalAnim } from '../../src/traversal/camera.ts';
import { simpleWorld } from './helpers.ts';

/** The movement maths of client/src/player/controller.ts (flat ground, no collider), for comparison. */
function referenceController() {
  const WALK = 5, RUN = 10.5, JUMP = 6.2, GRAV = 18;
  const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
  const st = { x: 0, y: 0, z: 0, velX: 0, velY: 0, velZ: 0, onGround: true, prevJump: false };
  return {
    st,
    update(dt: number, input: TraversalInput): void {
      let mx = input.moveX, my = input.moveY;
      const mag = Math.hypot(mx, my);
      if (mag > 1) { mx /= mag; my /= mag; }
      const sin = Math.sin(input.camYaw), cos = Math.cos(input.camYaw);
      const running = input.run && mag > 0.05;
      const top = running ? RUN : WALK;
      const wantX = (-sin * my + cos * mx) * top, wantZ = (-cos * my - sin * mx) * top;
      const k = damp(st.onGround ? 14 : 3, dt);
      st.velX += (wantX - st.velX) * k; st.velZ += (wantZ - st.velZ) * k;
      const pressed = input.jump && !st.prevJump; st.prevJump = input.jump;
      if (pressed && st.onGround) { st.velY = JUMP; st.onGround = false; }
      if (!st.onGround) {
        st.velY -= GRAV * dt; st.y += st.velY * dt;
        if (st.y <= 0) { st.y = 0; st.velY = 0; st.onGround = true; }
      }
      st.x += st.velX * dt; st.z += st.velZ * dt;
    },
  };
}

describe('on foot (never grappling)', () => {
  // anchors and a far building exist, but the swing button is never touched
  const world = simpleWorld([[0, 20, -15], [10, 25, 10]], [{ ring: [[200, 200], [220, 200], [220, 220], [200, 220]], bottom: -5, top: 30 }]);

  it('matches the plain controller: walk, run, turn, jump', () => {
    const ref = referenceController();
    const s = createState(0, 0, 0);
    const inp = createInput();
    const dt = 1 / 60;
    let maxErr = 0, maxJump = 0, refMaxJump = 0;
    for (let i = 0; i < 60 * 40; i++) {
      const t = i * dt;
      inp.moveY = t < 30 ? 1 : 0; inp.moveX = t > 6 && t < 9 ? 1 : t > 20 && t < 22 ? -1 : 0;
      inp.run = t > 3 && t < 26;
      inp.camYaw = t < 12 ? 0 : 1.2;
      inp.jump = (t > 2 && t < 2.1) || (t > 5 && t < 5.1) || (t > 15 && t < 15.05) || (t > 32 && t < 32.1);
      ref.update(dt, inp);
      stepTraversalInto(s, s, inp, world, dt);
      maxErr = Math.max(maxErr, Math.hypot(s.x - ref.st.x, s.z - ref.st.z));
      maxJump = Math.max(maxJump, s.y); refMaxJump = Math.max(refMaxJump, ref.st.y);
      expect(Math.abs(s.y - ref.st.y)).toBeLessThan(0.12);
      expect(s.attached).toBe(false);
      expect(s.wall).toBe(0);
      expect(s.rollT).toBe(0);
      expect(['idle', 'walk', 'run', 'fall']).toContain(traversalAnim(s));
    }
    expect(maxErr).toBeLessThan(0.25);       // over ~290 m of travel
    expect(Math.abs(maxJump - refMaxJump)).toBeLessThan(0.08);
    expect(s.grounded).toBe(true);
    expect(Math.hypot(s.vx, s.vz)).toBeLessThan(0.01);
  });

  it('sprint speed is sustained indefinitely (no stamina)', () => {
    const big = simpleWorld([], [], 2000); // 120 s of sprinting covers ~1260 m: keep the zone edge out of the way
    const s = createState(0, 0, 0);
    const inp = createInput(); inp.moveY = 1; inp.run = true;
    const dt = 1 / 60;
    for (let i = 0; i < 60 * 120; i++) {
      stepTraversalInto(s, s, inp, big, dt);
      if (i >= 120) expect(Math.hypot(s.vx, s.vz)).toBeCloseTo(T.RUN_SPEED, 2);
    }
    expect(Math.hypot(s.x, s.z)).toBeGreaterThan(T.RUN_SPEED * 119);
    expect(traversalAnim(s)).toBe('run');
    expect('stamina' in s).toBe(false);
    expect('exhausted' in s).toBe(false);
  });

  it('walk and run speeds are the controller constants', () => {
    const s = createState(0, 0, 0);
    const inp = createInput(); inp.moveY = 1;
    for (let i = 0; i < 120; i++) stepTraversalInto(s, s, inp, world, 1 / 60);
    expect(Math.hypot(s.vx, s.vz)).toBeCloseTo(5, 2);
    inp.run = true;
    for (let i = 0; i < 120; i++) stepTraversalInto(s, s, inp, world, 1 / 60);
    expect(Math.hypot(s.vx, s.vz)).toBeCloseTo(10.5, 2);
    expect(s.vz).toBeLessThan(0); // camYaw 0 = north = -z
  });

  it('the result does not depend on the frame rate (30 / 60 / 120 Hz)', () => {
    const run = (hz: number) => {
      const s = createState(0, 0, 0);
      const inp = createInput(); inp.moveY = 1; inp.moveX = 0.4; inp.run = true;
      for (let i = 0; i < hz * 4; i++) { inp.jump = i === hz; stepTraversalInto(s, s, inp, world, 1 / hz); }
      return s;
    };
    const a = run(30), b = run(60), c = run(120);
    expect(Math.hypot(a.x - c.x, a.z - c.z)).toBeLessThan(0.1);
    expect(Math.hypot(b.x - c.x, b.z - c.z)).toBeLessThan(0.05);
  });

  it('walls block, low ledges are stepped onto', () => {
    const w = simpleWorld([], [
      { ring: [[-5, -12], [5, -12], [5, -10], [-5, -10]], bottom: -5, top: 3 },      // wall to the north
      { ring: [[10, -3], [14, -3], [14, 3], [10, 3]], bottom: -5, top: 0.3 },        // kerb to the east
    ]);
    const s = createState(0, 0, 0);
    const inp = createInput(); inp.moveY = 1; inp.run = true;
    for (let i = 0; i < 240; i++) stepTraversalInto(s, s, inp, w, 1 / 60);
    expect(s.z).toBeGreaterThan(-10 + T.RADIUS - 1e-6);
    expect(s.z).toBeLessThan(-10 + T.RADIUS + 0.01);
    expect(s.y).toBe(0);
    const e = createState(0, 0, 0);
    inp.camYaw = -Math.PI / 2; // look east
    for (let i = 0; i < 75; i++) stepTraversalInto(e, e, inp, w, 1 / 60);
    expect(e.x).toBeGreaterThan(11);
    expect(e.x).toBeLessThan(14);
    expect(e.y).toBeCloseTo(0.3, 6);
    expect(e.grounded).toBe(true);
  });
});

describe('walls and landings', () => {
  const wall = { ring: [[-40, -12], [40, -12], [40, -10], [-40, -10]] as [number, number][], bottom: -5, top: 30 };

  it('wall-run: jumping along a facade carries the player for up to ~2 s', () => {
    const w = simpleWorld([], [wall]);
    const s = createState(-30, 0, -9.55);
    const inp = createInput(); inp.camYaw = -Math.PI / 2 + 0.25; inp.moveY = 1; inp.run = true; // east, slightly into the wall
    for (let i = 0; i < 40; i++) stepTraversalInto(s, s, inp, w, 1 / 60);
    inp.jump = true;
    let wallTime = 0, x0 = 0, maxY = 0, started = false;
    for (let i = 0; i < 60 * 5; i++) {
      stepTraversalInto(s, s, inp, w, 1 / 60);
      inp.jump = false;
      if (s.wall === 1) { if (!started) { started = true; x0 = s.x; } wallTime += 1 / 60; maxY = Math.max(maxY, s.y); expect(traversalAnim(s)).toBe('wallrun'); }
      else if (started) break;
    }
    expect(started).toBe(true);
    expect(wallTime).toBeGreaterThan(0.8);
    expect(wallTime).toBeLessThanOrEqual(T.WALLRUN_TIME + 0.05);
    expect(s.x - x0).toBeGreaterThan(8);
    expect(maxY).toBeGreaterThan(0.5);
    expect(s.z).toBeGreaterThanOrEqual(-10 + T.RADIUS - 1e-6);
  });

  it('wall jump kicks away from the wall', () => {
    const w = simpleWorld([], [wall]);
    const s = createState(-30, 0, -9.55);
    const inp = createInput(); inp.camYaw = -Math.PI / 2 + 0.25; inp.moveY = 1; inp.run = true;
    for (let i = 0; i < 40; i++) stepTraversalInto(s, s, inp, w, 1 / 60);
    inp.jump = true; stepTraversalInto(s, s, inp, w, 1 / 60); inp.jump = false;
    for (let i = 0; i < 30 && s.wall !== 1; i++) stepTraversalInto(s, s, inp, w, 1 / 60);
    expect(s.wall).toBe(1);
    for (let i = 0; i < 10; i++) stepTraversalInto(s, s, inp, w, 1 / 60);
    inp.jump = true;
    const r = stepTraversal(s, inp, w, 1 / 60);
    expect(r.wall).toBe(0);
    expect(r.vz).toBeGreaterThan(4);   // away from the wall (wall is north, +z is away)
    expect(r.vy).toBeGreaterThan(5);
  });

  it('wall-climb: a ledge ~4 m up is climbed and mantled, a tall wall is not', () => {
    const ledge = { ring: [[-10, -20], [10, -20], [10, -10], [-10, -10]] as [number, number][], bottom: -5, top: 4 };
    const w = simpleWorld([], [ledge]);
    const s = createState(0, 0, -8);
    const inp = createInput(); inp.moveY = 1; inp.run = true;
    let climbed = false;
    for (let i = 0; i < 60 * 4; i++) {
      inp.jump = i === 20;
      stepTraversalInto(s, s, inp, w, 1 / 60);
      if (s.wall === 2) { climbed = true; expect(traversalAnim(s)).toBe('climb'); }
      if (climbed && s.grounded) { inp.moveY = 0; inp.run = false; } // on top: stop
    }
    inp.moveY = 1; inp.run = true;
    expect(climbed).toBe(true);
    expect(s.grounded).toBe(true);
    expect(s.y).toBeCloseTo(4, 6);
    expect(s.z).toBeLessThan(-10.5);

    const tall = simpleWorld([], [wall]);
    const t = createState(0, 0, -8);
    let maxY = 0;
    for (let i = 0; i < 60 * 4; i++) { inp.jump = i === 20; stepTraversalInto(t, t, inp, tall, 1 / 60); maxY = Math.max(maxY, t.y); }
    expect(t.grounded).toBe(true);
    expect(t.y).toBe(0);
    expect(maxY).toBeLessThan(1.3); // an ordinary jump: no scrambling up a 30 m wall from a standing jump
  });

  it('landing: a hard, fast landing rolls and keeps most of the speed; there is no fall damage of any kind', () => {
    const w = simpleWorld();
    const s = createState(0, 60, 0);
    s.grounded = false; s.launched = true; s.vz = -20;
    const inp = createInput();
    let landedSpeed = 0, rolled = false;
    for (let i = 0; i < 60 * 8; i++) {
      const before = Math.hypot(s.vx, s.vz);
      stepTraversalInto(s, s, inp, w, 1 / 60);
      if (s.grounded && !rolled) { rolled = s.rollT > 0; landedSpeed = Math.hypot(s.vx, s.vz) / before; expect(traversalAnim(s)).toBe('roll'); break; }
    }
    expect(rolled).toBe(true);
    expect(landedSpeed).toBeGreaterThan(0.8);
    expect(s.y).toBe(0);
    // after the roll the player is simply standing: nothing else in the state records harm
    for (let i = 0; i < 120; i++) stepTraversalInto(s, s, inp, w, 1 / 60);
    expect(s.rollT).toBeLessThanOrEqual(0);
    expect(traversalAnim(s)).toBe('idle');
    // moving normally right away
    inp.moveY = 1;
    for (let i = 0; i < 60; i++) stepTraversalInto(s, s, inp, w, 1 / 60);
    expect(Math.hypot(s.vx, s.vz)).toBeCloseTo(5, 1);
  });

  it('standing on roofs: land on a roof, walk off its edge, fall to the ground', () => {
    const roof = { ring: [[-10, -10], [10, -10], [10, 10], [-10, 10]] as [number, number][], bottom: -5, top: 12 };
    const w = simpleWorld([], [roof]);
    const s = createState(0, 20, 0);
    s.grounded = false;
    const inp = createInput();
    for (let i = 0; i < 120; i++) stepTraversalInto(s, s, inp, w, 1 / 60);
    expect(s.grounded).toBe(true);
    expect(s.y).toBe(12);
    inp.moveY = 1;
    for (let i = 0; i < 60 * 6; i++) stepTraversalInto(s, s, inp, w, 1 / 60);
    expect(s.y).toBe(0);
    expect(s.z).toBeLessThan(-10);
    expect(s.grounded).toBe(true);
  });
});
