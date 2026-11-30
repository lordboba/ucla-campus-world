// Adversarial review tests: degenerate inputs, hostile walkers, determinism, node/segment seams.
import { describe, expect, it } from 'vitest';
import type { TunnelFile } from '../../../shared/types.ts';
import { PLAYER_RADIUS } from '../../src/player/controller.ts';
import { buildTunnelCollision } from '../../src/tunnels/collision.ts';
import { buildTunnelDecor } from '../../src/tunnels/decor.ts';
import { buildClusterGeometry } from '../../src/tunnels/geometry.ts';
import { buildTunnelLayout, TunnelLayout } from '../../src/tunnels/layout.ts';
import { drawTunnelMap, ExploreTracker } from '../../src/tunnels/mapview.ts';
import { TunnelNav } from '../../src/tunnels/nav.ts';
import { newSurveyState, surveyProgress, surveyReduce, TUNNEL_SURVEY_QUEST } from '../../src/tunnels/quest.ts';
import { shortDisclaimer, tunnelDisclaimer, TunnelSignage } from '../../src/tunnels/signage.ts';
import { buildClusters, ClusterStreamer } from '../../src/tunnels/stream.ts';
import { fixtureFile, mulberry, real, realFile } from './_real.ts';

const MAX_STEP = 0.3;

function emptyFile(): TunnelFile {
  return { generatedAt: 't', zone: 'ucla', disclaimer: '', attribution: '', nodes: [], segments: [], passages: [], culverts: [], stamps: [] };
}

function buildAll(file: TunnelFile) {
  const layout = buildTunnelLayout(file);
  const collider = buildTunnelCollision(layout);
  const decor = buildTunnelDecor(layout);
  collider.addObstacles(decor.obstacles);
  const nav = new TunnelNav(layout);
  const signage = new TunnelSignage(layout, nav);
  const clusters = buildClusters(layout);
  return { layout, collider, decor, nav, signage, clusters };
}

function allFinite(a: ArrayLike<number>): boolean {
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false;
  return true;
}

