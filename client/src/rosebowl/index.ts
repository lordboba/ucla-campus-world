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
import { Heightfield } from '../../../shared/terrain.ts';
import { makeGroundAt, type TerrainData } from '../terrain/load.ts';
import type { Game } from '../core/game.ts';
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
  /** Game y of the field / the pad the bowl stands on (0 in a flat world). Model heights are relative to it. */
  baseY: number;
}

/** Pad = everything inside PAD_T (in units of the model's t; 1 = outer facade); real terrain again from BLEND_T on. */
export const PAD_T = 1.14;
export const PAD_BLEND_T = 1.62;

export interface StadiumPad { terrain: TerrainData; baseY: number; /** True where the heightfield was edited. */ affects(x: number, z: number): boolean; }

/**
 * Level the terrain under the stadium. Returns a NEW TerrainData (the input is not modified): pad height =
 * median real ground just outside the facade; inside PAD_T every node is at that height, between PAD_T and
 * PAD_BLEND_T the pad eases into the real ground (smoothstep), outside nothing changes.
 */
export function flattenStadiumPad(terrain: TerrainData, model: StadiumModel): StadiumPad {
  const hf = terrain.heightfield;
  if (terrain.flat) return { terrain, baseY: hf.heightAt(model.f.cx, model.f.cz), affects: () => false };
  const ring: number[] = [];
  for (let i = 0; i < 96; i++) { const p = model.point(1.08, (i / 96) * Math.PI * 2); ring.push(hf.heightAt(p[0], p[1])); }
  ring.sort((a, b) => a - b);
  const baseY = ring[ring.length >> 1];
  const data = new Uint16Array(hf.data);
  const { minY, scale } = hf.meta, cs = hf.cellSize;
  // bounding box of the blend ellipse (axis-aligned box of a rotated ellipse, generous)
  const R = Math.max(model.a(PAD_BLEND_T), model.b(PAD_BLEND_T)) + cs;
  const c0 = Math.max(0, Math.floor((model.f.cx - R - hf.minX) / cs)), c1 = Math.min(hf.cols - 1, Math.ceil((model.f.cx + R - hf.minX) / cs));
  const r0 = Math.max(0, Math.floor((model.f.cz - R - hf.minZ) / cs)), r1 = Math.min(hf.rows - 1, Math.ceil((model.f.cz + R - hf.minZ) / cs));
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const t = model.param(hf.minX + c * cs, hf.minZ + r * cs).t;
      if (t >= PAD_BLEND_T) continue;
      const k = t <= PAD_T ? 0 : (t - PAD_T) / (PAD_BLEND_T - PAD_T), w = k * k * (3 - 2 * k); // 0 = pad, 1 = real ground
      const y = baseY + (hf.nodeHeight(c, r) - baseY) * w;
      data[r * hf.cols + c] = Math.min(65535, Math.max(0, Math.round((y - minY) / scale)));
    }
  }
  const heightfield = new Heightfield(hf.meta, data);
  return {
    terrain: { ...terrain, heightfield, groundAt: makeGroundAt(heightfield) }, baseY,
    affects: (x, z) => Math.hypot(x - model.f.cx, z - model.f.cz) < R && model.param(x, z).t < PAD_BLEND_T + 0.1,
  };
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
      const pad = prepared && o.terrain ? flattenStadiumPad(o.terrain, new StadiumModel(prepared.frame)) : null;
      if (pad) { o.terrain = pad.terrain; o.reseat = pad.affects; }
      const scene = new ExteriorScene(prepared?.zone ?? zone, game.bus, game.state, game.interactions, o);
      if (prepared) handle.stadium = installStadium(scene, prepared, feetY, pad?.baseY ?? 0);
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
