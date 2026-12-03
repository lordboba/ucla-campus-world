// landmarks feature — the landmark models the lit exterior layer lacks (client/src/landmarks/*), seated on its
// terrain, plus the landmark registry (ctx.services 'landmarks'), map stars and a directory category.
//   zone 'ucla': Janss Steps, Inverted Fountain, Shapiro Fountain, Bruin Bear, the sculpture placeholders
//                (Murphy Sculpture Garden and the other campus artworks), Royce Hall, Pauley Pavilion,
//                Drake Stadium, Straus Stadium (the LA Tennis Center's stands), the Fox Westwood Village Theater and the Bruin Theater (night glow from the sky);
//   zone 'jrs':  Jackie Robinson Stadium from world/jrs-site.json { home, facing, footprint, replaces };
//   zone 'rosebowl': no second bowl — the base rosebowl module's stadium stays the rendered / collidable one;
//                this file only adds seat sections / goal posts / sectionAt to ctx.services 'rosebowl'.
// Powell Library is the exterior layer's own model (world/landmarks.ts): registry entry only.
// Per landmark: seat on the terrain (ZoneWorld.buildingBaseY / terrainAt), replaces -> ZoneWorld.replacedBuildings
// (the generic extrusion disappears; label, entrance and interior stay — the buildings remain ENTERABLE through
// the base interior system), solids -> ZoneWorld.solids (the replaced building's own full-height prism is switched
// off: the model's solids describe the real mass), surfaceAt -> ZoneWorld.surfaces (steps and stands for
// everybody, roofs only for somebody already up there), grapplePoints -> ZoneWorld.grapplePoints, LOD toggle,
// update(dt, time), dispose on a preset change (the models are rebuilt for the new preset; collision is not).
// INTERIM RULE: a landmark the exterior layer has its own GLB + manifest for (world/landmarks.ts LANDMARKS, matched by
// building / POI id or slug: landmarks/supersede.ts — Powell today; Royce, Drake, the Bear, the Inverted Fountain,
// the sculpture garden and Janss Steps are being modelled) is NOT drawn by us: no model in the scene, no replaced
// building, no solids of ours (the manifest's solids and the building prism stand). The gameplay data survives the
// swap: registry entry, plaque position and grapple points still come from our module, and our walkable surface
// (steps, stands) stays unless the manifest brings its own (ramps) over the same ground.
// All models are original procedural art. Royce Hall: the two towers of this model differ slightly as an
// ARTISTIC NOD to its documented model, Sant'Ambrogio in Milan (fact 'royce-model-santambrogio-unequal-towers');
// nothing documents that Royce's own towers differ, and no text here says so.
import * as THREE from 'three';
import type { Building, Poi, PoiFile, XZ, ZoneId } from '../../../../shared/types.ts';
import type { QualityPreset } from '../../../../shared/protocol-ext.ts';
import type { DirectoryEntry } from '../../data/campus.ts';
import type { LandmarkModel } from '../../landmarks/types.ts';
import { OUTDOOR_LANDMARK_POI_IDS, bruinBearFactory, createJanssSteps, createSculptureGarden, invertedFountainFactory, isSculpturePoi, shapiroFountainFactory, sculpturesFactory } from '../../landmarks/_outdoor_index.ts';
import { SCULPTURE_DEFAULT_EXCLUDE } from '../../landmarks/sculptures.ts';
import { GLB_UNAVAILABLE, siteCoversPiece, siteFor } from '../../landmarks/glbSites.ts';
import { createDrakeStadium, createJackieRobinsonStadium, createPauleyPavilion, drakeInputFrom, pauleyInputFrom } from '../../landmarks/_venue_index.ts';
import { buildAckermanStairs, buildAsheCenter, buildBruinTheater, buildFoxTheater, buildGlendon, buildJamesWest, buildJohnWooden, CTO_NOTE, CTO_POS, FALLEN_PINE_NOTE, FALLEN_PINE_POS, findAckermanBuilding, findAsheBuilding, findBruinBuilding, findFoxBuilding, findGlendonBuilding, findJamesWestBuilding, findJohnWoodenBuilding, type TheaterModel } from '../../landmarks/_rooms_index.ts';
import { createRPMaterials, createRoyceHall, type RPMaterials } from '../../landmarks/royce.ts';
import { glbFor, seatGrapplePoints } from '../../landmarks/supersede.ts';
import { STRAUS_BUILDING_ID, createStrausStadium, strausSite } from '../../landmarks/straus.ts';
import { LANDMARKS, pointInRing, type Landmark } from '../../world/landmarks.ts';
import { statueStandIn } from '../../world/venues.ts';
import { FIELD_LEN, ROWS, SEAT_END, SEGMENTS, StadiumModel, directoryPlaces, placeLabel, rowHeight, rowT, type RoseBowlHandle } from '../../rosebowl/index.ts';
import type { AppContext, WorldSolid, ZoneWorld } from '../context.ts';
import { landmarkList, type LandmarkEntry } from './interiorsPlus.ts';
import { skyService } from './sky.ts';
import { terrainService } from './terrain.ts';
import { loadJson } from '../../data/json.ts';

/** How a model's surfaceAt is offered to walkers: 'ground' = steps / stands / plinths, 'roof' = only from above. */
type SurfaceKind = 'ground' | 'roof' | 'none';

interface Placed {
  id: string; name: string; zone: ZoneId;
  model: LandmarkModel;
  /** Terrain seat added to the model's own heights (0 for the outdoor models, which are built on absolute terrain). */
  baseY: number;
  center: XZ; radius: number;
  surface: SurfaceKind;
  near: boolean;
  theater?: TheaterModel;
  /** Set when the exterior layer has its own model for this landmark: ours is data only (not in the scene). */
  glb?: Landmark;
  /** Built without the pieces an exterior-layer model covers (campus sculptures minus the garden's). */
  partial?: boolean;
}

/** LOD distances per preset (phone: the cheap far model takes over sooner). */
const LOD_SCALE: Record<QualityPreset, number> = { phone: 0.75, laptop: 1, desktop: 1.2 };

/** What is known about a landmark whether or not a model of ours stands there. */
interface Def { id: string; name: string; zone: ZoneId; buildingId?: string; poiId?: string; model: 'ours' | 'exterior-layer' | 'base' | 'none'; note?: string }

