// Validator of a compiled signature interior (pure; unit tested; run over every
// registered building by scripts/check-interiors.ts). Returns human-readable
// errors (must be fixed) and warnings (worth a look).

import type { Classroom } from '../../../../shared/types.ts';
import { SIG_MAX_CLIMB } from './author.ts';
import { boundsOf, inPoly, inPolyTol, isSimple, nearestEdge, signedArea, type Vec2 } from './geom.ts';
import { buildWorld, type SignatureWorld } from './nav.ts';
import { floorAnchors } from './compat.ts';
import type { SignatureLayout } from './types.ts';

export interface ValidationReport {
  errors: string[];
  warnings: string[];
  stats: { spaces: number; floors: number[]; stairs: number; openings: number; parts: number; solids: number; lights: number; classroomDoors: number; navNodes: number; freeNodes: number; reachableNodes: number };
}

/** Width a player needs to pass a doorway (capsule 0.8 m). */
const PASS_W = 0.8;

/**
 * Solids standing in a doorway: a box `w` wide (along u) and `d` deep each side of the line through `at` (normal n),
 * sampled in lanes every 0.1 m. The doorway is blocked only when no run of clear lanes is at least
 * min(PASS_W, w - 0.2) wide, so piers of an arcade() or columns inside a wide opening are fine as long as
 * a bay stays passable. Returns the solids that block it (empty when passable).
 */
function doorwayHits(L: SignatureLayout, at: Vec2, u: Vec2, n: Vec2, w: number, d: number, y0: number, y1: number): string[] {
  const near = L.solids.filter((s) => {
    if (s.top <= y0 + 0.05 || s.bottom >= y1) return false;
    const b = boundsOf(s.pts);
    return !(b.maxX < at[0] - w - d || b.minX > at[0] + w + d || b.maxZ < at[1] - w - d || b.minZ > at[1] + w + d);
  });
  if (!near.length) return [];
  const hits = new Set<string>(), lanes: boolean[] = [];
  for (let a = -w / 2 + 0.05; a <= w / 2 - 0.05 + 1e-6; a += 0.1) {
    let clear = true;
    for (const s of near) for (let c = -d; c <= d + 1e-6; c += 0.2) {
      const x = at[0] + u[0] * a + n[0] * c, z = at[1] + u[1] * a + n[1] * c;
      if (inPoly(x, z, s.pts)) { clear = false; hits.add(`${s.tag} (${s.space})`); break; }
    }
    lanes.push(clear);
  }
  let run = 0, best = 0;
  for (const c of lanes) { run = c ? run + 1 : 0; best = Math.max(best, run); }
  return best * 0.1 + 1e-6 >= Math.min(PASS_W, w - 0.2) ? [] : [...hits];
}

