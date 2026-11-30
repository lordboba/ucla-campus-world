import { describe, expect, it } from 'vitest';
import { pointInRing } from '../../src/core/math.ts';
import { makeBuildingLocator, TunnelNav } from '../../src/tunnels/nav.ts';
import { directionLines, exitName, nodeSignLines, shortDisclaimer, tunnelDisclaimer, TunnelSignage, wrapText } from '../../src/tunnels/signage.ts';
import { buildTunnelLayout } from '../../src/tunnels/layout.ts';
import { fixtureFile, real, realFile, uclaZone } from './_real.ts';

describe('tunnel navigation graph', () => {
  const { layout, nav } = real();

  it('finds shortest paths that are valid walks and symmetric in length', () => {
    const p = nav.shortestPath('tn001', 'tn164')!;
    const q = nav.shortestPath('tn164', 'tn001')!;
    expect(p.length).toBeCloseTo(q.length, 6);
    expect(p.nodes[0]).toBe('tn001'); expect(p.nodes[p.nodes.length - 1]).toBe('tn164');
    expect(p.segments.length).toBe(p.nodes.length - 1);
    let sum = 0;
    p.segments.forEach((sid, i) => {
      const s = realFile.segments.find((x) => x.id === sid)!;
      expect([s.a, s.b].sort()).toEqual([p.nodes[i], p.nodes[i + 1]].sort());
      sum += s.length;
    });
    expect(sum).toBeCloseTo(p.length, 6);
    expect(nav.shortestPath('tn001', 'tn001')).toEqual({ nodes: ['tn001'], segments: [], length: 0 });
    expect(nav.shortestPath('tn001', 'nope')).toBeNull();
  });

  it('obeys the triangle inequality between sampled nodes', () => {
    const ids = ['tn008', 'tn069', 'tn127', 'tn147', 'tn022', 'tn097'];
    for (const a of ids) for (const b of ids) for (const c of ids) {
      expect(nav.shortestPath(a, c)!.length).toBeLessThanOrEqual(nav.shortestPath(a, b)!.length + nav.shortestPath(b, c)!.length + 1e-6);
    }
  });

  it('nearest exit through a junction arm leaves by that arm and never comes back through the junction', () => {
    let arms = 0;
    const deadArms: string[] = [];
    for (const n of layout.nodes) {
      if (n.arms.length < 3) continue;
      const free = nav.nearestExit(n.node.id)!;
      let best = Infinity;
      for (const arm of n.arms) {
        const seg = layout.segs[arm.seg].seg;
        const e = nav.nearestExit(n.node.id, seg.id);
        arms++;
        if (!e) { deadArms.push(`${n.node.id}>${seg.id}`); continue; } // nothing but dead ends that way
        expect(e.path.segments[0]).toBe(seg.id);
        expect(e.path.nodes[0]).toBe(n.node.id);
        expect(e.path.nodes.slice(1)).not.toContain(n.node.id);
        expect(e.node.kind).toBe('access');
        best = Math.min(best, e.distance);
      }
      // the best arm is at least as good as the unconstrained answer (equal unless the junction itself is an exit)
      if (n.node.kind !== 'access') expect(best).toBeCloseTo(free.distance, 6);
    }
    expect(arms).toBeGreaterThan(200);
    // only stubs with nothing but dead ends beyond them have no exit (checked with an independent flood fill)
    expect(deadArms.length).toBeGreaterThanOrEqual(8);
    for (const d of deadArms) {
      const [from, segId] = d.split('>');
      const first = realFile.segments.find((x) => x.id === segId)!;
      const seen = new Set<string>([from]), todo = [first.a === from ? first.b : first.a];
      while (todo.length) {
        const id = todo.pop()!;
        if (seen.has(id)) continue;
        seen.add(id);
        expect(realFile.nodes.find((x) => x.id === id)!.kind, d).not.toBe('access');
        for (const sg of realFile.segments) { if (sg.a === id) todo.push(sg.b); else if (sg.b === id) todo.push(sg.a); }
      }
    }
  });

  it('locates points and knows which building is above (real footprints from world/ucla.json)', () => {
    const withBuildings = new TunnelNav(layout, makeBuildingLocator(uclaZone.buildings));
    let doors = 0, hits = 0;
    for (const n of layout.nodes) {
      if (n.node.accessKind !== 'basement-door') continue;
      doors++;
      const b = withBuildings.buildingAbove(n.node.pos[0], n.node.pos[1]);
      const target = uclaZone.buildings.find((x) => x.id === n.node.buildingId);
      // the door is "just inside" its building; accept the building itself or an overlapping named part of it
      if (b && (b.id === n.node.buildingId || (target && pointInRing(n.node.pos[0], n.node.pos[1], target.footprint)))) hits++;
      // fallback mode (no footprints) answers from the node's own buildingId
      expect(nav.buildingAbove(n.node.pos[0], n.node.pos[1])!.id).toBe(n.node.buildingId);
    }
    expect(doors).toBe(55);
    expect(hits).toBeGreaterThanOrEqual(50);
    expect(nav.buildingAbove(-700, -800)).toBeNull();
    const loc = nav.locate(150, 0, -4.3)!;
    expect(loc.segmentId).toBeDefined();
    expect(loc.inNode).toBe(false);
    expect(nav.locate(184, 0)!).toMatchObject({ nodeId: 'tn069', inNode: true });
    expect(nav.locate(150, 40)).toBeNull();
    expect(nav.nearestAccessToSurface(324, -636)!.id).toBe('tn001');
    expect(nav.accessForBuilding('way/422876598').map((n) => n.id)).toEqual(['tn003']);
  });
});

