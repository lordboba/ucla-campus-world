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

export interface StadiumReturnService {
  /** Return points of a zone (its bus stops), nearest to the player first when it is the current zone. */
  points(zone?: ZoneId): Array<{ id: string; name: string; pos: [number, number]; extra: boolean; dist: number | null }>;
  /** Ride back to UCLA from the nearest return point. Resolves true when the player stands on campus. */
  backToCampus(): Promise<boolean>;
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
      for (const g of baseballLayout(site.home, site.facing).gates) {
        const m = new THREE.Mesh(beaconGeo, gateMat);
        m.position.set(g.pos[0], world.terrainAt(g.pos[0], g.pos[1]) + 3.2, g.pos[1]);
        m.matrixAutoUpdate = false; m.updateMatrix();
        gates.add(m);
        game.ui.fullmap.markers.push({ id: `gate:jrs-${g.side}`, zone, x: g.pos[0], z: g.pos[1], label: 'Field entrance' });
      }
      scene.scene.add(gates);
    }).catch(() => { /* no site file: the ballpark is not built either */ });
  });
  game.addSystem(() => { if (isReturnZone(game.state.zone)) beaconMat.opacity = 0.3 + 0.12 * Math.sin(performance.now() / 400); });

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
      if (s.interior) { game.bus.emit('ui:toast', { text: 'Step outside first — then Back to campus works from anywhere here', ms: 2800 }); return false; }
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
  };
  ctx.services.set('stadiumReturn', service);
  Object.assign(ctx.testApi, {
    /** Return points of a zone: [{ id, name, pos, extra (a gate stop of shared/returnPoints.ts), dist }]. */
    returnPoints: (zone?: ZoneId) => service.points(zone),
    /** The "Back to campus" action (menu / map button): resolves true when the player stands at a UCLA stop. */
    backToCampus: () => backToCampus(),
  });
}
