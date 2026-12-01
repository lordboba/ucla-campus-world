// Entry point: create the Game, wire the feature slices (Rose Bowl, bus travel, interiors +
// classrooms, directory / guidance / Class Rush / menu) and expose window.__game for tests.

import * as THREE from 'three';
import type { ZoneId } from '../../shared/types.ts';
import { registerBusTravel } from './bus/index.ts';
import { Game } from './core/game.ts';
import { Profiler } from './debug/profiler.ts';
import { Campus, isEnterable } from './data/campus.ts';
import { registerGameplay, type Gameplay } from './game/index.ts';
import { registerInteriors, type InteriorSystem } from './interior/index.ts';
import { registerRoseBowl } from './rosebowl/index.ts';
import { loadClassrooms } from './world/loader.ts';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const query = new URLSearchParams(location.search);
const num = (k: string): number | undefined => (query.get(k) ? Number(query.get(k)) : undefined);

const game = new Game(canvas);
// every building gets a door; the rosebowl zone gets the modelled bowl instead of the OSM extrusion
const roseBowl = registerRoseBowl(game, { autoReplace: false, exterior: { isEnterable } });
game.createExterior = (zone, o) => roseBowl.createExterior(zone, { isEnterable, ...o });
const travel = registerBusTravel(game, { rideSeconds: num('ride') });
// microprofiler: ` (Backquote) toggles it, ?prof opens it on load
const profiler = new Profiler(game);
if (query.has('prof')) void game.ready.then(() => profiler.setOpen(true));

let interiors: InteriorSystem | null = null;
let gameplay: Gameplay | null = null;
let campus: Campus | null = null;

/** Resolves when the world, the classroom list and all gameplay systems are up. */
const ready = game.ready.then(async () => {
  // the campus index always describes zone 'ucla' (classrooms live there), whatever zone we start in
  const ucla = game.zoneData('ucla');
  if (!ucla) return;
  campus = new Campus(ucla, await loadClassrooms());
  interiors = registerInteriors(game, campus);
  // ?round=<ms>&inter=<ms> shorten the OFFLINE Class Rush timers (tests)
  gameplay = registerGameplay(game, campus, { interiors, rush: { roundMs: num('round'), intermissionMs: num('inter') } });
});