export interface LandmarksService {
  /** The registry (same array as ctx.services 'landmarks'). */
  list(): LandmarkEntry[];
  /** Models of ours standing in a zone. */
  models(zone?: ZoneId): ReadonlyArray<{ id: string; name: string; model: LandmarkModel; baseY: number; near: boolean }>;
  /** Plaque position (absolute y) of a landmark of ours, for fact markers / quests. */
  plaque(id: string): { zone: ZoneId; pos: [number, number, number]; facing: number } | null;
  /** The exterior-layer model (GLB) standing in for one of our landmarks right now, if any. */
  glbOf(id: string, zone: ZoneId): Landmark | undefined;
  /** Rebuild a zone's models (a GLB became unavailable: landmarks/glbSites.ts GLB_UNAVAILABLE). */
  reinstall(zone: ZoneId): void;
  /** Name plates of the procedural sculptures standing in a zone right now (title + artist text; absolute y). */
  sculpturePlaques(zone: ZoneId): ReadonlyArray<{ id: string; text: string; pos: [number, number, number] }>;
}

/**
 * Switch collision prisms on / off in place (CollisionGrid has no remove): a switched-off prism has bottom = top = -1e9
 * (the convention the traversal anchor index and the replaced-building prisms already use). `solids` are the
 * WorldSolid objects handed to ZoneWorld.solids; their collider prisms are found by ring identity.
 */
export function setSolidsEnabled(collider: { polys: Array<{ rings: unknown[]; bottom: number; top: number }> }, solids: ReadonlyArray<WorldSolid>, heights: ReadonlyArray<readonly [number, number]>, on: boolean): void {
  const at = new Map<unknown, number>();
  solids.forEach((s, i) => { at.set(s.ring, i); s.bottom = on ? heights[i][0] : -1e9; s.top = on ? heights[i][1] : -1e9; });
  for (const poly of collider.polys) {
    const i = at.get(poly.rings[0]);
    if (i !== undefined) { poly.bottom = solids[i].bottom; poly.top = solids[i].top; }
  }
}
export const landmarksService = (ctx: AppContext): LandmarksService | undefined => ctx.services.get('landmarkModels') as LandmarksService | undefined;

/** Rose Bowl seat section as the base stadium model numbers them (HUD "Section N"): 24 sections of 8 segments. */
export interface RoseBowlSection { id: string; label: string; pos: XZ; y: number; radius: number }
export interface RoseBowlGoalPost { id: 'north' | 'south'; base: [number, number, number]; out: XZ; axis: XZ; crossbarY: number; uprightTopY: number; halfWidth: number }
/** Added to the base RoseBowlHandle in ctx.services 'rosebowl'. Heights are absolute (stadium pad included). */
export interface RoseBowlExtras {
  sections(): RoseBowlSection[];
  goalPosts(): RoseBowlGoalPost[];
  /** Section id ("1".."24") of a point on the stands, or null (field, tunnels, rim, outside). */
  sectionAt(x: number, z: number): string | null;
}
const SECTION_SEGMENTS = 8;

const ROYCE_ID = 'way/422876632', POWELL_ID = 'way/422876626', KERCKHOFF_ID = 'way/422876581';
const SCULPTURE_GARDEN_POI = /murphy sculpture garden/i;
const JRS_NOTE = 'Procedural ballpark on the mapped field (regulation diamond); the stands are an approximation.';
const ROYCE_NOTE = 'Procedural model. Its two towers differ slightly as an artistic nod to Sant\'Ambrogio in Milan, the documented model for Royce Hall.';

interface JrsSite { home: XZ; facing: number; footprint?: XZ[]; replaces?: string[] }

const ringCentre = (ring: ReadonlyArray<XZ>): { c: XZ; r: number } => {
  let x = 0, z = 0;
  for (const p of ring) { x += p[0]; z += p[1]; }
  x /= ring.length || 1; z /= ring.length || 1;
  let r = 0;
  for (const p of ring) r = Math.max(r, Math.hypot(p[0] - x, p[1] - z));
  return { c: [x, z], r };
};

