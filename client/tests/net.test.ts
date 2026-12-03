import { describe, expect, it, vi } from 'vitest';
import { NET_FAR_MS, NET_NEAR_M, netNear, type PlayerState, type S2C } from '../../shared/types.ts';
import { EventBus, type GameEvents } from '../src/core/events.ts';
import { createState } from '../src/core/state.ts';
import { NetClient, SEND_HZ } from '../src/net/client.ts';
import { INTERP_DELAY_MS, SnapshotBuffer, TELEPORT_DIST, backoffDelay, type Sample } from '../src/net/interp.ts';
import { FAR_DELAY_MS, bufferMove, interpDelayStep, sameStorey, sharesSpace, tagCapPx, tagScale, TAG_H, TAG_STACK_RADIUS, TagStackGrid } from '../src/net/remotePlayers.ts';
import { avatarFillDist } from '../src/player/controller.ts';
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
  it('a burst of two snapshots 1 ms apart (stalled frame) does not turn the last step of a stop into a long overshoot', () => {
    const b = new SnapshotBuffer(), out: Sample = { x: 0, y: 0, z: 0, yaw: 0, speed: 0 };
    b.push(1000, 0, 0, 0, 0); b.push(1100, 0.5, 0, 0, 0);
    b.push(1300, 1.0, 0, 0, 0); b.push(1301, 1.21, 0, 0, 0); // processed back to back
    b.sample(5000, out);                                      // long after: held
    expect(out.x).toBeGreaterThanOrEqual(1.21);
    expect(out.x).toBeLessThan(1.21 + 0.6);                   // was 1.21 + 0.21 * 125 = 27.5 m
    b.sample(1300.5, out);
    expect(out.speed).toBeLessThan(10);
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
  it('renders far enough in the past that 10 Hz snapshots always bracket the render time', () => {
    // a remote moving 1 m per snapshot, one snapshot every 100 ms; at any moment before the next snapshot arrives,
    // sampling at now - INTERP_DELAY_MS must interpolate (exact position), never extrapolate past the newest one
    const b = new SnapshotBuffer();
    for (let t = 0; t <= 1000; t += 100) b.push(t, t / 100, 0, 0, 0);
    for (let now = 1000; now < 1100; now += 7) {
      b.sample(now - INTERP_DELAY_MS, out);
      expect(out.x).toBeCloseTo((now - INTERP_DELAY_MS) / 100, 9);
      expect(out.x).toBeLessThan(b.latest!.x);
    }
  });
});

