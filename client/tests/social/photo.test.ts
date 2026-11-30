import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  GRID_KINDS, PHOTO_FILTERS, PHOTO_LIMITS, constrainPhotoCam, emptyPhotoInput, formatLaTime, gridLines, photoCamEuler, photoCamFrom, photoCaption,
  photoFileName, stepPhotoCam, toneToCssFilter, viewDirection, wrapAngle,
} from '../../src/social/photoCamera.ts';

const input = (p: Partial<ReturnType<typeof emptyPhotoInput>>) => ({ ...emptyPhotoInput(), ...p });

describe('photo camera maths', () => {
  it('view direction follows the yaw convention (0 = north / -z, +PI/2 = west) and pitch', () => {
    const d: [number, number, number] = [0, 0, 0];
    viewDirection(0, 0, d);
    expect(d[0]).toBeCloseTo(0, 9); expect(d[1]).toBeCloseTo(0, 9); expect(d[2]).toBeCloseTo(-1, 9);
    viewDirection(Math.PI / 2, 0, d);
    expect(d[0]).toBeCloseTo(-1, 9); expect(d[2]).toBeCloseTo(0, 9);
    viewDirection(0, Math.PI / 2, d);
    expect(d[1]).toBeCloseTo(1, 9);
    viewDirection(1.1, 0.4, d);
    expect(Math.hypot(...d)).toBeCloseTo(1, 9);
  });
  it('matches a three.js camera given the YXZ euler', () => {
    const s = photoCamFrom([1, 2, 3], 0.7, 0.3, 40);
    s.roll = 0.25;
    const cam = new THREE.PerspectiveCamera();
    const e = photoCamEuler(s, [0, 0, 0]);
    cam.rotation.set(e[0], e[1], e[2], 'YXZ');
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const d = viewDirection(s.yaw, s.pitch, [0, 0, 0]);
    expect(fwd.x).toBeCloseTo(d[0], 9); expect(fwd.y).toBeCloseTo(d[1], 9); expect(fwd.z).toBeCloseTo(d[2], 9);
    // positive roll drops the camera's right side
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    expect(right.y).toBeLessThan(0);
    // and round-trips through photoCamFrom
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
});

describe('photo helpers', () => {
  it('composition grids', () => {
    expect(gridLines('off')).toEqual([]);
    expect(gridLines('thirds')).toHaveLength(4);
    expect(gridLines('thirds')[0]).toEqual({ x1: 1 / 3, y1: 0, x2: 1 / 3, y2: 1 });
    expect(gridLines('golden')[1].x1).toBeCloseTo(0.618, 3);
    expect(gridLines('center')).toHaveLength(2);
    expect(gridLines('diagonal')).toHaveLength(2);
    for (const k of GRID_KINDS) for (const l of gridLines(k)) for (const v of [l.x1, l.y1, l.x2, l.y2]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });
  it('filters map to CSS filter strings', () => {
    expect(toneToCssFilter(PHOTO_FILTERS[0].tone)).toBe('none');
    expect(toneToCssFilter({ brightness: 1.1, contrast: 0.9, saturation: 0, warmth: 0.5, vignette: 1 })).toBe('brightness(1.1) contrast(0.9) saturate(0) sepia(0.3)');
    expect(toneToCssFilter({ brightness: 1, contrast: 1, saturation: 1, warmth: -0.5, vignette: 0 })).toBe('hue-rotate(-14deg)');
    expect(new Set(PHOTO_FILTERS.map((f) => f.id)).size).toBe(PHOTO_FILTERS.length);
    for (const f of PHOTO_FILTERS) expect(toneToCssFilter(f.tone)).toMatch(/^(none|[a-z-]+\([-0-9.a-z]+\)( [a-z-]+\([-0-9.a-z]+\))*)$/);
  });
  it('caption uses Los Angeles time regardless of the host time zone', () => {
    const t = Date.UTC(2026, 10, 30, 23, 7, 0);            // 3:07 PM PST
    expect(formatLaTime(t).replace(/ /g, ' ')).toBe('3:07 PM · Nov 30, 2026');
    const summer = Date.UTC(2026, 6, 4, 19, 30, 0);        // 12:30 PM PDT
    expect(formatLaTime(summer).replace(/ /g, ' ')).toBe('12:30 PM · Jul 4, 2026');
    const c = photoCaption('Royce <Hall>', t);
    expect(c.title).toBe('UCLA Campus World');
    expect(c.lines[0]).toBe('Royce Hall');
    expect(c.lines[1].endsWith('PT')).toBe(true);
    expect(photoCaption(null, t).lines).toHaveLength(1);
    expect(photoCaption('   ', t).lines).toHaveLength(1);
  });
  it('file names are safe', () => {
    const t = Date.UTC(2026, 10, 30, 23, 7, 5);
    expect(photoFileName('Royce Hall / Quad!', t)).toBe('ucla-campus-world-royce-hall-quad-20261130-230705.png');
    expect(photoFileName(null, t)).toBe('ucla-campus-world-20261130-230705.png');
    expect(photoFileName('../../etc/passwd', t)).toMatch(/^[a-z0-9.-]+$/);
  });
});
