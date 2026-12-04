// Entry point: create the Game, wire the feature slices (Rose Bowl, bus travel, interiors +
// classrooms, directory / guidance / Class Rush / menu) and expose window.__game for tests.

import * as THREE from 'three';
import type { ZoneId } from '../../shared/types.ts';
import { registerBusTravel } from './bus/index.ts';
import type { AppContext } from './app/context.ts';
import { Game } from './core/game.ts';
import { createFilm } from './debug/film.ts';
import { Profiler } from './debug/profiler.ts';
import { Campus, isEnterable } from './data/campus.ts';
import { loadImportance, onImportanceChanged } from './data/importance.ts';
import type { Gameplay } from './game/index.ts';
import type { InteriorSystem } from './interior/index.ts';
import { addSignatureEntrances } from './interior/signature/registry.ts';
import { registerRoseBowl } from './rosebowl/index.ts';
import { loadClassrooms } from './world/loader.ts';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const query = new URLSearchParams(location.search);
const num = (k: string): number | undefined => (query.get(k) ? Number(query.get(k)) : undefined);
// the feature slices (app/, game/, interior/) only run once the world is built (the ready chain below): their own
// chunks, downloaded and parsed while the zone loads, so the entry chunk the start screen waits for is a third the size
// (a flaky network or a deploy that removed the old hashed chunks can fail it: one retry, then the failure is
// shown to the player by the ready.catch at the bottom)
const importFeatures = () => Promise.all([import('./app/index.ts'), import('./game/index.ts'), import('./interior/index.ts')]);
const lazy = importFeatures().catch(() => new Promise<void>((r) => setTimeout(r, 1000)).then(importFeatures));
lazy.catch(() => { /* reported through ready */ });

const game = new Game(canvas);
// only IMPORTANT buildings get a door (data/campus.ts isEnterable = shared/importance.ts); the rosebowl zone gets the modelled bowl instead of the OSM extrusion
const roseBowl = registerRoseBowl(game, { autoReplace: false, exterior: { isEnterable } });
// opts: terrain + what the graphics settings allow, from Game. Real doors missing from the map data (shared/extraEntrances.ts:
// Royce Hall's quad porch) are appended to the zone's buildings before the exterior builds its doors.
game.createExterior = (zone, opts) => { addSignatureEntrances(zone); return roseBowl.createExterior(zone, opts); };
const travel = registerBusTravel(game, { rideSeconds: num('ride') });
// microprofiler: ` (Backquote) toggles it, ?prof opens it on load
const profiler = new Profiler(game);
if (query.has('prof')) void game.ready.then(() => profiler.setOpen(true));

let interiors: InteriorSystem | null = null;
let gameplay: Gameplay | null = null;
let campus: Campus | null = null;
let app: AppContext | null = null;

/** Resolves when the world, the classroom list and all gameplay systems are up. */
const ready = game.ready.then(async () => {
  // the campus index always describes zone 'ucla' (classrooms live there), whatever zone we start in
  const ucla = game.zoneData('ucla');
  if (!ucla) return;
  const [classroomFile, [{ createContext, registerFeatures }, { registerGameplay }, { registerInteriors }]] = await Promise.all([loadClassrooms(), lazy]);
  // THE ENTERABLE RULE (shared/importance.ts): only important buildings get a door + interior. The exteriors built so
  // far have no doors yet (the rule's data was not in); every install / extension re-filters their doors.
  onImportanceChanged(() => { for (const id of game.loadedZones()) game.exterior(id)?.refreshDoors(); campus?.invalidateDirectory(); });
  await loadImportance(ucla, classroomFile);
  campus = new Campus(ucla, classroomFile);
  interiors = registerInteriors(game, campus);
  // map teleport from indoors: step out of the building first (false = not in a building that can be left this way)
  game.leaveInterior = () => interiors?.exitBuilding() ?? false;
  // ?round=<ms>&inter=<ms> shorten the OFFLINE Class Rush timers (tests)
  gameplay = registerGameplay(game, campus, { interiors, rush: { roundMs: num('round'), intermissionMs: num('inter') } });
  travel.mountSettings(document.getElementById('set-graphics')); // "Instant bus travel" on the menu's Settings page
  // feature modules (terrain, sky, landmarks, traversal, dorms, tunnels, facts, quests ...): see app/index.ts
  app = createContext(game, campus, interiors, gameplay);
  // base slices other features look up lazily (quests: real bus rides, Rose Bowl seat sections)
  app.services.set('travel', travel);
  app.services.set('rosebowl', roseBowl);
  await registerFeatures(app);
  Object.assign(api, app.testApi);
});

