// pois feature — the points-of-interest layer (client/src/pois; world/pois.json) on top of the lit exterior:
//   - one PoiLayer per loaded zone, seated on the terrain the scene draws (ZoneWorld.terrainAt): instanced street
//     furniture (lamps lit at night from the real sky, benches, racks, flagpoles in the real wind ...), walls /
//     fences, footbridges, generic outdoor stairs and name signs. Flat area overlays (pools, pitches, gardens,
//     tracks, courts) are NOT drawn in the UCLA zone — the aerial-photo ground already shows them — only in the
//     zones without a photo (Rose Bowl, Jackie Robinson Stadium);
//   - stairs / bridge decks -> ZoneWorld.surfaces, walls / kiosks ... -> ZoneWorld.solids (first build only: the
//     collision world does not change with the graphics preset);
//   - PlaceDirectory -> the map's directory panel ("Places" tab with category chips; picking sets a waypoint)
//     and ctx.services 'pois' for other features;
//   - density / draw distance follow the graphics preset (pois/plan.ts PROP_BUDGET: phone = important kinds only);
//     a preset change rebuilds the layers.
// POIs with a dedicated landmark model (pois DEFAULT_EXCLUDE: Janss Steps, the two fountains, the Bruin Bear,
// artworks / statues) and the stadium / pitch POIs of the two stadium zones are left to app/features/landmarks.ts
// and the base Rose Bowl module. Stamps for places are awarded by the facts feature (proximity), so the layer's
// own interactables are deliberately not registered (no second prompt for the same thing).
import type { PoiFile, ZoneId } from '../../../../shared/types.ts';
import type { QualityPreset } from '../../../../shared/protocol-ext.ts';
import { courtKeepOut, isCourtStairId } from '../../world/courts.ts';
import { DEFAULT_EXCLUDE, PlaceDirectory, PoiLayer, type PlaceCategory, type PlaceEntry, type PoiLayerStats } from '../../pois/index.ts';
import type { DirectoryEntry } from '../../data/campus.ts';
import type { AppContext, WorldSolid, ZoneWorld } from '../context.ts';
import type { BikeSceneryService } from './bikes.ts';
import { landmarksService } from './landmarks.ts';
import { stairsService } from './stairs.ts';
import { skyService } from './sky.ts';
import { terrainService } from './terrain.ts';
import { requireJson } from '../../data/json.ts';

export interface PoisService {
  /** Every named place of pois.json (all zones). */
  readonly directory: PlaceDirectory;
  readonly file: PoiFile;
  layer(zone?: ZoneId): PoiLayer | undefined;
  stats(zone?: ZoneId): PoiLayerStats | null;
  /** POI ids / kinds a zone's layer does not draw (dedicated models, photo-covered areas). */
  excluded(zone: ZoneId): ReadonlySet<string>;
}
export const poisService = (ctx: AppContext): PoisService | undefined => ctx.services.get('pois') as PoisService | undefined;

/** Flat overlays the UCLA aerial photo already shows (drawing them again fights the photo / z-fights the ground). */
const UCLA_PHOTO_KINDS = ['pool', 'pitch', 'garden', 'track', 'court', 'playground', 'park', 'plaza'];
/** POIs of the stadium zones that their stadium models draw, and the VA campus outline whose name sign would stand on the diamond. */
const ZONE_EXCLUDE: Partial<Record<ZoneId, string[]>> = {
  ucla: UCLA_PHOTO_KINDS,
  rosebowl: ['way/5208863', 'way/119369552'],                       // Rose Bowl stadium + its pitch (base rosebowl module)
  jrs: ['way/232920641', 'way/232920643', 'way/571142033'],         // stadium, Steele Field, "West Los Angeles VA Medical Center" outline
};

/** Directory chips: the place categories of pois/classify.ts folded into what the map offers. */
const CHIP: Partial<Record<PlaceCategory, string>> = {
  dining: 'Dining', cafe: 'Dining', library: 'Libraries', sports: 'Sports venues', garden: 'Gardens & plazas', plaza: 'Gardens & plazas',
  sight: 'Sights', theatre: 'Arts', museum: 'Arts', shop: 'Shops & services', service: 'Shops & services', lodging: 'Shops & services',
};
const ZONE_NAME: Record<ZoneId, string> = { ucla: 'UCLA', rosebowl: 'Rose Bowl', jrs: 'Jackie Robinson Stadium' };