describe('lazy movement (moves frames, server/src/hub.ts tick)', () => {
  it('netNear: same interior and room, within NET_NEAR_M horizontally', () => {
    const at = (x: number, interior: string | null = null, room: string | null = null) => ({ interior, room, p: [x, 50, 0] as [number, number, number] });
    expect(netNear(at(0), at(NET_NEAR_M))).toBe(true);
    expect(netNear(at(0), at(NET_NEAR_M + 1))).toBe(false);
    expect(netNear(at(0, 'way/1'), at(1))).toBe(false);
    expect(netNear(at(0, 'way/1', 'A-1'), at(1, 'way/1', 'A-2'))).toBe(false);
    expect(netNear(at(0, 'way/1', 'A-1'), at(1, 'way/1', 'A-1'))).toBe(true);
  });
  it('the draw delay eases at most half a ms per ms, both ways (a player\'s clock never runs backwards)', () => {
    expect(interpDelayStep(INTERP_DELAY_MS, FAR_DELAY_MS, 16)).toBe(INTERP_DELAY_MS + 8);
    expect(interpDelayStep(FAR_DELAY_MS, INTERP_DELAY_MS, 16)).toBe(FAR_DELAY_MS - 8);
    expect(interpDelayStep(INTERP_DELAY_MS + 5, INTERP_DELAY_MS, 100)).toBe(INTERP_DELAY_MS);
    let d = INTERP_DELAY_MS;
    for (let t = 0; t < 5000; t += 16) d = interpDelayStep(d, FAR_DELAY_MS, 16);
    expect(d).toBe(FAR_DELAY_MS);
  });
  it('a far player sent once per NET_FAR_MS and drawn FAR_DELAY_MS in the past glides: the render time is always bracketed', () => {
    const b = new SnapshotBuffer();
    for (let t = 0; t <= 5000; t += NET_FAR_MS) b.push(t, (t / 1000) * 4, 0, 0, 0, 2 * TELEPORT_DIST); // 4 m/s
    for (let now = 5000; now < 5000 + NET_FAR_MS; now += 37) {
      b.sample(now - FAR_DELAY_MS, out);
      expect(out.x).toBeCloseTo(((now - FAR_DELAY_MS) / 1000) * 4, 9);
    }
  });
  it('a far player may cover more than TELEPORT_DIST between two updates without being treated as a teleport', () => {
    const b = new SnapshotBuffer();
    b.push(0, 0, 0, 0, 0); b.push(1000, 45, 0, 0, 0, 2 * TELEPORT_DIST);
    expect(b.length).toBe(2);
    b.push(2000, 200, 0, 0, 0, 2 * TELEPORT_DIST);
    expect(b.length).toBe(1);
  });

  it('a player whose last update is idle is held exactly where they stopped, not dead-reckoned past it', () => {
    const b = new SnapshotBuffer();
    let prev: PlayerState['anim'] | null = null;
    for (let i = 0; i <= 5; i++) { const anim = i < 5 ? 'walk' : 'idle'; bufferMove(b, prev, { p: [i, 0, 0], yaw: 0, anim }, i * 100, true); prev = anim; }
    for (const t of [500, 650, 900, 5000]) { b.sample(t, out); expect(out.x).toBe(5); }
    b.sample(5000, out); expect(out.speed).toBe(0);
  });
  it('a slow sender (5 updates/s) walking nearby glides on without stops: silence alone is not stopping', () => {
    const b = new SnapshotBuffer();
    for (let i = 0; i <= 10; i++) bufferMove(b, i ? 'walk' : null, { p: [i * 0.3, 0, 0], yaw: 0, anim: 'walk' }, i * 200, true);
    for (let t = 0; t <= 2000; t += 25) { b.sample(t, out); expect(out.x).toBeCloseTo((t / 200) * 0.3, 9); }
  });
  it('a player who starts walking after standing still glides from where they stood, over one update gap', () => {
    const b = new SnapshotBuffer();
    bufferMove(b, null, { p: [0, 0, 0], yaw: 0, anim: 'idle' }, 0, true);
    bufferMove(b, 'idle', { p: [0.5, 0, 0], yaw: 0, anim: 'walk' }, 8000, true);
    b.sample(7900, out); expect(out.x).toBe(0);
    b.sample(7950, out); expect(out.x).toBeCloseTo(0.25, 9);
    // far away: the same, over one NET_FAR_MS
    const f = new SnapshotBuffer();
    bufferMove(f, null, { p: [0, 0, 0], yaw: 0, anim: 'idle' }, 0, false);
    bufferMove(f, 'idle', { p: [4, 0, 0], yaw: 0, anim: 'walk' }, 8000, false);
    f.sample(8000 - NET_FAR_MS / 2, out); expect(out.x).toBeCloseTo(2, 9);
  });

  it('NetClient merges moves into full player states, keeps our zone\'s players from gone / left, applies look', () => {
    class FakeWs {
      static readonly OPEN = 1;
      static last: FakeWs;
      readyState = 1;
      sent: string[] = [];
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() { FakeWs.last = this; }
      send(d: string): void { this.sent.push(d); }
      close(): void { /* the test calls onclose */ }
    }
    vi.stubGlobal('WebSocket', FakeWs);
    try {
      const bus = new EventBus<GameEvents>(), state = createState();
      const snaps: GameEvents['net:snap'][] = [], looks: PlayerState[] = [];
      bus.on('net:snap', (e) => snaps.push(e));
      bus.on('net:look', (e) => looks.push(e.player));
      const net = new NetClient(bus, state, 'ws://test/ws');
      net.connect();
      const ws = FakeWs.last;
      ws.onopen!();
      const recv = (m: S2C) => ws.onmessage!({ data: JSON.stringify(m) });
      const P = (id: string, name: string, color: string, x: number, cos?: string[]): PlayerState =>
        ({ id, name, color, zone: 'ucla', interior: null, room: null, p: [x, 0, 0], yaw: 0, anim: 'idle', ...(cos ? { cos } : {}) });
      recv({ t: 'welcome', id: 'p1', players: [P('p1', 'Me', '#111111', 0), P('p2', 'Ann', '#222222', 5, ['title-x']), P('p3', 'Bo', '#333333', 9)], game: { round: 0, targetClassroomId: null, endsAt: 0, scores: {} }, serverTime: Date.now() });
      recv({ t: 'moves', zone: 'ucla', players: [{ id: 'p2', p: [6, 0, 1], yaw: 1, anim: 'walk', i: 'way/1', r: 'A-1' }, { id: 'p3', p: [9, 0, 0], yaw: 0, anim: 'idle' }] });
      expect(snaps.at(-1)!.moved.map((p) => p.id)).toEqual(['p2', 'p3']);
      expect(state.players.get('p2')).toEqual({ id: 'p2', name: 'Ann', color: '#222222', zone: 'ucla', interior: 'way/1', room: 'A-1', p: [6, 0, 1], yaw: 1, anim: 'walk', cos: ['title-x'] });
      // only p2 moved: p3 stays in our zone, unchanged
      recv({ t: 'moves', zone: 'ucla', players: [{ id: 'p2', p: [7, 0, 1], yaw: 1, anim: 'walk' }] });
      expect(snaps.at(-1)!.moved.map((p) => p.id)).toEqual(['p2']);
      expect(snaps.at(-1)!.players.map((p) => p.id).sort()).toEqual(['p2', 'p3']);
      expect([state.players.get('p2')!.interior, state.players.get('p2')!.room]).toEqual([null, null]);
      // p3 left our zone
      recv({ t: 'moves', zone: 'ucla', players: [], gone: ['p3'] });
      expect(snaps.at(-1)!.players.map((p) => p.id)).toEqual(['p2']);
      // cosmetics change only through look, and survive the moves after it
      recv({ t: 'look', id: 'p2' });
      expect([looks.at(-1)!.cos, state.players.get('p2')!.cos]).toEqual([undefined, undefined]);
      recv({ t: 'look', id: 'p2', cos: ['hat-y'] });
      recv({ t: 'moves', zone: 'ucla', players: [{ id: 'p2', p: [8, 0, 1], yaw: 1, anim: 'walk' }] });
      expect(state.players.get('p2')!.cos).toEqual(['hat-y']);
      recv({ t: 'left', id: 'p2' });
      recv({ t: 'moves', zone: 'ucla', players: [] });
      expect(snaps.at(-1)!.players).toEqual([]);
      net.disconnect(); ws.onclose!();
    } finally {
      vi.unstubAllGlobals();
    }
  });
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
    // ?shadows=0 (added with the sun shadows of the lit exterior) switches them off on every preset
    for (const q of ['phone', 'laptop', 'desktop'] as const) expect(resolveQuality({ search: `?q=${q}&shadows=0`, storage: null }).settings.shadows).toBe(0);
  });
  it('a software renderer starts on the phone preset; ?q= wins over the heuristic', () => {
    const caps = { rendererString: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))', maxTextureSize: 8192, isWebGL2: true };
    expect(resolveQuality({ search: '', storage: null, nav: { hardwareConcurrency: 16 }, caps }).preset).toBe('phone');
    expect(resolveQuality({ search: '?q=laptop', storage: null, nav: { hardwareConcurrency: 16 }, caps }).preset).toBe('laptop');
  });
});

