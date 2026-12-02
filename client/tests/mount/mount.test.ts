// Mini Bruin Bear mount: pure logic (physics curves, gait, state machine, auto-dismount rules, rider pose).
import { describe, expect, it } from 'vitest';
import { accelAt, createMountState, placeMount, stepMount, stickHeading, topSpeed, turnRate, type MountEvent, type MountInput, type MountWorld } from '../../src/mount/physics.ts';
import { advanceGait, cadence, createGait, gaitWeights, legTiming, strideLength } from '../../src/mount/gait.ts';
import { blockReason, MountMachine, type MountEnv } from '../../src/mount/machine.ts';
import { BEAR, BEAR_MAX_SPEED, DISMOUNT_TIME, MOUNT_TIME } from '../../src/mount/tuning.ts';
import { releaseRiderPose, riderPose } from '../../src/mount/riderPose.ts';
import { applyPose, createTestAvatarGroup, findRig } from '../../src/social/rig.ts';
import { createPose, poseIsFinite } from '../../src/social/pose.ts';
import { MOUNT_MAX_SPEED } from '../../../shared/mount.ts';

const FOOT_SPRINT = 10.5; // player/controller.ts RUN_SPEED

/** Flat ground, optional wall (x >= wallX is solid), optional stair (ground rises 0.3 m every 0.6 m for z < stairZ). */
function world(opts: { wallX?: number; stairZ?: number; cliffZ?: number } = {}): MountWorld {
  return {
    probe: (x, z) => {
      if (opts.stairZ !== undefined && z < opts.stairZ) return Math.min(6, Math.floor((opts.stairZ - z) / 0.6) * 0.3);
      if (opts.cliffZ !== undefined && z < opts.cliffZ) return -4;
      return 0;
    },
    resolve: (p, r) => {
      if (opts.wallX !== undefined && p.x + r > opts.wallX) { p.x = opts.wallX - r; return true; }
      return false;
    },
  };
}
const input = (o: Partial<MountInput> = {}): MountInput => ({ moveX: 0, moveY: 0, run: false, jump: false, dash: false, camYaw: 0, ...o });
function run(s: ReturnType<typeof createMountState>, seconds: number, inp: MountInput, w = world(), ev: MountEvent[] = [], dt = 1 / 60): MountEvent[] {
  for (let t = 0; t < seconds; t += dt) { stepMount(s, inp, dt, w, (e) => ev.push(e)); inp.jump = false; inp.dash = false; }
  return ev;
}

