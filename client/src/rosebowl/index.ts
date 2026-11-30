// Rose Bowl integration: replaces the OSM stadium extrusion of the 'rosebowl' zone with the
// modelled bowl (rosebowl/build.ts), adds its walls to the exterior scene's CollisionGrid and
// gives the scene a height field (GameScene.groundAt) so the stands are walkable.
//
// Entry point:  registerRoseBowl(game)  — call once after `new Game(canvas)` (before the
// rosebowl zone is first loaded). It needs no changes in core/world files: it listens for
// 'zone:loaded' and swaps the freshly registered exterior scene for one built from the
// stripped zone. See the note at the bottom for the cheaper direct wiring.

import type { Zone } from '../../../shared/types.ts';
import type { Game } from '../core/game.ts';
import type { GameScene } from '../core/sceneManager.ts';
import { ExteriorScene, exteriorSceneId, type ExteriorOptions } from '../world/exteriorScene.ts';
import { buildStadium, type StadiumMeshes } from './build.ts';
import { StadiumModel, prepareStadiumZone, type PreparedZone } from './model.ts';

export * from './model.ts';
export { buildStadium } from './build.ts';

export interface InstalledStadium {
  model: StadiumModel;
  meshes: StadiumMeshes;
  scene: ExteriorScene;
  /** Name of the OSM building that was replaced. */
  name: string;
  /** Collision solids added to scene.collider. */
  wallCount: number;
}

/**
 * Add the bowl to an exterior scene that was built from `prepared.zone` (stadium stripped).
 * `feetY` returns the local player's current feet height (selects tunnel vs. stands layer).
 */
export function installStadium(scene: ExteriorScene, prepared: PreparedZone, feetY: () => number): InstalledStadium {
  const model = new StadiumModel(prepared.frame);
  const meshes = buildStadium(model);
  scene.scene.add(meshes.group);
  const walls = model.walls();
  walls.forEach((w, i) => scene.collider.add(w.ring, undefined, w.bottom, w.top, -1000 - i));
  (scene as GameScene).groundAt = (x: number, z: number): number => model.groundAt(x, z, feetY());
  return { model, meshes, scene, name: prepared.stadium.name ?? 'Rose Bowl Stadium', wallCount: walls.length };
}

export interface RoseBowlHandle {
  /** Set once the rosebowl zone has been loaded and contains a stadium. */
  stadium: InstalledStadium | null;
  /** Build an exterior scene for `zone` with the stadium installed (plain exterior when it has none). */
  createExterior(zone: Zone, opts?: ExteriorOptions): ExteriorScene;
}

export function registerRoseBowl(game: Game, opts: { exterior?: ExteriorOptions; autoReplace?: boolean } = {}): RoseBowlHandle {
  const feetY = (): number => game.player.position.y;
  const handle: RoseBowlHandle = {
    stadium: null,
    createExterior(zone, o = opts.exterior) {
      const prepared = zone.id === 'rosebowl' ? prepareStadiumZone(zone) : null;
      const scene = new ExteriorScene(prepared?.zone ?? zone, game.bus, game.state, game.interactions, o);
      if (prepared) handle.stadium = installStadium(scene, prepared, feetY);
      return scene;
    },
  };

  if (opts.autoReplace !== false) {
    game.bus.on('zone:loaded', ({ zone }) => {
      if (handle.stadium || zone.id !== 'rosebowl' || !prepareStadiumZone(zone)) return;
      const id = exteriorSceneId(zone.id);
      if (game.scenes.current?.id === id) return; // already active: too late to swap safely
      game.scenes.unregister(id);
      game.scenes.register(handle.createExterior(zone));
    });
  }

  // Height field + location text. Harmless if Game also applies GameScene.groundAt itself.
  game.addSystem(() => {
    const st = handle.stadium;
    if (!st || game.scenes.current !== st.scene) return;
    const p = game.player.position;
    const inside = st.model.contains(p.x, p.z);
    st.meshes.setLabelVisible(!inside);
    if (!game.player.canMove && game.player.forcedAnim === 'bus') return;
    game.player.groundY = st.model.groundAt(p.x, p.z, p.y);
    if (inside) game.state.nearBuilding = `${st.name} · ${st.model.describe(p.x, p.z, p.y)}`;
  });
  return handle;
}

// Direct wiring (avoids building the rosebowl exterior twice): in core/game.ts keep the handle
// (`this.roseBowl = registerRoseBowl(this, { autoReplace: false })`) and in Game.setZone replace
//     this.scenes.register(new ExteriorScene(entry.zone, this.bus, this.state, this.interactions));
// by  this.scenes.register(this.roseBowl.createExterior(entry.zone));