describe('degenerate inputs', () => {
  it('an empty file builds an empty, queryable world', () => {
    const w = buildAll(emptyFile());
    expect(w.layout.walls.length).toBe(0);
    expect(w.clusters.length).toBe(0);
    expect(Number.isNaN(w.layout.floorAt(0, 0))).toBe(true);
    expect(w.nav.shortestPath('a', 'b')).toBeNull();
    expect(w.nav.nearestExit('a')).toBeNull();
    expect(w.nav.nearestNode(0, 0)).toBeNull();
    expect(w.nav.locate(0, 0)).toBeNull();
    expect(w.nav.buildingAbove(0, 0)).toBeNull();
    const p = { x: 1, z: 1 };
    expect(w.collider.resolveCircle(p, 0.4, 0)).toBe(false);
    expect(w.collider.segmentCast(0, 0, 5, 5, 1, 1)).toBe(1);
    expect(tunnelDisclaimer(emptyFile())).toBe('');
    expect(shortDisclaimer(emptyFile())[0]).toBe('NOTICE');
    const ex = new ExploreTracker(w.layout);
    expect(ex.visit(0, 0)).toBe(false);
    expect(Number.isFinite(ex.fraction)).toBe(true);
  });

  it('isolated nodes, zero-length / duplicate-point / tiny / self-loop segments never produce NaN geometry or throw', () => {
    const f = fixtureFile();
    f.nodes.push(
      { id: 'lonely', pos: [300, 300], y: -5, kind: 'junction' },
      { id: 'z1', pos: [40, 60], y: -4.6, kind: 'junction' },
      { id: 'z2', pos: [40, 60], y: -4.6, kind: 'deadend' },          // coincident with z1
      { id: 't1', pos: [40.4, 30], y: -4.6, kind: 'deadend' },        // 0.4 m from 'd'
      { id: 'lonelyChamber', pos: [-300, 0], y: -5, kind: 'chamber', size: [8, 8, 4], label: 'Nowhere' },
      { id: 'acc0', pos: [-300, 50], y: -5, kind: 'access', accessKind: 'hatch' },   // access with no arms, no surfacePos
    );
    f.segments.push(
      { id: 'zero', a: 'z1', b: 'z2', points: [[40, 60], [40, 60]], length: 0, width: 2.4, height: 2.6, source: 'procedural', kind: 'utility', role: 'spur' },
      { id: 'dup', a: 'd', b: 'z1', points: [[40, 30], [40, 30], [40, 45], [40, 45], [40, 60]], length: 30, width: 2.4, height: 2.6, source: 'procedural', kind: 'utility', role: 'spur' },
      { id: 'tiny', a: 'd', b: 't1', points: [[40, 30], [40.4, 30]], length: 0.4, width: 2.4, height: 2.6, source: 'procedural', kind: 'utility', role: 'spur' },
      { id: 'loop', a: 'j', b: 'j', points: [[40, 0], [30, -20], [50, -20], [40, 0]], length: 50, width: 2.4, height: 2.6, source: 'procedural', kind: 'utility', role: 'spur' },
      { id: 'hair', a: 'a', b: 'j', points: [[0, 0], [20, 0], [0.5, 0.1], [40, 0]], length: 80, width: 2.4, height: 2.6, source: 'osm', kind: 'underpass' }, // hairpin
    );
    f.stamps.push({ id: 'stamp/ghost', nodeId: 'does-not-exist', name: 'Ghost', note: '' }, { id: 'stamp/lonely', nodeId: 'lonely', name: 'Lonely', note: '' });
    const w = buildAll(f);
    for (const wall of w.layout.walls) expect(allFinite([wall.ax, wall.az, wall.bx, wall.bz, wall.ay, wall.by, wall.h, wall.nx, wall.nz, wall.thickness])).toBe(true);
    for (const p of w.layout.pieces) expect(allFinite([p.minX, p.maxX, p.minZ, p.maxZ, p.y0, p.y1, p.len, ...p.ring.flat()])).toBe(true);
    for (const s of w.layout.segs) for (const st of s.stations) expect(allFinite([st.x, st.z, st.lx, st.lz, st.y, st.s])).toBe(true);
    for (const c of w.clusters) {
      expect(allFinite([c.minX, c.maxX, c.minZ, c.maxZ])).toBe(true);
      const g = buildClusterGeometry(w.layout, w.decor, c.segs, c.nodes);
      for (const m of [g.walls, g.floor, g.detail, g.glow, g.water]) {
        expect(allFinite(m.positions)).toBe(true); expect(allFinite(m.normals)).toBe(true);
        expect(allFinite(m.bake)).toBe(true); expect(allFinite(m.colors)).toBe(true);
        for (let i = 0; i < m.indices.length; i++) expect(m.indices[i]).toBeLessThan(m.positions.length / 3);
      }
    }
    for (const s of w.signage.all()) expect(allFinite([s.x, s.y, s.z, s.nx, s.nz, s.w, s.h])).toBe(true);
    for (const s of w.decor.stamps) expect(allFinite([s.x, s.y, s.z])).toBe(true);
    expect(w.decor.stamps.some((s) => s.stamp.id === 'stamp/ghost')).toBe(false);
    for (const l of w.decor.segLamps.flat().concat(w.decor.nodeLamps.flat())) expect(allFinite([l.x, l.y, l.z, l.intensity, l.radius])).toBe(true);
    // the bad data is reported, not silently swallowed
    expect(w.layout.warnings.length).toBeGreaterThan(0);
    // queries still behave
    for (const n of w.layout.nodes) {
      const sp = w.layout.standPoint(n.index);
      expect(allFinite([sp.x, sp.z, sp.y, sp.yaw])).toBe(true);
    }
    expect(w.nav.shortestPath('a', 'lonely')).toBeNull();
    expect(w.nav.shortestPath('a', 'a')).toEqual({ nodes: ['a'], segments: [], length: 0 });
  });

  it('unknown node references throw a clear error instead of corrupting the layout', () => {
    const f = fixtureFile();
    f.segments.push({ id: 'bad', a: 'a', b: 'nope', points: [[0, 0], [5, 5]], length: 7, width: 2, height: 2.5, source: 'procedural', kind: 'utility' });
    expect(() => buildTunnelLayout(f)).toThrow(/unknown node/);
  });

  it('queries tolerate NaN / infinite / far-away coordinates', () => {
    const { layout, collider, nav } = real();
    for (const v of [NaN, Infinity, -Infinity, 1e12, -1e12]) {
      expect(Number.isNaN(layout.floorAt(v, 0))).toBe(true);
      expect(Number.isNaN(layout.floorAt(0, v))).toBe(true);
      expect(layout.insideWalkable(v, v)).toBe(false);
      expect(nav.locate(v, v)).toBeNull();
      expect(() => collider.segmentCast(0, 0, v, v, 0, 0)).not.toThrow();
    }
  });
});