/** Test / debug handle. Everything here is safe to call from the console or Playwright. */
const api = {
  /** The Game instance (bus, scenes, interactions, player, net, ui ...). */
  game, roseBowl, travel, profiler,
  get interiors() { return interiors; },
  get gameplay() { return gameplay; },
  get campus() { return campus; },
  /** Resolves when the first zone is built, the loop is running and all systems are registered. */
  ready,
  getState: () => ({
    ...game.getState(), floor: game.state.floor, indoorLabel: game.state.indoorLabel, groundY: game.player.groundY,
    bus: travel.status(), indoor: interiors?.describe() ?? null, gameplay: gameplay?.describe() ?? null,
  }),
  /** Skip the start screen. */
  start: (name = 'Tester', color = '#2774ae') => game.start(name, color),
  teleport: (x: number, z: number) => { game.teleport(x, z); return game.getState().position; },
  setZone: (id: ZoneId) => game.setZone(id).then(() => game.getState()),
  /** Aim avatar + camera: yaw 0 = north, PI/2 = west. Optional camera pitch (rad) and distance (m). */
  look: (yaw: number, pitch?: number, dist?: number) => {
    game.player.face(yaw);
    if (pitch !== undefined) game.player.camPitch = pitch;
    if (dist !== undefined) game.player.camDist = dist;
  },
  /** Trigger the focused interactable, like pressing E. */
  interact: () => game.interact(),
  setWaypoint: (x: number, z: number, label = 'Waypoint') => game.setWaypoint({ x, z, label, zone: game.state.zone }),
  /**
   * Straight-down orthographic render of the current scene, `size` metres square around (x, z),
   * as a PNG data URL (for comparing with aerial photos). The live camera is not touched.
   */
  topDown: (x: number, z: number, size = 400, px = 1024): string => {
    const scene = game.scenes.current;
    if (!scene) return '';
    const cam = new THREE.OrthographicCamera(-size / 2, size / 2, size / 2, -size / 2, 1, 4000);
    cam.position.set(x, 1500, z); cam.up.set(0, 0, -1); cam.lookAt(x, 0, z);   // north up
    const r = game.renderer, prev = new THREE.Vector2();
    r.getSize(prev);
    const ratio = r.getPixelRatio();
    r.setPixelRatio(1); r.setSize(px, px, false);
    const fog = scene.scene.fog; scene.scene.fog = null;   // the camera is 1.5 km up
    // far trees are 3 crossed cards, invisible from straight above: full detail for the capture
    const trees = game.exterior()?.greenery, lodScale = trees?.lodScale ?? 1;
    if (trees) { trees.lodScale = 1e3; trees.update(1, x, z); }
    r.render(scene.scene, cam);
    if (trees) { trees.lodScale = lodScale; trees.update(1, game.state.pos[0], game.state.pos[2]); }
    scene.scene.fog = fog;
    const url = r.domElement.toDataURL('image/png');
    r.setPixelRatio(ratio); r.setSize(prev.x, prev.y, false);
    return url;
  },
  /**
   * Render the scene from a photo's camera (for side-by-side checks against real photos): position
   * (x, z) in the game frame, `height` m above the ground there, heading in degrees clockwise from
   * north, pitch in degrees up, horizontal field of view in degrees. Labels and the player's avatar
   * are hidden for the shot. Returns a PNG data URL; the live camera is not touched.
   */
  view: (x: number, z: number, height: number, headingDeg: number, pitchDeg: number, hfovDeg: number, w = 1024, h = 768): string => {
    const scene = game.scenes.current;
    if (!scene) return '';
    const y = (scene.groundAt?.(x, z) ?? 0) + height;
    const vfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(hfovDeg) / 2) * (h / w));
    const cam = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(vfov), w / h, 0.3, game.camera.far);
    const hd = THREE.MathUtils.degToRad(headingDeg), pt = THREE.MathUtils.degToRad(pitchDeg);
    cam.position.set(x, y, z);
    cam.lookAt(x + Math.sin(hd) * Math.cos(pt), y + Math.sin(pt), z - Math.cos(hd) * Math.cos(pt));
    const r = game.renderer, prev = new THREE.Vector2();
    r.getSize(prev);
    const ratio = r.getPixelRatio();
    r.setPixelRatio(1); r.setSize(w, h, false);
    const labels = scene.scene.getObjectByName('labels'), avatar = game.player.avatar.group;
    const lv = labels?.visible, av = avatar.visible;
    if (labels) labels.visible = false;
    avatar.visible = false;
    // trees' detail and the grass carpets follow the player: centre them on this camera for the shot
    const ext = game.exterior(), [px, , pz] = game.state.pos;
    ext?.greenery?.update(1, x, z); ext?.grass?.update(x, z);
    r.render(scene.scene, cam);
    const url = r.domElement.toDataURL('image/png');
    ext?.greenery?.update(1, px, pz); ext?.grass?.update(px, pz);
    if (labels) labels.visible = lv!;
    avatar.visible = av;
    r.setPixelRatio(ratio); r.setSize(prev.x, prev.y, false);
    return url;
  },
  // ---- travel shortcuts (tests) ----
  enterBuilding: (buildingId: string, entranceIndex = 0) => interiors?.enterBuilding(buildingId, entranceIndex),
  setFloor: (floor: number) => interiors?.setFloor(floor),
  /** Classroom.id: enters the host building, changes floor and walks into the room. */
  enterRoom: (classroomId: string) => interiors?.enterRoom(classroomId),
  leaveRoom: () => interiors?.leaveRoom(),
  exitBuilding: () => interiors?.exitBuilding(),
  /** Set a waypoint to a Building.id / Classroom.id. */
  goTo: (id: string) => gameplay?.goTo(id) ?? false,
  /** Ride the bus to the other zone (or `dest`); instant skips the ride sequence. */
  rideBus: (dest?: ZoneId, instant = false) => travel.rideTo(dest, { instant }),
};

declare global { interface Window { __game: typeof api; } }
window.__game = api;
ready.catch(() => { /* reported on the start screen */ });
