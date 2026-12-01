import { describe, expect, it } from 'vitest';
import { pointInRing } from '../../src/core/math.ts';
import { hasUtilities, pipeSide, runSpecs } from '../../src/tunnels/decor.ts';
import { buildClusterGeometry } from '../../src/tunnels/geometry.ts';
import { drawTunnelMap, ExploreTracker, mapProjection, type MapCtx } from '../../src/tunnels/mapview.ts';
import { ceilingAt } from '../../src/tunnels/profile.ts';
import { newSurveyState, surveyProgress, surveyReduce, TUNNEL_SURVEY_QUEST } from '../../src/tunnels/quest.ts';
import { buildClusters, clusterDistance, ClusterStreamer } from '../../src/tunnels/stream.ts';
import { real, realFile } from './_real.ts';

describe('stamps and decor (published file)', () => {
  const { layout, decor, collider } = real();

  it('places all 14 stamp pedestals inside walkable space, clear of walls, at their node', () => {
    expect(decor.stamps.length).toBe(14);
    expect(new Set(decor.stamps.map((s) => s.stamp.id)).size).toBe(14);
    for (const s of decor.stamps) {
      const n = layout.nodes[s.node];
      expect(n.node.id).toBe(s.stamp.nodeId);
      expect(Math.abs(layout.floorAt(s.x, s.z, n.y) - s.y), s.stamp.id).toBeLessThan(1e-6);
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        expect(layout.insideWalkable(s.x + Math.cos(a) * 0.3, s.z + Math.sin(a) * 0.3, s.y - 0.5, s.y + 0.5), s.stamp.id).toBe(true);
      }
      expect(Math.hypot(s.x - n.node.pos[0], s.z - n.node.pos[1]), s.stamp.id).toBeLessThan(8);
      // a player (radius 0.4) can stand next to it: some spot within reach is free of every solid
      let reachable = false;
      for (let k = 0; k < 16 && !reachable; k++) {
        const a = (k / 16) * Math.PI * 2, p = { x: s.x + Math.cos(a) * 0.9, z: s.z + Math.sin(a) * 0.9 };
        if (!layout.insideWalkable(p.x, p.z, s.y - 0.5, s.y + 0.5)) continue;
        const before = { ...p };
        collider.resolveCircle(p, 0.4, s.y);
        if (Math.hypot(p.x - before.x, p.z - before.z) < 0.5 && Math.hypot(p.x - s.x, p.z - s.z) < 1.9) reachable = true;
      }
      expect(reachable, s.stamp.id).toBe(true);
      // not inside chamber machinery
      for (const o of decor.obstacles) if (o.ring.length === 4) expect(pointInRing(s.x, s.z, o.ring), s.stamp.id).toBe(false);
    }
  });

  it('lamps every ~12-16 m, inside the bore; a few flicker, a few are dead, none on real underpasses flicker', () => {
    let total = 0, flicker = 0, dead = 0;
    for (const s of layout.segs) {
      const lamps = decor.segLamps[s.index];
      if (s.length > 42) {
        const spacing = s.length / lamps.length;
        expect(spacing, s.seg.id).toBeGreaterThanOrEqual(11.5);
        expect(spacing, s.seg.id).toBeLessThanOrEqual(16.5);
      } else if (s.length > 8) {
        // short bores cannot always hit 12-16 m: one lamp, or two a little closer together
        expect(lamps.length, s.seg.id).toBeGreaterThanOrEqual(1);
        expect(s.length / lamps.length, s.seg.id).toBeLessThanOrEqual(21.1);
      }
      for (const l of lamps) {
        total++; if (l.flicker) flicker++; if (l.dead) dead++;
        const floor = layout.floorAt(l.x, l.z, l.y - 2.4);
        expect(Number.isFinite(floor), s.seg.id).toBe(true);
        expect(l.y - floor).toBeLessThan(s.height);
        expect(l.y - floor).toBeGreaterThan(s.height - 0.3);
        if (s.seg.source === 'osm') { expect(l.flicker).toBe(false); expect(l.dead).toBe(false); }
      }
    }
    expect(total).toBeGreaterThan(450);
    expect(flicker).toBeGreaterThan(10); expect(flicker).toBeLessThan(total * 0.2);
    expect(dead).toBeGreaterThan(5); expect(dead).toBeLessThan(total * 0.12);
  });

  it('pipe runs stay inside the bore cross-section and only dress the imagined tunnels', () => {
    for (const s of layout.segs) {
      const specs = runSpecs(s);
      if (!hasUtilities(s)) { expect(specs).toEqual([]); expect(decor.segRuns[s.index]).toEqual([]); continue; }
      expect(Math.abs(pipeSide(s))).toBe(1);
      expect(new Set(specs.map((q) => q.kind))).toContain('steam');
      for (const q of specs) {
        expect(Math.abs(q.u) + q.radius).toBeLessThanOrEqual(s.halfW + 1e-9);
        expect(q.v + q.radius).toBeLessThan(ceilingAt(s.halfW, s.height, s.vaulted, q.u) + 1e-9);
        expect(q.v - q.radius).toBeGreaterThan(1.2);
      }
      for (const run of decor.segRuns[s.index]) for (const v of run.pts) expect(Number.isFinite(v)).toBe(true);
    }
    expect(layout.segs.filter((s) => s.seg.source === 'osm').every((s) => decor.segRuns[s.index].length === 0)).toBe(true);
    expect(decor.chamberProps.length).toBeGreaterThanOrEqual(4);
    expect(decor.boards.length).toBe(4);
  });
});

