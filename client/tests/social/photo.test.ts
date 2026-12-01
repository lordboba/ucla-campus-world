import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  GRID_KINDS, PHOTO_FILTERS, PHOTO_LIMITS, constrainPhotoCam, emptyPhotoInput, formatLaTime, gridLines, photoCamEuler, photoCamFrom, photoCaption,
  photoFileName, stepPhotoCam, toneToCssFilter, viewDirection, wrapAngle, type PhotoCamState,
} from '../../src/social/photoCamera.ts';

const input = (p: Partial<ReturnType<typeof emptyPhotoInput>>) => ({ ...emptyPhotoInput(), ...p });
const camFinite = (s: PhotoCamState): boolean => [s.x, s.y, s.z, s.yaw, s.pitch, s.roll, s.fov].every(Number.isFinite);

describe('photo camera maths', () => {
  it('view direction follows the yaw convention (0 = north / -z, +PI/2 = west) and matches a three.js camera given the YXZ euler', () => {
    const d: [number, number, number] = [0, 0, 0];
    for (const [yaw, pitch, exp] of [[0, 0, [0, 0, -1]], [Math.PI / 2, 0, [-1, 0, 0]], [0, Math.PI / 2, [0, 1, 0]]] as const) {
      viewDirection(yaw, pitch, d);
      for (let i = 0; i < 3; i++) expect(d[i]).toBeCloseTo(exp[i], 9);
    }
    const s = photoCamFrom([1, 2, 3], 0.7, 0.3, 40);
    s.roll = 0.25;
    const cam = new THREE.PerspectiveCamera();
    const e = photoCamEuler(s, [0, 0, 0]);
    cam.rotation.set(e[0], e[1], e[2], 'YXZ');
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    viewDirection(s.yaw, s.pitch, d);
    expect(fwd.x).toBeCloseTo(d[0], 9); expect(fwd.y).toBeCloseTo(d[1], 9); expect(fwd.z).toBeCloseTo(d[2], 9);
    expect(new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion).y).toBeLessThan(0);   // positive roll drops the camera's right side
    const back = new THREE.Euler().setFromQuaternion(cam.quaternion, 'YXZ');
    expect(photoCamFrom([0, 0, 0], back.y, back.x).yaw).toBeCloseTo(0.7, 9);
  });
  it('flies forward along the view direction, strafes level, and speeds up with fast', () => {
    const s = photoCamFrom([0, 10, 0], 0, 0);
    stepPhotoCam(s, input({ forward: 1 }), 1);
    expect(s.z).toBeCloseTo(-PHOTO_LIMITS.speed, 9); expect(s.x).toBeCloseTo(0, 9); expect(s.y).toBeCloseTo(10, 9);
    stepPhotoCam(s, input({ right: 1 }), 0.5);
    expect(s.x).toBeCloseTo(PHOTO_LIMITS.speed * 0.5, 9);
    const t = photoCamFrom([0, 10, 0], 0, Math.PI / 4);
    stepPhotoCam(t, input({ forward: 1, fast: true }), 1);
    expect(t.y - 10).toBeCloseTo(PHOTO_LIMITS.fastSpeed * Math.SQRT1_2, 6);
    const u = photoCamFrom([0, 10, 0], 0.3, 1.2);
    u.roll = 1;
    stepPhotoCam(u, input({ right: 1 }), 1);
    expect(u.y).toBeCloseTo(10, 9);                          // strafing ignores pitch and roll
    const v = photoCamFrom([0, 0, 0], 0, 0);
    stepPhotoCam(v, input({ forward: 1, right: 1, up: 1 }), 1);
    expect(Math.hypot(v.x, v.y, v.z)).toBeCloseTo(PHOTO_LIMITS.speed, 6);   // diagonal is not faster
  });
  it('clamps pitch, roll and FOV; yaw wraps; look slows down when zoomed in', () => {
    const s = photoCamFrom([0, 0, 0], 0, 0);
    stepPhotoCam(s, input({ pitchDelta: 10 }), 0.016);
    expect(s.pitch).toBe(PHOTO_LIMITS.maxPitch);
    stepPhotoCam(s, input({ pitchDelta: -100 }), 0.016);
    expect(s.pitch).toBe(-PHOTO_LIMITS.maxPitch);
    for (let i = 0; i < 400; i++) stepPhotoCam(s, input({ roll: 1, zoom: 1 }), 0.016);
    expect(s.roll).toBe(PHOTO_LIMITS.maxRoll); expect(s.fov).toBe(PHOTO_LIMITS.minFov);
    for (let i = 0; i < 800; i++) stepPhotoCam(s, input({ roll: -1, zoom: -1 }), 0.016);
    expect(s.roll).toBe(-PHOTO_LIMITS.maxRoll); expect(s.fov).toBe(PHOTO_LIMITS.maxFov);
    const y = photoCamFrom([0, 0, 0], 3, 0);
    stepPhotoCam(y, input({ yawDelta: 1 }), 0.016);
    expect(y.yaw).toBeGreaterThanOrEqual(-Math.PI); expect(y.yaw).toBeLessThanOrEqual(Math.PI);
    expect(wrapAngle(Math.PI * 3)).toBeCloseTo(Math.PI, 9);
    expect(wrapAngle(-Math.PI * 2.5)).toBeCloseTo(-Math.PI / 2, 9);
    const wide = photoCamFrom([0, 0, 0], 0, 0, 50), tele = photoCamFrom([0, 0, 0], 0, 0, 12.5);
    stepPhotoCam(wide, input({ yawDelta: 0.1 }), 0.016); stepPhotoCam(tele, input({ yawDelta: 0.1 }), 0.016);
    expect(tele.yaw).toBeCloseTo(wide.yaw * 0.25, 9);
    expect(photoCamFrom([0, 0, 0], 0, 9, 500)).toMatchObject({ pitch: PHOTO_LIMITS.maxPitch, fov: PHOTO_LIMITS.maxFov, roll: 0 });
  });
  it('stays on its leash, above the ground and under the ceiling', () => {
    const b = { anchor: [0, 1.5, 0] as [number, number, number], groundAt: () => 0 };
    const s = photoCamFrom([0, 1.5, 0], 0, 0);
    for (let i = 0; i < 600; i++) stepPhotoCam(s, input({ forward: 1, fast: true }), 0.05, b);
    expect(Math.hypot(s.x, s.y - 1.5, s.z)).toBeCloseTo(PHOTO_LIMITS.maxDistance, 6);
    const d = photoCamFrom([0, 1.5, 0], 0, 0);
    for (let i = 0; i < 100; i++) stepPhotoCam(d, input({ up: -1 }), 0.05, b);
    expect(d.y).toBeCloseTo(PHOTO_LIMITS.minClearance, 9);
    const hill = constrainPhotoCam(photoCamFrom([5, 0, 5], 0, 0), { anchor: [0, 0, 0], groundAt: (x) => x * 2 });
    expect(hill.y).toBeCloseTo(10 + PHOTO_LIMITS.minClearance, 9);
    const room = constrainPhotoCam(photoCamFrom([0, 9, 0], 0, 0), { anchor: [0, 1, 0], groundAt: () => 0, ceilingAt: () => 3 });
    expect(room.y).toBeCloseTo(3 - PHOTO_LIMITS.minClearance, 9);
    const short = constrainPhotoCam(photoCamFrom([10, 0, 0], 0, 0), { anchor: [0, 0, 0], maxDistance: 4 });
    expect(short.x).toBeCloseTo(4, 9);
    const nan = constrainPhotoCam(photoCamFrom([1, 1, 1], 0, 0), { anchor: [0, 0, 0], groundAt: () => NaN });
    expect(nan.y).toBe(1);
  });
  it('degenerate dt, NaN inputs and a poisoned position never move or poison the camera', () => {
    const b = { anchor: [0, 1.5, 0] as const, groundAt: () => 0 };
    for (const dt of [0, -1, NaN]) {
      const s = photoCamFrom([1, 2, 3], 0.5, 0.1), before = { ...s };
      stepPhotoCam(s, input({ forward: 1, right: 1, up: 1, roll: 1, zoom: 1, fast: true }), dt, b);
      expect(s).toEqual(before);
    }
    const s = photoCamFrom([1, 2, 3], 0.5, 0.1);
    stepPhotoCam(s, input({ forward: 1, fast: true }), Infinity, b);
    expect(camFinite(s)).toBe(true);
    expect(Math.hypot(s.x - 1, s.y - 2, s.z - 3)).toBeLessThanOrEqual(PHOTO_LIMITS.fastSpeed * PHOTO_LIMITS.maxStep + 1e-9);
    const n = photoCamFrom([1, 2, 3], 0.5, 0.1);
    stepPhotoCam(n, { forward: NaN, right: NaN, up: NaN, yawDelta: NaN, pitchDelta: NaN, roll: NaN, zoom: NaN, fast: false }, 0.016, b);
    expect(camFinite(n)).toBe(true);
    expect([n.x, n.y, n.z]).toEqual([1, 2, 3]);
    n.x = NaN;
    stepPhotoCam(n, emptyPhotoInput(), 0.016, b);
    expect([n.x, n.y, n.z]).toEqual([0, 1.5, 0]);
  });
});