describe('mount physics: speed and turn curves', () => {
  it('top speeds: lope and gallop are both clearly faster than an on-foot sprint; dash faster still', () => {
    expect(topSpeed(1, false)).toBeGreaterThan(FOOT_SPRINT * 1.2);
    expect(topSpeed(1, true)).toBeGreaterThan(FOOT_SPRINT * 1.6);
    expect(BEAR.DASH).toBeGreaterThan(topSpeed(1, true));
    expect(topSpeed(0.5, false)).toBeCloseTo(BEAR.LOPE / 2);
    expect(BEAR_MAX_SPEED).toBeLessThan(MOUNT_MAX_SPEED); // the server's mounted cap is above everything legitimate
  });
  it('acceleration tapers with speed (weight); turn rate falls with speed (pivot slow, carve fast)', () => {
    expect(accelAt(0, 18)).toBeGreaterThan(accelAt(9, 18));
    expect(accelAt(9, 18)).toBeGreaterThan(accelAt(18, 18));
    expect(turnRate(0)).toBeGreaterThan(turnRate(10));
    expect(turnRate(10)).toBeGreaterThan(turnRate(25));
    expect(turnRate(18)).toBeGreaterThan(1.2); // still steerable at a gallop
  });
  it('reaches gallop speed in ~2 s from standstill, holds it, never needs stamina', () => {
    const s = createMountState();
    run(s, 1, input({ moveY: 1, run: true }));
    expect(s.speed).toBeGreaterThan(10);
    expect(s.speed).toBeLessThan(BEAR.GALLOP);
    run(s, 2, input({ moveY: 1, run: true }));
    expect(s.speed).toBeCloseTo(BEAR.GALLOP, 1);
    run(s, 60, input({ moveY: 1, run: true }));
    expect(s.speed).toBeCloseTo(BEAR.GALLOP, 1); // a minute later: unlimited
    expect(s.z).toBeLessThan(-1000); // heading 0 = north (-z)
  });
  it('stick is camera relative', () => {
    expect(stickHeading(0, 1, 0).yaw).toBeCloseTo(0);
    expect(stickHeading(0, 1, Math.PI / 2).yaw).toBeCloseTo(Math.PI / 2);
    expect(Math.abs(stickHeading(0, -1, 0).yaw)).toBeCloseTo(Math.PI);
  });
  it('coasts when the stick is released, brakes hard + skids when pulled back', () => {
    const a = createMountState(); placeMount(a, 0, 0, 0, 0, BEAR.GALLOP);
    run(a, 0.5, input());
    expect(a.speed).toBeGreaterThan(BEAR.GALLOP - BEAR.COAST * 0.5 - 0.5);
    const b = createMountState(); placeMount(b, 0, 0, 0, 0, BEAR.GALLOP);
    const ev = run(b, 0.5, input({ moveY: -1 }));
    expect(ev.some((e) => e.type === 'skid')).toBe(true);
    expect(b.speed).toBeLessThan(a.speed - 5);
  });
  it('leans into turns (right turn: right side down) and the lean is bounded', () => {
    const s = createMountState(); placeMount(s, 0, 0, 0, 0, BEAR.GALLOP);
    run(s, 0.4, input({ moveX: 1, moveY: 1, run: true }));
    expect(s.yaw).toBeLessThan(0); // turning right (towards +x) = negative yaw
    expect(s.lean).toBeGreaterThan(0.05);
    expect(s.lean).toBeLessThanOrEqual(BEAR.LEAN_MAX + 1e-9);
  });
  it('dash: burst to DASH speed with a cooldown; events fire once', () => {
    const s = createMountState(); placeMount(s, 0, 0, 0, 0, BEAR.LOPE);
    const ev = run(s, 0.3, input({ moveY: 1, dash: true }));
    expect(ev.filter((e) => e.type === 'dash').length).toBe(1);
    expect(s.speed).toBeCloseTo(BEAR.DASH, 0);
    const again = run(s, 0.2, input({ moveY: 1, dash: true }));
    expect(again.some((e) => e.type === 'dash')).toBe(false); // cooling down
    run(s, BEAR.DASH_COOLDOWN, input({ moveY: 1 }));
    expect(s.speed).toBeLessThan(BEAR.LOPE + 0.5); // settled back to the lope
    expect(run(s, 0.1, input({ moveY: 1, dash: true })).some((e) => e.type === 'dash')).toBe(true);
  });
  it('jump / pounce: arcs, lands, forward boost, air control is reduced but present', () => {
    const s = createMountState(); placeMount(s, 0, 0, 0, 0, BEAR.LOPE);
    const ev: MountEvent[] = [];
    run(s, 0.05, input({ moveY: 1, jump: true }), world(), ev);
    expect(s.grounded).toBe(false);
    let peak = 0;
    for (let i = 0; i < 120 && !s.grounded; i++) { run(s, 1 / 60, input({ moveY: 1, moveX: 1 }), world(), ev); peak = Math.max(peak, s.y); }
    expect(peak).toBeGreaterThan(1.2);
    expect(s.grounded).toBe(true);
    expect(ev.map((e) => e.type)).toContain('land');
    expect(s.yaw).toBeLessThan(-0.2); // steered in the air
  });
  it('a second jump in the air does nothing; coyote time allows a jump just after an edge', () => {
    const s = createMountState(); placeMount(s, 0, 0, 0, 0, 0);
    run(s, 0.05, input({ jump: true }));
    const vy = s.vy;
    run(s, 1 / 60, input({ jump: true }));
    expect(s.vy).toBeLessThan(vy);
    // run off a 4 m drop and jump right after
    const c = createMountState(); placeMount(c, 0, 0, 0.5, 0, BEAR.LOPE);
    const w = world({ cliffZ: 0 });
    for (let i = 0; i < 30 && c.grounded; i++) run(c, 1 / 60, input({ moveY: 1 }), w);
    expect(c.grounded).toBe(false);
    run(c, 1 / 60, input({ moveY: 1, jump: true }), w);
    expect(c.vy).toBeGreaterThan(5);
  });
  it('collides like the walker: stops at a wall (speed = what actually happened), bump event at speed', () => {
    const s = createMountState(); placeMount(s, 0, 0, 0, -Math.PI / 2, BEAR.GALLOP); // heading east (+x)
    const ev = run(s, 1, input({ moveX: 1, run: true }), world({ wallX: 5 }));
    expect(s.x).toBeLessThanOrEqual(5 - BEAR.RADIUS + 1e-6);
    expect(s.speed).toBeLessThan(1);
    expect(ev.some((e) => e.type === 'bump')).toBe(true);
  });
  it('bounds up stairs (0.3 m risers) and follows the ground; nose pitches up on the way', () => {
    const s = createMountState(); placeMount(s, 0, 0, 2, 0, BEAR.LOPE);
    let maxSlope = 0;
    for (let i = 0; i < 90; i++) { run(s, 1 / 60, input({ moveY: 1 }), world({ stairZ: 0 })); maxSlope = Math.max(maxSlope, s.slope); }
    expect(s.y).toBeGreaterThan(3);
    expect(s.z).toBeLessThan(-6);
    expect(maxSlope).toBeGreaterThan(0.2);
  });
  it('low frame rate keeps the same jump arc (sliced integration)', () => {
    const a = createMountState(), b = createMountState();
    run(a, 0.4, input({ jump: true }), world(), [], 1 / 60);
    run(b, 0.4, input({ jump: true }), world(), [], 0.2);
    expect(Math.abs(a.y - b.y)).toBeLessThan(0.15);
  });
});

