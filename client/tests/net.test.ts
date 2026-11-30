import { describe, expect, it } from 'vitest';
import { INTERP_DELAY_MS, SnapshotBuffer, backoffDelay, type Sample } from '../src/net/interp.ts';
import { clampToCircle, fitTransform, mapToWorld, worldToMap, zoomAt } from '../src/ui/mapProjection.ts';

const out: Sample = { x: 0, y: 0, z: 0, yaw: 0, speed: 0 };

describe('SnapshotBuffer', () => {
  it('returns false when empty and the only snapshot when single', () => {
    const b = new SnapshotBuffer();
    expect(b.sample(0, out)).toBe(false);
    b.push(1000, 1, 0, 2, 0.5);
    expect(b.sample(5000, out)).toBe(true);
    expect([out.x, out.z, out.yaw, out.speed]).toEqual([1, 2, 0.5, 0]);
  });
  it('interpolates linearly between bracketing snapshots', () => {
    const b = new SnapshotBuffer();
    b.push(1000, 0, 0, 0, 0); b.push(1100, 1, 0, 2, 1); b.push(1200, 2, 0, 4, 2);
    b.sample(1050, out);
    expect(out.x).toBeCloseTo(0.5); expect(out.z).toBeCloseTo(1); expect(out.yaw).toBeCloseTo(0.5);
    expect(out.speed).toBeCloseTo(Math.hypot(1, 2) / 0.1, 3);
    b.sample(1175, out);
    expect(out.x).toBeCloseTo(1.75); expect(out.z).toBeCloseTo(3.5);
    b.sample(500, out);
    expect(out.x).toBe(0);
  });
  it('takes the short way round for yaw', () => {
    const b = new SnapshotBuffer();
    b.push(0, 0, 0, 0, 3.1); b.push(100, 0, 0, 0, -3.1);
    b.sample(50, out);
    expect(Math.abs(Math.abs(out.yaw) - Math.PI)).toBeLessThan(0.05);
  });
  it('extrapolates briefly then holds', () => {
    const b = new SnapshotBuffer();
    b.push(0, 0, 0, 0, 0); b.push(100, 1, 0, 0, 0);
    b.sample(150, out);
    expect(out.x).toBeGreaterThan(1); expect(out.x).toBeLessThan(1.6);
    b.sample(5000, out); const far = out.x;
    b.sample(9000, out);
    expect(out.x).toBe(far); expect(out.x).toBeLessThan(2.5); expect(out.speed).toBe(0);
  });
  it('does not glide across teleports and bounds its memory', () => {
    const b = new SnapshotBuffer();
    b.push(0, 0, 0, 0, 0); b.push(100, 500, 0, 0, 0);
    expect(b.length).toBe(1);
    b.sample(50, out); expect(out.x).toBe(500);
    for (let i = 0; i < 200; i++) b.push(200 + i * 100, 500 + i * 0.1, 0, 0, 0);
    expect(b.length).toBeLessThanOrEqual(24);
  });
  it('keeps timestamps monotonic', () => {
    const b = new SnapshotBuffer();
    b.push(100, 0, 0, 0, 0); b.push(100, 1, 0, 0, 0); b.push(90, 2, 0, 0, 0);
    expect(b.latest!.t).toBeGreaterThan(100);
    b.sample(101, out); expect(Number.isFinite(out.x)).toBe(true);
  });
  it('uses a delay longer than one 10 Hz snapshot interval', () => { expect(INTERP_DELAY_MS).toBeGreaterThan(100); });
});

describe('backoffDelay', () => {
  it('grows exponentially with jitter and caps', () => {
    expect(backoffDelay(0, () => 0.5)).toBe(800);
    expect(backoffDelay(1, () => 0.5)).toBe(1600);
    expect(backoffDelay(3, () => 0)).toBe(Math.round(6400 * 0.7));
    expect(backoffDelay(30, () => 1)).toBe(Math.round(15000 * 1.3));
  });
});

