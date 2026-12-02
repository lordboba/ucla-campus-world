// Waypoint guidance: every frame turns state.waypoint into state.guide — the
// next concrete step in the coordinates of the ACTIVE scene:
//   other zone        → nearest bus stop ("Bus to UCLA — nearest stop: …")
//   outdoors          → the entrance of the target building / the map point
//   indoors           → elevator, "go to floor N, room X", the door, or "exit the building"
//                       (delegated to the interior system's guide(), which knows the floor plans)
// It also owns the 3D guide marker (a bobbing gold diamond + floor ring) shown
// wherever the exterior scene's own light-pillar beacon is not (indoors, at bus
// stops), clears waypoints that were reached, and builds waypoints for
// directory picks (goTo).

import * as THREE from 'three';
import type { Building } from '../../../shared/types.ts';
import type { Guide, Waypoint } from '../core/events.ts';
import type { DirectoryEntry } from '../data/campus.ts';
import { buildingDisplayName, isEnterable } from '../data/campus.ts';
import { importanceOf } from '../data/importance.ts';
import { disposeTree } from '../interior/signs.ts';
import { applyWaypoint, type GameplayCampus, type GameplayHost, type IndoorGuideProvider } from './host.ts';
import { buildingWaypoint, classroomWaypoint, nearerDoor, outdoorGuide, waypointReached } from './waypoints.ts';

export class Guidance {
  readonly marker: THREE.Group;
  private diamond: THREE.Mesh;
  private ring: THREE.Mesh;
  private pillar: THREE.Mesh;
  /** "x,z" of entrances[0] → building, to upgrade map clicks on a building into building waypoints. */
  private byEntrance = new Map<string, Building>();
  private offs: Array<() => void> = [];
  /**
   * Extra waypoint targets by id, asked before the campus index (feature modules: landmark rooms such as
   * "BOELTER-3420", off-campus rooms ...). Return null to fall through.
   */
  readonly extraTargets = new Map<string, (from: { x: number; z: number }) => Waypoint | null>();
  /**
   * Guidance for indoor spaces the interior system does not know (feature modules: the utility tunnels). Asked
   * in order while state.interior is set and the interior system has nothing to say; return null to pass.
   */
  readonly extraGuides: Array<(w: Waypoint) => Guide | null> = [];
  /**
   * Outdoor detours (feature modules: the stadium bowls are entered and left through gate tunnels only). Asked in
   * order while outdoors in the waypoint's zone; the first answer replaces the straight-line step.
   */
  readonly outdoorVia: Array<(w: Waypoint, x: number, z: number) => { x: number; z: number; text: string } | null> = [];

