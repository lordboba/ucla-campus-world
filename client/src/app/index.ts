// Feature registry. Order matters only where stated: world features (terrain -> sky -> stream ->
// landmarks -> pois) before traversal; everything else is independent.
// Each entry is a file in ./features/ exporting `register(ctx)`. Add features HERE, not in main.ts.
import type { ZoneId } from '../../../shared/types.ts';
import type { Game } from '../core/game.ts';
import type { Campus } from '../data/campus.ts';
import type { Gameplay } from '../game/index.ts';
import type { InteriorSystem } from '../interior/index.ts';
import type { AppContext, ZoneWorld } from './context.ts';

type Feature = { name: string; register: (ctx: AppContext) => void | Promise<void> };

/** Features in registration order. Each agent adds its own line(s). */
const FEATURES: Feature[] = [
];

export function createContext(game: Game, campus: Campus, interiors: InteriorSystem, gameplay: Gameplay): AppContext {
  const zoneCbs: Array<(w: ZoneWorld) => void> = [];
  const ctx: AppContext = {
    game, campus, interiors, gameplay,
    quality: 'laptop',
    weather: new Map(),
    worlds: new Map(),
    world(zone: ZoneId = game.state.zone): ZoneWorld {
      let w = ctx.worlds.get(zone);
      if (!w) {
        const data = game.zoneData(zone);
        if (!data) throw new Error(`zone ${zone} is not loaded`);
        const world: ZoneWorld = {
          zone: data, heightfield: null,
          terrainAt: () => 0,
          groundAt(x, z, fromY) {
            let y = world.terrainAt(x, z);
            for (const s of world.surfaces) { const sy = s(x, z, fromY); if (sy !== undefined && sy > y) y = sy; }
            return y;
          },
          buildingBaseY: () => 0,
          surfaces: [], solids: [], grapplePoints: [], replacedBuildings: new Set(),
        };
        w = world;
        ctx.worlds.set(zone, w);
      }
      return w;
    },
    onZone(cb) {
      zoneCbs.push(cb);
      for (const w of ctx.worlds.values()) cb(w);
    },
    services: new Map(),
    testApi: {},
  };
  const announce = (zone: ZoneId): void => { const w = ctx.world(zone); for (const cb of zoneCbs) cb(w); };
  game.bus.on('zone:loaded', ({ zone }) => announce(zone.id));
  return ctx;
}

/** Register every feature in order; a failing feature is logged and skipped so the base game still runs. */
export async function registerFeatures(ctx: AppContext): Promise<void> {
  for (const f of FEATURES) {
    try { await f.register(ctx); }
    catch (err) { console.error(`[app] feature "${f.name}" failed to register`, err); }
  }
}
