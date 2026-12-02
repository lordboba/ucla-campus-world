// stadiumReturn feature — getting back to campus from the Rose Bowl and Jackie Robinson Stadium is easy:
//   - RETURN POINTS: the zone's bus stops, i.e. its own shuttle stop plus the extra ones outside every gate
//     (shared/returnPoints.ts, appended to Zone.busStops by world/loader.ts — so each has the stop sign, the label,
//     E -> the bus destination picker with "UCLA campus" and the campus stops, and the dots on minimap / full map,
//     and the server counts it as a real stop). This file adds a light pillar over each (seen from across the car
//     park) and a labelled marker on the full map;
//   - "Back to campus" — one input: a button on the Esc menu's first page and on the full map (shown only in those
//     zones) and __game.backToCampus(). Outdoors: the player is put at the nearest return point (an explicit teleport
//     for the server when it is further than a few metres) and rides the bus to UCLA from there (the normal, skippable
//     2–3 s ride). From inside a building the player steps out first;
//   - the arrival toast of a ride to either zone says how to get back (bus/travel.ts).
import * as THREE from 'three';
import { RETURN_STOPS, RETURN_ZONES } from '../../../../shared/returnPoints.ts';
import type { BusStop, ZoneId } from '../../../../shared/types.ts';
import type { BusTravel } from '../../bus/travel.ts';
import type { AppContext, ZoneWorld } from '../context.ts';
import { baseballLayout } from '../../landmarks/jackieRobinson.ts';
import { bowlVia, type BowlTunnel } from '../../game/waypoints.ts';
import { landmarksFor } from '../../world/landmarks.ts';

export interface StadiumReturnService {
  /** Return points of a zone (its bus stops), nearest to the player first when it is the current zone. */
  points(zone?: ZoneId): Array<{ id: string; name: string; pos: [number, number]; extra: boolean; dist: number | null }>;
  /** Ride back to UCLA from the nearest return point. Resolves true when the player stands on campus. */
  backToCampus(): Promise<boolean>;
  /** The return point with the shortest WALK from where the player stands (from the Rose Bowl field: via a field stair and its tunnel). */
  nearestOnFoot(): { id: string; name: string; pos: [number, number]; extra: boolean; dist: number | null } | null;
}
export const stadiumReturnService = (ctx: AppContext): StadiumReturnService | undefined => ctx.services.get('stadiumReturn') as StadiumReturnService | undefined;

const isReturnZone = (z: ZoneId): boolean => RETURN_ZONES.includes(z);