describe('tunnel signage', () => {
  const { layout, nav } = real();
  const signage = new TunnelSignage(layout, nav);

  it('every labelled node gets a name sign with text; every access node gets the entrance notice', () => {
    for (const n of layout.nodes) {
      const signs = signage.nodeSigns[n.index];
      const label = signs.find((s) => s.id === `label:${n.node.id}`);
      expect(n.node.label, n.node.id).toBeTruthy();
      expect(label, n.node.id).toBeDefined();
      expect(label!.lines.length).toBeGreaterThan(0);
      for (const l of label!.lines) { expect(l.trim().length).toBeGreaterThan(0); expect(l).toBe(l.toUpperCase()); }
      expect(label!.lines.join(' ').replace(/[^A-Z0-9]/g, '')).toContain(n.node.label!.replace(/\(daylight\)/i, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12));
      const notice = signs.find((s) => s.id === `notice:${n.node.id}`);
      if (n.node.kind === 'access') {
        expect(notice, n.node.id).toBeDefined();
        const text = notice!.lines.join(' ');
        expect(text).toMatch(/IMAGINATIVE APPROXIMATION/);
        expect(text).toMatch(/NOT THE REAL UCLA/);
      } else expect(notice).toBeUndefined();
    }
    expect(signage.all().filter((s) => s.style === 'notice').length).toBe(79);
  });

  it('places every sign on a wall face or on the floor of walkable space', () => {
    for (const s of signage.all()) {
      expect(s.w, s.id).toBeGreaterThan(0.2); expect(s.h, s.id).toBeGreaterThan(0.1);
      expect(Math.hypot(s.nx, s.nz), s.id).toBeCloseTo(1, 6);
      if (s.floor) {
        expect(layout.insideWalkable(s.x, s.z, s.y - 0.5, s.y + 0.5), s.id).toBe(true);
        expect(Math.abs(layout.floorAt(s.x, s.z, s.y) - s.y), s.id).toBeLessThan(0.05);
      } else {
        // just in front of the sign is inside the tunnel, just behind it is solid
        expect(layout.insideWalkable(s.x + s.nx * 0.15, s.z + s.nz * 0.15, s.y - 2.5, s.y + 0.5), s.id).toBe(true);
        expect(layout.insideWalkable(s.x - s.nx * 0.15, s.z - s.nz * 0.15, s.y - 2.5, s.y + 0.5), s.id).toBe(false);
      }
    }
  });

  it('stencils exit distances on every arm of every junction, matching the nav graph', () => {
    const dirs = signage.all().filter((s) => s.id.startsWith('dir:'));
    expect(dirs.length).toBeGreaterThan(180);
    for (const s of dirs) {
      const [, nodeId, ...rest] = s.id.split(':');
      const segId = rest.join(':');
      const e = nav.nearestExit(nodeId, segId);
      if (!e) { expect(s.lines).toEqual(['NO EXIT', 'THIS WAY']); continue; }
      expect(s.lines[0]).toBe(`↑ EXIT ${Math.max(1, Math.round(e.distance))} M`);
      expect(s.lines.slice(1).join(' ')).toBe(wrapText(exitName(e.node), 22).slice(0, 2).join(' '));
    }
    expect(directionLines(nav, 'tn069', 'nope')).toEqual([]);
  });

  it('names trunks on the wall and words labels sensibly', () => {
    const names = signage.all().filter((s) => s.id.startsWith('name:'));
    expect(names.some((s) => s.lines.join(' ') === 'BRUIN WALK TRUNK')).toBe(true);
    expect(names.some((s) => s.lines.join(' ').includes('STRATHMORE PLACE UNDERPASS'))).toBe(true);
    expect(nodeSignLines({ id: 'x', pos: [0, 0], y: 0, kind: 'access', label: '↑ Boelter Hall' })).toEqual(['↑ BOELTER HALL']);
    expect(nodeSignLines({ id: 'x', pos: [0, 0], y: 0, kind: 'junction', label: 'Bruin Walk Trunk / Royce Hall lateral' })).toEqual(['BRUIN WALK TRUNK', 'ROYCE HALL LATERAL']);
    expect(nodeSignLines({ id: 'x', pos: [0, 0], y: 0, kind: 'junction' })).toEqual([]);
    expect(exitName({ id: 'x', pos: [0, 0], y: 0, kind: 'access', label: '↑ Dickson Court (hatch)' })).toBe('DICKSON COURT HATCH');
    expect(exitName({ id: 'x', pos: [0, 0], y: 0, kind: 'access', label: '↑ pedestrian tunnel portal (daylight)' })).toBe('PEDESTRIAN TUNNEL PORTAL');
  });

  it('exports the disclaimer: full text for credits, a short form for signs, a fallback for unknown wording', () => {
    expect(tunnelDisclaimer(realFile)).toContain(realFile.disclaimer);
    expect(tunnelDisclaimer(realFile)).toContain('OpenStreetMap');
    expect(shortDisclaimer(realFile).join(' ')).toMatch(/NOT THE REAL UCLA UTILITY TUNNEL LAYOUT/);
    expect(shortDisclaimer(realFile, true).join(' ')).toMatch(/UNDERPASS IS REAL/);
    const odd = { ...realFile, disclaimer: 'Made-up tunnels for fun. Second sentence.' };
    expect(shortDisclaimer(odd)).toEqual(['NOTICE', 'MADE-UP TUNNELS FOR FUN.']);
    for (const l of shortDisclaimer(realFile)) expect(l.length).toBeLessThanOrEqual(30);
  });

  it('works on the fixture too (floor stencil where a node has no wall)', () => {
    const lay = buildTunnelLayout(fixtureFile());
    const sg = new TunnelSignage(lay, new TunnelNav(lay));
    expect(sg.nodeSigns[lay.nodeIndex.get('a')!].map((s) => s.id).sort()).toEqual(['label:a', 'notice:a']);
    expect(sg.all().filter((s) => s.id.startsWith('dir:j:')).length).toBe(3);
  });
});