describe('remote player visibility', () => {
  // generic rooms report their door key ("<building>#<floor>:<door>") as room, classrooms their Classroom.id
  const B = 'relation/6287582', GENERIC = `${B}#2:3`;
  const cases: [string, { zone: 'ucla' | 'rosebowl'; interior: string | null; room?: string | null }, { zone: 'ucla' | 'rosebowl'; interior: string | null; room?: string | null }, boolean][] = [
    ['both outdoors in one zone', { zone: 'ucla', interior: null }, { zone: 'ucla', interior: null }, true],
    ['different zones', { zone: 'ucla', interior: null }, { zone: 'rosebowl', interior: null }, false],
    ['indoors vs outdoors', { zone: 'ucla', interior: 'way/1' }, { zone: 'ucla', interior: null }, false],
    ['same building, room not reported', { zone: 'ucla', interior: 'way/1' }, { zone: 'ucla', interior: 'way/1' }, true],
    ['different buildings', { zone: 'ucla', interior: 'way/1' }, { zone: 'ucla', interior: 'way/2' }, false],
    ['same corridor, room null vs not reported', { zone: 'ucla', interior: B, room: null }, { zone: 'ucla', interior: B }, true],
    ['corridor vs generic room', { zone: 'ucla', interior: B, room: null }, { zone: 'ucla', interior: B, room: GENERIC }, false],
    ['two generic rooms', { zone: 'ucla', interior: B, room: GENERIC }, { zone: 'ucla', interior: B, room: `${B}#1:0` }, false],
    ['same generic room', { zone: 'ucla', interior: B, room: GENERIC }, { zone: 'ucla', interior: B, room: GENERIC }, true],
    ['same classroom', { zone: 'ucla', interior: B, room: 'BOELTER-3400' }, { zone: 'ucla', interior: B, room: 'BOELTER-3400' }, true],
    ['classroom vs generic room', { zone: 'ucla', interior: B, room: 'BOELTER-3400' }, { zone: 'ucla', interior: B, room: GENERIC }, false],
  ];
  it('sharesSpace: same zone, same interior and same room, symmetric', () => {
    for (const [label, a, b, want] of cases) {
      expect(sharesSpace(a, b), label).toBe(want);
      expect(sharesSpace(b, a), `${label} (swapped)`).toBe(want);
    }
  });
  it('sameStorey: storeys only separate players indoors', () => {
    expect(sameStorey(null, 0, 40)).toBe(true);       // outdoors height never hides anybody (stands, jumps)
    expect(sameStorey('way/1', 3.6, 3.6)).toBe(true);
    expect(sameStorey('way/1', 3.6, 5.0)).toBe(true);  // jumping on the same floor
    expect(sameStorey('way/1', 0, 3.6)).toBe(false);   // the floor above
    expect(sameStorey('way/1', 7.2, 3.6)).toBe(false); // the floor below
  });
});