describe('photo helpers', () => {
  it('composition grids stay in the frame; filters map to CSS filter strings', () => {
    expect(gridLines('off')).toEqual([]);
    expect(gridLines('thirds')[0]).toEqual({ x1: 1 / 3, y1: 0, x2: 1 / 3, y2: 1 });
    expect(gridLines('golden')[1].x1).toBeCloseTo(0.618, 3);
    for (const k of GRID_KINDS) for (const l of gridLines(k)) for (const v of [l.x1, l.y1, l.x2, l.y2]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    expect(toneToCssFilter(PHOTO_FILTERS[0].tone)).toBe('none');
    expect(toneToCssFilter({ brightness: 1.1, contrast: 0.9, saturation: 0, warmth: 0.5, vignette: 1 })).toBe('brightness(1.1) contrast(0.9) saturate(0) sepia(0.3)');
    expect(toneToCssFilter({ brightness: 1, contrast: 1, saturation: 1, warmth: -0.5, vignette: 0 })).toBe('hue-rotate(-14deg)');
    for (const f of PHOTO_FILTERS) expect(toneToCssFilter(f.tone)).toMatch(/^(none|[a-z-]+\([-0-9.a-z]+\)( [a-z-]+\([-0-9.a-z]+\))*)$/);
  });
  it('caption uses Los Angeles time regardless of the host time zone; file names are safe', () => {
    const t = Date.UTC(2026, 10, 30, 23, 7, 5);            // 3:07 PM PST
    expect(formatLaTime(t).replace(/\u202f/g, ' ')).toBe('3:07 PM · Nov 30, 2026');
    expect(formatLaTime(Date.UTC(2026, 6, 4, 19, 30, 0)).replace(/\u202f/g, ' ')).toBe('12:30 PM · Jul 4, 2026');   // PDT
    const c = photoCaption('Royce <Hall>', t);
    expect(c.title).toBe('UCLA Campus World');
    expect(c.lines[0]).toBe('Royce Hall');
    expect(c.lines[1].endsWith('PT')).toBe(true);
    expect(photoCaption('   ', t).lines).toHaveLength(1);
    expect(photoFileName('Royce Hall / Quad!', t)).toBe('ucla-campus-world-royce-hall-quad-20261130-230705.png');
    expect(photoFileName(null, t)).toBe('ucla-campus-world-20261130-230705.png');
    expect(photoFileName('../../etc/passwd', t)).toMatch(/^[a-z0-9.-]+$/);
  });
});
