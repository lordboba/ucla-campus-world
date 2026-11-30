// Entry point: create the Game and expose window.__game for automated tests.

import * as THREE from 'three';
import type { ZoneId } from '../../shared/types.ts';
import { Game } from './core/game.ts';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const game = new Game(canvas);

/** Test / debug handle. Everything here is safe to call from the console or Playwright. */
const api = {
  /** The Game instance (bus, scenes, interactions, player, net, ui ...). */
  game,
  /** Resolves when the first zone is built and the loop is running. */
  ready: game.ready,
  getState: () => game.getState(),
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
};

declare global { interface Window { __game: typeof api; } }
window.__game = api;
game.ready.catch(() => { /* reported on the start screen */ });