export function register(ctx: AppContext): void {
  const { game, interiors } = ctx;
  const travel = ctx.services.get('travel') as BusTravel | undefined;

  // ------------------------------------------------------------------ beacons + map markers
  const beaconMat = new THREE.MeshBasicMaterial({ color: '#4fb4ff', transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false });
  const gateMat = new THREE.MeshBasicMaterial({ color: '#ffd100', transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false });
  const beaconGeo = new THREE.CylinderGeometry(0.9, 0.9, 60, 10, 1, true);
  beaconGeo.translate(0, 30, 0);
  const done = new Set<ZoneId>();
  ctx.onZone((world: ZoneWorld) => {
    const zone = world.zone.id, scene = game.exterior(zone);
    if (!isReturnZone(zone) || done.has(zone) || !scene) return;
    done.add(zone);
    const group = new THREE.Group();
    group.name = 'return-beacons';
    for (const s of world.zone.busStops) {
      const m = new THREE.Mesh(beaconGeo, beaconMat);
      m.position.set(s.pos[0], world.terrainAt(s.pos[0], s.pos[1]) + 3.2, s.pos[1]);
      m.matrixAutoUpdate = false; m.updateMatrix();
      group.add(m);
      game.ui.fullmap.markers.push({ id: `return:${s.id}`, zone, x: s.pos[0], z: s.pos[1], label: 'Bus to campus' });
    }
    scene.scene.add(group);
    // Jackie Robinson Stadium: the two field entrances (gate + ramp at the end of each stand) get a gold pillar
    // and a map marker, so the way INTO the ballpark is as findable as the way back to campus
    if (zone === 'jrs') void fetch('./world/jrs-site.json').then((r) => (r.ok ? r.json() : null)).then((site: { home?: [number, number]; facing?: number } | null) => {
      if (!site || !Array.isArray(site.home)) return;
      const gates = new THREE.Group();
      gates.name = 'field-gate-beacons';
      const layout = baseballLayout(site.home, site.facing);
      // the pillar and the map marker stand where the ramp meets the ground (the place to step on), found on the
      // built world: the first point down the ramp where the terrain is the walking surface again
      const place = (tries: number): void => {
        const surf = (x: number, z: number): number | undefined => { let y: number | undefined; for (const f of world.surfaces) { const v = f(x, z, Infinity); if (v !== undefined && (y === undefined || v > y)) y = v; } return y; };
        if (surf(layout.gates[0]!.pos[0], layout.gates[0]!.pos[1]) === undefined && tries > 0) { setTimeout(() => place(tries - 1), 500); return; }
        for (const g of layout.gates) {
          let x = g.foot[0], z = g.foot[1];
          for (let i = 1; i <= 44; i++) {
            const t = i / 44, px = g.pos[0] + (g.foot[0] - g.pos[0]) * t, pz = g.pos[1] + (g.foot[1] - g.pos[1]) * t, sy = surf(px, pz);
            if (sy === undefined || world.terrainAt(px, pz) >= sy - 0.05) { x = px; z = pz; break; }
          }
          const m = new THREE.Mesh(beaconGeo, gateMat);
          m.position.set(x, world.terrainAt(x, z) + 3.2, z);
          m.matrixAutoUpdate = false; m.updateMatrix();
          gates.add(m);
          game.ui.fullmap.markers.push({ id: `gate:jrs-${g.side}`, zone, x, z, label: 'Field entrance (ramp)' });
        }
      };
      place(40);
      scene.scene.add(gates);
    }).catch(() => { /* no site file: the ballpark is not built either */ });
  });
  game.addSystem(() => { if (isReturnZone(game.state.zone)) beaconMat.opacity = 0.3 + 0.12 * Math.sin(performance.now() / 400); });

  // ------------------------------------------------------------------ Rose Bowl: guidance goes through a gate tunnel
  // (the bowl has no other way in or out on foot: a straight line to a seat / the kicking tee / a shuttle stop ends at
  // the facade or the field wall). The tunnels are the stadium model's own (manifest `tunnels`, loaded with the zone).
  let bowl: readonly BowlTunnel[] | null = null;
  /**
   * Ways up from the field: the grass lies a wall's height below the stands and only a few aisle stairs lead up
   * (the straight line to a tunnel ends at the field wall). They are found once on the built scene by a flood fill
   * from the field centre with the walker's own rules (collider + climb limit, as in e2e/return.cjs): the fill's
   * path to each tunnel's inner end gives the stair (`foot` = where that path leaves the grass) and the way up it.
   * The fill runs a few milliseconds per frame after arriving in the zone; a request before it is done finishes it.
   */
  interface FieldExit { foot: [number, number]; path: [number, number][]; len: number; t: BowlTunnel }
  let fieldExits: FieldExit[] | null = null;
  let fieldY = 0;
  const FC = 0.5, FR = 100, FN = Math.round((2 * FR) / FC) + 1;
  let flood: { parent: Int32Array; Y: Float32Array; queue: Int32Array; qh: number; qt: number } | null = null;
  const cell = (x: number, z: number): number => Math.round((z + FR) / FC) * FN + Math.round((x + FR) / FC);
  const loadBowl = (): readonly BowlTunnel[] | null => {
    if (bowl) return bowl;
    const z0 = game.zoneData('rosebowl');
    const t = z0 ? landmarksFor('rosebowl', z0.buildings.map((b) => b.id)).find((l) => (l.tunnels?.length ?? 0) > 0)?.tunnels : undefined;
    if (!t) return null;
    bowl = t.map((q) => ({ a: [q.a[0], q.a[1]] as [number, number], b: [q.b[0], q.b[1]] as [number, number], open: q.open }));
    return bowl;
  };
  /** Advance the fill for at most `ms` milliseconds (Infinity = to the end). True when the exits are known. */
  const stepFlood = (ms: number): boolean => {
    if (fieldExits) return true;
    const scene = game.exterior('rosebowl'), tunnels = loadBowl(), probe = game.player.groundProbe;
    if (!scene || game.scenes.current !== scene || !tunnels || !probe) return false;
    const col = scene.collider, pt = { x: 0, z: 0 };
    if (!flood) {
      flood = { parent: new Int32Array(FN * FN).fill(-1), Y: new Float32Array(FN * FN), queue: new Int32Array(FN * FN), qh: 0, qt: 0 };
      const s0 = cell(0, 0);
      fieldY = probe(0, 0, Infinity);
      flood.parent[s0] = s0; flood.Y[s0] = fieldY; flood.queue[flood.qt++] = s0;
    }
    const f = flood, t0 = performance.now();
    let n = 0;
    while (f.qh < f.qt) {
      if ((++n & 63) === 0 && performance.now() - t0 > ms) return false;
      const i = f.queue[f.qh++]!, ix = i % FN, iz = Math.floor(i / FN), ax = ix * FC - FR, az = iz * FC - FR, y = f.Y[i]!;
      for (let k = 0; k < 8; k++) {
        const dx = k < 3 ? -1 : k < 5 ? 0 : 1, dz = k < 3 ? k - 1 : k === 3 ? -1 : k === 4 ? 1 : k - 6;
        const jx = ix + dx, jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= FN || jz >= FN) continue;
        const j = jz * FN + jx;
        if (f.parent[j] !== -1) continue;
        const bx = ax + dx * FC, bz = az + dz * FC;
        pt.x = bx; pt.z = bz; col.resolveCircle(pt, 0.4, y);
        if (Math.hypot(pt.x - bx, pt.z - bz) > 0.02) continue;
        const gb = probe(bx, bz, y);
        if (gb > y) { const q = 0.5 / (Math.hypot(dx, dz) * FC); if (gb - probe(bx - dx * FC * q, bz - dz * FC * q, y) > 0.9) continue; }
        pt.x = bx; pt.z = bz; col.resolveCircle(pt, 0.4, gb);
        if (Math.hypot(pt.x - bx, pt.z - bz) > 0.02) continue;
        f.Y[j] = gb; f.parent[j] = i; f.queue[f.qt++] = j;
      }
    }
    const out: FieldExit[] = [];
    for (const t of tunnels) {
      if (t.open === false) continue;
      let end = -1;
      for (let r = 0; r <= 3 && end < 0; r++) for (let dz = -r; dz <= r && end < 0; dz++) for (let dx = -r; dx <= r; dx++) { const c = cell(t.a[0] + dx * FC, t.a[1] + dz * FC); if (c >= 0 && c < f.parent.length && f.parent[c] !== -1) { end = c; break; } }
      if (end < 0) continue;
      const chain: number[] = [];
      for (let c = end, g = 0; g < 4000; g++) { chain.push(c); const p = f.parent[c]!; if (p === c) break; c = p; }
      chain.reverse();
      const first = chain.findIndex((c) => f.Y[c]! > fieldY + 0.3);
      if (first < 0) continue;
      const xz = (c: number): [number, number] => [(c % FN) * FC - FR, Math.floor(c / FN) * FC - FR];
      const from = Math.max(0, first - 3), path: [number, number][] = [];
      for (let k = from; k < chain.length; k += 4) path.push(xz(chain[k]!));
      path.push([t.a[0], t.a[1]]);
      let len = 0;
      for (let k = 1; k < path.length; k++) len += Math.hypot(path[k]![0] - path[k - 1]![0], path[k]![1] - path[k - 1]![1]);
      out.push({ foot: path[0]!, path, len, t });
    }
    fieldExits = out;
    flood = null;
    return true;
  };
  const loadFieldExits = (): FieldExit[] | null => (stepFlood(Infinity) ? fieldExits : null);
  game.addSystem(() => { if (!fieldExits && game.state.zone === 'rosebowl' && !game.state.interior) stepFlood(5); });
  /** From the grass: the field stair that gives the shortest way to (tx, tz) outside; null when not on the field. */
  const fieldExit = (x: number, z: number, tx: number, tz: number): FieldExit | null => {
    const exits = loadFieldExits();
    if (!exits || exits.length === 0 || game.state.pos[1] > fieldY + 0.6) return null;
    let best: FieldExit | null = null, bd = Infinity;
    for (const e of exits) {
      const d = Math.hypot(e.foot[0] - x, e.foot[1] - z) + e.len + Math.hypot(e.t.b[0] - e.t.a[0], e.t.b[1] - e.t.a[1]) + Math.hypot(tx - e.t.b[0], tz - e.t.b[1]);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  };
  /** On a field stair / in the rows above it: the point a few metres further up the nearest known way out. */
  const upTheStair = (x: number, z: number): [number, number] | null => {
    if (!fieldExits) return null;
    let best: [number, number] | null = null, bd = 3.5;
    for (const e of fieldExits) for (let k = 0; k < e.path.length - 1; k++) {
      const d = Math.hypot(e.path[k]![0] - x, e.path[k]![1] - z);
      if (d < bd) { bd = d; best = e.path[Math.min(e.path.length - 1, k + 3)]!; }
    }
    return best;
  };
  ctx.gameplay.guidance.outdoorVia.push((w, x, z) => {
    if (game.state.zone !== 'rosebowl' || w.zone !== 'rosebowl') return null;
    const tunnels = loadBowl();
    if (!tunnels) return null;
    const v = bowlVia(tunnels, w, x, z);
    if (!v) return null;
    if (!v.entering) {
      // standing on the grass: first to the foot of a field stair; on it: up, a few metres at a time, to its tunnel
      const text = `Way off the field: up these steps, then out through the tunnel to ${w.label}`;
      const e = fieldExit(x, z, w.x, w.z);
      if (e && Math.hypot(e.foot[0] - x, e.foot[1] - z) > 2.5) return { x: e.foot[0], z: e.foot[1], text };
      const up = upTheStair(x, z);
      if (up) return { x: up[0], z: up[1], text };
    }
    return { x: v.x, z: v.z, text: v.entering ? `Walk in through this tunnel to ${w.label}` : `Way out: through this tunnel to ${w.label}` };
  });

  // ------------------------------------------------------------------ back to campus
  const nearest = (): { stop: BusStop; dist: number } | null => {
    const zone = game.currentZone(), p = game.state.pos;
    let best: BusStop | null = null, bd = Infinity;
    for (const s of zone?.busStops ?? []) { const d = Math.hypot(s.pos[0] - p[0], s.pos[1] - p[2]); if (d < bd) { bd = d; best = s; } }
    return best ? { stop: best, dist: bd } : null;
  };
  let busy = false;
  const backToCampus = async (): Promise<boolean> => {
    const s = game.state;
    if (busy || !travel || travel.riding || !s.started || !isReturnZone(s.zone)) return false;
    busy = true;
    try {
      if (s.interior || s.room) { interiors.leaveRoom(); interiors.exitBuilding(); }
      if (s.interior) { game.bus.emit('ui:toast', { text: 'Step outside first. Then Back to campus works from anywhere here.', ms: 2800 }); return false; }
      const n = nearest();
      if (!n) return false;
      game.ui.fullmap.setOpen(false);
      // to the nearest return point (within a few metres of it nothing moves), then the ordinary bus ride
      if (n.dist > 6) game.teleport(n.stop.pos[0] + 1.2, n.stop.pos[1] + 1.2);
      game.bus.emit('ui:toast', { text: `Back to campus from ${n.stop.name}`, ms: 2200 });
      return await travel.ride('ucla', { from: n.stop });
    } finally { busy = false; }
  };

  // ------------------------------------------------------------------ menu + full map buttons (only in those zones)
  const mk = (id: string, cls: string): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button'; b.id = id; b.className = cls; b.textContent = 'Back to campus (bus)'; b.style.display = 'none';
    b.addEventListener('click', () => { ctx.gameplay.menu.setOpen(false, true); void backToCampus(); });
    return b;
  };
  const menuBtn = mk('menu-back-to-campus', 'gp-btn accent'), mapBtn = mk('map-back-to-campus', '');
  const resume = ctx.gameplay.menu.el.querySelector('#menu-resume');
  if (resume) resume.after(menuBtn); else ctx.gameplay.menu.el.append(menuBtn);
  const mapClose = game.ui.fullmap.el.querySelector('#map-clear');
  if (mapClose) mapClose.before(mapBtn); else game.ui.fullmap.el.append(mapBtn);
  const sync = (): void => { const on = isReturnZone(game.state.zone) && !travel?.riding; menuBtn.style.display = mapBtn.style.display = on ? '' : 'none'; };
  game.bus.on('scene:changed', sync);
  game.bus.on('ui:panel', sync);
  game.bus.on('ui:map', sync);
  sync();

  const service: StadiumReturnService = {
    points: (zone = game.state.zone) => {
      const z = game.zoneData(zone), p = game.state.pos, here = zone === game.state.zone;
      const extra = new Set((RETURN_STOPS[zone] ?? []).map((s) => s.id));
      return (z?.busStops ?? []).map((s) => ({ id: s.id, name: s.name, pos: [s.pos[0], s.pos[1]] as [number, number], extra: extra.has(s.id), dist: here ? Math.hypot(s.pos[0] - p[0], s.pos[1] - p[2]) : null }))
        .sort((a, b) => (a.dist ?? 0) - (b.dist ?? 0));
    },
    backToCampus,
    nearestOnFoot: () => {
      const pts = service.points(), p = game.state.pos;
      if (game.state.zone !== 'rosebowl' || pts.length === 0) return pts[0] ?? null;
      const exits = loadFieldExits();
      if (!exits || exits.length === 0 || p[1] > fieldY + 0.6) return pts[0] ?? null;
      let best = pts[0]!, bd = Infinity;
      for (const s of pts) { const e = fieldExit(p[0], p[2], s.pos[0], s.pos[1]); if (!e) continue; const d = Math.hypot(e.foot[0] - p[0], e.foot[1] - p[2]) + e.len + Math.hypot(s.pos[0] - e.t.b[0], s.pos[1] - e.t.b[1]); if (d < bd) { bd = d; best = s; } }
      return best;
    },
  };
  ctx.services.set('stadiumReturn', service);
  Object.assign(ctx.testApi, {
    /** Return points of a zone: [{ id, name, pos, extra (a gate stop of shared/returnPoints.ts), dist }]. */
    returnPoints: (zone?: ZoneId) => service.points(zone),
    /** The "Back to campus" action (menu / map button): resolves true when the player stands at a UCLA stop. */
    backToCampus: () => backToCampus(),
    /** Rose Bowl: the ways up from the field found on the built scene ([{ foot, a, b }]); null before the scene is current. */
    fieldExits: () => loadFieldExits()?.map((e) => ({ foot: e.foot, a: e.t.a, b: e.t.b, len: Math.round(e.len), points: e.path.length })) ?? null,
  });
}
