import { describe, expect, it } from 'vitest';
import { attachTo, stepTraversal, stepTraversalInto, traversalDebug } from '../../src/traversal/step.ts';
import { TRAVERSAL as T, createInput, createState } from '../../src/traversal/types.ts';
import type { TraversalState, TraversalWorld } from '../../src/traversal/types.ts';
import { simpleWorld } from './helpers.ts';

const G = T.SWING_GRAVITY;
const energy = (s: TraversalState): number => 0.5 * (s.vx * s.vx + s.vy * s.vy + s.vz * s.vz) + G * s.y;
const speed = (s: TraversalState): number => Math.hypot(s.vx, s.vy, s.vz);

/** A player hanging on a rope of length L at `angle` from vertical under an anchor at (0, ay, 0), at rest. */
function hanging(world: TraversalWorld, L: number, angle: number): TraversalState {
  const a = world.anchors[0];
  const s = createState(a.x + Math.sin(angle) * L, a.y - Math.cos(angle) * L - T.HAND, a.z);
  s.grounded = false; s.launched = true;
  attachTo(s, world, 0);
  s.prevGrapple = true; s.taut = true;
  return s;
}

describe('rope pendulum', () => {
  const world = simpleWorld([[0, 80, 0]]);
  const hold = createInput(); hold.grapple = true;

  it('energy never increases without pumping and the rope length holds at every step (dt 1/30, 1/60, 1/120)', () => {
    for (const hz of [30, 60, 120]) {
      const s = hanging(world, 20, 1.05);
      const e0 = energy(s);
      let maxE = e0, minE = e0;
      let lossAt5 = 0;
      for (let i = 0; i < 25 * hz; i++) {
        if (i === 5 * hz) lossAt5 = e0 - energy(s);
        const before = energy(s);
        stepTraversalInto(s, s, hold, world, 1 / hz);
        const e = energy(s);
        expect(e).toBeLessThanOrEqual(before + 1e-6);
        if (e > maxE) maxE = e; if (e < minE) minE = e;
        expect(s.attached).toBe(true);
        expect(Math.hypot(s.x - s.ax, s.y + T.HAND - s.ay, s.z - s.az)).toBeLessThanOrEqual(s.ropeLen + 1e-6);
      }
      expect(maxE).toBeLessThanOrEqual(e0 + 1e-6);
      // ...and only the small air drag is lost: after 5 s (about one full swing) it still has > 85 % of its swing energy
      const span = G * 20 * (1 - Math.cos(1.05));
      expect(lossAt5 / span).toBeLessThan(0.15);
      expect(lossAt5).toBeGreaterThanOrEqual(0);
      expect(minE).toBeGreaterThan(e0 - span);
      expect(s.ropeLen).toBeCloseTo(20, 6);
    }
  });

  it('small-amplitude period matches 2*pi*sqrt(L/g) and does not depend on dt', () => {
    const period = (L: number, angle: number, hz: number): number => {
      const s = hanging(world, L, angle);
      const crossings: number[] = [];
      let prevX = s.x;
      for (let i = 0; i < hz * 40 && crossings.length < 5; i++) {
        stepTraversalInto(s, s, hold, world, 1 / hz);
        if (prevX > 0 && s.x <= 0) crossings.push(s.time - (1 / hz) * (s.x / (s.x - prevX)));
        prevX = s.x;
      }
      expect(crossings.length).toBe(5);
      return (crossings[4] - crossings[0]) / 4;
    };
    for (const L of [10, 20, 30]) {
      const expected = 2 * Math.PI * Math.sqrt(L / G);
      expect(Math.abs(period(L, 0.12, 60) - expected) / expected).toBeLessThan(0.03);
    }
    const a = period(20, 0.5, 30), b = period(20, 0.5, 120);
    expect(Math.abs(a - b) / b).toBeLessThan(0.02);
  });

  it('release keeps the velocity, tangent to the arc', () => {
    const s = hanging(world, 20, 1.0);
    // swing down and let go on the way down (no boost there)
    while (s.x > 8) stepTraversalInto(s, s, hold, world, 1 / 120);
    const rx = s.x - s.ax, ry = s.y + T.HAND - s.ay, rz = s.z - s.az, rl = Math.hypot(rx, ry, rz);
    const radial = (s.vx * rx + s.vy * ry + s.vz * rz) / rl;
    expect(Math.abs(radial)).toBeLessThan(0.02 * speed(s));
    expect(speed(s)).toBeGreaterThan(10);
    const before = { vx: s.vx, vy: s.vy, vz: s.vz };
    const free = createInput();
    const dt = 1 / 120;
    const r = stepTraversal(s, free, world, dt);
    expect(r.attached).toBe(false);
    expect(r.releaseSeq).toBe(s.releaseSeq + 1);
    expect(r.lastBoost).toBe(1);
    // only gravity (and a whisper of drag) acted during the release step
    expect(r.vx).toBeCloseTo(before.vx, 1);
    expect(r.vz).toBeCloseTo(before.vz, 1);
    expect(r.vy).toBeCloseTo(before.vy - T.GRAVITY * dt, 1);
    // still tangent: direction unchanged within a degree
    const cos = (r.vx * before.vx + r.vy * before.vy + r.vz * before.vz) / (speed(r) * Math.hypot(before.vx, before.vy, before.vz));
    expect(cos).toBeGreaterThan(0.9998);
  });

  it('a well-timed release (rising at a good angle) gives a small boost, a late one does not', () => {
    const s = hanging(world, 20, 1.2);
    let best: TraversalState | null = null;
    for (let i = 0; i < 2000; i++) {
      stepTraversalInto(s, s, hold, world, 1 / 120);
      const el = Math.asin(s.vy / Math.max(1e-6, speed(s)));
      if (s.vy > 0 && Math.abs(el - T.BOOST_ANGLE) < 0.05) { best = { ...s }; break; }
    }
    expect(best).not.toBeNull();
    const r = stepTraversal(best!, createInput(), world, 1 / 120);
    expect(r.lastBoost).toBeGreaterThan(1.08);
    expect(r.lastBoost).toBeLessThanOrEqual(1 + T.BOOST_GAIN + 1e-9);
    expect(speed(r)).toBeGreaterThan(speed(best!) * 1.05);
    expect(speed(r)).toBeLessThan(speed(best!) * 1.25);
  });

  it('pumping adds energy, and the speed cap holds', () => {
    const s = hanging(world, 20, 0.3);
    const e0 = energy(s);
    const pump = createInput(); pump.grapple = true;
    let maxSpeed = 0, maxE = e0;
    for (let i = 0; i < 60 * 30; i++) {
      // push along the direction of motion (camYaw 0 looks north = -z; +moveX is east = +x)
      pump.moveX = s.vx >= 0 ? 1 : -1;
      stepTraversalInto(s, s, pump, world, 1 / 60);
      maxSpeed = Math.max(maxSpeed, speed(s)); maxE = Math.max(maxE, energy(s));
    }
    expect(maxE).toBeGreaterThan(e0 + 100);
    expect(maxSpeed).toBeLessThanOrEqual(T.MAX_SPEED + 1e-6);
  });

  it('manual reel shortens and lengthens the rope within limits', () => {
    const s = hanging(world, 20, 0.2);
    const inp = createInput(); inp.grapple = true; inp.reel = -1;
    for (let i = 0; i < 60; i++) stepTraversalInto(s, s, inp, world, 1 / 60);
    expect(s.ropeLen).toBeLessThan(20 - 0.8 * T.MANUAL_REEL_SPEED);
    for (let i = 0; i < 600; i++) stepTraversalInto(s, s, inp, world, 1 / 60);
    expect(s.ropeLen).toBeGreaterThanOrEqual(T.MIN_LEN - 1e-9);
    inp.reel = 1;
    const before = s.ropeLen;
    for (let i = 0; i < 120; i++) stepTraversalInto(s, s, inp, world, 1 / 60);
    expect(s.ropeLen).toBeGreaterThan(before + 3);
    expect(s.ropeLen).toBeLessThanOrEqual(T.RANGE + 4 + 1e-9);
  });
});