describe('mount gait', () => {
  it('cadence is locked to ground speed: one cycle per stride length (no paw skating)', () => {
    for (const v of [1, 5, 13, 18, 26]) expect(cadence(v) * strideLength(v)).toBeCloseTo(v);
    const g = createGait();
    for (let i = 0; i < 60; i++) advanceGait(g, 13, 1 / 60, true);
    expect(g.dist).toBeCloseTo(13, 5);
    // phase advanced by distance / stride
    expect(g.phase).toBeCloseTo((13 / strideLength(13)) % 1, 5);
    expect(cadence(18)).toBeGreaterThan(cadence(5)); // faster legs at speed …
    expect(strideLength(18)).toBeGreaterThan(strideLength(5)); // … and longer strides
  });
  it('walk -> trot -> gallop by speed, weights sum to 1', () => {
    for (const v of [0, 1, 3, 6, 9, 15, 30]) { const w = gaitWeights(v); expect(w.walk + w.trot + w.gallop).toBeCloseTo(1); }
    expect(gaitWeights(1).walk).toBeCloseTo(1);
    expect(gaitWeights(5).trot).toBeCloseTo(1);
    expect(gaitWeights(BEAR.LOPE).gallop).toBeCloseTo(1);
    // trot: diagonal pairs in phase
    const t = gaitWeights(5);
    expect(legTiming(0, t).offset).toBeCloseTo(legTiming(3, t).offset);
    // gallop: the hind pair lands together-ish, then the fore pair half a cycle later
    const g = gaitWeights(15);
    expect(Math.abs(legTiming(2, g).offset - legTiming(0, g).offset)).toBeGreaterThan(0.4);
  });
  it('reports each footfall once per cycle per leg; none in the air or standing', () => {
    const g = createGait(), falls = [0, 0, 0, 0];
    const v = 13, cycles = 10, dt = 1 / 120;
    for (let t = 0; t < (cycles * strideLength(v)) / v; t += dt) advanceGait(g, v, dt, true, (i) => falls[i]++);
    for (const f of falls) expect(Math.abs(f - cycles)).toBeLessThanOrEqual(1);
    const air = [0];
    for (let i = 0; i < 60; i++) advanceGait(g, v, 1 / 60, false, () => air[0]++);
    for (let i = 0; i < 60; i++) advanceGait(g, 0, 1 / 60, true, () => air[0]++);
    expect(air[0]).toBe(0);
  });
});