describe('name tags and the own avatar on a phone (playtest r1)', () => {
  it('a nearby player\'s name tag is capped in screen size; far tags keep their world size', () => {
    const cap = tagCapPx(390, 844);
    expect(cap).toBeGreaterThanOrEqual(24);
    expect(cap).toBeLessThanOrEqual(40);
    const px = (d: number): number => (TAG_H * tagScale(d, 60, 844, cap)) / ((2 * d * Math.tan(Math.PI / 6)) / 844);
    expect(px(2)).toBeCloseTo(cap, 3);      // was 153 px tall at 2 m
    expect(px(0.8)).toBeCloseTo(cap, 3);
    expect(tagScale(60, 60, 844, cap)).toBe(1);
    expect(tagScale(NaN, 60, 844, cap)).toBe(1);
    expect(tagScale(2, 60, 0, cap)).toBe(1);
  });

  it('the own avatar is hidden before it fills an upright phone screen (the camera sat inside it indoors)', () => {
    expect(avatarFillDist(60, 390 / 844)).toBeGreaterThan(2);    // upright phone: hidden under ~2.2 m
    expect(avatarFillDist(60, 390 / 844)).toBeLessThan(2.6);
    expect(avatarFillDist(60, 16 / 9)).toBeLessThan(1);          // desktop: the 1.0 m rule of the controller decides
    expect(avatarFillDist(60, 0)).toBe(0);
  });
});

describe('TagStackGrid', () => {
  // the O(n^2) rule it replaces: each plate counts the earlier plates strictly within TAG_STACK_RADIUS
  const brute = (pts: [number, number][]): number[] =>
    pts.map(([x, z], i) => pts.slice(0, i).filter(([ox, oz]) => Math.hypot(ox - x, oz - z) < TAG_STACK_RADIUS).length);
  const viaGrid = (g: TagStackGrid, pts: [number, number][]): number[] => {
    g.reset();
    return pts.map(([x, z]) => { const n = g.count(x, z); g.add(x, z); return n; });
  };
  let seed = 12345;
  const rnd = (): number => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);

  it('gives the same stack index as comparing every pair, on random crowds and spread layouts', () => {
    const g = new TagStackGrid();
    for (let trial = 0; trial < 60; trial++) {
      const n = 1 + Math.floor(rnd() * 250);
      const spread = [2, 6, 40, 1500][trial % 4]!;
      const ox = (rnd() - 0.5) * 4000, oz = (rnd() - 0.5) * 4000;
      const pts: [number, number][] = [];
      for (let i = 0; i < n; i++) {
        // some players share a spot or a grid line exactly
        if (i > 0 && rnd() < 0.15) pts.push([...pts[Math.floor(rnd() * i)]!]);
        else if (rnd() < 0.1) pts.push([Math.round(ox / TAG_STACK_RADIUS) * TAG_STACK_RADIUS, oz + (rnd() - 0.5) * spread]);
        else pts.push([ox + (rnd() - 0.5) * spread, oz + (rnd() - 0.5) * spread]);
      }
      expect(viaGrid(g, pts)).toEqual(brute(pts)); // the grid is reused across "frames"
    }
  });

  it('treats exactly TAG_STACK_RADIUS apart as not stacked, and just inside as stacked, across cell borders', () => {
    const g = new TagStackGrid();
    const R = TAG_STACK_RADIUS;
    const cases: [number, number][][] = [
      [[0, 0], [R, 0]], [[0, 0], [0, -R]], [[-R, 0], [0, 0]], [[0.6, 0], [0.6 + R, 0]], [[R, R], [2 * R, R]],
      [[0, 0], [R - 1e-9, 0]], [[0.3, 0.4], [-0.3, -0.4]], [[0, 0], [0.72, 0.96]], [[0, 0], [0.72, 0.96 - 1e-12]],
      [[0, 0], [0, 0], [0, 0]], [[-0.0001, -0.0001], [0.0001, 0.0001]], [[1199.9, -3000], [1201.1, -3000]],
    ];
    for (const pts of cases) expect(viaGrid(g, pts), JSON.stringify(pts)).toEqual(brute(pts));
    expect(viaGrid(g, [[0, 0], [R, 0]])).toEqual([0, 0]);
    expect(viaGrid(g, [[0, 0], [0, 0], [0.5, 0]])).toEqual([0, 1, 2]);
  });

  it('never counts a non-finite position (same as Math.hypot < radius)', () => {
    const g = new TagStackGrid();
    const pts: [number, number][] = [[NaN, 0], [Infinity, 0], [0, 0], [Infinity, 0], [NaN, NaN], [0.1, 0]];
    expect(viaGrid(g, pts)).toEqual(brute(pts));
  });
});