describe('grapple behaviour', () => {
  it('press attaches to the best anchor ahead and above, hold stays, release launches', () => {
    // anchors: ahead (north), behind, and one too far
    const world = simpleWorld([[0, 22, -20], [0, 22, 25], [0, 30, -80]]);
    const s = createState(0, 0, 0);
    const inp = createInput(); inp.moveY = 1; inp.run = true;
    for (let i = 0; i < 30; i++) stepTraversalInto(s, s, inp, world, 1 / 60);
    expect(s.attached).toBe(false);
    inp.grapple = true;
    stepTraversalInto(s, s, inp, world, 1 / 60);
    expect(s.attached).toBe(true);
    expect(s.anchorId).toBe(0);
    expect(s.grounded).toBe(false);
    let minClear = Infinity;
    for (let i = 0; i < 90; i++) { stepTraversalInto(s, s, inp, world, 1 / 60); minClear = Math.min(minClear, s.y); if (!s.attached) break; }
    expect(s.attached).toBe(true);
    inp.grapple = false;
    const v = speed(s);
    stepTraversalInto(s, s, inp, world, 1 / 60);
    expect(s.attached).toBe(false);
    expect(s.grounded).toBe(false);
    expect(speed(s)).toBeGreaterThan(v * 0.95);
  });

  const slab = { ring: [[-30, -12], [30, -12], [30, -8], [-30, -8]] as [number, number][], bottom: -10, top: 60 };
  it.each([
    ['nothing is in range', simpleWorld([[0, 30, -200]])],
    ['the only line is blocked by a solid', simpleWorld([[0, 30, -20]], [slab])],
    ['the only anchor is beyond the range (though inside the square the index is asked for)', simpleWorld([[-0.8 * T.RANGE, 30, -0.8 * T.RANGE]])],
  ])('when %s the button does nothing and walking continues', (_label, world) => {
    const s = createState(0, 0, 0);
    const inp = createInput(); inp.moveY = 1; inp.grapple = true;
    for (let i = 0; i < 60; i++) stepTraversalInto(s, s, inp, world, 1 / 60);
    expect(s.attached).toBe(false);
    expect(s.attachSeq).toBe(0);
    expect(s.grounded).toBe(true);
    expect(s.z).toBeLessThan(-4);
  });

  it('chains swings: re-attach in mid-air without touching the ground', () => {
    const anchors: Array<[number, number, number]> = [];
    for (let i = 0; i < 8; i++) anchors.push([0, 30, -25 - i * 32]);
    const world = simpleWorld(anchors);
    const s = createState(0, 0, 0);
    const inp = createInput(); inp.moveY = 1; inp.run = true;
    let landings = 0, wasGrounded = true, minAirY = Infinity;
    const used = new Set<number>();
    for (let i = 0; i < 60 * 30 && s.z > -230; i++) {
      // simple rhythm: fire when free, let go when rising in front of the anchor
      if (!s.attached) inp.grapple = !inp.grapple && (s.grounded || s.vy < 2);
      else if (s.vy > 0 && s.z < s.az - 4 && s.vy / speed(s) > 0.45) inp.grapple = false;
      stepTraversalInto(s, s, inp, world, 1 / 60);
      if (s.attached) used.add(s.anchorId);
      if (s.grounded && !wasGrounded) landings++;
      if (!s.grounded && s.time > 3) minAirY = Math.min(minAirY, s.y);
      wasGrounded = s.grounded;
    }
    expect(s.z).toBeLessThanOrEqual(-230);
    expect(used.size).toBeGreaterThanOrEqual(4);
    expect(landings).toBe(0);
    expect(minAirY).toBeGreaterThan(0.5);
    expect(s.time).toBeLessThan(20); // ~230 m in well under 20 s: much faster than running (22 s)
  });

  it('shortens the rope automatically so a low swing clears the ground', () => {
    // anchor only 14 m up, grabbed from 30 m away while falling from a height: a 30 m rope would hit the ground
    const world = simpleWorld([[0, 14, -30]]);
    const s = createState(0, 20, 0);
    s.grounded = false; s.launched = true; s.vz = -12;
    const inp = createInput(); inp.grapple = true;
    let attached = false, minY = Infinity, touched = false;
    for (let i = 0; i < 60 * 6; i++) {
      stepTraversalInto(s, s, inp, world, 1 / 60);
      if (s.attached) { attached = true; minY = Math.min(minY, s.y); }
      if (s.grounded) touched = true;
      if (attached && s.z < -45) break;
    }
    expect(attached).toBe(true);
    expect(touched).toBe(false);
    expect(minY).toBeGreaterThan(0.4);
    expect(s.ropeLen).toBeLessThan(14);
  });

  it('auto-detaches when the line cuts through a solid for too long', () => {
    // a tall slab between the player and the anchor: start attached
    const world = simpleWorld([[0, 30, -20]], [slab]);
    const s = createState(0, 0, 0);
    s.grounded = false; s.y = 5; s.launched = true;
    attachTo(s, world, 0); s.prevGrapple = true;
    const inp = createInput(); inp.grapple = true;
    let t = 0;
    while (s.attached && t < 3) { stepTraversalInto(s, s, inp, world, 1 / 60); t += 1 / 60; }
    expect(s.attached).toBe(false);
    expect(t).toBeGreaterThan(T.BLOCK_TIME - 0.05);
    expect(t).toBeLessThan(T.BLOCK_TIME + 0.2);
  });

  it('detaches when the line is stretched past its maximum length on the ground', () => {
    const world = simpleWorld([[0, 20, -10]]);
    const s = createState(0, 0, 0);
    attachTo(s, world, 0); s.prevGrapple = true;
    s.grounded = true; s.vy = 0; s.y = 0; // standing with a slack line
    const inp = createInput(); inp.grapple = true; inp.moveY = -1; inp.run = true; // run away south
    let maxLen = 0;
    for (let i = 0; i < 60 * 12 && s.attached; i++) { stepTraversalInto(s, s, inp, world, 1 / 60); if (s.attached) maxLen = Math.max(maxLen, s.ropeLen); }
    expect(s.attached).toBe(false);
    expect(maxLen).toBeLessThanOrEqual(T.MAX_LEN + 0.5);
    expect(s.grounded).toBe(true);
  });

  it('a precise aim ray overrides the default preference', () => {
    const world = simpleWorld([[0, 25, -20], [18, 16, -6]]);
    const s = createState(0, 0, 0);
    const inp = createInput(); inp.grapple = true;
    const a = stepTraversal(s, inp, world, 1 / 60);
    expect(a.anchorId).toBe(0);
    const d = Math.hypot(18, 16 - T.HAND, -6);
    inp.aimX = 18 / d; inp.aimY = (16 - T.HAND) / d; inp.aimZ = -6 / d;
    const b = stepTraversal(s, inp, world, 1 / 60);
    expect(b.anchorId).toBe(1);
  });
});

