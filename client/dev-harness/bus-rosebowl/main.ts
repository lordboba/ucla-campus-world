// Throw-away harness for the bus + Rose Bowl slice: the normal game plus the two register calls.
// Open http://localhost:5173/dev-harness/bus-rosebowl/index.html (vite dev server).
import type { ZoneId } from '../../../shared/types.ts';
import { Game } from '../../src/core/game.ts';
import { registerBusTravel } from '../../src/bus/index.ts';
import { registerRoseBowl } from '../../src/rosebowl/index.ts';

const game = new Game(document.getElementById('game') as HTMLCanvasElement);
const roseBowl = registerRoseBowl(game);
const travel = registerBusTravel(game, { rideSeconds: Number(new URLSearchParams(location.search).get('ride') ?? 8) });

const api = {
  game, roseBowl, travel,
  ready: game.ready,
  getState: () => ({ ...game.getState(), bus: travel.status(), groundY: game.player.groundY }),
  start: (name = 'Tester', color = '#2774ae') => game.start(name, color),
  teleport: (x: number, z: number) => { game.teleport(x, z); return game.getState().position; },
  setZone: (id: ZoneId) => game.setZone(id).then(() => game.getState()),
  look: (yaw: number, pitch?: number, dist?: number) => {
    game.player.face(yaw);
    if (pitch !== undefined) game.player.camPitch = pitch;
    if (dist !== undefined) game.player.camDist = dist;
  },
  interact: () => game.interact(),
  rideBus: (dest?: ZoneId, instant = false) => travel.rideTo(dest, { instant }),
};
(window as unknown as { __game: typeof api }).__game = api;
game.ready.catch(() => { /* shown on the start screen */ });