describe('map projection', () => {
  const bounds = { minX: -1000, maxX: 600, minZ: -900, maxZ: 1200 };
  it('fits bounds centred inside the viewport', () => {
    const t = fitTransform(bounds, 800, 600, 20);
    const [x0, y0] = worldToMap(t, bounds.minX, bounds.minZ), [x1, y1] = worldToMap(t, bounds.maxX, bounds.maxZ);
    expect(y0).toBeCloseTo(20); expect(y1).toBeCloseTo(580);
    expect(x0).toBeGreaterThan(20); expect((x0 + x1) / 2).toBeCloseTo(400);
    expect(y0).toBeLessThan(y1); // north (smaller z) is up
  });
  it('round-trips and zooms about a fixed point', () => {
    const t = fitTransform(bounds, 800, 600);
    const [wx, wz] = mapToWorld(t, 123, 456);
    const [sx, sy] = worldToMap(t, wx, wz);
    expect(sx).toBeCloseTo(123); expect(sy).toBeCloseTo(456);
    const z = zoomAt(t, 123, 456, 2);
    expect(z.scale).toBeCloseTo(t.scale * 2);
    const [ax, az] = mapToWorld(z, 123, 456);
    expect(ax).toBeCloseTo(wx); expect(az).toBeCloseTo(wz);
    expect(zoomAt(t, 0, 0, 1e9).scale).toBe(12);
  });
  it('clamps to the minimap rim', () => {
    expect(clampToCircle(3, 4, 10)).toEqual([3, 4, false]);
    const [x, y, c] = clampToCircle(30, 40, 10);
    expect(x).toBeCloseTo(6); expect(y).toBeCloseTo(8); expect(c).toBe(true);
  });
});

import { presetSettings, resolveQuality } from '../src/perf/settings.ts';

// core/quality.ts (AdaptiveResolution) was replaced by perf/ (QualitySettings + dynamic resolution, tested in
// tests/perf); what must keep working is the legacy URL contract the e2e scripts rely on.
describe('legacy quality URL options (?aa, ?res) through perf/settings', () => {
  it('?aa=0 turns MSAA off and ?res=<n> pins the pixel ratio on every preset', () => {
    for (const q of ['phone', 'laptop', 'desktop'] as const) {
      const s = resolveQuality({ search: `?q=${q}&aa=0&res=0.5`, storage: null }).settings;
      expect(s.preset).toBe(q);
      expect(s.msaa).toBe(0);
      expect([s.pixelRatioMin, s.pixelRatioMax, s.dynamicResolution]).toEqual([0.5, 0.5, false]);
    }
    const plain = resolveQuality({ search: '?q=desktop', storage: null }).settings;
    expect(plain).toEqual(presetSettings('desktop'));
    expect(resolveQuality({ search: '?q=laptop&res=abc', storage: null }).settings.dynamicResolution).toBe(true);
  });
  it('a software renderer starts on the phone preset; ?q= wins over the heuristic', () => {
    const caps = { rendererString: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))', maxTextureSize: 8192, isWebGL2: true };
    expect(resolveQuality({ search: '', storage: null, nav: { hardwareConcurrency: 16 }, caps }).preset).toBe('phone');
    expect(resolveQuality({ search: '?q=laptop', storage: null, nav: { hardwareConcurrency: 16 }, caps }).preset).toBe('laptop');
  });
});

describe('rooms are separate spaces (generic rooms report their door key as room)', () => {
  it('corridor vs generic room, generic vs generic, classroom vs classroom', async () => {
    const { sharesSpace } = await import('../src/net/remotePlayers.ts');
    const at = (room: string | null) => ({ zone: 'ucla' as const, interior: 'relation/6287582', room });
    expect(sharesSpace(at(null), at(null))).toBe(true);
    expect(sharesSpace(at(null), at('relation/6287582#2:3'))).toBe(false);
    expect(sharesSpace(at('relation/6287582#2:3'), at(null))).toBe(false);
    expect(sharesSpace(at('relation/6287582#2:3'), at('relation/6287582#1:0'))).toBe(false);
    expect(sharesSpace(at('relation/6287582#2:3'), at('relation/6287582#2:3'))).toBe(true);
    expect(sharesSpace(at('BOELTER-3400'), at('BOELTER-3400'))).toBe(true);
    expect(sharesSpace(at('BOELTER-3400'), at('relation/6287582#2:3'))).toBe(false);
  });
});