export async function register(ctx: AppContext): Promise<void> {
  const { game, campus, gameplay } = ctx;
  const file = await requireJson<PoiFile>('world/pois.json'); // shared with the other readers of the file (data/json.ts)
  const directory = new PlaceDirectory(file.pois);
  const layers = new Map<ZoneId, PoiLayer>();
  /** Zones whose solids were handed to the ZoneWorld (append-only, first build). */
  const solidsDone = new Set<ZoneId>();
  /**
   * Generic stairs the exterior layer builds itself (world/<zone>.stairs.json -> world/stairs.ts: real steps, the
   * ground cut away under them, walked through ZoneWorld.cutAt). Both come from the same OSM ways, so the layer's
   * own stairs for those ways would stand in the same place a second time.
   */
  const builtStairs = (zone: ZoneId): string[] => {
    const file = game.exterior(zone)?.terrain.stairs;
    // (a flight left out because a landmark model draws those steps - `plug`, world/stairs.ts skipFlightsOnRamps - is
    // drawn too: by the model)
    return file ? file.stairs.filter((st) => st.flights.some((f) => !f.skip || f.plug)).flatMap((st) => st.osm ?? []) : [];
  };
  /** OSM stair ways the stairs feature leaves to a landmark model that draws them (app/features/stairs.ts coverOf). */
  const modelStairs = (zone: ZoneId): string[] =>
    (stairsService(ctx)?.decisions(zone) ?? []).filter((d) => d.skip?.startsWith('covered by landmark model')).map((d) => d.way.id);
  // + the OSM stair ways the stairs feature (app/features/stairs.ts) builds where the exterior layer has no flight,
  // + bridge ways lying on an underpass deck (app/features/passages.ts): they are on the structure, not at street level
  /** Bicycle parking / repair / rental features the bike scenery layer draws from its own models (app/features/bikes.ts). */
  const bikeScenery = (zone: ZoneId): string[] => (ctx.services.get('bikeScenery') as BikeSceneryService | undefined)?.replacedPois(zone) ?? [];
  // street furniture mapped in a tennis court's fence opening or on its steps would block the way in (world/courts.ts)
  const courtBlockers = (zone: ZoneId): string[] => {
    const t = game.exterior(zone)?.terrain;
    if (!t?.courts.length) return [];
    const keepOut = courtKeepOut(t.courts, (t.stairs?.stairs ?? []).filter((st) => isCourtStairId(st.id)).flatMap((st) => st.flights));
    return file.pois.filter((p) => p.zone === zone && Array.isArray(p.pos) && keepOut(p.pos[0], p.pos[1])).map((p) => p.id);
  };
  const excludeOf = (zone: ZoneId): Set<string> => new Set([...DEFAULT_EXCLUDE, ...courtBlockers(zone), ...(ZONE_EXCLUDE[zone] ?? []), ...builtStairs(zone), ...(stairsService(ctx)?.builtWayIds(zone) ?? []), ...modelStairs(zone), ...((ctx.services.get('passages') as { onStructure?: string[] } | undefined)?.onStructure ?? []), ...bikeScenery(zone)]);

  const build = (world: ZoneWorld, quality: QualityPreset): void => {
    const zone = world.zone.id, scene = game.exterior(zone);
    if (!scene) return;
    const old = layers.get(zone);
    if (old) { old.group.removeFromParent(); old.dispose(); layers.delete(zone); }
    const byId = new Map(world.zone.buildings.map((b) => [b.id, b]));
    const layer = new PoiLayer(file.pois, {
      zone, quality, directory, exclude: excludeOf(zone),
      groundAt: (x, z) => world.terrainAt(x, z),
      paths: [...world.zone.paths, ...world.zone.roads],
      buildings: world.zone.buildings,
      // rooftop POIs (parking-deck lamps, masts): only on generic extrusions that are still drawn
      buildingTopAt: (id) => { const b = byId.get(id); return b && !world.replacedBuildings.has(id) ? world.buildingBaseY(b) + b.height : undefined; },
      wind: skyService(ctx)?.wind,
    });
    layer.group.traverse((o) => { o.castShadow = false; }); // street furniture never enters the sun shadow map (cost)
    scene.scene.add(layer.group);
    layers.set(zone, layer);
    if (!solidsDone.has(zone)) {
      solidsDone.add(zone);
      for (const s of layer.solids) world.solids.push({ ring: s.ring as [number, number][], bottom: s.bottom, top: s.top } satisfies WorldSolid);
      // stairs + bridge decks; always the layer the zone has NOW (a preset change swaps it)
      world.surfaces.push((x, z, fromY) => layers.get(zone)?.surfaceAt(x, z, fromY));
      terrainService(ctx)?.sync(zone);
    }
  };

  ctx.onZone((world) => {
    try { build(world, ctx.quality); }
    catch (err) { console.error(`[pois] layer for zone ${world.zone.id} failed`, err); }
  });
  game.bus.on('quality:changed', ({ settings, previous }) => {
    if (settings.preset === previous.preset) return;
    for (const zone of [...layers.keys()]) { const w = ctx.worlds.get(zone); if (w) build(w, settings.preset); }
  });

  // ---- per frame: culling, lamp glow from the real sky, flags in the real wind
  let time = 0;
  game.addSystem((dt) => {
    time += dt;
    const ext = game.exterior();
    if (!ext || game.scenes.current !== ext) return;
    const layer = layers.get(game.state.zone);
    if (!layer) return;
    const sky = skyService(ctx)?.state;
    if (sky) layer.setNight(1 - sky.daylight);
    layer.update(dt, time, game.camera);
  });

  // ---- directory: a "Places" tab in the map panel (dining, libraries, sports venues, gardens & plazas, sights ...)
  const waypoint = (e: PlaceEntry): void => {
    const t = e.target;
    game.setWaypoint({ x: t.pos[0], z: t.pos[1], label: t.label, zone: t.zone });
    if (t.zone !== game.state.zone) game.bus.emit('ui:toast', { text: `${e.name} is at ${ZONE_NAME[t.zone]}. Take the bus from a bus stop.`, ms: 3200 });
  };
  const entries: DirectoryEntry[] = [];
  const places: PlaceEntry[] = [];
  for (const cat of directory.categories()) {
    const chip = CHIP[cat.id];
    if (!chip) continue; // parking, campuses, worship, other: not offered as destinations
    for (const e of directory.byCategory(cat.id)) {
      places.push(e);
      entries.push({
        kind: 'place', category: chip, badge: chip === 'Gardens & plazas' ? 'Garden' : chip === 'Sports venues' ? 'Sports' : chip === 'Libraries' ? 'Library' : chip === 'Shops & services' ? 'Shop' : chip,
        id: `poi:${e.id}`, title: e.name, sub: [e.detail, e.zone !== 'ucla' ? ZONE_NAME[e.zone] : ''].filter(Boolean).join(' · '),
        hay: `${e.name} ${e.altNames.join(' ')} ${e.detail} ${chip} ${cat.label} ${e.id}`, buildingId: e.buildingId ?? '',
        action: () => waypoint(e),
      });
      gameplay.guidance.extraTargets.set(`poi:${e.id}`, () => ({ x: e.target.pos[0], z: e.target.pos[1], zone: e.target.zone, label: e.target.label }));
    }
  }
  campus.addDirectoryEntries(entries);
  gameplay.directory?.refresh();

  const service: PoisService = {
    directory, file,
    layer: (zone = game.state.zone) => layers.get(zone),
    stats: (zone = game.state.zone) => layers.get(zone)?.stats() ?? null,
    excluded: excludeOf,
  };
  ctx.services.set('pois', service);

  // ---- window.__game test helpers
  Object.assign(ctx.testApi, {
    /**
     * POI layer summary of the current (or given) zone: preset, mesh objects / visible ones (upper bound on draw
     * calls), triangles, instances per prop type, signs, solids, corridors (stairs + bridges), what the plan did
     * with every POI kind, and the directory size.
     */
    poiStats: (zone?: ZoneId) => {
      const layer = layers.get(zone ?? game.state.zone);
      if (!layer) return null;
      const status: Record<string, number> = {};
      for (const d of layer.plan.dispositions.values()) status[d.status] = (status[d.status] ?? 0) + 1;
      return { ...layer.stats(), status, excluded: [...excludeOf(layer.zone)], places: places.length, directoryEntries: entries.length };
    },
    /**
     * Cost of the content layers in the CURRENT zone, preset and view: { preset, zone, frame: { calls, triangles }
     * (one direct render of the scene from the player camera, shadow pass included), pois: { calls, triangles,
     * meshes, visibleMeshes, instances per prop type, signs }, landmarks: { calls, triangles, models, near } } —
     * calls / triangles of a layer = the frame with it minus the frame without it (measured by hiding the layer
     * for one extra render). Switch presets with setQuality() and call again for per-preset numbers.
     */
    worldStats: () => {
      const ext = game.exterior(), zone = game.state.zone;
      if (!ext || game.scenes.current !== ext) return null;
      const r = game.renderer, layer = layers.get(zone), lms = landmarksService(ctx)?.models(zone) ?? [];
      const auto = r.info.autoReset;
      const measure = (): { calls: number; triangles: number } => {
        r.info.autoReset = false; r.info.reset();
        r.setRenderTarget(null); r.render(ext.scene, game.camera);
        const out = { calls: r.info.render.calls, triangles: r.info.render.triangles };
        r.info.autoReset = auto;
        return out;
      };
      const frame = measure();
      const diff = (hide: () => void, show: () => void): { calls: number; triangles: number } => {
        hide(); const without = measure(); show();
        return { calls: frame.calls - without.calls, triangles: frame.triangles - without.triangles };
      };
      const poiCost = layer ? diff(() => { layer.group.visible = false; }, () => { layer.group.visible = true; }) : { calls: 0, triangles: 0 };
      const vis = lms.map((m) => [m.model.group.visible, m.model.lowGroup.visible] as const);
      const lmCost = lms.length ? diff(
        () => { for (const m of lms) { m.model.group.visible = false; m.model.lowGroup.visible = false; } },
        () => { lms.forEach((m, i) => { m.model.group.visible = vis[i][0]; m.model.lowGroup.visible = vis[i][1]; }); }) : { calls: 0, triangles: 0 };
      const st = layer?.stats();
      return {
        preset: ctx.quality, zone, frame,
        pois: { ...poiCost, meshes: st?.meshes ?? 0, visibleMeshes: st?.visibleMeshes ?? 0, instances: st?.instances ?? {}, signs: st?.signs ?? 0, visibleSigns: st?.visibleSigns ?? 0 },
        landmarks: { ...lmCost, models: lms.length, near: lms.filter((m) => m.near).map((m) => m.id) },
      };
    },
    /** Named places: [{ id, name, category, zone, pos, buildingId }] (optionally of one zone / category). */
    listPlaces: (zone?: ZoneId, category?: PlaceCategory) => places.filter((e) => (!zone || e.zone === zone) && (!category || e.category === category))
      .map((e) => ({ id: e.id, name: e.name, category: e.category, zone: e.zone, pos: e.target.pos, buildingId: e.buildingId ?? null })),
    /** Waypoint to a named place (same as picking it in the directory); false when the id is unknown. */
    gotoPlace: (poiId: string) => { const e = directory.get(poiId); if (!e) return false; waypoint(e); return true; },
    /** Every generic stair / footbridge corridor of the zone: [{ poiId, kind, from: [x, y, z], to: [x, y, z] }] for walk sweeps. */
    poiCorridors: (zone?: ZoneId) => (layers.get(zone ?? game.state.zone)?.plan.corridors ?? []).map((c) => {
      const a = c.pts[0], b = c.pts[c.pts.length - 1];
      return { poiId: c.id, kind: c.kind, width: c.width, length: c.length, from: [a[0], c.y0, a[1]], to: [b[0], c.y1, b[1]] };
    }),
  });
}
