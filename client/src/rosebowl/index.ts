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
import { flattenStadiumPad, sinkBowl } from './pad.ts';
import { landmarkById, type Landmark } from '../world/landmarks.ts';
import * as THREE from 'three';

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
  /** Game y of the FIELD (kick stage, goal posts). The procedural bowl's heights are relative to it. */
  baseY: number;
  /** Game y of the ground the stadium stands on outside (= baseY for the procedural bowl; 8.4 m above it for the model). */
  groundY: number;
  /** Walkable height of the bowl at (x, z) from above (seats, aisles, field), absolute; undefined outside it. */
  surfaceAt(x: number, z: number): number | undefined;
  /** Set when the stadium is the exterior layer's model (world/landmarks: rose_bowl.glb), not the procedural bowl. */
  landmark?: Landmark;
}

/**
 * The bowl frame over the stadium MODEL: same ellipse family (t = 0 the inner ring / row 1, t = 1 the outer facade;
 * 192 segments, 24 sections of 8), heights from the model's walkable ramps. describe() takes y relative to the field.
 */
export class GlbStadiumModel extends StadiumModel {
  private top: number | null = null;
  /** rel(x, z): walkable height of the model relative to the field, or null off its ramps. */
  constructor(f: StadiumModel['f'], private rel: (x: number, z: number) => number | null) { super(f); }

  /** Height of the top row above the field: read once along a few radial lines. */
  private topHeight(): number {
    if (this.top !== null) return this.top;
    let top = 1;
    for (const seg of [2, 50, 98, 146]) {
      const phi = StadiumModel.centrePhi(seg);
      for (let t = 0; t < 1; t += 0.004) { const p = this.point(t, phi), h = this.rel(p[0], p[1]); if (h !== null && h > top) top = h; }
    }
    return this.top = top;
  }

  override describe(x: number, z: number, y = 0): string | null {
    const { t, phi } = this.param(x, z);
    if (t >= 1) return null;
    const h = this.rel(x, z);
    if (t < 0 || (h !== null && h < 0.3 && y < 1)) return 'On the field';
    // under the stands (a gate corridor at grade) or between ramps
    if (h === null || y < h - 2.5) return 'Concourse';
    // the real bowl has 77 rows from the field wall to the rim: an even rise is close enough for a seat number
    const row = Math.min(GLB_ROWS, Math.max(1, 1 + Math.floor((h / this.topHeight()) * GLB_ROWS)));
    return `Section ${Math.floor(StadiumModel.segmentOf(phi) / 8) + 1} · Row ${row}`;
  }
}

const GLB_ROWS = 77;
/** How far the model's bowl is sunk: nodes inside this t go to just under the field (see pad.ts sinkBowl). */
const SINK_T = 0.62;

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
  return {
    model, meshes, scene, name: prepared.stadium.name ?? 'Rose Bowl Stadium', wallCount: walls.length, baseY, groundY: baseY,
    surfaceAt: (x, z) => (model.contains(x, z) ? baseY + model.groundAt(x, z, Infinity) : undefined),
  };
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
      // The stadium is the exterior layer's MODEL when its manifest is there (world/landmarks.ts; loaded with the
      // zone): the building stays in the zone (the scene loads the model for it, adds its solids and serves its
      // ramps), the ground is levelled round it and sunk inside the bowl. The procedural bowl below is only what
      // stands when that manifest could not be loaded.
      const lm = prepared ? landmarkById(prepared.stadium.id) : undefined;
      if (prepared && lm) {
        const stadium = prepared.stadium, frame = prepared.frame;
        // the model's own heights: y = 0 at the stadium's ground, the field below it
        const fieldRel = lm.groundAt(frame.cx, frame.cz) ?? -8.4;
        const rel = (x: number, z: number): number | null => { const h = lm.groundAt(x, z); return h === null ? null : h - fieldRel; };
        const model = new GlbStadiumModel(frame, rel);
        const sceneZone: Zone = { ...prepared.zone, buildings: [...prepared.zone.buildings, { ...stadium, entrances: [] }] };
        let groundY: number | null = null;
        if (o.usgs && !o.usgs.flat) {
          const pad = flattenStadiumPad(o.usgs, model);
          const sunk = sinkBowl(pad.terrain, model, pad.baseY + fieldRel - 0.25, SINK_T);
          o.terrain = terrainFromUsgs(sunk, sceneZone, pad.affects); o.usgs = sunk;
          groundY = pad.baseY;
          // the model stands on the pad, not on whatever is measured under its (now sunk) footprint
          (o.terrain as unknown as { bases: Record<string, number> }).bases[stadium.id] = Math.round(pad.baseY * 100) / 100;
        }
        const enterable = o.isEnterable;
        o.isEnterable = (b) => b.id !== stadium.id && (enterable ? enterable(b) : !!(b.name || b.code)); // walked into, not "entered"
        const scene = new ExteriorScene(sceneZone, game.bus, game.state, game.interactions, o);
        const g = groundY ?? scene.buildingBaseY(stadium);
        // the whole playing field is walkable at field level, whatever the ramps and the ground grid cover of it
        scene.baseSurface = (x, z) => (model.param(x, z).t < 0 ? g + fieldRel : undefined);
        const empty = new THREE.Group();
        handle.stadium = {
          model, scene, name: stadium.name ?? 'Rose Bowl Stadium', wallCount: lm.solids.length, baseY: g + fieldRel, groundY: g, landmark: lm,
          meshes: { group: empty, triangles: 0, setLabelVisible: () => {}, dispose: () => {} } as unknown as StadiumMeshes,
          surfaceAt: (x, z) => { const h = lm.groundAt(x, z); return h !== null ? g + h : model.param(x, z).t < 0 ? g + fieldRel : undefined; },
        };
        return scene;
      }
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