describe('regressions from the adversarial review', () => {
  it('just inside a wall it is pushed out sideways; deep inside it is put on the roof; a line is dropped', () => {
    const box = { ring: [[-10, -10], [10, -10], [10, 10], [-10, 10]] as [number, number][], bottom: -5, top: 12 };
    const w = simpleWorld([[0, 30, -30]], [box]);
    const shallow = stepTraversal(createState(9.2, 0, 0), createInput(), w, 1 / 60);
    expect(shallow.x).toBeGreaterThan(10 + T.RADIUS - 0.01);
    expect(shallow.y).toBeLessThan(1);
    const deepStart = createState(0, 0, 0);
    deepStart.attached = true; deepStart.anchorId = 0; deepStart.ax = 0; deepStart.ay = 30; deepStart.az = -30; deepStart.ropeLen = 40;
    const deep = stepTraversal(deepStart, createInput(), w, 1 / 60);
    expect(deep.y).toBe(12);
    expect(deep.grounded).toBe(true);
    expect(deep.attached).toBe(false);
    expect(deep.releaseSeq).toBe(1);
    // an ordinary step never needs it
    const before = traversalDebug.unsticks;
    const s = createState(30, 0, 0);
    const inp = createInput(); inp.moveX = -1; inp.camYaw = 0; inp.run = true;
    for (let i = 0; i < 300; i++) { inp.jump = i % 20 < 2; stepTraversalInto(s, s, inp, w, 1 / 60); }
    expect(traversalDebug.unsticks).toBe(before);
    expect(s.x).toBeGreaterThan(10); // stopped by the wall
  });

  it('a press that arrives on a dt = 0 call is not swallowed', () => {
    const w = simpleWorld([[0, 25, -20]]);
    const s = createState();
    const inp = createInput(); inp.grapple = true;
    stepTraversalInto(s, s, inp, w, 0);
    expect(s.attached).toBe(false);
    stepTraversalInto(s, s, inp, w, 1 / 60);
    expect(s.attached).toBe(true);
    const j = createState();
    const ji = createInput(); ji.jump = true;
    stepTraversalInto(j, j, ji, simpleWorld(), NaN);
    stepTraversalInto(j, j, ji, simpleWorld(), 1 / 60);
    expect(j.grounded).toBe(false);
    expect(j.vy).toBeGreaterThan(5);
  });

  it('tapping the swing button cannot farm the release boost: it needs time on the line', () => {
    const w = simpleWorld([[0, 40, -15]]);
    // rising at the ideal launch angle, fast enough for a boost
    const mk = (): TraversalState => {
      const s = createState(0, 10, 0);
      s.grounded = false; s.launched = true;
      s.vz = -14 * Math.cos(T.BOOST_ANGLE); s.vy = 14 * Math.sin(T.BOOST_ANGLE);
      return s;
    };
    const press = createInput(); press.grapple = true;
    const free = createInput();
    // tap: attach, let go on the next tick
    const tap = mk(), v0 = speed(tap);
    stepTraversalInto(tap, tap, press, w, 1 / 60);
    expect(tap.attached).toBe(true);
    stepTraversalInto(tap, tap, free, w, 1 / 60);
    expect(tap.attached).toBe(false);
    expect(tap.lastBoost).toBe(1);
    expect(speed(tap)).toBeLessThanOrEqual(v0 + 1e-6);
    // repeated tapping while rising never gains speed either
    const spam = mk();
    let maxSp = speed(spam);
    for (let i = 0; i < 60 && spam.vy > 0; i++) {
      stepTraversalInto(spam, spam, i % 2 === 0 ? press : free, w, 1 / 120);
      maxSp = Math.max(maxSp, speed(spam));
    }
    expect(spam.attachSeq).toBeGreaterThan(1);
    expect(maxSp).toBeLessThanOrEqual(v0 + 1e-6);
    // the same release after a real hold is boosted
    const held = mk();
    attachTo(held, w, 0); held.prevGrapple = true; held.attachAge = T.BOOST_MIN_HOLD + T.BOOST_FULL_HOLD;
    stepTraversalInto(held, held, free, w, 1 / 120);
    expect(held.lastBoost).toBeGreaterThan(1.08);
  });
});