/** Test / debug handle. Everything here is safe to call from the console or Playwright. */
const api = {
  /** The Game instance (bus, scenes, interactions, player, net, ui ...). */
  game, roseBowl, travel, profiler,
  /** Frame-by-frame scripted camera for promo videos (debug/film.ts, promo/film.cjs). */
  film: createFilm(game, (zone, x, z) => app?.world(zone).groundAt(x, z, 'street') ?? 0),
  get interiors() { return interiors; },
  get gameplay() { return gameplay; },
  get campus() { return campus; },
  /** Feature integration context (app/context.ts): worlds, services, weather. */
  get app() { return app; },
  /** Resolves when the first zone is built, the loop is running and all systems are registered. */
  ready,
  getState: () => ({
    ...game.getState(), floor: game.state.floor, indoorLabel: game.state.indoorLabel, groundY: game.player.groundY,
    bus: travel.status(), indoor: interiors?.describe() ?? null, gameplay: gameplay?.describe() ?? null,
  }),
  /** Skip the start screen. */
  start: (name = 'Tester', color = '#2774ae') => game.start(name, color),
  teleport: (x: number, z: number) => { game.teleport(x, z); return game.getState().position; },
  setZone: (id: ZoneId) => { game.net.markTeleport(4000); return game.setZone(id).then(() => game.getState()); }, // a zone change without a bus ride: an explicit teleport for the server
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
    // far trees are 3 crossed cards, invisible from straight above: the best LOD the preset allows for the capture
    // (minLod is kept: lowering it would build the hero meshes, greenery.ts, for the rest of the session)
    const trees = game.exterior()?.greenery, lodScale = trees?.lodScale ?? 1;
    if (trees) { trees.lodScale = 1e3; trees.update(1, x, z); }
    r.setRenderTarget(null);
    r.render(scene.scene, cam);
    const url = r.domElement.toDataURL('image/png');
    if (trees) { trees.lodScale = lodScale; trees.update(1, game.state.pos[0], game.state.pos[2]); }
    scene.scene.fog = fog;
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
  // an id that is not a campus building is looked up in the CURRENT zone (Rose Bowl / Jackie Robinson Stadium
  // buildings are only known to the interiors once a door hands them over), so sweeps can enter them by id too
  // (entering from anywhere is an explicit teleport for the server: net.markTeleport)
  enterBuilding: (buildingId: string, entranceIndex = 0) => (game.net.markTeleport(),
    interiors?.enterBuilding(game.zoneData(game.state.zone)?.buildings.find((b) => b.id === buildingId) ?? buildingId, entranceIndex)),
  setFloor: (floor: number) => interiors?.setFloor(floor),
  /** Classroom.id: enters the host building, changes floor and walks into the room. */
  enterRoom: (classroomId: string) => (game.net.markTeleport(), interiors?.enterRoom(classroomId)),
  leaveRoom: () => interiors?.leaveRoom(),
  exitBuilding: () => interiors?.exitBuilding(),
  /** Set a waypoint to a Building.id / Classroom.id. */
  goTo: (id: string) => gameplay?.goTo(id) ?? false,
  /** Ride the bus to the other zone (or `dest`); instant skips the ride sequence. */
  rideBus: (dest?: ZoneId, instant = false) => travel.rideTo(dest, { instant }),
  // ---- bus network (bus/travel.ts) ----
  /** Stops of the current zone, nearest first: { id, name, routes, pos, zone, dist }. */
  busStops: () => travel.listStops(),
  /** Ride from the stop the player stands at to a stop (any zone that is loaded); instant: skip the animation (default: the setting). */
  rideToStop: (stopId: string, instant?: boolean) => travel.rideToStop(stopId, instant === undefined ? {} : { instant }),
  /** Timing of the last ride (ms): busWaitMs, totalMs (choice → standing there), visibleMs (+ fade-in), landing. */
  busTiming: () => travel.lastTiming,
  /** Open the destination picker at the stop the player stands at (false: not at a stop). */
  openBusPicker: () => { const st = travel.stopAtPlayer(); if (!st) return false; travel.useStop(st); return true; },
  /** Rows listed in the open picker: { kind: 'stop', id } | { kind: 'zone', zone }. */
  busPickerRows: () => travel.picker.choices().map((c) => (c.kind === 'stop' ? { kind: c.kind, id: c.stop.id, name: c.stop.name, zone: c.zone } : c)),
  setInstantBus: (on: boolean) => travel.setInstant(on),
};

declare global { interface Window { __game: typeof api; } }
window.__game = api;
ready.catch((err: unknown) => {
  console.error('[main] failed to load the game features', err);
  // a failed world load (Game.init) already said so on the start screen; anything after it (the feature chunks,
  // the classroom list, a feature's setup) leaves the world without HUD, quests or interiors: tell the player
  if (game.state.started) game.bus.emit('ui:toast', { text: 'Part of the game failed to load. Reload the page.', ms: 600000 });
  else game.ready.then(() => game.ui.start.setStatus('Part of the game failed to load. Reload the page.'), () => { /* Game.init said so */ });
});
// the start screen's backdrop runs at a few frames a second until the features are in (core/game.ts loadingFeatures)
const loaded = (): void => { game.loadingFeatures = false; };
void ready.then(loaded, loaded);