describe('NetClient send rate', () => {
  it(`sends state at SEND_HZ (${SEND_HZ} Hz, above the 10 Hz server tick) at any frame rate, without a burst after a stall`, () => {
    class FakeWs {
      static readonly OPEN = 1;
      static last: FakeWs;
      readyState = 1;
      sent: string[] = [];
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() { FakeWs.last = this; }
      send(d: string): void { this.sent.push(d); }
      close(): void { /* the test calls onclose */ }
    }
    vi.stubGlobal('WebSocket', FakeWs);
    try {
      expect(SEND_HZ).toBe(12);
      const state = createState();
      const net = new NetClient(new EventBus<GameEvents>(), state, 'ws://test/ws');
      net.connect();
      const ws = FakeWs.last;
      ws.onopen!();
      ws.onmessage!({ data: JSON.stringify({ t: 'welcome', id: 'p1', players: [], game: { round: 0, targetClassroomId: null, endsAt: 0, scores: {} }, serverTime: Date.now() }) });
      const statesIn = (seconds: number, fps: number): number => {
        ws.sent.length = 0;
        for (let i = 0; i < Math.round(seconds * fps); i++) { state.pos[0] += 0.05; net.update(1 / fps); }
        return ws.sent.filter((d) => d.startsWith('{"t":"state"')).length;
      };
      for (const fps of [30, 60, 75, 144]) {
        statesIn(1, fps); // settle the phase
        expect(Math.abs(statesIn(10, fps) - 10 * SEND_HZ), `${fps} fps`).toBeLessThanOrEqual(1);
      }
      // the server relays the latest state once per 100 ms tick: every tick, at any phase, must see a fresh sample
      for (const fps of [30, 45, 60, 75, 144]) {
        statesIn(1, fps);
        const sendTimes: number[] = [];
        let t = 0;
        for (let i = 0; i < 5 * fps; i++) {
          const before = ws.sent.length;
          state.pos[0] += 0.05; t = ((i + 1) * 1000) / fps; net.update(1 / fps);
          if (ws.sent.length > before) sendTimes.push(t);
        }
        // phases off the frame grid (a send landing exactly on a tick boundary is a tie, not a miss)
        for (let phase = 0.5; phase < 100; phase += 5) {
          for (let tick = 200 + phase; tick <= t; tick += 100) {
            expect(sendTimes.some((st) => st > tick - 100 && st <= tick), `${fps} fps, tick ${tick}`).toBe(true);
          }
        }
      }
      // a 2 s hitch sends once, not a catch-up burst
      ws.sent.length = 0;
      state.pos[0] += 1; net.update(2);
      state.pos[0] += 1; net.update(1 / 60);
      expect(ws.sent.filter((d) => d.startsWith('{"t":"state"')).length).toBe(1);
      net.disconnect(); ws.onclose!();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