describe('cluster streaming', () => {
  const { layout, decor } = real();
  const clusters = buildClusters(layout);

  it('puts every segment and node in exactly one cluster', () => {
    const segs = clusters.flatMap((c) => c.segs).sort((a, b) => a - b), nodes = clusters.flatMap((c) => c.nodes).sort((a, b) => a - b);
    expect(segs).toEqual(layout.segs.map((s) => s.index));
    expect(nodes).toEqual(layout.nodes.map((n) => n.index));
    for (const c of clusters) expect(c.maxX - c.minX).toBeLessThan(400);
  });

  it('lazy build / unbuild keeps memory bounded along a long walk and is idempotent', () => {
    let live = 0, maxLive = 0, maxVerts = 0, liveVerts = 0;
    const fingerprints = new Map<number, number>();
    const streamer = new ClusterStreamer<{ verts: number }>(clusters, {
      loadRadius: 90, unloadRadius: 130, maxBuildsPerUpdate: 1,
      build: (c) => {
        const g = buildClusterGeometry(layout, decor, c.segs, c.nodes);
        // rebuilding a cluster gives byte-identical geometry (deterministic decor)
        let h = g.vertexCount;
        for (let i = 0; i < g.walls.positions.length; i += 97) h = (h * 31 + Math.round(g.walls.positions[i] * 1000)) | 0;
        for (let i = 0; i < g.detail.bake.length; i += 89) h = (h * 31 + Math.round(g.detail.bake[i] * 1e5)) | 0;
        const prev = fingerprints.get(c.id);
        if (prev !== undefined && prev !== h) throw new Error(`cluster ${c.key} rebuilt differently`);
        fingerprints.set(c.id, h);
        live++; liveVerts += g.vertexCount; maxLive = Math.max(maxLive, live); maxVerts = Math.max(maxVerts, liveVerts);
        return { verts: g.vertexCount };
      },
      dispose: (h) => { live--; liveVerts -= h.verts; },
    });
    // whole-network size for comparison
    const allVerts = clusters.reduce((a, c) => a + buildClusterGeometry(layout, decor, c.segs, c.nodes).vertexCount, 0);
    // walk north -> south through the network and back again, 4 m per update
    const route = ['tn001', 'tn069', 'tn164', 'tn022', 'tn001'];
    const { nav } = real();
    for (let leg = 0; leg + 1 < route.length; leg++) {
      const path = nav.shortestPath(route[leg], route[leg + 1])!;
      for (const id of path.nodes) {
        const n = layout.node(id).node;
        for (let k = 0; k < 6; k++) streamer.update(n.pos[0], n.pos[1]);
        for (const [cid] of streamer.loaded) expect(clusterDistance(clusters[cid], n.pos[0], n.pos[1])).toBeLessThanOrEqual(130);
      }
    }
    expect(streamer.builds).toBeGreaterThan(clusters.length); // things were revisited, so rebuilt
    expect(maxLive).toBeLessThan(clusters.length * 0.45);
    expect(maxVerts).toBeLessThan(allVerts * 0.45);
    // idempotent: updating in place changes nothing
    const p = layout.node('tn001').node.pos;
    while (streamer.update(p[0], p[1]) > 0) { /* drain */ }
    const builds = streamer.builds, disposals = streamer.disposals, loaded = [...streamer.loaded.keys()].sort();
    for (let i = 0; i < 5; i++) expect(streamer.update(p[0], p[1])).toBe(0);
    expect(streamer.builds).toBe(builds); expect(streamer.disposals).toBe(disposals);
    expect([...streamer.loaded.keys()].sort()).toEqual(loaded);
    // flush == repeated updates; disposeAll releases everything
    streamer.flush(184, 0);
    const want = clusters.filter((c) => clusterDistance(c, 184, 0) <= 90).map((c) => c.id).sort();
    expect([...streamer.loaded.keys()].sort()).toEqual(want);
    streamer.disposeAll();
    expect(live).toBe(0); expect(liveVerts).toBe(0);
    expect(streamer.builds).toBe(streamer.disposals);
    expect(() => new ClusterStreamer(clusters, { loadRadius: 10, unloadRadius: 10, build: () => 0, dispose: () => undefined })).toThrow();
  });
});

