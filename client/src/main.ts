// Entry point: create the Game and expose window.__game for automated tests.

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
};

declare global { interface Window { __game: typeof api; } }
window.__game = api;
game.ready.catch(() => { /* reported on the start screen */ });