describe('determinism', () => {
  it('two independent builds of the published file are identical (layout, decor, signs, cluster geometry)', () => {
    const a = buildAll(realFile), b = buildAll(realFile);
    expect(a.layout.walls).toEqual(b.layout.walls);
    expect(a.decor.segLamps).toEqual(b.decor.segLamps);
    expect(a.decor.stamps.map((s) => [s.x, s.z])).toEqual(b.decor.stamps.map((s) => [s.x, s.z]));
    expect(a.signage.all()).toEqual(b.signage.all());
    const ca = a.clusters[7], cb = b.clusters[7];
    const ga = buildClusterGeometry(a.layout, a.decor, ca.segs, ca.nodes), gb = buildClusterGeometry(b.layout, b.decor, cb.segs, cb.nodes);
    expect(Array.from(ga.walls.positions)).toEqual(Array.from(gb.walls.positions));
    expect(Array.from(ga.detail.bake)).toEqual(Array.from(gb.detail.bake));
  });
});

describe('seams between segments and node boxes (published file)', () => {
  const { layout } = real();

  it('floor height does not jump when stepping from a segment mouth into its node box', () => {
    let worst = 0, checked = 0;
    for (const n of layout.nodes) {
      if (n.ring.length < 3) continue;
      for (const a of n.arms) {
        const mx = n.node.pos[0] + a.dx * a.trim, mz = n.node.pos[1] + a.dz * a.trim;
        for (const lat of [-0.8, 0, 0.8]) {
          const lx = a.dz * a.halfW * lat, lz = -a.dx * a.halfW * lat;
          const out = layout.floorAt(mx + a.dx * 0.03 + lx, mz + a.dz * 0.03 + lz, n.y);
          const inn = layout.floorAt(mx - a.dx * 0.03 + lx, mz - a.dz * 0.03 + lz, n.y);
          expect(Number.isFinite(out), `${n.node.id} outside mouth`).toBe(true);
          expect(Number.isFinite(inn), `${n.node.id} inside mouth`).toBe(true);
          worst = Math.max(worst, Math.abs(out - inn)); checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(300);
    // 6 cm of travel on the steepest stair (slope ~1.15) is ~7 cm
    expect(worst).toBeLessThan(0.09);
  });

  it('walkable pieces at one level do not hide a different floor (no overlapping pieces > 0.5 m apart in height)', () => {
    // sample every piece centre and both ends: all pieces containing the point must agree on the floor
    let conflicts = 0;
    for (const p of layout.pieces) {
      let cx = 0, cz = 0;
      for (const q of p.ring) { cx += q[0]; cz += q[1]; }
      cx /= p.ring.length; cz /= p.ring.length;
      const lo = layout.floorAt(cx, cz, -100), hi = layout.floorAt(cx, cz, 100);
      if (Number.isFinite(lo) && Math.abs(lo - hi) > 0.5) conflicts++;
    }
    expect(conflicts).toBe(0);
  });
});

describe('hostile walkers (published file)', () => {
  const { layout, collider } = real();

  it('pushing into every wall corner from many angles, at running speed and while jumping, never leaves the tunnels', () => {
    const rnd = mulberry(77);
    let tries = 0, escapes = 0;
    const firstEscapes: string[] = [];
    for (let wi = 0; wi < layout.walls.length; wi++) {
      const w = layout.walls[wi];
      // a start point ~0.9 m inside from the wall's a end
      const ex = w.bx - w.ax, ez = w.bz - w.az, el = Math.hypot(ex, ez) || 1;
      const sx0 = w.ax + (ex / el) * Math.min(0.5, el / 2) - w.nx * 0.9, sz0 = w.az + (ez / el) * Math.min(0.5, el / 2) - w.nz * 0.9;
      const y0 = layout.floorAt(sx0, sz0, w.ay);
      if (!Number.isFinite(y0) || Math.abs(y0 - w.ay) > 1) continue;
      for (let k = 0; k < 3; k++) {
        const p = { x: sx0, z: sz0 };
        let y = y0;
        collider.resolveCircle(p, PLAYER_RADIUS, y);
        // aim just past the corner, into the solid
        const tx = w.ax + w.nx * (0.5 + rnd()) + (rnd() - 0.5) * 0.6, tz = w.az + w.nz * (0.5 + rnd()) + (rnd() - 0.5) * 0.6;
        const jump = k === 2 ? 1.1 : 0;
        let ok = true;
        for (let i = 0; i < 40 && ok; i++) {
          let dx = tx - p.x, dz = tz - p.z;
          const d = Math.hypot(dx, dz) || 1;
          dx /= d; dz /= d;
          // jitter the heading so the walker grinds along the wall
          const a = (rnd() - 0.5) * 0.8, c = Math.cos(a), s = Math.sin(a);
          const hx = dx * c - dz * s, hz = dx * s + dz * c;
          p.x += hx * MAX_STEP; p.z += hz * MAX_STEP;
          const air = jump * Math.sin((i / 40) * Math.PI);
          collider.resolveCircle(p, PLAYER_RADIUS, y + air);
          const floor = layout.floorAt(p.x, p.z, y);
          if (!Number.isFinite(floor)) { ok = false; break; }
          y = floor;
        }
        tries++;
        if (!ok) { escapes++; if (firstEscapes.length < 8) firstEscapes.push(`wall ${wi} (${w.owner} ${w.owner === 'seg' ? layout.segs[w.index].seg.id : layout.nodes[w.index].node.id}) at ${p.x.toFixed(2)},${p.z.toFixed(2)} jump=${jump}`); }
      }
    }
    expect(tries).toBeGreaterThan(1500);
    expect(firstEscapes).toEqual([]);
    expect(escapes).toBe(0);
  });

  it('the walker circle never ends a step overlapping a wall face by more than a few cm', () => {
    // after resolveCircle the centre must be >= radius - eps away from every wall inner face it is level with
    const rnd = mulberry(4242);
    let worst = 0;
    for (const id of ['tn069', 'tn008', 'tn050', 'tn100', 'tn140']) {
      const sp = layout.standPoint(layout.nodeIndex.get(id)!);
      const p = { x: sp.x, z: sp.z };
      let y = sp.y, heading = rnd() * 6.28;
      for (let i = 0; i < 3000; i++) {
        heading += (rnd() - 0.5) * 0.7;
        p.x += Math.cos(heading) * MAX_STEP; p.z += Math.sin(heading) * MAX_STEP;
        if (collider.resolveCircle(p, PLAYER_RADIUS, y)) heading += (rnd() - 0.5) * 2;
        const floor = layout.floorAt(p.x, p.z, y);
        expect(Number.isFinite(floor)).toBe(true);
        y = floor;
        if (i % 7 === 0) {
          for (const w of layout.walls) {
            if (Math.abs((w.ax + w.bx) / 2 - p.x) > 12 || Math.abs((w.az + w.bz) / 2 - p.z) > 12) continue;
            if (y >= Math.max(w.ay, w.by) + w.h || y + 1.8 <= Math.min(w.ay, w.by)) continue;
            const ex = w.bx - w.ax, ez = w.bz - w.az, l2 = ex * ex + ez * ez || 1;
            const t = Math.max(0, Math.min(1, ((p.x - w.ax) * ex + (p.z - w.az) * ez) / l2));
            const d = Math.hypot(w.ax + ex * t - p.x, w.az + ez * t - p.z);
            worst = Math.max(worst, PLAYER_RADIUS - d);
          }
        }
      }
    }
    expect(worst).toBeLessThan(0.12);
  });
});

describe('nav / quest / streaming edge cases', () => {
  const { layout, nav } = real();

  it('every access node can reach every other access node (all pairs, not a sample)', () => {
    const exits = nav.exits;
    const first = exits[0];
    for (const b of exits) expect(nav.shortestPath(first, b), b).not.toBeNull();
    // connectivity is symmetric + transitive, so one source suffices; also check all nodes are in the component
    for (const n of layout.nodes) expect(nav.shortestPath(first, n.node.id), n.node.id).not.toBeNull();
  });

  it('nearestExit handles unknown ids and a via-segment that does not touch the node', () => {
    expect(nav.nearestExit('nope')).toBeNull();
    expect(nav.nearestExit(layout.nodes[0].node.id, 'nope')).toBeNull();
    const n0 = layout.nodes[0];
    const far = layout.segs.find((s) => s.a !== n0.index && s.b !== n0.index)!;
    expect(nav.nearestExit(n0.node.id, far.seg.id)).toBeNull();
  });

  it('quest reducer: exit without enter, same-node exit, repeated stamps, unknown nodes', () => {
    let s = newSurveyState();
    s = surveyReduce(s, { t: 'exit', nodeId: 'tn001' }, nav);
    expect(s.bestTraverse).toBe(0);
    s = surveyReduce(s, { t: 'enter', nodeId: 'tn001' }, nav);
    s = surveyReduce(s, { t: 'exit', nodeId: 'tn001' }, nav);
    expect(s.traverses.length).toBe(0); expect(s.enteredAt).toBeNull();
    s = surveyReduce(s, { t: 'enter', nodeId: 'ghost' }, nav);
    s = surveyReduce(s, { t: 'exit', nodeId: 'tn001' }, nav);
    expect(s.traverses.length).toBe(0);
    for (let i = 0; i < 3; i++) s = surveyReduce(s, { t: 'stamp', stampId: 'x' }, nav);
    expect(s.stamps).toEqual(['x']);
    const pr = surveyProgress(TUNNEL_SURVEY_QUEST, s, 0);
    expect(pr.complete).toBe(false); expect(pr.mastered).toBe(false);
    for (const st of pr.steps) expect(Number.isFinite(st.progress)).toBe(true);
  });

  it('streamer ignores NaN positions instead of dropping everything, and survives huge jumps', () => {
    const clusters = buildClusters(layout);
    let live = 0;
    const st = new ClusterStreamer<number>(clusters, { loadRadius: 90, unloadRadius: 130, build: () => { live++; return 1; }, dispose: () => { live--; } });
    st.flush(184, 0);
    const before = live;
    expect(before).toBeGreaterThan(0);
    st.update(NaN, NaN);
    expect(live).toBe(before);
    st.flush(1e9, 1e9);
    expect(live).toBe(0);
    st.flush(184, 0);
    expect(live).toBe(before);
  });

  it('map drawing copes with nothing explored and with a zero-size canvas', () => {
    const calls: string[] = [];
    const ctx = new Proxy({}, { get: (_t, k) => (typeof k === 'string' && k !== 'then' ? (k === 'measureText' ? () => ({ width: 10 }) : (...a: unknown[]) => { calls.push(k); for (const v of a) if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`non-finite arg to ${k}`); }) : undefined), set: () => true });
    expect(() => drawTunnelMap(ctx as never, layout, 512, 512, {})).not.toThrow();
    expect(() => drawTunnelMap(ctx as never, layout, 0, 0, {})).not.toThrow();
    expect(() => drawTunnelMap(ctx as never, new TunnelLayout({ generatedAt: '', zone: 'ucla', disclaimer: '', attribution: '', nodes: [], segments: [], passages: [], culverts: [], stamps: [] }), 256, 256, {})).not.toThrow();
    expect(calls.length).toBeGreaterThan(0);
  });
});