describe('survey quest + map', () => {
  const { layout, nav } = real();

  it('Steam Tunnel Survey: stamps + an underground traverse complete it; reducer is pure', () => {
    const s0 = newSurveyState();
    let s = surveyReduce(s0, { t: 'enter', nodeId: 'tn037' }, nav);
    expect(s0).toEqual(newSurveyState());
    for (const st of realFile.stamps.slice(0, 5)) s = surveyReduce(s, { t: 'stamp', stampId: st.id }, nav);
    s = surveyReduce(s, { t: 'stamp', stampId: realFile.stamps[0].id }, nav); // duplicate ignored
    expect(s.stamps.length).toBe(5);
    let p = surveyProgress(TUNNEL_SURVEY_QUEST, s, realFile.stamps.length);
    expect(p.steps[0].done).toBe(true); expect(p.complete).toBe(false);
    // coming back up the same way does not count
    s = surveyReduce(s, { t: 'exit', nodeId: 'tn037' }, nav);
    expect(s.bestTraverse).toBe(0); expect(s.enteredAt).toBeNull();
    // an exit without having entered does not count either
    s = surveyReduce(s, { t: 'exit', nodeId: 'tn058' }, nav);
    expect(s.traverses.length).toBe(0);
    s = surveyReduce(s, { t: 'enter', nodeId: 'tn037' }, nav);
    s = surveyReduce(s, { t: 'exit', nodeId: 'tn058' }, nav); // Royce -> Powell
    expect(s.bestTraverse).toBeCloseTo(nav.shortestPath('tn037', 'tn058')!.length, 6);
    p = surveyProgress(TUNNEL_SURVEY_QUEST, s, realFile.stamps.length);
    expect(p.complete).toBe(s.bestTraverse >= 250);
    expect(p.mastered).toBe(false);
    for (const st of realFile.stamps) s = surveyReduce(s, { t: 'stamp', stampId: st.id }, nav);
    s = surveyReduce(surveyReduce(s, { t: 'enter', nodeId: 'tn001' }, nav), { t: 'exit', nodeId: 'tn164' }, nav);
    p = surveyProgress(TUNNEL_SURVEY_QUEST, s, realFile.stamps.length);
    expect(p.complete).toBe(true); expect(p.mastered).toBe(true);
    expect(p.steps.map((x) => x.progress <= x.target)).toEqual([true, true, true]);
    // a later, shorter traverse never lowers the best one
    const best = s.bestTraverse;
    s = surveyReduce(surveyReduce(s, { t: 'enter', nodeId: 'tn037' }, nav), { t: 'exit', nodeId: 'tn058' }, nav);
    expect(nav.shortestPath('tn037', 'tn058')!.length).toBeLessThan(best);
    expect(s.bestTraverse).toBe(best);
  });

  it('tracks exploration and draws only explored tunnels on the survey map', () => {
    const ex = new ExploreTracker(layout);
    expect(ex.visit(150, 40)).toBe(false); // void
    expect(ex.visit(150, 0, -4.3)).toBe(true);
    expect(ex.visit(151, 0, -4.3)).toBe(false);
    expect(ex.visit(184, 0, -4.7)).toBe(true);
    expect(ex.segments.size).toBe(1); expect(ex.nodes.has('tn069')).toBe(true);
    expect(ex.fraction).toBeGreaterThan(0); expect(ex.fraction).toBeLessThan(0.05);
    const copy = new ExploreTracker(layout);
    copy.restore(JSON.parse(JSON.stringify(ex)));
    expect([...copy.segments]).toEqual([...ex.segments]);
    const calls: string[] = [];
    const strokes: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (t, k: string) => (k in t ? t[k] : (...a: unknown[]) => { calls.push(k); if (k === 'stroke') strokes.push(String(t.strokeStyle)); return a.length; }),
      set: (t, k: string, v) => { t[k] = v; return true; },
    }) as unknown as MapCtx;
    expect(drawTunnelMap(ctx, layout, 512, 512, { explored: ex, player: { x: 150, z: 0, yaw: 0 } })).toBe(1);
    expect(strokes.filter((s) => s === '#ffb347').length).toBe(1);           // the one explored trunk
    expect(strokes.filter((s) => s === '#2a3a42').length).toBe(layout.segs.length - 1); // the rest dashed
    expect(drawTunnelMap(ctx, layout, 512, 512, {})).toBe(layout.segs.length); // debug: everything
    expect(calls).toContain('fillText');
    const pr = mapProjection(layout, 512, 512);
    for (const n of layout.nodes) {
      const x = pr.ox + n.node.pos[0] * pr.scale, y = pr.oy + n.node.pos[1] * pr.scale;
      expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(512);
      expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(512);
    }
  });
});