describe('mount state machine + auto-dismount rules', () => {
  const env = (o: Partial<MountEnv> = {}): MountEnv => ({ outdoors: true, grounded: true, bus: false, posed: false, minigame: false, grapple: false, ...o });
  const tick = (m: MountMachine, seconds: number, e: MountEnv) => { const out = []; for (let t = 0; t < seconds; t += 1 / 60) out.push(...m.update(1 / 60, e)); return out; };
  it('summon -> mounting -> riding in under 0.6 s; one key dismounts in under 0.6 s', () => {
    const m = new MountMachine();
    expect(m.toggle(env()).map((e) => e.type)).toEqual(['mount-start']);
    expect(MOUNT_TIME).toBeLessThan(0.6); expect(DISMOUNT_TIME).toBeLessThan(0.6);
    tick(m, 0.6, env());
    expect(m.phase).toBe('riding');
    expect(m.toggle(env()).map((e) => e.type)).toEqual(['dismount-start']);
    const ev = tick(m, 0.6, env());
    expect(m.phase).toBe('off');
    expect(ev.some((e) => e.type === 'dismounted' && !e.instant)).toBe(true);
  });
  it('refuses indoors / on the bus / in an on-foot activity / seated, with a reason', () => {
    for (const [o, r] of [[{ outdoors: false }, 'indoors'], [{ bus: true }, 'bus'], [{ minigame: true }, 'minigame'], [{ posed: true }, 'posed']] as const) {
      const m = new MountMachine();
      const ev = m.toggle(env(o));
      expect(m.phase).toBe('off');
      expect(ev).toEqual([{ type: 'refused', reason: r }]);
    }
  });
  it('auto-dismounts instantly (never traps): door, bus, activity, seat, swing line', () => {
    for (const [o, r] of [[{ outdoors: false }, 'indoors'], [{ bus: true }, 'bus'], [{ minigame: true }, 'minigame'], [{ posed: true }, 'posed'], [{ grapple: true }, 'grapple']] as const) {
      const m = new MountMachine();
      m.toggle(env()); tick(m, 0.6, env());
      const ev = m.update(1 / 60, env(o));
      expect(m.phase).toBe('off');
      expect(ev).toEqual([{ type: 'dismounted', reason: r, instant: true }]);
      expect(blockReason(env(o))).toBe(r);
    }
    // also mid-mount and mid-dismount
    const m = new MountMachine(); m.toggle(env()); m.update(0.1, env({ outdoors: false }));
    expect(m.phase).toBe('off');
  });
  it('summon in the air / on the line queues; mounts on landing; expires; a second press cancels', () => {
    const m = new MountMachine();
    expect(m.toggle(env({ grounded: false })).map((e) => e.type)).toEqual(['queued']);
    tick(m, 1, env({ grounded: false, grapple: true }));
    expect(m.phase).toBe('queued');
    expect(m.update(1 / 60, env()).map((e) => e.type)).toEqual(['mount-start']);
    const q = new MountMachine(); q.toggle(env({ grounded: false }));
    tick(q, MountMachine.QUEUE_MAX + 0.1, env({ grounded: false }));
    expect(q.phase).toBe('off');
    const c = new MountMachine(); c.toggle(env({ grounded: false }));
    expect(c.toggle(env({ grounded: false })).map((e) => e.type)).toEqual(['unqueued']);
    // queued, then the player walks indoors: dropped
    const d = new MountMachine(); d.toggle(env({ grounded: false })); d.update(1 / 60, env({ outdoors: false }));
    expect(d.phase).toBe('off');
  });
  it('blend: 0 -> 1 while mounting, 1 riding, back to 0 dismounting', () => {
    const m = new MountMachine();
    m.toggle(env()); m.update(MOUNT_TIME / 2, env());
    expect(m.blend).toBeGreaterThan(0.3); expect(m.blend).toBeLessThan(0.7);
    m.update(MOUNT_TIME, env()); expect(m.blend).toBe(1);
    m.dismiss('key'); m.update(DISMOUNT_TIME / 2, env());
    expect(m.blend).toBeGreaterThan(0.3); expect(m.blend).toBeLessThan(0.7);
  });
});

describe('rider pose', () => {
  it('astride: legs spread round the barrel and bent, leaning forward more at speed; finite', () => {
    const slow = riderPose(createPose(), { speed: 0, air: false, dash: false, skid: false, lean: 0, bob: 0, time: 0 });
    const fast = riderPose(createPose(), { speed: 1, air: false, dash: false, skid: false, lean: 0.2, bob: 1, time: 3 });
    expect(slow.legLZ).toBeLessThan(-0.3); expect(slow.legRZ).toBeGreaterThan(0.3);
    expect(slow.kneeL).toBeLessThan(-0.6);
    expect(fast.bodyRX).toBeLessThan(slow.bodyRX);
    expect(poseIsFinite(slow) && poseIsFinite(fast)).toBe(true);
  });
  it('an instant dismount (swing line, door, bus) hands the avatar back: no straddle left on the rig', () => {
    const rig = findRig(createTestAvatarGroup())!;
    const pose = riderPose(createPose(), { speed: 0.5, air: false, dash: false, skid: false, lean: 0.3, bob: 0.5, time: 2 });
    const m = new MountMachine();
    m.toggle({ outdoors: true, grounded: true, bus: false, posed: false, minigame: false, grapple: false });
    m.update(MOUNT_TIME + 0.01, { outdoors: true, grounded: true, bus: false, posed: false, minigame: false, grapple: false });
    applyPose(rig, pose, m.blend);
    expect(Math.abs(rig.legL.root.rotation.z)).toBeGreaterThan(0.3);
    // the swing button held while riding: the machine drops the ride at once
    const ev = m.update(1 / 60, { outdoors: true, grounded: true, bus: false, posed: false, minigame: false, grapple: true });
    expect(m.phase).toBe('off');
    expect(ev).toContainEqual({ type: 'dismounted', reason: 'grapple', instant: true });
    const armX = rig.armL.root.rotation.x;
    releaseRiderPose(rig);
    for (const v of [rig.legL.root.rotation.z, rig.legR.root.rotation.z, rig.body.rotation.z, rig.body.rotation.y, rig.body.position.z, rig.head.rotation.y, rig.head.rotation.z, rig.armL.root.rotation.y, rig.armR.root.rotation.y]) expect(v).toBe(0);
    expect(rig.armL.root.rotation.x).toBe(armX);   // the animation-driven channels are left to the base animation
  });
});