export async function register(ctx: AppContext): Promise<void> {
  const { game, campus, gameplay } = ctx;
  const poiFile = await loadJson<PoiFile>('world/pois.json');
  const jrsSite = await loadJson<JrsSite>('world/jrs-site.json');
  const pois: Poi[] = poiFile?.pois ?? [];
  if (!poiFile) console.warn('[landmarks] world/pois.json is not available, so outdoor landmarks use their built-in geometry');

  const placed = new Map<ZoneId, Placed[]>();
  /** Zones whose collision / surfaces / grapple points were handed over (append-only, once). */
  const wired = new Set<ZoneId>();
  const defs: Def[] = [];
  const failures: { id: string; error: string }[] = [];
  let rpMaterials: RPMaterials | null = null;
  /** The exterior layer's own model for one of our landmarks, while the settings show landmark models and its file loads. */
  // (a stadium model — Landmark.structural — is shown on every setting)
  const activeGlb = (id: string, zone: ZoneId): Landmark | undefined => {
    const lm = glbFor(id, zone, GLB_UNAVAILABLE.size ? LANDMARKS.filter((l) => !GLB_UNAVAILABLE.has(l.url)) : LANDMARKS);
    return lm && (game.perf.settings.landmarkModels || lm.structural) ? lm : undefined;
  };
  /** The grapple points we handed to each zone (ZoneWorld.grapplePoints), replaced whenever the zone's models are. */
  const grappleSets = new Map<ZoneId, Set<[number, number, number]>>();
  /** Our solids per zone:landmark as first built (collision is preset independent), switched with what is drawn. */
  const solidSets = new Map<string, { solids: WorldSolid[]; heights: [number, number][] }>();

  // ------------------------------------------------------------------ building the models of a zone
  const buildZone = (world: ZoneWorld, quality: QualityPreset): Placed[] => {
    const zone = world.zone.id, out: Placed[] = [];
    const terrain = (x: number, z: number): number => world.terrainAt(x, z);
    const zonePois = pois.filter((p) => p.zone === zone);
    const byId = new Map(world.zone.buildings.map((b) => [b.id, b]));
    const add = (id: string, name: string, surface: SurfaceKind, make: () => { model: LandmarkModel; baseY: number; ring?: ReadonlyArray<XZ>; /** already built without the pieces a GLB covers */ partial?: boolean } | null): void => {
      try {
        const r = make();
        if (!r) return;
        r.model.group.position.y = r.baseY; r.model.lowGroup.position.y = r.baseY;
        for (const g of [r.model.group, r.model.lowGroup]) { g.updateMatrix(); g.updateMatrixWorld(true); }
        // bounds for the LOD distance and the surface lookup: the footprint when there is one, else the model itself
        let c: XZ, rad: number;
        if (r.ring && r.ring.length >= 3) ({ c, r: rad } = ringCentre(r.ring));
        else {
          const box = new THREE.Box3().setFromObject(r.model.group);
          if (box.isEmpty()) { const pl = r.model.plaque.pos; c = [pl[0], pl[2]]; rad = 12; }
          else { c = [(box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2]; rad = Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z) / 2; }
        }
        const p: Placed = { id, name, zone, model: r.model, baseY: r.baseY, center: c, radius: rad, surface, near: true, theater: 'emissiveLevel' in r.model ? (r.model as TheaterModel) : undefined, partial: r.partial };
        // the exterior layer's own model wins (when the preset shows landmark models at all)
        const glb = r.partial ? undefined : activeGlb(id, zone);
        if (glb) {
          p.glb = glb;
          // keep our walkable surface only where the manifest has none of its own
          if (surface !== 'none' && r.model.surfaceAt) {
            let own = false;
            for (let i = 0; i < 64 && !own; i++) {
              const a = i * 2.399963, rr = rad * Math.sqrt((i + 0.5) / 64), x = c[0] + Math.cos(a) * rr, z = c[1] + Math.sin(a) * rr;
              if (r.model.surfaceAt(x, z) !== undefined && glb.groundAt(x, z) !== null) own = true;
            }
            if (own) p.surface = 'none';
          }
          r.model.dispose(); // GPU resources are not needed; plaque / grapple points / surfaceAt are plain data
        }
        out.push(p);
      } catch (err) {
        failures.push({ id, error: String(err) });
        console.error(`[landmarks] ${id} failed to build; keeping the generic building / ground`, err);
      }
    };
    const seat = (b: Building): number => world.buildingBaseY(b);

    if (zone === 'ucla') {
      // outdoor models are built on ABSOLUTE terrain heights (baseY 0)
      const input = { quality, buildings: [] as Building[], pois: zonePois, groundAt: terrain };
      // the lidar terrain cannot be carved: no grass shoulders (they only fit a carved ground); the steps are seated on
      // the real slope and the higher of step / terrain is what is seen and walked on
      add('janss-steps', 'Janss Steps', 'ground', () => ({ model: createJanssSteps(input, { shoulders: false }), baseY: 0 }));
      add('inverted-fountain', 'Inverted Fountain', 'ground', () => ({ model: invertedFountainFactory(input), baseY: 0 }));
      add('shapiro-fountain', 'Shapiro Fountain', 'ground', () => ({ model: shapiroFountainFactory(input), baseY: 0 }));
      add('bruin-bear', 'The Bruin Bear', 'ground', () => ({ model: bruinBearFactory(input), baseY: 0 }));
      add('sculptures', 'Campus sculptures', 'ground', () => {
        // the sculpture garden's own model covers only the garden: our placeholders inside it give way, the other
        // campus artworks stay ours
        const g = activeGlb('sculptures', zone), site = g ? siteFor(g) : undefined;
        // (a statue POI on the grounds of a building model that brings the statue itself — John Wooden at Pauley Pavilion — gets no stand-in: world/venues.ts)
        const shown = LANDMARKS.filter((l) => game.perf.settings.landmarkModels || l.structural);
        const inside = zonePois.filter((p) => isSculpturePoi(p) && ((!!site?.covers && siteCoversPiece(site, p.pos[0], p.pos[1], p.name)) || !!statueStandIn(world.zone, p.pos[0], p.pos[1], shown))).map((p) => p.id);
        if (!inside.length) return { model: sculpturesFactory(input), baseY: 0 };
        return { model: createSculptureGarden(input, { exclude: [...SCULPTURE_DEFAULT_EXCLUDE, ...inside] }), baseY: 0, partial: true };
      });

      const royce = byId.get(ROYCE_ID) ?? world.zone.buildings.find((b) => b.name === 'Royce Hall');
      if (royce) add('royce-hall', 'Royce Hall', 'roof', () => {
        rpMaterials ??= createRPMaterials(quality);
        return { model: createRoyceHall({ quality, buildings: [royce], pois: [] }, { materials: rpMaterials }), baseY: seat(royce), ring: royce.footprint };
      });
      add('pauley-pavilion', 'Pauley Pavilion', 'roof', () => {
        const inp = pauleyInputFrom(world.zone.buildings, zonePois, quality);
        return inp.buildings[0] ? { model: createPauleyPavilion(inp), baseY: seat(inp.buildings[0]), ring: inp.buildings[0].footprint } : null;
      });
      add('drake-stadium', 'Drake Stadium', 'ground', () => {
        const inp = drakeInputFrom(world.zone.buildings, zonePois, quality);
        return inp.buildings[0] ? { model: createDrakeStadium(inp), baseY: seat(inp.buildings[0]), ring: inp.buildings[0].footprint } : null;
      });
      // Straus Stadium (LA Tennis Center): stands round the stadium court pad the terrain was levelled for (world/courts.ts)
      add('straus-stadium', 'Straus Stadium', 'ground', () => {
        const b = byId.get(STRAUS_BUILDING_ID), site = b ? strausSite(b.footprint, game.exterior(zone)?.terrain.courts ?? []) : null;
        if (!b || !site) return null;
        const level = site.pad.level;
        // portals where the mapped outdoor flights and footways reach the stands from behind
        const entries = [...(game.exterior(zone)?.terrain.stairs?.stairs ?? []).flatMap((st) => st.flights.filter((f) => !f.skip).map((f) => f.line)), ...world.zone.paths.map((p) => p.points)];
        return { model: createStrausStadium({ quality, ring: b.footprint, inner: site.inner, ground: (x, z) => terrain(x, z) - level, buildingId: b.id, entries }), baseY: level, ring: b.footprint };
      });
      add('fox-theater', 'Fox Westwood Village Theater', 'none', () => {
        const b = findFoxBuilding(world.zone.buildings);
        return b ? { model: buildFoxTheater({ quality, buildings: [b], pois: [] }), baseY: seat(b), ring: b.footprint } : null;
      });
      add('bruin-theater', 'Bruin Theater', 'none', () => {
        const b = findBruinBuilding(world.zone.buildings);
        return b ? { model: buildBruinTheater({ quality, buildings: [b], pois: [] }), baseY: seat(b), ring: b.footprint } : null;
      });
      add('the-glendon', 'The Glendon', 'none', () => {
        const b = findGlendonBuilding(world.zone.buildings);
        if (!b) return null;
        const baseY = seat(b);
        return { model: buildGlendon({ quality, buildings: [b], pois: [], groundAt: (x, z) => terrain(x, z) - baseY }), baseY, ring: b.footprint };
      });
      add('james-west-alumni-center', 'James West Alumni Center', 'none', () => {
        const b = findJamesWestBuilding(world.zone.buildings);
        if (!b) return null;
        const baseY = seat(b);
        return { model: buildJamesWest({ quality, buildings: [b], pois: [], groundAt: (x, z) => terrain(x, z) - baseY }), baseY, ring: b.footprint };
      });
      add('ashe-center', 'Arthur Ashe Student Health Center', 'none', () => {
        const b = findAsheBuilding(world.zone.buildings);
        if (!b) return null;
        const baseY = seat(b);
        return { model: buildAsheCenter({ quality, buildings: [b], pois: [], groundAt: (x, z) => terrain(x, z) - baseY }), baseY, ring: b.footprint };
      });
      add('john-wooden-center', 'John Wooden Center', 'none', () => {
        const b = findJohnWoodenBuilding(world.zone.buildings);
        if (!b) return null;
        const baseY = seat(b);
        return { model: buildJohnWooden({ quality, buildings: [b], pois: [], groundAt: (x, z) => terrain(x, z) - baseY }), baseY, ring: b.footprint };
      });
      add('ackerman-store-stairs', 'UCLA Store Stairs', 'none', () => {
        const b = findAckermanBuilding(world.zone.buildings);
        if (!b) return null;
        return { model: buildAckermanStairs({ quality, buildings: [b], pois: [] }), baseY: seat(b), ring: b.footprint };
      });
    } else if (zone === 'jrs' && jrsSite && Array.isArray(jrsSite.home)) {
      add('jackie-robinson-stadium', 'Jackie Robinson Stadium', 'ground', () => {
        const replaces = (jrsSite.replaces ?? []).filter((id) => byId.has(id));
        const model = createJackieRobinsonStadium({ quality, home: jrsSite.home, facing: jrsSite.facing, footprint: jrsSite.footprint, replaces });
        // a level ballpark on real ground: the field sits at the HIGHEST ground under the playing surface (so no
        // terrain shows through the grass); where the ground falls away the apron skirt / stands cover the gap
        let top = -Infinity;
        for (const p of model.layout.fieldRing) top = Math.max(top, terrain(p[0], p[1]));
        const h = jrsSite.home; top = Math.max(top, terrain(h[0], h[1]));
        for (let i = 1; i <= 12; i++) for (const p of model.layout.fieldRing) top = Math.max(top, terrain(h[0] + ((p[0] - h[0]) * i) / 13, h[1] + ((p[1] - h[1]) * i) / 13));
        return { model, baseY: Number.isFinite(top) ? top + 0.05 : 0, ring: model.layout.siteRing };
      });
    }
    return out;
  };

  /** Hand a zone's models to the scene; collision / surfaces / grapple points only the first time. */
  const install = (world: ZoneWorld, quality: QualityPreset): void => {
    const zone = world.zone.id, scene = game.exterior(zone);
    if (!scene) return;
    for (const p of placed.get(zone) ?? []) { p.model.group.removeFromParent(); p.model.lowGroup.removeFromParent(); if (!p.glb) p.model.dispose(); }
    if (zone === 'ucla' && rpMaterials) { rpMaterials.dispose(); rpMaterials = null; }
    const list = buildZone(world, quality);
    placed.set(zone, list);
    for (const p of list) {
      if (p.glb) continue;
      p.model.lowGroup.visible = false;
      scene.scene.add(p.model.group, p.model.lowGroup);
    }
    // our solids follow what is drawn: on while our model stands, off while the exterior layer's model (which brings
    // its own solids) does. Registered the first time each landmark is built; switched in place afterwards.
    const syncSolids = (): void => {
      const live = new Set<string>();
      for (const p of list) {
        const key = `${zone}:${p.id}:${p.partial ? 'partial' : 'full'}`;
        if (!p.glb) live.add(key);
        let set = solidSets.get(key);
        if (!set) {
          set = { solids: [], heights: [] };
          for (const s of p.model.solids) {
            set.solids.push({ ring: s.ring as [number, number][], holes: s.holes as [number, number][][] | undefined, bottom: p.baseY + s.bottom, top: p.baseY + s.top } satisfies WorldSolid);
            set.heights.push([p.baseY + s.bottom, p.baseY + s.top]);
          }
          solidSets.set(key, set);
          world.solids.push(...set.solids);
        }
      }
      terrainService(ctx)?.sync(zone);
      for (const [key, set] of solidSets) if (key.startsWith(`${zone}:`)) setSolidsEnabled(scene.collider, set.solids, set.heights, live.has(key));
    };
    // Grapple points follow what is DRAWN (every install: a preset change swaps our model and the exterior layer's).
    // Ours as authored; where the exterior layer's model stands instead, seated on that model's collision — its
    // solids / walls / footprint prism in the scene's collider and its walkable rows (landmarks/supersede.ts).
    const syncGrapple = (): void => {
      const old = grappleSets.get(zone);
      if (old?.size) { const keep = world.grapplePoints.filter((g) => !old.has(g)); world.grapplePoints.length = 0; world.grapplePoints.push(...keep); }
      const mine = new Set<[number, number, number]>();
      const buildingIndex = new Map(world.zone.buildings.map((b, i) => [b.id, i]));
      for (const p of list) {
        let pts = p.model.grapplePoints.map((g): [number, number, number] => [g[0], g[1] + p.baseY, g[2]]);
        if (p.glb && pts.length) {
          const glb = p.glb, b = glb.buildingId ? world.zone.buildings.find((x) => x.id === glb.buildingId) : undefined;
          const ref = b ? buildingIndex.get(b.id) : undefined, glbBase = b ? world.buildingBaseY(b) : p.baseY;
          let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
          for (const g of pts) { x0 = Math.min(x0, g[0] - 2); x1 = Math.max(x1, g[0] + 2); z0 = Math.min(z0, g[2] - 2); z1 = Math.max(z1, g[2] + 2); }
          // (a building model's solids carry its building's ref; a free-standing model's are whatever stands there)
          const near = scene.collider.polys.filter((q) => q.top > -1e8 && q.top > q.bottom && (ref === undefined || q.ref === ref) && q.maxX >= x0 && q.minX <= x1 && q.maxZ >= z0 && q.minZ <= z1);
          const topAt = (x: number, z: number): number | undefined => {
            let top: number | undefined;
            for (const q of near) {
              if (x < q.minX || x > q.maxX || z < q.minZ || z > q.maxZ || !pointInRing(q.rings[0], x, z)) continue;
              if (q.rings.length > 1 && q.rings.slice(1).some((h) => pointInRing(h, x, z))) continue;
              if (top === undefined || q.top > top) top = q.top;
            }
            // (the walkable rows of a building model — a stadium's stands; a free-standing model's base is its site's, not ours)
            const row = b ? glb.groundAt(x, z, Infinity) : null;
            if (row !== null && (top === undefined || glbBase + row > top)) top = glbBase + row;
            return top;
          };
          pts = seatGrapplePoints(pts, topAt, (x, z) => world.terrainAt(x, z));
        }
        for (const g of pts) { mine.add(g); world.grapplePoints.push(g); }
      }
      grappleSets.set(zone, mine);
    };
    syncGrapple();
    if (wired.has(zone)) { syncSolids(); return; }
    wired.add(zone);
    const index = new Map(world.zone.buildings.map((b, i) => [b.id, i]));
    for (const p of list) {
      if (p.glb) continue; // the exterior layer's model brings its own solids and keeps the building prism
      for (const id of p.model.replaces) {
        world.replacedBuildings.add(id);
        // the building's own prism (footprint x full height) gives way to the model's solids
        const ref = index.get(id);
        // (not the exterior layer's model solids: they share the building's ref for label sight lines only)
        const [m0, m1] = scene.modelSolidPolys, polys = scene.collider.polys;
        if (ref !== undefined) for (let i = 0; i < polys.length; i++) if (polys[i].ref === ref && (i < m0 || i >= m1)) { polys[i].bottom = -1e9; polys[i].top = -1e9; }
      }
    }
    // one provider per zone, reading the CURRENT models (a preset change swaps them; their surfaces are preset independent)
    world.surfaces.push((x, z, fromY) => {
      let best: number | undefined;
      for (const p of placed.get(zone) ?? []) {
        if (p.surface === 'none' || !p.model.surfaceAt) continue;
        const dx = x - p.center[0], dz = z - p.center[1], r = p.radius + 30;
        if (p.id !== 'sculptures' && dx * dx + dz * dz > r * r) continue;
        const s = p.model.surfaceAt(x, z);
        if (s === undefined || !Number.isFinite(s)) continue;
        const y = s + p.baseY;
        // roofs carry only somebody who is already up there (grapple / jump landings), never a walker at the door
        // (a placement probe from above — teleport / leaving a building, fromY = Infinity — is not "up there":
        // a map teleport onto Royce or Pauley must be pushed out to the ground like on any other building)
        if (p.surface === 'roof' && !(fromY !== undefined && Number.isFinite(fromY) && fromY >= y - 0.6)) continue;
        if (best === undefined || y > best) best = y;
      }
      return best;
    });
    syncSolids();
  };

  game.bus.on('quality:changed', ({ settings, previous }) => {
    if (settings.preset === previous.preset && settings.landmarkModels === previous.landmarkModels) return;
    for (const zone of [...placed.keys()]) { const w = ctx.worlds.get(zone); if (w) install(w, settings.preset); }
    registry();
  });

  // ------------------------------------------------------------------ per frame: LOD, night glow, animation
  let time = 0, lodAcc = 1;
  const cam = new THREE.Vector3();
  game.addSystem((dt) => {
    time += dt;
    const ext = game.exterior();
    if (!ext || game.scenes.current !== ext) return;
    const list = placed.get(game.state.zone);
    if (!list?.length) return;
    lodAcc += dt;
    if (lodAcc >= 0.25) {
      lodAcc = 0;
      game.camera.getWorldPosition(cam);
      const scale = LOD_SCALE[ctx.quality] ?? 1;
      for (const p of list) {
        if (p.glb) continue;
        const d = Math.hypot(cam.x - p.center[0], cam.z - p.center[1]) - p.radius, lod = p.model.lodDistance * scale;
        // hysteresis so walking along the boundary does not flicker
        p.near = p.near ? d < lod * 1.08 : d < lod;
        p.model.group.visible = p.near; p.model.lowGroup.visible = !p.near;
      }
    }
    const dark = 1 - (skyService(ctx)?.state.daylight ?? 1);
    for (const p of list) {
      if (p.glb) continue;
      if (p.theater) p.theater.emissiveLevel = dark;
      if (p.near) p.model.update?.(dt, time);
    }
  });

  // ------------------------------------------------------------------ registry + map + directory
  const zoneOf = (id: ZoneId) => game.zoneData(id);
  const poiByName = (zone: ZoneId, re: RegExp): Poi | undefined => pois.find((p) => p.zone === zone && !!p.name && re.test(p.name));
  const mapMarkers = game.ui.fullmap.markers;
  const dirDone = new Set<string>();
  function registry(): void {
    const list = landmarkList(ctx);
    const upsert = (e: LandmarkEntry, def: Def): void => {
      const i = list.findIndex((l) => l.id === e.id && !l.indoor);
      if (i >= 0) list[i] = e; else list.push(e);
      const di = defs.findIndex((d) => d.id === def.id);
      if (di >= 0) defs[di] = def; else defs.push(def);
      const mi = mapMarkers.findIndex((m) => m.id === e.id);
      const marker = { id: e.id, zone: e.zone, x: e.pos[0], z: e.pos[1], label: e.name };
      if (mi >= 0) mapMarkers[mi] = marker; else mapMarkers.push(marker);
      gameplay.guidance.extraTargets.set(`landmark:${e.id}`, () => ({ x: e.pos[0], z: e.pos[1], zone: e.zone, label: e.name }));
      if (!dirDone.has(e.id)) {
        dirDone.add(e.id);
        const entry: DirectoryEntry = {
          kind: 'place', category: 'Landmarks', badge: 'Landmark', id: `landmark:${e.id}`, title: e.name,
          sub: [e.zone === 'ucla' ? 'UCLA' : e.zone === 'rosebowl' ? 'Rose Bowl, Pasadena (by bus)' : 'Jackie Robinson Stadium (by bus)', def.note ?? ''].filter(Boolean).join(' · '),
          hay: `${e.name} landmark ${e.id}`, buildingId: e.buildingId ?? '',
          action: () => {
            const cur = landmarkList(ctx).find((l) => l.id === e.id && !l.indoor) ?? e;
            game.setWaypoint({ x: cur.pos[0], z: cur.pos[1], label: cur.name, zone: cur.zone });
            if (cur.zone !== game.state.zone) game.bus.emit('ui:toast', { text: `${cur.name} is in another zone. Take the bus from a bus stop.`, ms: 3200 });
          },
        };
        campus.addDirectoryEntries([entry]);
      }
    };
    const model = (zone: ZoneId, id: string): Placed | undefined => placed.get(zone)?.find((p) => p.id === id);
    const fromModel = (zone: ZoneId, id: string, name: string, extra: Partial<LandmarkEntry> = {}, note?: string): void => {
      const p = model(zone, id);
      if (!p) return;
      const pl = p.model.plaque.pos;
      upsert({ id, name, zone, pos: [pl[0], pl[2]], ...extra }, { id, name, zone, buildingId: extra.buildingId, poiId: extra.poiId, model: p.glb ? 'exterior-layer' : 'ours', note: p.glb ? undefined : note });
    };
    const ucla = zoneOf('ucla');
    if (ucla && ctx.worlds.has('ucla')) {
      fromModel('ucla', 'royce-hall', 'Royce Hall', { buildingId: ROYCE_ID }, ROYCE_NOTE);
      const powell = ucla.buildings.find((b) => b.id === POWELL_ID);
      if (powell) {
        const e = powell.entrances[0] ?? powell.centroid;
        upsert({ id: 'powell-library', name: 'Powell Library', zone: 'ucla', pos: [e[0], e[1]], buildingId: powell.id }, { id: 'powell-library', name: 'Powell Library', zone: 'ucla', buildingId: powell.id, model: 'exterior-layer' });
      }
      // Kerckhoff Hall: the exterior layer's model on the OSM building (entrances, interior and facts stay the building's)
      const kerckhoff = ucla.buildings.find((b) => b.id === KERCKHOFF_ID);
      if (kerckhoff && LANDMARKS.some((l) => l.buildingId === KERCKHOFF_ID)) {
        const e = kerckhoff.entrances[0] ?? kerckhoff.centroid;
        upsert({ id: 'kerckhoff-hall', name: 'Kerckhoff Hall', zone: 'ucla', pos: [e[0], e[1]], buildingId: kerckhoff.id }, { id: 'kerckhoff-hall', name: 'Kerckhoff Hall', zone: 'ucla', buildingId: kerckhoff.id, model: 'exterior-layer' });
      }
      fromModel('ucla', 'janss-steps', 'Janss Steps', { poiId: OUTDOOR_LANDMARK_POI_IDS[0] });
      fromModel('ucla', 'bruin-bear', 'The Bruin Bear', { poiId: OUTDOOR_LANDMARK_POI_IDS[3] });
      fromModel('ucla', 'inverted-fountain', 'Inverted Fountain', { poiId: OUTDOOR_LANDMARK_POI_IDS[1] });
      fromModel('ucla', 'shapiro-fountain', 'Shapiro Fountain', { poiId: OUTDOOR_LANDMARK_POI_IDS[2] });
      const pauley = model('ucla', 'pauley-pavilion'), drake = model('ucla', 'drake-stadium'), fox = model('ucla', 'fox-theater'), bruin = model('ucla', 'bruin-theater'), glendon = model('ucla', 'the-glendon'), jw = model('ucla', 'james-west-alumni-center'), ashe = model('ucla', 'ashe-center'), wooden = model('ucla', 'john-wooden-center');
      fromModel('ucla', 'pauley-pavilion', 'Pauley Pavilion', { buildingId: pauley?.model.replaces[0] });
      fromModel('ucla', 'drake-stadium', 'Drake Stadium', { buildingId: drake?.model.replaces[0] });
      fromModel('ucla', 'fox-theater', 'Fox Westwood Village Theater', { buildingId: fox?.model.replaces[0] });
      fromModel('ucla', 'bruin-theater', 'Bruin Theater', { buildingId: bruin?.model.replaces[0] });
      fromModel('ucla', 'the-glendon', 'The Glendon', { buildingId: glendon?.model.replaces[0] });
      fromModel('ucla', 'james-west-alumni-center', 'James West Alumni Center', { buildingId: jw?.model.replaces[0] });
      fromModel('ucla', 'ashe-center', 'Arthur Ashe Student Health Center', { buildingId: ashe?.model.replaces[0] });
      fromModel('ucla', 'john-wooden-center', 'John Wooden Center', { buildingId: wooden?.model.replaces[0] });
      const garden = poiByName('ucla', SCULPTURE_GARDEN_POI);
      if (garden) upsert({ id: 'sculpture-garden', name: 'Murphy Sculpture Garden', zone: 'ucla', pos: [garden.pos[0], garden.pos[1]], poiId: garden.id }, { id: 'sculpture-garden', name: 'Murphy Sculpture Garden', zone: 'ucla', poiId: garden.id, model: activeGlb('sculptures', 'ucla') ? 'exterior-layer' : model('ucla', 'sculptures') ? 'ours' : 'none', note: 'Sculptures are abstract stand-ins, not copies of the artworks.' });
    }
    // Rose Bowl: listed from the start (quests / the directory point at it before the zone is ever loaded)
    const rb = zoneOf('rosebowl'), st = (ctx.services.get('rosebowl') as RoseBowlHandle | undefined)?.stadium;
    if (st) {
      const f = st.model.f, gate = st.model.point(1.12, 0); // just outside the south tunnel
      upsert({ id: 'rose-bowl', name: 'Rose Bowl Stadium', zone: 'rosebowl', pos: [gate[0], gate[1]], buildingId: 'relation/1640891' }, { id: 'rose-bowl', name: 'Rose Bowl Stadium', zone: 'rosebowl', buildingId: 'relation/1640891', model: st.landmark ? 'exterior-layer' : 'base' });
      void f;
      // the stadium model's named places (rosebowl/places.ts): a map marker each and a directory entry that sets a
      // waypoint on a row of the place (the student section, the Field Club)
      for (const p of directoryPlaces(st.landmark)) {
        const id = `rose-bowl:${p.id}`, label = placeLabel(p);
        const mi = mapMarkers.findIndex((m) => m.id === id), marker = { id, zone: 'rosebowl', x: p.pos[0], z: p.pos[1], label };
        if (mi >= 0) mapMarkers[mi] = marker; else mapMarkers.push(marker);
        if (dirDone.has(id)) continue;
        dirDone.add(id);
        campus.addDirectoryEntries([{
          kind: 'place', category: 'Sports venues', badge: 'Seats', id, title: label, sub: ['Rose Bowl Stadium', p.note ?? ''].filter(Boolean).join(' · '),
          hay: `${label} ${p.name} rose bowl ${p.kind} seats ${p.kind === 'section' ? 'students den bruins' : 'premium club'}`, buildingId: 'relation/1640891',
          action: () => {
            game.setWaypoint({ x: p.pos[0], z: p.pos[1], label, zone: 'rosebowl' });
            if (game.state.zone !== 'rosebowl') game.bus.emit('ui:toast', { text: `${label} is at the Rose Bowl. Take the bus from a bus stop.`, ms: 3200 });
          },
        }]);
        gameplay.guidance.extraTargets.set(id, () => ({ x: p.pos[0], z: p.pos[1], zone: 'rosebowl', label }));
      }
    } else if (!list.some((l) => l.id === 'rose-bowl')) {
      const p = rb?.spawn ?? [9, 152];
      upsert({ id: 'rose-bowl', name: 'Rose Bowl Stadium', zone: 'rosebowl', pos: [p[0], p[1]], buildingId: 'relation/1640891' }, { id: 'rose-bowl', name: 'Rose Bowl Stadium', zone: 'rosebowl', buildingId: 'relation/1640891', model: 'base' });
    }
    if (model('jrs', 'jackie-robinson-stadium')) fromModel('jrs', 'jackie-robinson-stadium', 'Jackie Robinson Stadium', { buildingId: 'way/232920641' }, JRS_NOTE);
    else if (!list.some((l) => l.id === 'jackie-robinson-stadium') && jrsSite) {
      // before the zone is loaded: the shuttle-side concourse behind home plate (replaced by the plaque position later)
      upsert({ id: 'jackie-robinson-stadium', name: 'Jackie Robinson Stadium', zone: 'jrs', pos: [jrsSite.home[0], jrsSite.home[1] + 24], buildingId: 'way/232920641' }, { id: 'jackie-robinson-stadium', name: 'Jackie Robinson Stadium', zone: 'jrs', buildingId: 'way/232920641', model: 'ours', note: JRS_NOTE });
    }
    gameplay.directory?.refresh();
  }
  // zones already loaded, and every zone loaded later (after everything registry() needs exists)
  ctx.onZone((world) => {
    try { install(world, ctx.quality); registry(); }
    catch (err) { console.error(`[landmarks] zone ${world.zone.id} failed`, err); }
  });
  registry();

  // ------------------------------------------------------------------ Rose Bowl extras for quests / minigames
  const stadiumOf = (): { model: StadiumModel; baseY: number; glb: boolean; surfaceAt(x: number, z: number): number | undefined } | null => {
    const st = (ctx.services.get('rosebowl') as RoseBowlHandle | undefined)?.stadium;
    return st ? { model: st.model, baseY: st.baseY, glb: !!st.landmark, surfaceAt: st.surfaceAt } : null;
  };
  const extras: RoseBowlExtras = {
    sections() {
      const st = stadiumOf();
      if (!st) return [];
      const row = 14, t = rowT(row) + (SEAT_END / ROWS) * 0.5, out: RoseBowlSection[] = [];
      if (st.glb) {
        // the stadium model: a seat ON one of its walkable rows, a few metres above the field, near the middle of
        // the section (the nearest spot to t = 0.3 that has a row under it)
        for (let n = 0; n < SEGMENTS / SECTION_SEGMENTS; n++) {
          for (let k = 0; k < 40; k++) {
            const tt = 0.3 + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 0.02, seg = n * SECTION_SEGMENTS + 2 + (k > 20 ? 1 : 0);
            const p = st.model.point(tt, StadiumModel.centrePhi(seg)), y = st.surfaceAt(p[0], p[1]);
            if (tt <= 0.02 || tt >= 0.95 || y === undefined || y < st.baseY + 1.5) continue;
            out.push({ id: String(n + 1), label: `Section ${n + 1}`, pos: [p[0], p[1]], y, radius: 8 });
            break;
          }
        }
        return out;
      }
      for (let n = 0; n < SEGMENTS / SECTION_SEGMENTS; n++) {
        const p = st.model.point(t, StadiumModel.centrePhi(n * SECTION_SEGMENTS + 2)); // segment 2 of 8: plain seats (aisles at 4, tunnels at 0)
        out.push({ id: String(n + 1), label: `Section ${n + 1}`, pos: [p[0], p[1]], y: st.baseY + rowHeight(row), radius: 8 });
      }
      return out;
    },
    goalPosts() {
      const st = stadiumOf();
      if (!st) return [];
      const f = st.model.f;
      // rosebowl/build.ts: gooseneck posts on the goal lines' back (crossbar 5.64 m wide at 3.05 m, uprights 9.2 m);
      // φ = 0 (+L) is the south end
      return ([['south', 1], ['north', -1]] as const).map(([id, s]): RoseBowlGoalPost => ({
        id, base: [f.cx + f.lx * s * (FIELD_LEN / 2), st.baseY, f.cz + f.lz * s * (FIELD_LEN / 2)] as [number, number, number],
        out: [f.lx * s, f.lz * s] as XZ, axis: [-f.lz * s, f.lx * s] as XZ /* the kicker's right when facing `out` */, crossbarY: st.baseY + 3.05, uprightTopY: st.baseY + 3.05 + 9.2, halfWidth: 2.82,
      }));
    },
    sectionAt(x, z) {
      const st = stadiumOf();
      if (!st) return null;
      const { t, phi } = st.model.param(x, z);
      if (st.glb) { const y = st.surfaceAt(x, z); if (t < 0 || t >= 1 || y === undefined || y < st.baseY + 0.3) return null; }
      else if (t < 0 || t >= SEAT_END) return null;
      return String(Math.floor(StadiumModel.segmentOf(phi) / SECTION_SEGMENTS) + 1);
    },
  };
  const rbHandle = ctx.services.get('rosebowl');
  if (rbHandle && typeof rbHandle === 'object') Object.assign(rbHandle, extras); else ctx.services.set('rosebowl', extras);

  const syncEasterEggs = (): void => {
    game.interactions.removeByOwner('landmarks:easter');
    const ext = game.exterior('ucla');
    if (ext && game.scenes.current === ext) {
      game.interactions.add({
        id: 'easter:fallen-pine',
        kind: 'fallen-pine',
        owner: 'landmarks:easter',
        x: FALLEN_PINE_POS[0],
        z: FALLEN_PINE_POS[1],
        radius: 3.2,
        prompt: 'Inspect the fallen pine stump',
      });
      game.interactions.add({
        id: 'easter:cto-window',
        kind: 'cto-window',
        owner: 'landmarks:easter',
        x: CTO_POS[0],
        z: CTO_POS[1],
        radius: 4.0,
        prompt: 'Check UCLA Central Ticket Office',
      });
    }
  };
  game.bus.on('scene:changed', syncEasterEggs);
  game.bus.on('interact', (ev) => {
    if (ev.handled) return;
    if (ev.target.kind === 'fallen-pine') {
      game.bus.emit('ui:toast', { text: FALLEN_PINE_NOTE, ms: 5500 });
      ev.handled = true;
    } else if (ev.target.kind === 'cto-window') {
      game.bus.emit('ui:toast', { text: CTO_NOTE, ms: 5000 });
      ev.handled = true;
    }
  });
  syncEasterEggs();

  const service: LandmarksService = {
    list: () => landmarkList(ctx),
    models: (zone = game.state.zone) => (placed.get(zone) ?? []).filter((p) => !p.glb).map((p) => ({ id: p.id, name: p.name, model: p.model, baseY: p.baseY, near: p.near })),
    plaque: (id) => {
      for (const l of placed.values()) for (const p of l) if (p.id === id) { const q = p.model.plaque; return { zone: p.zone, pos: [q.pos[0], q.pos[1] + p.baseY, q.pos[2]], facing: q.facing }; }
      return null;
    },
    glbOf: (id, zone) => activeGlb(id, zone),
    reinstall: (zone) => { const w = ctx.worlds.get(zone); if (w && placed.has(zone)) { install(w, ctx.quality); registry(); } },
    sculpturePlaques: (zone) => {
      const p = placed.get(zone)?.find((x) => x.id === 'sculptures' && !x.glb), m = p?.model as (LandmarkModel & { plaques?: { id: string; text: string; pos: [number, number, number] }[] }) | undefined;
      return (m?.plaques ?? []).map((q) => ({ id: q.id, text: q.text, pos: [q.pos[0], q.pos[1] + (p?.baseY ?? 0), q.pos[2]] as [number, number, number] }));
    },
  };
  ctx.services.set('landmarkModels', service);

  // ------------------------------------------------------------------ window.__game test helpers
  const meshCount = (g: THREE.Object3D): { meshes: number; triangles: number } => {
    let meshes = 0, triangles = 0;
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry) return;
      meshes++;
      const n = m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute('position')?.count ?? 0;
      triangles += (n / 3) * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
    });
    return { meshes, triangles: Math.round(triangles) };
  };
  Object.assign(ctx.testApi, {
    /** Straus Stadium's stands as built (landmarks/straus.ts StrausLayout) and the court level they stand on; null when not built. */
    strausLayout: () => {
      const p = (placed.get('ucla') ?? []).find((x) => x.id === 'straus-stadium');
      return p ? { baseY: p.baseY, ...(p.model as LandmarkModel & { layout: unknown }).layout as object } : null;
    },
    /**
     * The landmark registry with what stands there: [{ id, name, zone, pos, buildingId, poiId, classroomId, indoor,
     * model: 'ours' | 'exterior-layer' | 'base' | 'none', note, built (our model is in the scene), supersededBy (GLB url), surface, baseY, near, lodDistance, replaces,
     * solids, grapplePoints, meshes, triangles, lowTriangles, plaque, terrainUnder: { min, max } }].
     */
    listLandmarks: () => landmarkList(ctx).map((l) => {
      const def = defs.find((d) => d.id === l.id && !l.indoor);
      const p = l.indoor ? undefined : placed.get(l.zone)?.find((x) => x.id === l.id || (l.id === 'sculpture-garden' && x.id === 'sculptures'));
      let terrainUnder: { min: number; max: number } | null = null;
      const w = ctx.worlds.get(l.zone);
      if (p && w) {
        let min = Infinity, max = -Infinity;
        for (let i = 0; i < 48; i++) { const a = (i / 48) * Math.PI * 2, rr = p.radius * (i % 3 === 0 ? 0.9 : i % 3 === 1 ? 0.5 : 0.2); const y = w.terrainAt(p.center[0] + Math.cos(a) * rr, p.center[1] + Math.sin(a) * rr); min = Math.min(min, y); max = Math.max(max, y); }
        terrainUnder = { min, max };
      }
      const full = p && !p.glb ? meshCount(p.model.group) : null, low = p && !p.glb ? meshCount(p.model.lowGroup) : null;
      return {
        ...l, model: l.indoor ? 'room' : def?.model ?? 'none', note: def?.note ?? null, built: !!p && !p.glb, supersededBy: p?.glb?.url ?? null, surface: p?.surface ?? null, baseY: p?.baseY ?? null, near: p?.near ?? null,
        lodDistance: p?.model.lodDistance ?? null, replaces: p?.model.replaces ?? [], solids: p?.model.solids.length ?? 0, grapplePoints: p?.model.grapplePoints.length ?? 0,
        meshes: full?.meshes ?? 0, triangles: full?.triangles ?? 0, lowMeshes: low?.meshes ?? 0, lowTriangles: low?.triangles ?? 0,
        plaque: p ? [p.model.plaque.pos[0], p.model.plaque.pos[1] + p.baseY, p.model.plaque.pos[2]] : null, terrainUnder,
      };
    }),
    /**
     * Stand at a landmark: travels to its zone when needed (instant bus), leaves any interior, teleports to the
     * registry position (a room landmark: enters it) and faces the model. Resolves to { ok, zone, position }.
     */
    gotoLandmark: async (id: string) => {
      const l = landmarkList(ctx).find((x) => x.id === id);
      if (!l) return { ok: false, reason: `unknown landmark "${id}"` };
      if (l.indoor && l.classroomId) return { ok: !!ctx.interiors.enterRoom(l.classroomId), zone: l.zone, position: game.getState().position };
      if (game.state.interior || game.state.room) ctx.interiors.exitBuilding();
      if (game.state.zone !== l.zone) await game.setZone(l.zone);
      const cur = landmarkList(ctx).find((x) => x.id === id && !x.indoor) ?? l; // the zone load may have refined the position
      game.teleport(cur.pos[0], cur.pos[1]);
      const p = placed.get(cur.zone)?.find((x) => x.id === id);
      if (p) game.player.face(Math.atan2(-(p.center[0] - cur.pos[0]), -(p.center[1] - cur.pos[1])));
      return { ok: true, zone: game.state.zone, position: game.getState().position };
    },
    /** Landmark models that failed to build (expected: []). */
    landmarkFailures: () => failures.slice(),
    /** Rose Bowl extras: { sections, goalPosts } (empty until the rosebowl zone is loaded) and sectionAt(x, z). */
    roseBowlSections: () => extras.sections(),
    roseBowlGoalPosts: () => extras.goalPosts(),
    roseBowlSectionAt: (x: number, z: number) => extras.sectionAt(x, z),
  });
}
