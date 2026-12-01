// Rose Bowl integration: replaces the OSM stadium extrusion of the 'rosebowl' zone with the
// modelled bowl (rosebowl/build.ts), adds its walls to the exterior scene's CollisionGrid and
// gives the scene a height field (GameScene.groundAt) so the stands are walkable.
//
// Terrain: the bowl is modelled on a level base (field at local y 0). flattenStadiumPad() levels the
// zone's real heightfield under the stadium (plus an apron) to one pad height and blends back into the
// real ground over ~30 m, so no terrain pokes through the field or the stands; the model, its collision
// walls and its height field are then lifted by that pad height (InstalledStadium.baseY).
//
// Entry point:  registerRoseBowl(game)  — call once after `new Game(canvas)` (before the
// rosebowl zone is first loaded). It needs no changes in core/world files: it listens for
// 'zone:loaded' and swaps the freshly registered exterior scene for one built from the
// stripped zone. See the note at the bottom for the cheaper direct wiring.

import type { Zone } from '../../../shared/types.ts';
import type { Game } from '../core/game.ts';
import { ExteriorScene, exteriorSceneId, type ExteriorOptions } from '../world/exteriorScene.ts';
import { buildStadium, type StadiumMeshes } from './build.ts';
import { StadiumModel, prepareStadiumZone, type PreparedZone } from './model.ts';
import { terrainFromUsgs } from '../world/zoneTerrain.ts';
import { flattenStadiumPad } from './pad.ts';

export * from './model.ts';
export { buildStadium } from './build.ts';
export * from './pad.ts';

export interface InstalledStadium {
  model: StadiumModel;
  meshes: StadiumMeshes;
  scene: ExteriorScene;
  /** Name of the OSM building that was replaced. */
  name: string;
  /** Collision solids added to scene.collider. */
  wallCount: number;
  /** Game y of the field / the pad the bowl stands on (0 in a flat world). Model heights are relative to it. */
  baseY: number;
}

/**
 * Add the bowl to an exterior scene that was built from `prepared.zone` (stadium stripped).
 * `feetY` returns the local player's current feet height (selects tunnel vs. stands layer).
 */
export function installStadium(scene: ExteriorScene, prepared: PreparedZone, feetY: () => number, baseY = 0): InstalledStadium {
  const model = new StadiumModel(prepared.frame);
  const meshes = buildStadium(model);
  meshes.group.position.y = baseY;
  scene.scene.add(meshes.group);
  const walls = model.walls();
  walls.forEach((w, i) => scene.collider.add(w.ring, undefined, baseY + w.bottom, baseY + w.top, -1000 - i));
  // walkable surface on top of the (levelled) terrain; the scene / ZoneWorld.groundAt take the higher of the two
  scene.baseSurface = (x, z, fromY) => (model.contains(x, z) ? baseY + model.groundAt(x, z, (fromY ?? feetY()) - baseY) : undefined);
  return { model, meshes, scene, name: prepared.stadium.name ?? 'Rose Bowl Stadium', wallCount: walls.length, baseY };
}

export interface RoseBowlHandle {
  /** Set once the rosebowl zone has been loaded and contains a stadium. */
  stadium: InstalledStadium | null;
  /** Build an exterior scene for `zone` with the stadium installed (plain exterior when it has none). */
  createExterior(zone: Zone, extra?: ExteriorOptions): ExteriorScene;
}

export function registerRoseBowl(game: Game, opts: { exterior?: ExteriorOptions; autoReplace?: boolean } = {}): RoseBowlHandle {
  const feetY = (): number => game.player.position.y;
  const handle: RoseBowlHandle = {
    stadium: null,
    createExterior(zone, extra) {
      const o: ExteriorOptions = { ...opts.exterior, ...extra };
      const prepared = zone.id === 'rosebowl' ? prepareStadiumZone(zone) : null;
      // our USGS heightfield (zones without a lidar terrain file): level the pad on it, then hand the scene the
      // converted terrain with the buildings on the pad re-seated (world/zoneTerrain.ts)
      const pad = prepared && o.usgs && !o.usgs.flat ? flattenStadiumPad(o.usgs, new StadiumModel(prepared.frame)) : null;
      if (pad && prepared) { o.terrain = terrainFromUsgs(pad.terrain, prepared.zone, pad.affects); o.usgs = pad.terrain; }
      const scene = new ExteriorScene(prepared?.zone ?? zone, game.bus, game.state, game.interactions, o);
      // without a pad (flat world, or a terrain that was not ours to level): the field sits on the ground at the centre
      if (prepared) handle.stadium = installStadium(scene, prepared, feetY, pad?.baseY ?? scene.terrainAt(prepared.frame.cx, prepared.frame.cz));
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

  // Location text (the height field itself is followed by the player controller through ExteriorScene.groundAt).
  game.addSystem(() => {
    const st = handle.stadium;
    if (!st || game.scenes.current !== st.scene) return;
    const p = game.player.position;
    const inside = st.model.contains(p.x, p.z);
    st.meshes.setLabelVisible(!inside);
    if (inside) game.state.nearBuilding = `${st.name} · ${st.model.describe(p.x, p.z, p.y - st.baseY)}`;
  });
  return handle;
}

// Direct wiring (avoids building the rosebowl exterior twice): in core/game.ts keep the handle
// (`this.roseBowl = registerRoseBowl(this, { autoReplace: false })`) and in Game.setZone replace
//     this.scenes.register(new ExteriorScene(entry.zone, this.bus, this.state, this.interactions));
// by  this.scenes.register(this.roseBowl.createExterior(entry.zone));