  constructor(private host: GameplayHost, private campus: GameplayCampus | null, private indoor: IndoorGuideProvider | null) {
    const gold = new THREE.MeshBasicMaterial({ color: '#ffd100', fog: false });
    const soft = new THREE.MeshBasicMaterial({ color: '#ffd100', transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.diamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.22), gold);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.62, 28).rotateX(-Math.PI / 2), soft);
    this.pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 6).translate(0, 0.5, 0), soft);
    this.marker = new THREE.Group();
    this.marker.name = 'guide-marker';
    this.marker.add(this.diamond, this.ring, this.pillar);
    this.marker.visible = false;

    if (campus) for (const b of campus.zone.buildings) { const e = b.entrances[0]; if (e && b.name) this.byEntrance.set(`${e[0]},${e[1]}`, b); }

    this.offs.push(host.bus.on('scene:changed', () => this.attach()));
    this.offs.push(host.bus.on('waypoint:changed', ({ waypoint }) => this.upgrade(waypoint)));
    this.offs.push(host.addSystem((_dt, now) => this.frame(now)));
    this.attach();
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.marker.removeFromParent();
    disposeTree(this.marker); // 3 geometries + 2 materials
    this.host.state.guide = null;
  }

  // ------------------------------------------------------------------ waypoints
  /** Waypoint to a directory entry, a Classroom.id or a Building.id (entrance nearest to the player). */
  waypointFor(target: DirectoryEntry | string): Waypoint | null {
    const c = this.campus;
    if (!c) return null;
    const s = this.host.state;
    // entrance choice only makes sense relative to a position on campus
    const from = s.zone === 'ucla' && !s.interior ? { x: s.pos[0], z: s.pos[2] } : { x: c.zone.spawn[0], z: c.zone.spawn[1] };
    const id = typeof target === 'string' ? target : target.id;
    const extra = this.extraTargets.get(id)?.(from);
    if (extra) return extra;
    const room = c.classroomById.get(id);
    if (room) {
      const host = c.hostBuilding(id);
      if (!host) return null;
      return classroomWaypoint(room, host, from, this.indoor?.locate(id)?.floor ?? room.floor);
    }
    const b = c.buildingById.get(id);
    if (!b) return null;
    const w = buildingWaypoint(b, buildingDisplayName(b), from);
    // exterior only (the enterable rule, data/campus.ts): a plain waypoint to the building, no "enter here" / indoor guidance
    // (a walk-in venue — Drake Stadium — is neither: the waypoint leads to its gate and that is the whole way in)
    if (!isEnterable(b)) { delete w.buildingId; if (!importanceOf(b).walkIn) w.label = `${w.label} (exterior only)`; }
    return w;
  }

  /** Set a waypoint to a building or classroom; returns it (null when the id is unknown). */
  goTo(target: DirectoryEntry | string, opts: { rush?: boolean; silent?: boolean } = {}): Waypoint | null {
    const w = this.waypointFor(target);
    if (!w) return null;
    if (opts.rush) w.rush = true;
    applyWaypoint(this.host, w);
    if (!opts.silent) {
      const where = w.classroomId ? ` — floor ${w.floor}, room ${w.room}` : '';
      this.host.bus.emit('ui:toast', { text: `Waypoint: ${w.label}${where}`, ms: 2200 });
    }
    return w;
  }

  clear(): void { if (this.host.state.waypoint) applyWaypoint(this.host, null); }

  /** A plain map waypoint that sits exactly on a named building's first entrance becomes a building waypoint. */
  private upgrade(w: Waypoint | null): void {
    if (!w || w.buildingId || w.zone !== 'ucla') return;
    const b = this.byEntrance.get(`${w.x},${w.z}`);
    if (b && isEnterable(b) && (w.label === b.name || w.label === b.code)) w.buildingId = b.id;
  }

  // ------------------------------------------------------------------ per frame
  private attach(): void {
    const cur = this.host.scenes.current;
    if (cur) cur.scene.add(this.marker);
  }

  /** The current guidance step (also stored in state.guide). */
  compute(): Guide | null {
    const { host } = this, s = host.state, w = s.waypoint;
    if (!w || !s.started) return null;
    const sceneId = host.scenes.current?.id ?? '';
    if (s.interior) {
      if (sceneId.startsWith('exterior:')) return null; // mid-transition
      const g = this.indoor?.guide(w) ?? null;
      if (g) {
        // say where the target is, not only what to do next: in the wrong room the next step is the door, and on the
        // wrong floor it is the lift — both read as dead ends without "…is on floor N" / the Floors key
        if (s.room && !g.arrived && w.classroomId && w.room) return { ...g, text: `Leave this room — ${w.label} is ${w.floor !== undefined ? `on floor ${w.floor}` : 'elsewhere in the building'}` };
        if (!g.arrived && /elevator or stairs$/.test(g.text)) return { ...g, text: `${g.text} (F: Floors)` };
        return g;
      }
      for (const fn of this.extraGuides) { const e = fn(w); if (e) return e; }
      return null;
    }
    if (!sceneId.startsWith('exterior:')) return null; // bus ride etc.
    // a place outside every zone (Clark Library): there is nowhere to walk to — say how to get there
    if (w.offCampus) return { text: `${w.label} is off campus — open the map (${(host.ui as { touch?: boolean }).touch ? 'Menu › Map' : 'M'}) and pick "${w.offCampus}"`, x: s.pos[0], y: s.pos[1], z: s.pos[2], arrived: false };
    let g = outdoorGuide(w, s.pos[0], s.pos[2], s.zone, host.currentZone()?.busStops ?? []);
    if (w.zone === s.zone && !g.arrived) for (const fn of this.outdoorVia) { const v = fn(w, s.pos[0], s.pos[2]); if (v) { g = { text: v.text, x: v.x, y: 0, z: v.z, arrived: false }; break; } }
    // stand the marker on the ground there (the campus is hilly)
    const cur = host.scenes.current as { groundAt?(x: number, z: number, fromY?: number): number } | null;
    return cur?.groundAt ? { ...g, y: cur.groundAt(g.x, g.z, Infinity) } : g;
  }

  private frame(now: number): void {
    const { host } = this, s = host.state;
    let w = s.waypoint;
    // rush / quest waypoints are cleared by their owners when the objective is done, not by proximity
    if (w && !w.rush && !w.quest && waypointReached(w, { zone: s.zone, interior: s.interior, room: s.room, x: s.pos[0], z: s.pos[2] })) {
      host.bus.emit('ui:toast', { text: `Arrived: ${w.label}`, ms: 2200 });
      applyWaypoint(host, null);
      w = null;
    }
    // outdoors a building waypoint stands on the door nearest to the walker (it moves when another door gets clearly nearer)
    if (w && w.buildingId && !s.interior && s.zone === w.zone && this.campus) {
      const b = this.campus.buildingById.get(w.buildingId);
      const e = b && isEnterable(b) ? nearerDoor(b, w, s.pos[0], s.pos[2]) : null;
      if (e) { w.x = e[0]; w.z = e[1]; }
    }
    const g = this.compute();
    s.guide = g;

    // marker: indoors always; outdoors only when the step is not the waypoint itself (the exterior scene draws that beacon)
    const outdoors = !s.interior;
    // (not inside a classroom that is not the target: the marker would stand at the door behind the camera and its
    // pillar cuts through the view — the chip's text says "Leave this room — … is on floor N" instead)
    const show = !!g && !g.arrived && !!w && (!outdoors || g.x !== w.x || g.z !== w.z) && !(s.interior && s.room);
    this.marker.visible = show;
    if (!show || !g) return;
    const k = outdoors ? 4 : 1, t = now / 1000;
    // outdoors the guide's y is 0: stand the marker on the terrain (exterior scenes have a height field)
    const ground = outdoors ? (host.scenes.current as { groundAt?(x: number, z: number, fromY?: number): number } | null)?.groundAt?.(g.x, g.z, Infinity) ?? g.y : g.y;
    this.marker.position.set(g.x, ground, g.z);
    this.diamond.scale.setScalar(k);
    this.diamond.position.y = (outdoors ? 7 : 2.35) + Math.sin(t * 3) * 0.08 * k;
    this.diamond.rotation.y = t * 2;
    this.ring.scale.setScalar(k * (1 + 0.12 * Math.sin(t * 4)));
    this.ring.position.y = 0.04;
    this.pillar.scale.set(k, this.diamond.position.y - 0.3 * k, k);
  }
}