export function validateSignature(L: SignatureLayout, opts: { classrooms?: readonly Classroom[]; world?: SignatureWorld } = {}): ValidationReport {
  const errors: string[] = [...L.authorErrors], warnings: string[] = [];
  const W = opts.world ?? buildWorld(L);
  const { nav, surfaces } = W;
  const byId = new Map(L.spaces.map((s) => [s.id, s]));

  // ---- outlines ----
  const ids = new Set<string>();
  for (const s of L.spaces) {
    if (ids.has(s.id)) errors.push(`duplicate space id ${s.id}`);
    ids.add(s.id);
    if (s.pts.length < 3 || signedArea(s.pts) < 0.5) errors.push(`space ${s.id}: degenerate outline`);
    else if (!isSimple(s.pts)) errors.push(`space ${s.id}: outline crosses itself`);
    if (!(s.height > 1.9)) errors.push(`space ${s.id}: height ${s.height} m is too low to walk in`);
    if (!s.name.trim()) errors.push(`space ${s.id}: empty name`);
  }
  const floors = [...new Set(L.spaces.map((s) => s.floor))].sort((a, b) => a - b);
  for (let i = 1; i < floors.length; i++) if (floors[i] !== floors[i - 1] + 1) errors.push(`floors are not contiguous: ${floors.join(', ')} (add a space on every storey in between)`);
  if (!L.entrances.length) errors.push('no entrance (Author.entrance)');

  // ---- nodes per space ----
  const spaceNodes = new Map<string, number[]>();
  for (let k = 0; k < nav.nodeCount; k++) {
    if (!nav.free[k]) continue;
    const [kind, i] = nav.surfaceOf(k);
    const id = kind === 'space' ? L.spaces[i].id : L.stairs[i].id;
    const list = spaceNodes.get(id);
    if (list) list.push(k); else spaceNodes.set(id, [k]);
  }

  // ---- entrances: spawn + reachability ----
  const spawnNodes: number[] = [], exitNodes: number[] = [];
  L.entrances.forEach((e, i) => {
    const sx = e.at[0] + e.inward[0] * 1.6, sz = e.at[1] + e.inward[1] * 1.6;
    const sp = nav.freeNodeNear(sx, sz, e.y, 0.5);
    if (sp < 0) errors.push(`entrance ${i} (${e.space}): spawn point (${sx.toFixed(1)}, ${sz.toFixed(1)}) is not walkable`);
    spawnNodes.push(sp);
    const ex = nav.freeNodeNear(e.at[0] + e.inward[0] * 1.0, e.at[1] + e.inward[1] * 1.0, e.y, 0.8);
    if (ex >= 0) exitNodes.push(ex);
    const g = surfaces.ground(sx, sz, e.y);
    if (!g || g.surface.id !== e.space) errors.push(`entrance ${i}: spawn point is not inside space ${e.space}`);
    const u: Vec2 = [-e.inward[1], e.inward[0]];
    for (const h of doorwayHits(L, e.at, u, e.inward, e.width, 1.4, e.y, e.y + 2.2)) errors.push(`entrance ${i}: ${h} blocks the doorway`);
  });
  const reach = spawnNodes.filter((n) => n >= 0).map((n) => nav.bfs([n]));
  const toExit = nav.bfs(exitNodes, true);
  let reachable = 0;
  if (reach.length) for (let k = 0; k < nav.nodeCount; k++) if (reach.every((d) => d[k] >= 0)) reachable++;
  const reachedFromAll = (k: number): boolean => reach.length > 0 && reach.every((d) => d[k] >= 0);

  for (const s of L.spaces) {
    const nodes = spaceNodes.get(s.id) ?? [];
    if (!nodes.length) { errors.push(`space ${s.id} (${s.name}): no walkable area (too small, or filled with solids)`); continue; }
    if (!nodes.some(reachedFromAll)) errors.push(`space ${s.id} (${s.name}): not reachable on foot from every entrance`);
    else if (!nodes.some((k) => toExit[k] >= 0)) errors.push(`space ${s.id} (${s.name}): no way back to an exit`);
  }

  // ---- doorways ----
  for (const o of L.openings) {
    if (o.kind === 'window') continue;
    const s = byId.get(o.spaces[0]);
    if (!s) continue;
    // edge direction at the opening
    let best = { d: Infinity, u: [1, 0] as Vec2 };
    for (let i = 0; i < s.pts.length; i++) {
      const a = s.pts[i], b = s.pts[(i + 1) % s.pts.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const t = Math.max(0, Math.min(1, ((o.at[0] - a[0]) * (b[0] - a[0]) + (o.at[1] - a[1]) * (b[1] - a[1])) / (len * len)));
      const d = Math.hypot(a[0] + (b[0] - a[0]) * t - o.at[0], a[1] + (b[1] - a[1]) * t - o.at[1]);
      if (d < best.d) best = { d, u: [(b[0] - a[0]) / len, (b[1] - a[1]) / len] };
    }
    const n: Vec2 = [-best.u[1], best.u[0]];
    for (const h of doorwayHits(L, o.at, best.u, n, o.width, 1.0, s.y + o.sill, s.y + o.sill + 2.2)) errors.push(`opening ${o.id} (${o.spaces.join(' ↔ ')}): ${h} blocks the doorway`);
    if (o.spaces.length === 2 && o.sill < 0.3 && o.width < 1.0) warnings.push(`opening ${o.id}: ${o.width} m is narrower than a player (0.8 m)`);
  }

  // ---- stairs ----
  for (const st of L.stairs) {
    const from = byId.get(st.from), to = byId.get(st.to);
    if (!from || !to) { errors.push(`${st.id}: unknown space`); continue; }
    const endPt: Vec2 = [st.start[0] + st.dir[0] * st.length, st.start[1] + st.dir[1] * st.length];
    for (const [sp, p, sgn, what] of [[from, st.start, -1, 'starts'], [to, endPt, 1, 'ends']] as const) {
      const q: Vec2 = [p[0] + st.dir[0] * 0.05 * sgn, p[1] + st.dir[1] * 0.05 * sgn];
      if (!inPolyTol(q[0], q[1], sp.pts, 0.03)) errors.push(`${st.id}: ${what} at (${p[0].toFixed(2)}, ${p[1].toFixed(2)}), ${nearestEdge(sp.pts, p[0], p[1]).d.toFixed(2)} m outside ${sp.id} — move start / change steps or run so the flight meets its floor`);
    }
    const bot: Vec2 = [st.start[0] - st.dir[0] * 0.45, st.start[1] - st.dir[1] * 0.45];
    const end: Vec2 = [st.start[0] + st.dir[0] * (st.length + 0.45), st.start[1] + st.dir[1] * (st.length + 0.45)];
    const gb = surfaces.ground(bot[0], bot[1], st.baseY), gt = surfaces.ground(end[0], end[1], st.topY);
    if (!gb || gb.surface.id !== st.from || Math.abs(gb.h - st.baseY) > 0.06) errors.push(`${st.id}: the bottom end does not stand on ${st.from} at y=${st.baseY} (found ${gb ? `${gb.surface.id} at ${gb.h.toFixed(2)}` : 'nothing'})`);
    if (!gt || gt.surface.id !== st.to || Math.abs(gt.h - st.topY) > 0.06) errors.push(`${st.id}: the top end does not land on ${st.to} at y=${st.topY} (found ${gt ? `${gt.surface.id} at ${gt.h.toFixed(2)}` : 'nothing'})`);
    const nb = nav.freeNodeNear(bot[0], bot[1], st.baseY, 0.7), nt = nav.freeNodeNear(end[0], end[1], st.topY, 0.7);
    if (nb < 0 || nt < 0) errors.push(`${st.id}: no free floor at its ${nb < 0 ? 'bottom' : 'top'} end`);
    else {
      if (nav.bfs([nb])[nt] < 0) errors.push(`${st.id}: cannot walk up from ${st.from} to ${st.to}`);
      if (nav.bfs([nt])[nb] < 0) errors.push(`${st.id}: cannot walk down from ${st.to} to ${st.from}`);
    }
    if (st.kind === 'stair' && Math.abs(st.topY - st.baseY) / st.steps > SIG_MAX_CLIMB) errors.push(`${st.id}: risers taller than a step`);
  }

  // ---- headroom over flights (nav does not know about ceilings) ----
  for (const st of L.stairs) {
    const low = new Map<string, number>();
    for (let t = 0; t <= 1.0001; t += 0.1) {
      const x = st.start[0] + st.dir[0] * st.length * t, z = st.start[1] + st.dir[1] * st.length * t, y = st.baseY + (st.topY - st.baseY) * t;
      for (const s of L.spaces) {
        if (s.id === st.from || s.id === st.to) continue;
        const clear = s.y - y;
        if (clear > 0.15 && clear < 2.1 && inPoly(x, z, s.pts)) low.set(s.id, Math.min(low.get(s.id) ?? Infinity, clear));
      }
    }
    for (const [id, c] of low) warnings.push(`${st.id}: runs under the floor of ${id} with ${c.toFixed(2)} m headroom (players walk into a ceiling)`);
  }

  // ---- classrooms ----
  const expected = opts.classrooms ?? L.classrooms;
  const count = new Map<string, number>();
  for (const d of L.doors) count.set(d.classroom.id, (count.get(d.classroom.id) ?? 0) + 1);
  const known = new Set<string>();
  for (const c of expected) {
    if (known.has(c.id)) continue;
    known.add(c.id);
    const n = count.get(c.id) ?? 0;
    if (n !== 1) { errors.push(`classroom ${c.id} has ${n} doors (needs exactly 1)`); continue; }
    const d = L.doors.find((x) => x.classroom.id === c.id)!;
    if (d.floor !== Math.round(c.floor)) errors.push(`classroom ${c.id}: door on floor ${d.floor}, the registrar says floor ${c.floor}`);
    const s = byId.get(d.space)!;
    const ox = d.at[0] + d.normal[0] * (s.wallT + 0.8), oz = d.at[1] + d.normal[1] * (s.wallT + 0.8);
    const k = nav.freeNodeNear(ox, oz, d.y, 0.6);
    if (k < 0) errors.push(`classroom ${c.id}: nobody can stand in front of its door (${ox.toFixed(1)}, ${oz.toFixed(1)})`);
    else if (!reachedFromAll(k)) errors.push(`classroom ${c.id}: its door is not reachable from every entrance`);
  }
  for (const id of count.keys()) if (!known.has(id)) errors.push(`door for classroom ${id}, which this building does not host`);

  // ---- floor anchors (elevator panel targets) ----
  for (const a of floorAnchors(L)) {
    const k = nav.freeNodeNear(a.x, a.z, a.y, 1.0);
    if (k < 0) errors.push(`floor ${a.floor}: the elevator / arrival point (${a.x.toFixed(1)}, ${a.z.toFixed(1)}) is not walkable`);
    else if (!reachedFromAll(k)) errors.push(`floor ${a.floor}: the elevator / arrival point is not reachable from the entrances`);
  }

  // ---- misc ----
  for (const p of L.plaques) if (nav.freeNodeNear(p.at[0], p.at[1], p.y, 1.0) < 0) warnings.push(`plaque "${p.fact.title}" cannot be read: no floor in front of it`);
  for (const s of L.sources) if (!/^https:\/\//.test(s.url)) warnings.push(`source "${s.label}" is not an https URL`);
  for (const s of L.spaces) for (const f of s.facts) if (f.source && !/^https:\/\//.test(f.source)) warnings.push(`fact "${f.title}" source is not an https URL`);
  if (L.lights.length === 0) warnings.push('no lights: the interior will look flat');

  let free = 0;
  for (let k = 0; k < nav.nodeCount; k++) free += nav.free[k];
  return {
    errors, warnings,
    stats: { spaces: L.spaces.length, floors, stairs: L.stairs.length, openings: L.openings.length, parts: L.parts.length, solids: L.solids.length, lights: L.lights.length, classroomDoors: L.doors.length, navNodes: nav.nodeCount, freeNodes: free, reachableNodes: reachable },
  };
}
