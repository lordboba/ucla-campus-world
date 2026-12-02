// WORLD SWEEP — one command that walks the merged world headlessly, on the published data and the game's own code:
//
//   npm --prefix client run check:world            (= npx vite-node scripts/world-sweep.ts, from client/)
//   options: --zone=ucla|rosebowl|jrs (repeatable)  --live=<file> (default .shots/sweep/live.json when it exists)
//            --strict (known findings fail too)  --json=<file> (every finding as data)  --fast (no door approach floods)
//
// THE WORLD it walks is built per zone with the game's loaders and rules, not with copies of them:
//   zone      world/loader.ts loadZone (display names, replaced outlines, landmark entrances, courtyards, passages,
//             return stops, spawn override) + interior/signature/registry.ts addSignatureEntrances, read through a
//             fetch() that serves client/public from disk;
//   terrain   world/zoneTerrain.ts loadZoneTerrain (UCLA: the lidar file with aprons levelled and the ground graded to
//             the outdoor stairs; Rose Bowl: rosebowl/glb.ts seatStadiumModel; Jackie Robinson: the USGS heightfield);
//   collider  world/zoneCollider.ts buildZoneCollider (what ExteriorScene builds: footprint prisms, landmark solids /
//             walls / blocks / roof collision, structuralAccess) + the features' solids that are pure data: the
//             free-standing sites (landmarks/glbSites.ts), the stair rails (stairs/surface.ts), the tennis court fences
//             and nets (world/courts.ts courtSolids), the Jackie Robinson
//             ballpark (landmarks/jackieRobinson.ts), all carved by the passages (passages/carve.ts);
//   ground    app/context.ts layeredGround over: the exterior stair flights (world/stairs.ts Stairs.groundAt = cutAt),
//             the landmark ramps / decks (zoneCollider.ts landmarkSurfaceAt), the Rose Bowl field, the sites' ramps,
//             the stairs feature's flights (stairs/surface.ts StairIndex), the raised passage floors, the ballpark.
// NOT in this world (they need the GPU scene; e2e/sweep.cjs checks the same points in the running game and writes
// .shots/sweep/live.json, which this script then cross-checks and adds to its point sets): tree trunks, street
// furniture and POI stairs / bridges (pois/), traffic poles, courtyard planters, the procedural landmark models of
// app/features/landmarks.ts that no GLB replaces (the two theaters, Shapiro Fountain, the scattered sculptures).
//
// HARD (exit 1): a player can get stuck / cannot enter an important building / a stop is unusable / server and
// client disagree about an anchor. SOFT: listed, never failing (floating or buried models, overlaps, far door sills).
// KNOWN below: findings that are understood (data conditions owned by somebody else, models measured and accepted) —
// printed and counted as known with their reason; a known finding that would be hard fails only with --strict.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Building, ClassroomFile, CourtyardFile, DormFile, PassageFile, StairFile, Zone, ZoneId } from '../../shared/types.ts';
import { RETURN_STOPS } from '../../shared/returnPoints.ts';
import { loadWorldAnchors } from '../../server/src/worldAnchors.ts';
import { worldDir } from '../../server/src/worldFilesNode.ts';
import { RELOCATION } from '../../server/src/relocation.ts';
import { layeredGround, type GroundProbe as Layer, type ZoneWorld } from '../src/app/context.ts';
import { buildBusPath } from '../src/bus/path.ts';
import { chooseLanding, freeSpotTest } from '../src/bus/landing.ts';
import { insideSoftBounds, reachableStops } from '../src/bus/network.ts';
import { checkCourtDoor, courtDoorsOf, sealedCourtDoors } from '../src/courtyards/doorAccess.ts';
import { Campus, isEnterable } from '../src/data/campus.ts';
import { generateDormBuilding, footprintHintFromRing, listEnterableRooms, reachableRooms, roomKey, validateLayout } from '../src/dorms/index.ts';
import { exitSpot } from '../src/interior/doorKeys.ts';
import { findDoor, generateInterior, validatePlan } from '../src/interior/plan.ts';
import { compileSignature, type SignatureDef } from '../src/interior/signature/author.ts';
import { toInteriorPlan } from '../src/interior/signature/compat.ts';
import { SIGNATURE_MANIFEST, addSignatureEntrances, moduleLoader } from '../src/interior/signature/registry.ts';
import { validateSignature } from '../src/interior/signature/validate.ts';
import { siteBaseY, siteFor, siteSolids, siteSurface, type SiteManifestLike } from '../src/landmarks/glbSites.ts';
import { createJackieRobinsonStadium } from '../src/landmarks/jackieRobinson.ts';
import { carveGrid, passageCuts } from '../src/passages/carve.ts';
import { floorsSurfaceAt, raisedFloors } from '../src/passages/floor.ts';
import { CLIMB_RUN, MAX_CLIMB, canClimb, type GroundProbe } from '../src/player/climbRule.ts';
import { PLAYER_RADIUS } from '../src/player/playerConst.ts';
import { seatStadiumModel } from '../src/rosebowl/glb.ts';
import { prepareStadiumZone } from '../src/rosebowl/model.ts';
import { FAN_SPOTS } from '../src/social/cheerFans.ts';
import { coveredWayIds, railSpecs, type ExtStair } from '../src/stairs/adapter.ts';
import { planStairs, type LandmarkCover } from '../src/stairs/plan.ts';
import { railSolids, StairIndex } from '../src/stairs/surface.ts';
import { CollisionGrid } from '../src/world/collision.ts';
import { leaveSpot } from '../src/world/doorSill.ts';
import { entranceFrame } from '../src/world/entrances.ts';
import { ENTRANCE_REACH, ENTRANCE_STANDOFF } from '../src/world/entranceRules.ts';
import { LANDMARKS, OUTLINES_DRAWN_BY, landmarkById, loadZoneLandmarks, type Landmark } from '../src/world/landmarks.ts';
import { loadZone } from '../src/world/loader.ts';
import { Stairs } from '../src/world/stairs.ts';
import { courtSolids, type CourtPad } from '../src/world/courts.ts';
import { AISLE_W, FRONT_D, ROW_D, STRAUS_BUILDING_ID, createStrausStadium, strausSite, strausSurface, type StrausLayout } from '../src/landmarks/straus.ts';
import type { Terrain } from '../src/world/terrain.ts';
import { buildZoneCollider, landmarkSurfaceAt, type ZoneCollider } from '../src/world/zoneCollider.ts';
import { drain } from '../src/world/walkFlood.ts';
import { loadZoneTerrain } from '../src/world/zoneTerrain.ts';
import { installImportanceFromWorld, readWorldFiles, WORLD_DIR } from './importance-node.ts';
import { terrainReach, type TerrainReachReport } from './terrain-reach.ts';

const T0 = Date.now();
const here = dirname(fileURLToPath(import.meta.url));
const PUBLIC = resolve(here, '../public');
const argv = process.argv.slice(2);
const flag = (n: string): boolean => argv.includes(`--${n}`);
const opt = (n: string): string[] => argv.filter((a) => a.startsWith(`--${n}=`)).map((a) => a.slice(n.length + 3));
const ZONES = (opt('zone').length ? opt('zone') : ['ucla', 'rosebowl', 'jrs']) as ZoneId[];
const STRICT = flag('strict'), FAST = flag('fast');
const LIVE_FILE = opt('live')[0] ?? resolve(here, '../.shots/sweep/live.json');

// ------------------------------------------------------------------ the game's loaders read client/public through fetch()
(globalThis as unknown as { fetch: unknown }).fetch = async (url: string) => {
  const p = resolve(PUBLIC, String(url).replace(/^(\.\/|\/)+/, ''));
  const ok = existsSync(p), buf = ok ? readFileSync(p) : Buffer.alloc(0);
  return {
    ok, status: ok ? 200 : 404, headers: { get: () => (ok ? (p.endsWith('.json') ? 'application/json' : 'application/octet-stream') : 'text/html') },
    json: async () => JSON.parse(buf.toString('utf8')), text: async () => buf.toString('utf8'),
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  };
};
const quiet = <T>(f: () => Promise<T>): Promise<T> => { const info = console.info; console.info = () => {}; return f().finally(() => { console.info = info; }); };
const readWorld = <T>(name: string): T => JSON.parse(readFileSync(resolve(WORLD_DIR, name), 'utf8')) as T;

// ------------------------------------------------------------------ findings
type Owner = 'integration' | 'gameplay' | 'models' | 'visual' | 'data';
/** `was`: the level before a KNOWN entry made it 'known' (--strict fails only on known findings that were hard). */
interface Finding { section: string; zone: string; level: 'hard' | 'known' | 'soft'; was: 'hard' | 'soft'; owner: Owner; id: string; msg: string; at?: [number, number] }
const findings: Finding[] = [];
interface Row { section: string; zone: string; what: string; total: number; pass: number; hard: number; known: number; soft: number; cover: string }
const rows: Row[] = [];

/**
 * Hard findings that are understood and owned elsewhere (id -> owner, reason). They stay in the output; only --strict
 * fails on them. Keep this list SHORT: every entry is a real defect somebody should fix.
 */
const KNOWN: Record<string, [Owner, string]> = {};
function known(key: string, owner: Owner, why: string): void { KNOWN[key] = [owner, why]; }
// (the same pockets tests/world/terrain-entrances.test.ts lists as KNOWN_ENCLOSED: also unreachable on flat ground)
for (const id of ['way/179088301', 'way/422876618', 'way/425246945', 'way/425246947', 'way/425246948']) known(`1a:ucla:${id}`, 'data', 'doorstep in a pocket enclosed by abutting OSM footprints (also unreachable on flat ground)');
// 3a compares the model's base (its y = 0), or the bottom of its manifest `footing`, with the ground along its outline; it cannot see the model's own geometry
// below its base (the GLBs are Draco-compressed) nor the grey foundation walls exteriorScene.ts draws under every
// landmark from the ground up to its base. Measured in the running game (the lowest model geometry within 2 m of each
// outline sample, on the lowest quarter of the outline), 2026-12-02:
// - models built for their hillside: their own lower storeys reach the low ground; not floating, not to be reseated
for (const [slug, depth] of [['california_nanosystems_institute', 12.0], ['jules_stein_eye_institute', 9.2], ['geffen_hall_2', 4.3], ['anderson_cornell_hall', 4.6], ['center_for_health_sciences', 8.7], ['factor_health_sciences_building', 1.9]] as const)
  known(`3a:ucla:${slug}`, 'models', `the model reaches ${depth} m below its base and stands on the low ground (no foundation wall shows): built for the hillside`);
// - models on a hillside, buried on the high side by design (the ground there is a terrace / their upper entrance): not reseats
for (const slug of ['boelter_hall', 'drake_stadium', 'geffen_hall', 'geffen_hall_1', 'brain_research_institute', 'parking_dd', 'anderson_entrepreneurs_hall', 'anderson_korn_convocation_hall'])
  known(`3a:ucla:${slug}`, 'models', 'hillside model: its base is its upper entrance level, buried on the uphill side by design (not a reseat)');

function add(section: string, zone: string, level: 'hard' | 'soft', owner: Owner, id: string, msg: string, at?: [number, number]): 'hard' | 'known' | 'soft' {
  const k = KNOWN[`${section}:${zone}:${id}`];
  const lv = k ? 'known' : level; // listed in KNOWN: counted and shown as known, soft or hard
  findings.push({ section, zone, level: lv, was: level, owner: k?.[0] ?? owner, id, msg: k ? `${msg} [known: ${k[1]}]` : msg, at });
  return lv;
}
class Tally {
  total = 0; hard = 0; known = 0; soft = 0;
  constructor(readonly section: string, readonly zone: string, readonly what: string, readonly cover: string) {}
  ok(): void { this.total++; }
  /** One checked item with its problems (the worst level counts once). */
  item(problems: Array<'hard' | 'known' | 'soft'>): void { this.total++; if (problems.includes('hard')) this.hard++; else if (problems.includes('known')) this.known++; else if (problems.includes('soft')) this.soft++; }
  done(): void { rows.push({ section: this.section, zone: this.zone, what: this.what, total: this.total, pass: this.total - this.hard - this.known - this.soft, hard: this.hard, known: this.known, soft: this.soft, cover: this.cover }); }
}
const f1 = (v: number): string => v.toFixed(1);
const at = (x: number, z: number): string => `(${f1(x)}, ${f1(z)})`;

// ------------------------------------------------------------------ the headless world of one zone
interface Site { slug: string; baseY: number; solids: { ring: [number, number][]; bottom: number; top: number }[]; absolute: boolean }
interface World {
  id: ZoneId; zone: Zone; terrain: Terrain; grid: CollisionGrid; zc: ZoneCollider;
  /** ZoneWorld.groundAt. */
  groundAt(x: number, z: number, layer: Layer): number;
  /** What the player controller walks on (ExteriorScene.groundProvider). */
  probe: GroundProbe;
  extFlights: { stair: string; line: [number, number][]; bottomY: number; topY: number; width: number }[];
  stairIndex: StairIndex;
  sites: Site[];
  inSolid(x: number, z: number, y: number, r?: number): boolean;
  notes: string[];
  /** Jackie Robinson Stadium only. */
  ballpark?: { home: [number, number]; baseY: number; layout: { fieldRing: [number, number][]; siteRing: [number, number][] }; solids: number; surfaceAt(x: number, z: number): number | undefined };
  stadium?: { groundY: number; fieldY: number; centre: [number, number]; lm: Landmark };
  /** Straus Stadium (zone 'ucla'): its stands' layout and the stadium court pad. */
  straus?: { layout: StrausLayout; pad: CourtPad };
}

const siteManifests = import.meta.glob<SiteManifestLike & { slug: string; name: string }>('../src/world/landmarks/*.json', { eager: true, import: 'default' });

async function buildWorld(id: ZoneId): Promise<World> {
  await loadZoneLandmarks(id);
  const loaded = await loadZone(id);
  if (loaded.fixture) throw new Error(`world/${id}.json is not published`);
  let zone = loaded.zone;
  addSignatureEntrances(zone, { disabled: false } as never);
  const zt = await quiet(() => loadZoneTerrain(zone));
  if (zt.terrain.flat) throw new Error(`zone ${id}: no terrain`);
  let terrain = zt.terrain;
  const notes: string[] = [];
  const surfaces: ZoneWorld['surfaces'] = [];
  let baseSurface: ((x: number, z: number) => number | undefined) | null = null;
  let stadium: World['stadium'];
  if (id === 'rosebowl') {
    // rosebowl/index.ts createExterior: the stadium is the exterior layer's model on its levelled, sunk pad
    const prepared = prepareStadiumZone(zone), lm = prepared ? landmarkById(prepared.stadium.id) : undefined;
    const seated = prepared && lm ? seatStadiumModel(zt.usgs, prepared, lm) : null;
    if (!prepared || !lm || !seated) throw new Error('rosebowl: the stadium model could not be seated (manifest or terrain missing)');
    zone = seated.zone; terrain = seated.terrain;
    const { model, fieldRel, groundY } = seated;
    baseSurface = (x, z) => (model.param(x, z).t < 0 ? groundY + fieldRel : undefined);
    stadium = { groundY, fieldY: groundY + fieldRel, centre: [prepared.frame.cx, prepared.frame.cz], lm };
  }
  const grid = new CollisionGrid(16);
  const zc = buildZoneCollider(grid, zone, terrain, true);
  const terrainAt = (x: number, z: number): number => terrain.heightAt(x, z);
  const stairs = await Stairs.load(id, terrain);
  const world: Pick<ZoneWorld, 'terrainAt' | 'cutAt' | 'surfaces'> = { terrainAt, cutAt: (x, z) => stairs?.groundAt(x, z) ?? undefined, surfaces };
  // app/features/terrain.ts: the scene's own surfaces (landmark ramps / decks, the Rose Bowl field)
  surfaces.push((x, z, fromY) => landmarkSurfaceAt(zc.landmarks, zc.landmarkBase, x, z, fromY) ?? baseSurface?.(x, z));
  let extra = -3000;
  const solid = (s: { ring: [number, number][]; holes?: [number, number][][]; bottom: number; top: number }): void => { grid.add(s.ring, s.holes, s.bottom, s.top, extra--); };

  // app/features/landmarks.ts, zone 'jrs': the ballpark (a procedural model: its solids and stands are plain data)
  let ballpark: World['ballpark'];
  if (id === 'jrs') {
    const site = readWorld<{ home: [number, number]; facing: number; footprint: [number, number][]; replaces?: string[] }>('jrs-site.json');
    const replaces = (site.replaces ?? []).filter((r) => zone.buildings.some((b) => b.id === r));
    const model = createJackieRobinsonStadium({ quality: 'laptop', home: site.home, facing: site.facing, footprint: site.footprint, replaces });
    let top = -Infinity;
    for (const p of model.layout.fieldRing) top = Math.max(top, terrainAt(p[0], p[1]));
    const h = site.home; top = Math.max(top, terrainAt(h[0], h[1]));
    for (let i = 1; i <= 12; i++) for (const p of model.layout.fieldRing) top = Math.max(top, terrainAt(h[0] + ((p[0] - h[0]) * i) / 13, h[1] + ((p[1] - h[1]) * i) / 13));
    const baseY = top + 0.05;
    // the replaced buildings' own prisms give way to the model's solids
    const index = new Map(zone.buildings.map((b, i) => [b.id, i]));
    for (const r of model.replaces) { const ref = index.get(r); if (ref !== undefined) for (const p of grid.polys) if (p.ref === ref) { p.bottom = -1e9; p.top = -1e9; } }
    for (const s of model.solids) solid({ ring: s.ring as [number, number][], holes: s.holes as [number, number][][] | undefined, bottom: baseY + s.bottom, top: baseY + s.top });
    const surfaceAt = (x: number, z: number): number | undefined => { const s = model.surfaceAt?.(x, z); return s === undefined || !Number.isFinite(s) ? undefined : s + baseY; };
    surfaces.push(surfaceAt);
    ballpark = { home: site.home, baseY, layout: model.layout as never, solids: model.solids.length, surfaceAt };
    notes.push(`ballpark: ${model.solids.length} solids, field at y ${baseY.toFixed(2)}, replaces ${model.replaces.length} outline(s)`);
  }

  // app/features/landmarks.ts, zone 'ucla': Straus Stadium's stands round the stadium court (a procedural model that
  // supersedes the generated one: its solids and surface are plain data, like the ballpark's)
  let straus: World['straus'];
  const sb = zone.buildings.find((b) => b.id === STRAUS_BUILDING_ID), ssite = sb ? strausSite(sb.footprint, terrain.courts) : null;
  if (sb && ssite) {
    const level = ssite.pad.level;
    const entries = [...(terrain.stairs?.stairs ?? []).flatMap((st) => st.flights.filter((f) => !f.skip).map((f) => f.line)), ...zone.paths.map((p) => p.points)];
    const model = createStrausStadium({ quality: 'laptop', ring: sb.footprint, inner: ssite.inner, ground: (x, z) => terrainAt(x, z) - level, buildingId: sb.id, entries });
    const ref = zone.buildings.indexOf(sb);
    for (const p of grid.polys) if (p.ref === ref) { p.bottom = -1e9; p.top = -1e9; }
    for (const s of model.solids) solid({ ring: s.ring as [number, number][], bottom: level + s.bottom, top: level + s.top });
    surfaces.push((x, z) => { const y = model.surfaceAt?.(x, z); return y === undefined ? undefined : y + level; });
    straus = { layout: model.layout, pad: ssite.pad };
    model.dispose();
    notes.push(`Straus Stadium: ${model.layout.rows} rows, ${model.layout.rails.length} back rail runs, ${model.layout.portals.length} portals, ${model.layout.bridges.length} bridges, court at y ${f1(level)}`);
  }

  // app/features/siteLandmarks.ts: free-standing GLB sites (bear, fountains, Janss Steps, sculpture garden)
  const sites: Site[] = [], wins: { surface: (x: number, z: number) => number | undefined; within: number }[] = [];
  for (const key of Object.keys(siteManifests).sort()) {
    const m = siteManifests[key], site = m.zone === id ? siteFor(m) : undefined;
    if (!site || !LANDMARKS.some((l) => l.url === m.url)) continue;
    const baseY = siteBaseY(site, terrainAt), solids = siteSolids(m, site, baseY);
    for (const s of solids) solid(s);
    const surface = siteSurface(m, site, baseY);
    if (surface) { surfaces.push((x, z) => surface(x, z)); if (site.surfaceWins) wins.push({ surface, within: site.surfaceWins }); }
    sites.push({ slug: site.slug, baseY, solids, absolute: site.base.kind === 'absolute' });
  }

  // app/features/stairs.ts: complete flights for the OSM ways the exterior layer does not build, rails on the others
  const stairFile = readWorld<StairFile>('stairs.json');
  const ext = (terrain.stairs?.stairs ?? []) as unknown as ExtStair[];
  const covered = coveredWayIds(ext);
  const cover = LANDMARKS.filter((l) => l.zone === id).map((l): LandmarkCover => ({ slug: l.slug, zone: l.zone, buildingId: l.buildingId, solids: l.solids, ramps: [...l.ramps] }));
  const decisions = planStairs({ stairs: stairFile.stairs.filter((w) => !covered.has(w.id)) }, id, terrainAt, cover);
  const rails = railSpecs(ext, stairFile.stairs.filter((w) => w.zone === id));
  const stairIndex = new StairIndex();
  for (const d of decisions) if (d.spec) stairIndex.add(d.spec);
  for (const spec of [...decisions.flatMap((d) => (d.spec ? [d.spec] : [])), ...rails.map((r) => r.spec)]) for (const s of railSolids(spec)) solid({ ring: s.ring as [number, number][], bottom: s.bottom, top: s.top });
  surfaces.push((x, z, fromY) => stairIndex.surfaceAt(x, z, fromY));

  // app/features/tennisCourts.ts: the fences (minus their gates) and nets on the levelled court pads
  for (const pad of terrain.courts) for (const s of courtSolids(pad)) solid(s);

  // app/features/passages.ts: raised floors, and every solid carved by the openings
  const passages = readWorld<PassageFile>('passages.json').passages.filter((p) => p.zone === id);
  const floors = raisedFloors(passages);
  if (floors.length) surfaces.push((x, z, fromY) => floorsSurfaceAt(floors, x, z, fromY));
  if (passages.length) carveGrid(grid, passageCuts(passages, terrainAt), 0);

  const base = (x: number, z: number, layer: Layer): number => layeredGround(world, x, z, layer);
  // (siteLandmarks.ts: a site that covers its ground completely is walked on where the lidar ground pokes a little through it)
  const groundAt = !wins.length ? base : (x: number, z: number, layer: Layer): number => {
    const g = base(x, z, layer);
    for (const w of wins) { const s = w.surface(x, z); if (s !== undefined && g > s && g - s < w.within && g <= terrainAt(x, z) + 1e-6) return s; }
    return g;
  };
  const tmp = { x: 0, z: 0 };
  const extFlights = (terrain.stairs?.stairs ?? []).flatMap((st) => st.flights.filter((f) => !f.skip && f.line.length >= 2 && f.steps >= 1).map((f) => ({ stair: st.id, line: f.line as [number, number][], bottomY: f.bottomY, topY: f.topY, width: f.width })));
  return {
    id, zone, terrain, grid, zc, groundAt, extFlights, stairIndex, sites, notes, ballpark, stadium, straus,
    probe: (x, z, fromY) => groundAt(x, z, fromY ?? 'floor'),
    inSolid: (x, z, y, r = PLAYER_RADIUS) => { tmp.x = x; tmp.z = z; return grid.resolveCircle(tmp, r, y); },
  };
}

// ------------------------------------------------------------------ shared data
const worldFiles = readWorldFiles();
installImportanceFromWorld(WORLD_DIR, worldFiles);
const server = loadWorldAnchors([worldDir(WORLD_DIR)]);
interface LivePoint { set: string; id: string; x: number; z: number; r?: number; top?: number; floor?: number; street?: number; inSolid?: boolean; standable?: boolean; y?: number }
interface LiveZone { polys: number; points: LivePoint[]; picker?: { origin: string; listed: string[]; zones: string[] }; important?: { id: string; doors: number; prompts: number; sealed?: number }[]; /** court doors the game sealed ("<Building.id>:<index>") */ sealedDoors?: string[]; spawn?: { x: number; y: number; z: number; ground: number } }
const live: Partial<Record<ZoneId, LiveZone>> | null = existsSync(LIVE_FILE) ? (JSON.parse(readFileSync(LIVE_FILE, 'utf8')) as { zones: Partial<Record<ZoneId, LiveZone>> }).zones : null;

const worlds = new Map<ZoneId, World>(), reaches = new Map<ZoneId, TerrainReachReport>();
const timing: string[] = [];

for (const id of ZONES) {
  let t = Date.now();
  const w = await buildWorld(id);
  worlds.set(id, w);
  const tBuild = Date.now() - t; t = Date.now();
  const enterable = (b: Building): boolean => isEnterable(b) && !(w.stadium && b.id === w.stadium.lm.buildingId);
  const r = terrainReach(w.zone, w.terrain, { isEnterable: enterable, world: { grid: w.grid, probe: w.probe } });
  reaches.set(id, r);
  timing.push(`${id}: world ${tBuild} ms (${w.grid.polys.length} solids, ${w.zc.landmarks.length} building models, ${w.sites.length} sites, ${w.extFlights.length}+${w.stairIndex.specs.length} stair flights), flood ${Date.now() - t} ms (${r.floodedCells}/${r.freeCells} free cells = ${((100 * r.floodedCells) / r.freeCells).toFixed(1)} %)`);
  const zoneB = new Map(w.zone.buildings.map((b) => [b.id, b]));
  const loadedBuildings = zoneB;
  const name = (b: Building): string => `${b.id} (${b.name ?? b.kind})`;
  // court doors into a court with no other way out are sealed in the game (app/features/courtyards.ts): no prompt,
  // never used to leave. The same check on this world; sealed doors are not reported as dead doors below.
  const courts = (JSON.parse(readFileSync(resolve(PUBLIC, 'world/courtyards.json'), 'utf8')) as CourtyardFile).courtyards.filter((c) => c.zone === id);
  const courtDoors = courtDoorsOf(courts, w.zone.buildings);
  const walkWorld = { ground: (x: number, z: number) => w.groundAt(x, z, 'street'), blocked: (x: number, z: number, y: number) => w.inSolid(x, z, y) };
  for (const d of courtDoors) d.access = drain(checkCourtDoor(walkWorld, d, w.zone.buildings, w.probe, (x, z) => w.groundAt(x, z, 'top'), w.grid));
  const sealed = sealedCourtDoors(courtDoors);
  if (courtDoors.length) w.notes.push(`court doors: ${courtDoors.length}, sealed (no way out of the court): ${sealed.size}${sealed.size ? ` — ${courtDoors.filter((d) => sealed.has(`${d.building.id}:${d.index}`)).map((d) => `${d.building.name ?? d.building.id} door ${d.index}`).join(', ')}` : ''}`);

  // ================================================================ 6. spawn
  {
    const ta = new Tally('6', id, 'zone spawn free and on the ground', 'covered: tests/world/terrain-entrances.test.ts (basic world); here on the full world');
    const p: Array<'hard' | 'soft'> = [];
    const [sx, sz] = w.zone.spawn, top = w.groundAt(sx, sz, 'top'), floor = w.groundAt(sx, sz, 'floor');
    if (!r.spawn.free) p.push(add('6', id, 'hard', 'integration', 'spawn', `spawn ${at(sx, sz)} is inside a solid`, [sx, sz]) as 'hard');
    if (!Number.isFinite(top)) p.push(add('6', id, 'hard', 'integration', 'spawn', 'spawn has no ground') as 'hard');
    if (top - floor > 0.5) p.push(add('6', id, 'soft', 'integration', 'spawn', `spawn ${at(sx, sz)}: layers ${f1(floor)} / ${f1(top)} m (under a deck or ramp)`, [sx, sz]) as 'soft');
    if (r.floodedCells / r.freeCells < 0.85) p.push(add('6', id, 'soft', 'visual', 'flood', `only ${((100 * r.floodedCells) / r.freeCells).toFixed(1)} % of the free ground is walkable from the spawn`) as 'soft');
    ta.item(p); ta.done();
  }

  // ================================================================ 1. important buildings
  {
    const A = new Tally('1a', id, 'important building: a door reachable on foot from the spawn', 'covered on terrain + footprints only (terrain-entrances.test.ts); NEW on the full world');
    const B = new Tally('1b', id, 'important building: every door known to the server as an entrance', 'NEW (server/tests cover the loader, not the agreement with the client zone)');
    const C = new Tally('1c', id, 'door: exit spot free, at the approach height, on walkable ground', 'partly covered (door-sill.test.ts: modelled buildings, report only); NEW for all doors');
    const D = new Tally('1d', id, 'important building: interior generates with a lobby', 'covered: check:interiors (ucla); repeated here per zone');
    const unreachable = new Set(r.unreachableBuildings), doorsOf = new Map<string, typeof r.doors>();
    for (const d of r.doors) { const l = doorsOf.get(d.buildingId); if (l) l.push(d); else doorsOf.set(d.buildingId, [d]); }
    for (const b of w.zone.buildings) {
      if (!enterable(b)) continue;
      if (b.entrances.length && b.entrances.every((e) => !insideSoftBounds(w.zone, e))) {
        A.item([add('1a', id, 'soft', 'gameplay', b.id, `${name(b)}: important, but all ${b.entrances.length} door(s) are beyond the zone's soft boundary (${JSON.stringify(w.zone.softBounds)}) — the game offers no "Enter" prompt there; doors at ${b.entrances.map((e) => at(e[0], e[1])).join(' ')}`, [b.entrances[0][0], b.entrances[0][1]])]);
        continue;
      }
      if (!b.entrances.length) {
        // (the enterable rule's own report: check:interiors fails on classroom / dorm / landmark buildings without a door)
        A.item([add('1a', id, 'soft', 'data', b.id, `${name(b)}: important but has no door in the data`, [b.centroid[0], b.centroid[1]])]);
        continue;
      }
      // (a) on foot
      if (unreachable.has(b.id)) A.item([add('1a', id, 'hard', 'visual', b.id, `${name(b)}: none of its ${b.entrances.length} door(s) can be walked to from the spawn; doors at ${b.entrances.map((e) => at(e[0], e[1])).join(' ')}`, [b.entrances[0][0], b.entrances[0][1]])]);
      else {
        const doors = doorsOf.get(b.id) ?? [], isSealed = (d: { entranceIndex: number }): boolean => sealed.has(`${b.id}:${d.entranceIndex}`);
        const dead = doors.filter((d) => !d.reachable && !isSealed(d));
        // a sealed door the whole-zone flood DOES reach: the game's local check and this flood disagree
        const wrong = doors.filter((d) => d.reachable && isSealed(d));
        A.item([
          ...dead.map((d) => add('1a', id, 'soft', 'visual', `${b.id}:${d.entranceIndex}`, `${name(b)} door ${d.entranceIndex} ${at(d.x, d.z)} cannot be walked to (the building has another reachable door)`, [d.x, d.z])),
          ...wrong.map((d) => add('1a', id, 'soft', 'integration', `${b.id}:${d.entranceIndex}`, `${name(b)} court door ${d.entranceIndex} ${at(d.x, d.z)} is sealed (courtyards/doorAccess.ts), but the flood from the spawn reaches it`, [d.x, d.z])),
        ]);
      }
      // (b) the server's anchors
      const sb = server.building(id, b.id), pb: Array<'hard' | 'known' | 'soft'> = [];
      if (!sb) pb.push(add('1b', id, 'hard', 'integration', b.id, `${name(b)}: the server has no such building in zone ${id}`));
      else {
        if (sb.enterable === false) pb.push(add('1b', id, 'hard', 'integration', b.id, `${name(b)}: enterable for the client, exterior-only for the server (interior entries are refused)`));
        b.entrances.forEach((e, i) => {
          let dmin = Infinity;
          for (const s of sb.entrances) dmin = Math.min(dmin, Math.hypot(s[0] - e[0], s[1] - e[1]));
          if (dmin > RELOCATION.doorM) pb.push(add('1b', id, 'hard', 'integration', `${b.id}:${i}`, `${name(b)} door ${i} ${at(e[0], e[1])} is ${f1(dmin)} m from every entrance the server knows (limit ${RELOCATION.doorM} m): leaving there is refused`, [e[0], e[1]]));
          else if (dmin > 0.5) pb.push(add('1b', id, 'soft', 'integration', `${b.id}:${i}`, `${name(b)} door ${i} ${at(e[0], e[1])} is not an entrance of the server's (nearest ${f1(dmin)} m; accepted within ${RELOCATION.doorM} m)`, [e[0], e[1]]));
        });
      }
      B.item(pb);
      // (c) exits
      b.entrances.forEach((_, i) => {
        const pc: Array<'hard' | 'known' | 'soft'> = [];
        if (sealed.has(`${b.id}:${i}`)) { C.item(pc); return; } // no prompt, never left by
        const f = entranceFrame(b, b.entrances[i]);
        // interior/index.ts exitBuilding: the approach spot (world/doorSill.ts leaveSpot), else exitSpot on the highest surface
        const spot = exitSpot(b, i, w.grid, (x, z) => w.groundAt(x, z, 'top'));
        const ap = FAST ? null : leaveSpot(b, i, w.probe, w.grid);
        const px = ap?.x ?? spot.x, pz = ap?.z ?? spot.z, py = ap ? ap.y : w.groundAt(px, pz, 'top');
        const where = `${at(px, pz)} y ${f1(py)}${ap ? '' : ' (stand-off spot: no connected ground within reach of the door)'}`;
        if (w.inSolid(px, pz, py)) pc.push(add('1c', id, 'hard', 'visual', `${b.id}:${i}`, `${name(b)} door ${i}: leaving puts the player inside a solid at ${where}`, [px, pz]));
        // (a pocket with this door in it is not a trap: the door's prompt is within reach, the way out is back through the building)
        else if (!r.reach(px, pz, 1.5)) pc.push(add('1c', id, 'soft', 'visual', `${b.id}:${i}`, `${name(b)} door ${i}: leaving puts the player at ${where}, ground with no walk to the rest of the zone (enclosed court / pocket / ledge: the only way on is back through the building)`, [px, pz]));
        if (!FAST && !ap) pc.push(add('1c', id, 'soft', 'visual', `${b.id}:${i}`, `${name(b)} door ${i} ${at(f.x, f.z)}: no ground within reach of the prompt is connected both ways; leaving uses the stand-off spot ${at(spot.x, spot.z)} at y ${f1(py)}`, [f.x, f.z]));
        const floorY = w.terrain.baseOf(b.id, b.centroid), sill = w.groundAt(f.x + f.nx * 0.6, f.z + f.nz * 0.6, 'top');
        if (Math.abs(floorY - sill) > 3) pc.push(add('1c', id, 'soft', 'visual', `${b.id}:${i}`, `${name(b)} door ${i} ${at(f.x, f.z)}: sill ${f1(sill)} is ${f1(Math.abs(floorY - sill))} m ${sill < floorY ? 'below' : 'above'} the building's floor ${f1(floorY)}`, [f.x, f.z]));
        C.item(pc);
      });
      // (d) interior (generic generator; dorm / dining / signature interiors are checked in section 2 and by check:interiors)
      try {
        const plan = generateInterior(b, []), errs = validatePlan(plan, []);
        D.item(errs.map((e) => add('1d', id, 'hard', 'gameplay', b.id, `${name(b)}: ${e}`)));
      } catch (err) { D.item([add('1d', id, 'hard', 'gameplay', b.id, `${name(b)}: the interior generator threw ${(err as Error).message}`)]); }
    }
    // live: the game sealed the same court doors as this world
    const liveSealed = live?.[id]?.sealedDoors;
    if (liveSealed) for (const k of new Set([...liveSealed, ...sealed])) if (liveSealed.includes(k) !== sealed.has(k)) add('1a', id, 'soft', 'integration', `sealed:${k}`, `court door ${k}: ${sealed.has(k) ? 'sealed here, open' : 'open here, sealed'} in the running game (a solid or surface this script does not build)`);
    // live: the game offers an "Enter" prompt for every door
    // (app/features/softBounds.ts drops the prompts of doors beyond the zone's soft boundary; the Rose Bowl is walked into, not entered)
    for (const lb of live?.[id]?.important ?? []) {
      const b = zoneB.get(lb.id) ?? loadedBuildings.get(lb.id);
      if (w.stadium && lb.id === w.stadium.lm.buildingId) { if (lb.prompts) add('1a', id, 'soft', 'gameplay', `live:${lb.id}`, `running game: the stadium ${lb.id} has an "Enter" prompt although it is walked into`); continue; }
      // (sealed court doors have no prompt on purpose: app/features/courtyards.ts)
      const want = b ? b.entrances.filter((e, i) => insideSoftBounds(w.zone, e) && !sealed.has(`${b.id}:${i}`)).length : lb.doors;
      if (lb.prompts !== want) add('1a', id, 'hard', 'integration', `live:${lb.id}`, `running game: ${lb.id} (${b?.name ?? '?'}) has ${want} unsealed door(s) inside the soft bounds but ${lb.prompts} "Enter" prompt(s)`, b ? [b.centroid[0], b.centroid[1]] : undefined);
    }
    A.done(); B.done(); C.done(); D.done();
  }

  // ================================================================ 4. bus stops
  {
    const ta = new Tally('4', id, 'bus stop: on the ground, free, reachable, known to the server, listed, landing free', 'NEW (e2e/return.cjs checks the return stops only, in the browser)');
    const sStops = server.stops(id) ?? [], listed = new Set(reachableStops(w.zone).map((s) => s.id));
    const lz = live?.[id];
    for (const st of w.zone.busStops) {
      const p: Array<'hard' | 'known' | 'soft'> = [], [x, z] = st.pos, top = w.groundAt(x, z, 'top'), floor = w.groundAt(x, z, 'floor');
      const tag = `${st.id} "${st.name}" ${at(x, z)}`;
      if (!Number.isFinite(top)) p.push(add('4', id, 'hard', 'data', st.id, `${tag}: no ground`));
      if (w.inSolid(x, z, top) && w.inSolid(x, z, floor)) p.push(add('4', id, 'soft', 'integration', st.id, `${tag}: the stop point itself is inside a solid`, [x, z]));
      if (top - floor > 0.5) p.push(add('4', id, 'soft', 'integration', st.id, `${tag}: under / on a model surface (layers ${f1(floor)} and ${f1(top)} m)`, [x, z]));
      // the stop's prompt has a 4.5 m radius: somebody walking from the spawn must get inside it
      if (!r.reach(x, z, 4.4)) p.push(add('4', id, 'hard', 'visual', st.id, `${tag}: cannot be walked to from the spawn (prompt radius 4.5 m)`, [x, z]));
      if (!sStops.some((s) => Math.hypot(s[0] - x, s[1] - z) < 0.05)) {
        const near = sStops.some((s) => Math.hypot(s[0] - x, s[1] - z) <= RELOCATION.arriveM);
        p.push(add('4', id, near ? 'soft' : 'hard', 'integration', st.id, `${tag}: not a stop of the server's${near ? ' (another one within its arrival radius)' : ': arriving here is refused'}`, [x, z]));
      }
      if (!listed.has(st.id)) p.push(add('4', id, 'soft', 'gameplay', st.id, `${tag}: outside the zone's soft bounds — never offered as a destination`, [x, z]));
      else if (lz?.picker && lz.picker.origin !== st.id && !lz.picker.listed.includes(st.id)) p.push(add('4', id, 'hard', 'gameplay', st.id, `${tag}: the running game's destination picker does not list it`, [x, z]));
      // where a ride ends (bus/travel.ts landAt)
      const toRoad = buildBusPath(st.pos, w.zone.roads, 10, 10).toRoad;
      const ground = (gx: number, gz: number): number => w.groundAt(gx, gz, 'top');
      const land = chooseLanding(st.pos, toRoad, freeSpotTest(w.grid, ground));
      if (!land.free) p.push(add('4', id, 'hard', 'integration', st.id, `${tag}: no free landing spot among the candidates — a rider is put on the stop point and pushed by the collider`, [x, z]));
      else if (!r.reach(land.x, land.z, 1.5)) p.push(add('4', id, 'hard', 'visual', st.id, `${tag}: the landing spot ${at(land.x, land.z)} is ground nobody can walk away from`, [land.x, land.z]));
      ta.item(p);
    }
    for (const s of RETURN_STOPS[id] ?? []) if (!w.zone.busStops.some((b) => b.id === s.id)) add('4', id, 'hard', 'integration', s.id, 'return stop missing from the loaded zone');
    ta.done();
  }

  // ================================================================ 5. outdoor stair flights
  {
    const ta = new Tally('5', id, 'stair flight: walkable up and down on its centre line, both ends on the ground', 'NEW (stairs tests check specs / skips; passages/walk.test.ts walks passages only)');
    interface Fl { id: string; pts: [number, number][]; y0: number; y1: number; width: number; owner: Owner }
    const flights: Fl[] = [
      ...w.extFlights.map((f, i): Fl => ({ id: `${f.stair}#${i}`, pts: [f.line[0], f.line[f.line.length - 1]], y0: f.bottomY, y1: f.topY, width: f.width, owner: 'visual' })),
      ...w.stairIndex.specs.map((s): Fl => ({ id: s.id, pts: s.run as [number, number][], y0: s.y0, y1: s.y1, width: s.width, owner: 'gameplay' })),
    ];
    for (const fl of flights) {
      const p: Array<'hard' | 'known' | 'soft'> = [];
      // the centre line, extended 1.2 m beyond each end (onto the ground it connects)
      const a = fl.pts[0], a1 = fl.pts[1], b = fl.pts[fl.pts.length - 1], b1 = fl.pts[fl.pts.length - 2];
      const ext = (p0: [number, number], p1: [number, number], d: number): [number, number] => { const l = Math.hypot(p0[0] - p1[0], p0[1] - p1[1]) || 1; return [p0[0] + ((p0[0] - p1[0]) / l) * d, p0[1] + ((p0[1] - p1[1]) / l) * d]; };
      const line = [ext(a, a1, 1.2), ...fl.pts, ext(b, b1, 1.2)];
      const pts: [number, number][] = [];
      for (let i = 1; i < line.length; i++) { const l = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]), n = Math.max(1, Math.ceil(l / 0.25)); for (let k = i === 1 ? 0 : 1; k <= n; k++) pts.push([line[i - 1][0] + ((line[i][0] - line[i - 1][0]) * k) / n, line[i - 1][1] + ((line[i][1] - line[i - 1][1]) * k) / n]); }
      const walk = (seq: [number, number][], y: number): { at: [number, number]; rise: number; push: boolean } | null => {
        for (let i = 1; i < seq.length; i++) {
          const [px, pz] = seq[i - 1], [x, z] = seq[i];
          if (!canClimb(w.probe, px, pz, x, z, y)) return { at: [x, z], rise: w.probe(x, z, y) - y, push: false };
          y = w.probe(x, z, y);
          const q = { x, z };
          if (w.grid.resolveCircle(q, PLAYER_RADIUS * 0.9, y + 0.05) && Math.hypot(q.x - x, q.z - z) > 0.2) return { at: [x, z], rise: 0, push: true };
        }
        return null;
      };
      // ends: the ground just beyond each end meets the flight (no wall, no drop of more than half a metre)
      const gA = w.groundAt(line[0][0], line[0][1], fl.y0 + 0.6), gB = w.groundAt(line[line.length - 1][0], line[line.length - 1][1], fl.y1 + 0.6);
      // lanes: the centre line, then a quarter of the width to either side (a centre handrail stands ON the centre line)
      // each direction is walkable when ANY lane is; a blocked direction reports its centre-lane stop
      let up: ReturnType<typeof walk> | undefined, down: ReturnType<typeof walk> | undefined;
      for (const lane of [0, fl.width / 4, -fl.width / 4]) {
        const seq = pts.map(([x, z], i): [number, number] => { const q = pts[Math.min(pts.length - 1, i + 1)], o = pts[Math.max(0, i - 1)], l = Math.hypot(q[0] - o[0], q[1] - o[1]) || 1; return [x - ((q[1] - o[1]) / l) * lane, z + ((q[0] - o[0]) / l) * lane]; });
        if (up !== null) { const u = walk(seq, w.groundAt(seq[0][0], seq[0][1], fl.y0 + 0.6)); up = u === null ? null : up ?? u; }
        if (down !== null) { const d = walk([...seq].reverse(), w.groundAt(seq[seq.length - 1][0], seq[seq.length - 1][1], fl.y1 + 0.6)); down = d === null ? null : down ?? d; }
        if (up === null && down === null) break;
      }
      const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const tag = `flight ${fl.id} ${at(a[0], a[1])} y ${f1(fl.y0)} -> ${at(b[0], b[1])} y ${f1(fl.y1)}`;
      if (up) p.push(add('5', id, 'soft', fl.owner, fl.id, `${tag}: going up stops at ${at(up.at[0], up.at[1])} on every lane (${up.push ? 'a solid across the flight' : `step of ${up.rise.toFixed(2)} m`})`, up.at));
      if (down && down.push && !up) p.push(add('5', id, 'soft', fl.owner, fl.id, `${tag}: going down is blocked by a solid at ${at(down.at[0], down.at[1])}`, down.at));
      if (Math.abs(gA - fl.y0) > 0.5) p.push(add('5', id, 'soft', fl.owner, fl.id, `${tag}: bottom end is ${f1(Math.abs(gA - fl.y0))} m ${gA > fl.y0 ? 'below' : 'above'} the ground beyond it (${f1(gA)})`, a));
      if (Math.abs(gB - fl.y1) > 0.5) p.push(add('5', id, 'soft', fl.owner, fl.id, `${tag}: top end is ${f1(Math.abs(gB - fl.y1))} m ${gB > fl.y1 ? 'below' : 'above'} the ground beyond it (${f1(gB)})`, b));
      // a flight nobody can get onto at all, at either end, is a dead prop; one that traps (reachable top, no way down) cannot exist: going down is always allowed
      if (!r.reach(mid[0], mid[1], Math.max(2, fl.width))) p.push(add('5', id, 'soft', fl.owner, fl.id, `${tag}: not reachable on foot from the spawn`, mid));
      ta.item(p);
    }
    ta.done();
  }

  // ================================================================ 8. tennis courts
  {
    const ta = new Tally('8', id, 'tennis court: on its level pad, reachable on foot from the spawn through its gate', 'NEW (tests/world/courts.test.ts: pads level, steps where needed)');
    for (const pad of w.terrain.courts) {
      pad.courts.forEach((c, k) => {
        const p: Array<'hard' | 'known' | 'soft'> = [];
        // both halves of the court, between the net and the baseline
        for (const side of [-6, 6]) {
          const x = c.c[0] + c.ax[0] * side, z = c.c[1] + c.ax[1] * side, g = w.groundAt(x, z, 'top');
          if (Math.abs(g - pad.level) > 0.05) p.push(add('8', id, 'hard', 'visual', `${pad.id}:${k}`, `${pad.id} court ${k} ${at(x, z)}: ground ${f1(g)} is not the pad level ${f1(pad.level)}`, [x, z]));
          if (!r.reach(x, z, 1.5)) p.push(add('8', id, 'hard', 'visual', `${pad.id}:${k}`, `${pad.id} court ${k} ${at(x, z)} cannot be walked to from the spawn (gate ${at(pad.gate.at[0], pad.gate.at[1])}${pad.flight ? `, ${pad.flight.steps} steps` : ''})`, [x, z]));
        }
        ta.item(p);
      });
    }
    ta.done();
  }

  // ================================================================ 9. Straus Stadium
  if (w.straus) {
    const ta = new Tally('9', id, 'Straus Stadium: the centre court, every seating section, portal and bridge walkable from the spawn (the paths)', 'NEW (tests/landmarks-venues/straus.test.ts: rows, aisles, rails, portals, bridges)');
    const { layout: L, pad } = w.straus;
    const centre = [...pad.courts].sort((a, b) => Math.hypot(a.c[0] - pad.c[0], a.c[1] - pad.c[1]) - Math.hypot(b.c[0] - pad.c[0], b.c[1] - pad.c[1]))[0];
    const pts: Array<{ what: string; x: number; z: number; y: number }> = [];
    if (centre) for (const s of [-6, 6]) pts.push({ what: 'centre court', x: centre.c[0] + centre.ax[0] * s, z: centre.c[1] + centre.ax[1] * s, y: pad.level });
    // a seating section = the rows either side of each aisle: a seat halfway up, 1.5 m beside the aisle
    const d = FRONT_D + (L.rows / 2) * ROW_D;
    for (const side of ['west', 'north', 'south'] as const) {
      for (const a of L.aisles[side]) for (const off of [-1, 1]) {
        const along = a + off * (AISLE_W / 2 + 1.5);
        const [x, z] = side === 'west' ? [L.inner.x0 - d, along] : side === 'north' ? [along, L.inner.z0 - d] : [along, L.inner.z1 + d];
        const sy = strausSurface(L, x, z);
        if (sy !== undefined) pts.push({ what: `${side} stand by the aisle at ${f1(a)}`, x, z, y: pad.level + sy });
      }
    }
    // every portal through the stands, halfway through
    for (const q of L.portals) {
      const [x, z] = q.side === 'west' ? [L.inner.x0 - FRONT_D - 2, q.along] : q.side === 'north' ? [q.along, L.inner.z0 - FRONT_D - 2] : [q.along, L.inner.z1 + FRONT_D + 2];
      pts.push({ what: `${q.side} portal at ${f1(q.along)}`, x, z, y: w.terrain.heightAt(x, z) });
    }
    // and every bridge from the hillside onto the concourse, halfway across
    for (const q of L.bridges) {
      const n = q.side === 'west' ? [-1, 0] : q.side === 'north' ? [0, -1] : [0, 1];
      pts.push({ what: `${q.side} bridge at ${f1(q.along)}`, x: q.at[0] + n[0] * q.len / 2, z: q.at[1] + n[1] * q.len / 2, y: pad.level + q.y });
    }
    for (const p of pts) {
      const pr: Array<'hard' | 'known' | 'soft'> = [];
      const g = w.groundAt(p.x, p.z, 'top');
      if (Math.abs(g - p.y) > 0.05) pr.push(add('9', id, 'hard', 'visual', `straus:${p.what}:${f1(p.x)},${f1(p.z)}`, `Straus Stadium ${p.what} ${at(p.x, p.z)}: ground ${f1(g)} is not the seat / court height ${f1(p.y)}`, [p.x, p.z]));
      if (!r.reach(p.x, p.z, 0.6)) pr.push(add('9', id, 'hard', 'visual', `straus:${p.what}:${f1(p.x)},${f1(p.z)}`, `Straus Stadium ${p.what} ${at(p.x, p.z)} cannot be walked to from the spawn`, [p.x, p.z]));
      ta.item(pr);
    }
    ta.done();
  }

  // ================================================================ 3. landmark models
  {
    const hand = (lm: Landmark): boolean => !lm.url.includes('/gen/');
    // --- (i) on the terrain
    const G = new Tally('3a', id, 'model sits on the terrain (base vs ground along its outline: > 1.5 m floating / > 3 m buried)', 'NEW (venues-ground.test.ts covers the 3 apron venues)');
    const gaps: { slug: string; kind: string; min: number; max: number }[] = [];
    const edgeSamples = (ring: ReadonlyArray<readonly [number, number]>): [number, number][] => {
      const out: [number, number][] = [];
      for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(1, Math.ceil(l / 2)); for (let k = 0; k < n; k++) out.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]); }
      return out;
    };
    // a model with a footing (LandmarkManifest.footing: its own walls reach below its base) is measured from the bottom of
    // its walls at the nearest footing sample, not from its base: floating means ground below where its walls end
    const footingAt = (footing: readonly (readonly [number, number, number])[] | undefined, x: number, z: number): number => {
      if (!footing?.length) return 0;
      let best = Infinity, y = 0;
      for (const [fx, fz, fy] of footing) { const d = (fx - x) ** 2 + (fz - z) ** 2; if (d < best) { best = d; y = fy; } }
      return y;
    };
    const gapOf = (slug: string, kind: string, owner: Owner, base: number, ring: ReadonlyArray<readonly [number, number]>, ax: number, az: number, footing?: readonly (readonly [number, number, number])[]): void => {
      let lo = Infinity, hi = -Infinity, free = Infinity, fx = ax, fz = az;
      for (const [x, z] of edgeSamples(ring)) {
        const t = w.terrain.heightAt(x, z) - base;
        if (t < lo) lo = t; if (t > hi) hi = t;
        const f = t - footingAt(footing, x, z);
        if (f < free) { free = f; fx = x; fz = z; }
      }
      gaps.push({ slug, kind, min: lo, max: hi });
      const p: Array<'hard' | 'known' | 'soft'> = [];
      if (footing?.length) {
        if (free < 0) p.push(add('3a', id, 'soft', owner, slug, `${kind} model ${slug}: its footing ends ${f1(-free)} m above the ground at ${at(fx, fz)} (the ground falls below the modelled plinth: re-export it against the current terrain) (terrain - base: ${f1(lo)} .. ${f1(hi)} m)`, [fx, fz]));
      } else if (-lo > 1.5) p.push(add('3a', id, 'soft', owner, slug, `${kind} model ${slug}: base ${f1(base)} stands ${f1(-lo)} m above the lowest ground on its outline (a foundation wall that high shows unless the model reaches lower) (terrain - base: ${f1(lo)} .. ${f1(hi)} m)`, [ax, az]));
      if (hi > 3) p.push(add('3a', id, 'soft', owner, slug, `${kind} model ${slug}: buried ${f1(hi)} m at the highest ground on its outline (terrain - base: ${f1(lo)} .. ${f1(hi)} m)`, [ax, az]));
      G.item(p);
    };
    for (const lm of w.zc.landmarks) {
      const b = zoneB.get(lm.buildingId);
      if (b) gapOf(lm.slug, hand(lm) ? 'hand-built' : 'generated', hand(lm) ? 'models' : 'visual', w.zc.landmarkBase.get(lm) ?? 0, b.footprint, b.centroid[0], b.centroid[1], lm.footing);
    }
    for (const s of w.sites) {
      if (s.absolute || !s.solids.length) { G.ok(); continue; } // built on absolute terrain heights: nothing to seat
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const so of s.solids) for (const q of so.ring) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
      gapOf(s.slug, 'free-standing', 'models', s.baseY, [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], (x0 + x1) / 2, (z0 + z1) / 2);
    }
    G.done();
    if (gaps.length) {
      const by = (k: string): typeof gaps => gaps.filter((g) => g.kind === k);
      for (const k of ['hand-built', 'generated', 'free-standing']) { const l = by(k); if (l.length) w.notes.push(`${k} models: ${l.length}; terrain - base along the outline: min ${f1(Math.min(...l.map((g) => g.min)))} m, max ${f1(Math.max(...l.map((g) => g.max)))} m; median floating ${f1([...l.map((g) => -g.min)].sort((a, b) => a - b)[l.length >> 1])} m`); }
    }

    // --- (ii) no two models overlap (collision volumes: every pair of different buildings, 1 m cells)
    const O = new Tally('3b', id, 'model collision volumes do not overlap another model or extrusion (> 6 m2)', 'NEW');
    {
      const [, m1] = w.zc.modelSolidPolys, polys = w.grid.polys, lmOf = new Map(w.zc.landmarks.map((l) => [l.buildingId, l]));
      const kindOf = (pi: number): string => { const b = w.zone.buildings[polys[pi].ref]; const lm = b ? lmOf.get(b.id) : undefined; return lm ? (hand(lm) ? 'hand' : 'gen') : 'extrusion'; };
      const modelRef = new Set<number>(); w.zone.buildings.forEach((b, i) => { if (lmOf.has(b.id)) modelRef.add(i); });
      const cs = 16, cells = new Map<string, number[]>();
      const n = Math.max(m1, 0), last = polys.findIndex((p) => p.ref < 0);
      const end = last < 0 ? polys.length : Math.max(last, n);
      for (let i = 0; i < end; i++) { const p = polys[i]; if (p.ref < 0 || p.top <= -1e8) continue; for (let cx = Math.floor(p.minX / cs); cx <= Math.floor(p.maxX / cs); cx++) for (let cz = Math.floor(p.minZ / cs); cz <= Math.floor(p.maxZ / cs); cz++) { const k = `${cx},${cz}`, l = cells.get(k); if (l) l.push(i); else cells.set(k, [i]); } }
      const inPoly = (p: (typeof polys)[number], x: number, z: number): boolean => {
        if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) return false;
        let inside = false;
        p.rings.forEach((ring, ri) => { let s = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) s = !s; } if (ri === 0) inside = s; else if (s) inside = false; });
        return inside;
      };
      const pairs = new Map<string, { a: number; b: number; cells: Set<string>; depth: number; sx: number; sz: number }>();
      for (let i = 0; i < end; i++) {
        const p = polys[i];
        if (p.top <= -1e8 || !modelRef.has(p.ref)) continue;
        for (let x = Math.ceil(p.minX) + 0.5; x < p.maxX; x++) for (let z = Math.ceil(p.minZ) + 0.5; z < p.maxZ; z++) {
          if (!inPoly(p, x, z)) continue;
          const g = w.terrain.heightAt(x, z);
          for (const j of cells.get(`${Math.floor(x / cs)},${Math.floor(z / cs)}`) ?? []) {
            const q = polys[j];
            if (q.ref === p.ref) continue;
            // both volumes must stand ABOVE the ground here by a storey, and overlap in height by more than a metre
            const lo = Math.max(p.bottom, q.bottom, g), hi = Math.min(p.top, q.top);
            if (hi - lo < 1.5 || !inPoly(q, x, z)) continue;
            const ka = Math.min(p.ref, q.ref), kb = Math.max(p.ref, q.ref), key = `${ka}|${kb}`;
            let e = pairs.get(key);
            if (!e) pairs.set(key, e = { a: i, b: j, cells: new Set(), depth: 0, sx: 0, sz: 0 });
            const ck = `${Math.floor(x)},${Math.floor(z)}`;
            if (!e.cells.has(ck)) { e.cells.add(ck); e.sx += x; e.sz += z; e.depth = Math.max(e.depth, hi - lo); }
          }
        }
      }
      const models = modelRef;
      const bad = new Set<number>();
      for (const e of [...pairs.values()].sort((a, b) => b.cells.size - a.cells.size)) {
        if (e.cells.size <= 6) continue;
        const A2 = w.zone.buildings[polys[e.a].ref], B2 = w.zone.buildings[polys[e.b].ref];
        // an outline another building's model draws (landmarks.ts OUTLINES_DRAWN_BY) stands inside that model by design
        if (OUTLINES_DRAWN_BY[A2.id] === lmOf.get(B2.id)?.slug || OUTLINES_DRAWN_BY[B2.id] === lmOf.get(A2.id)?.slug) continue;
        const ka = kindOf(e.a), kb = kindOf(e.b), cx = e.sx / e.cells.size, cz = e.sz / e.cells.size;
        const label = (bb: Building, k: string): string => `${k} ${lmOf.get(bb.id)?.slug ?? bb.id}${k === 'extrusion' ? ` (${bb.name ?? bb.kind})` : ''}`;
        add('3b', id, 'soft', ka === 'hand' || kb === 'hand' ? 'models' : 'visual', `${A2.id}|${B2.id}`, `${ka} x ${kb}: ${label(A2, ka)} and ${label(B2, kb)} overlap over ${e.cells.size} m2, up to ${f1(e.depth)} m high, around ${at(cx, cz)}`, [cx, cz]);
        bad.add(polys[e.a].ref); bad.add(polys[e.b].ref);
      }
      for (const ref of models) O.item(bad.has(ref) ? ['soft'] : []);
    }
    O.done();
  }

  // ================================================================ 3c. point sets vs the world
  {
    interface Pt { set: string; id: string; x: number; z: number; r: number; owner: Owner; y?: number }
    const pts: Pt[] = [];
    pts.push({ set: 'spawn', id: 'spawn', x: w.zone.spawn[0], z: w.zone.spawn[1], r: 0.5, owner: 'integration' });
    for (const s of w.zone.busStops) pts.push({ set: s.id.startsWith('return/') ? 'return stop' : 'bus stop', id: s.id, x: s.pos[0], z: s.pos[1], r: 4.5, owner: 'gameplay' });
    for (const b of w.zone.buildings) if (enterable(b)) b.entrances.forEach((e, i) => { const f = entranceFrame(b, e); pts.push({ set: 'door stand-off', id: `${b.id}:${i}`, x: f.x + f.nx * ENTRANCE_STANDOFF, z: f.z + f.nz * ENTRANCE_STANDOFF, r: ENTRANCE_REACH, owner: 'visual' }); });
    for (const s of FAN_SPOTS) if (s.zone === id) pts.push({ set: 'cheer spot', id: s.id, x: s.x, z: s.z, r: s.radius, owner: 'gameplay' });
    for (const n of worldFiles.tunnels?.nodes ?? []) if (id === 'ucla' && n.kind === 'access' && n.accessKind !== 'basement-door') { const p = n.surfacePos ?? n.pos; pts.push({ set: 'tunnel entrance', id: n.id, x: p[0], z: p[1], r: 3, owner: 'gameplay' }); }
    for (const s of w.zc.landmarks) for (const st of s.statues ?? []) pts.push({ set: 'model statue', id: `${s.slug}:${st.name}`, x: st.x, z: st.z, r: 4, owner: 'models' });
    // + everything the running game registered (e2e/sweep.cjs): interactables of every feature, bear stops, NPCs
    const seen = new Set(pts.map((p) => `${p.set}:${p.id}`));
    const liveOwner = (set: string): Owner => (/entrance|busStop/.test(set) ? 'integration' : 'gameplay');
    for (const lp of live?.[id]?.points ?? []) { if (lp.set === 'entrance' || lp.set === 'busStop') continue; const k = `${lp.set}:${lp.id}`; if (!seen.has(k)) { seen.add(k); pts.push({ set: `live ${lp.set}`, id: lp.id, x: lp.x, z: lp.z, r: lp.r ?? 3, owner: liveOwner(lp.set), y: lp.y }); } }
    const sets = new Map<string, Tally>();
    for (const p of pts) {
      let ta = sets.get(p.set);
      if (!ta) sets.set(p.set, ta = new Tally('3c', id, `point set "${p.set}": usable (free spot in reach, walkable from the spawn, not under a model)`, p.set.startsWith('live') ? 'NEW (positions from the running game)' : 'NEW'));
      const pr: Array<'hard' | 'known' | 'soft'> = [];
      const top = w.groundAt(p.x, p.z, 'top'), floor = w.groundAt(p.x, p.z, 'floor'), street = w.groundAt(p.x, p.z, 'street');
      const hardSet = p.set === 'bus stop' || p.set === 'return stop' || p.set === 'spawn';
      const stuck = w.inSolid(p.x, p.z, street) && w.inSolid(p.x, p.z, top);
      // a marker may stand against a wall; what matters is a free standing place within its reach that can be walked to
      const usable = r.reach(p.x, p.z, Math.max(1, p.r - 0.1));
      if (!usable && p.set !== 'door stand-off' && p.set !== 'bus stop' && p.set !== 'return stop') pr.push(add('3c', id, p.set.startsWith('live') || hardSet ? 'soft' : 'soft', p.owner, `${p.set}:${p.id}`, `${p.set} ${p.id} ${at(p.x, p.z)}: no ground within ${f1(p.r)} m that can be walked to from the spawn${stuck ? ' (the point is inside a solid)' : ''}`, [p.x, p.z]));
      else if (stuck && p.r <= 1) pr.push(add('3c', id, 'soft', p.owner, `${p.set}:${p.id}`, `${p.set} ${p.id} ${at(p.x, p.z)}: inside a solid`, [p.x, p.z]));
      if (top - floor > 1.5 && p.set !== 'door stand-off') pr.push(add('3c', id, 'soft', p.owner, `${p.set}:${p.id}`, `${p.set} ${p.id} ${at(p.x, p.z)}: under a model floor / deck (lower layer ${f1(floor)}, top ${f1(top)} m)`, [p.x, p.z]));
      if (p.y !== undefined && Math.min(Math.abs(p.y - top), Math.abs(p.y - floor), Math.abs(p.y - street)) > 0.5) pr.push(add('3c', id, 'soft', p.owner, `${p.set}:${p.id}`, `${p.set} ${p.id} ${at(p.x, p.z)}: drawn at y ${f1(p.y)}, the walk surface there is ${f1(floor)}${top - floor > 0.05 ? ` / ${f1(top)}` : ''} m`, [p.x, p.z]));
      ta.item(pr);
    }
    for (const ta of sets.values()) ta.done();

    // --- fidelity: this headless world against the running game at the same points
    const lz = live?.[id];
    if (lz) {
      const F = new Tally('X', id, 'headless world = running game at the sampled points (ground within 0.3 m, same in-solid answer)', 'cross-check (e2e/sweep.cjs dump)');
      let worst = 0;
      for (const lp of lz.points) {
        if (lp.top === undefined) continue;
        const top = w.groundAt(lp.x, lp.z, 'top'), d = Math.abs(top - lp.top);
        const pr: Array<'soft'> = [];
        if (d > 0.3) { worst = Math.max(worst, d); pr.push(add('X', id, 'soft', 'integration', `${lp.set}:${lp.id}`, `${lp.set} ${lp.id} ${at(lp.x, lp.z)}: ground here ${f1(top)}, in the game ${f1(lp.top)} (a surface this script does not build, or a streamed model)`, [lp.x, lp.z]) as 'soft'); }
        if (lp.standable === false && lp.set !== 'npc') pr.push(add('X', id, 'soft', lp.set === 'entrance' ? 'visual' : 'gameplay', `${lp.set}:${lp.id}:stand`, `running game: ${lp.set} ${lp.id} ${at(lp.x, lp.z)} has no free standing place within its ${f1(lp.r ?? 0)} m reach (sampled)`, [lp.x, lp.z]) as 'soft');
        if (lp.set === 'npc' && lp.inSolid) pr.push(add('X', id, 'soft', 'gameplay', `${lp.set}:${lp.id}:solid`, `running game: NPC ${lp.id} stands inside a solid at ${at(lp.x, lp.z)}`, [lp.x, lp.z]) as 'soft');
        F.item(pr);
      }
      F.done();
      w.notes.push(`running game: ${lz.polys} collider solids (headless: ${w.grid.polys.length}; the difference is trees, street furniture, poles, planters and procedural landmark models), worst ground difference ${worst.toFixed(2)} m`);
      if (lz.spawn && Math.abs(lz.spawn.y - lz.spawn.ground) > 0.5) add('6', id, 'hard', 'integration', 'live-spawn', `running game: the player stands at y ${f1(lz.spawn.y)} after start, ground ${f1(lz.spawn.ground)}`);
    }
  }

  // ================================================================ 7. venues walked into (flood fill)
  if (w.ballpark) {
    const bp = w.ballpark, ta = new Tally('7', id, 'Jackie Robinson Stadium: field and stands reachable on foot from the stops', 'NEW');
    const ring = bp.layout.fieldRing, site = bp.layout.siteRing;
    const inRing = (rg: [number, number][], x: number, z: number): boolean => { let s = false; for (let i = 0, j = rg.length - 1; i < rg.length; j = i++) { const a = rg[i], b = rg[j]; if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) s = !s; } return s; };
    let fieldCells = 0, fieldReached = 0, standCells = 0, standReached = 0, siteCells = 0, siteReached = 0, siteFree = 0;
    const xs = site.map((p) => p[0]), zs = site.map((p) => p[1]);
    let nearest: [number, number, number] | null = null, nd = Infinity;
    for (let x = Math.floor(Math.min(...xs)); x <= Math.max(...xs); x++) for (let z = Math.floor(Math.min(...zs)); z <= Math.max(...zs); z++) {
      if (!inRing(site, x, z)) continue;
      siteCells++;
      const y = w.groundAt(x, z, 'top'), free = !w.inSolid(x, z, y), reached = r.reachCoarse(x, z, 0.75);
      if (free) siteFree++;
      if (reached) siteReached++;
      const s = bp.surfaceAt(x, z), stand = s !== undefined && s > bp.baseY + 0.6;
      if (inRing(ring, x, z)) { fieldCells++; if (reached) fieldReached++; }
      else if (stand) { standCells++; if (reached) standReached++; }
      if (reached) { const d = Math.hypot(x - bp.home[0], z - bp.home[1]); if (d < nd) { nd = d; nearest = [x, z, y]; } }
    }
    const stops = w.zone.busStops.map((s) => `${s.id} ${at(s.pos[0], s.pos[1])} ${r.reach(s.pos[0], s.pos[1], 4.4) ? 'reachable from the spawn' : 'NOT reachable'}`);
    const homeOk = r.reach(bp.home[0], bp.home[1], 2);
    w.notes.push(`ballpark flood (1 m cells inside the site outline, ${siteCells} cells, ${siteFree} free): reached ${siteReached}; playing field ${fieldReached}/${fieldCells}; stands ${standReached}/${standCells}; home plate ${at(bp.home[0], bp.home[1])} ${homeOk ? 'reached' : 'NOT reached'}; nearest reached cell to home plate: ${nearest ? `${at(nearest[0], nearest[1])} y ${f1(nearest[2])}, ${f1(nd)} m away` : 'none inside the site'}`);
    w.notes.push(`stops: ${stops.join('; ')}`);
    // what stands between: the first solid on the straight walk from each stop to home plate
    for (const s of w.zone.busStops) {
      const n = Math.ceil(Math.hypot(bp.home[0] - s.pos[0], bp.home[1] - s.pos[1]) / 0.25);
      let px = s.pos[0], pz = s.pos[1], y = w.groundAt(px, pz, 'top'), hit = '';
      for (let k = 1; k <= n && !hit; k++) {
        const x = s.pos[0] + ((bp.home[0] - s.pos[0]) * k) / n, z = s.pos[1] + ((bp.home[1] - s.pos[1]) * k) / n;
        if (!canClimb(w.probe, px, pz, x, z, y)) hit = `a step of ${(w.probe(x, z, y) - y).toFixed(2)} m at ${at(x, z)}`;
        else { y = w.probe(x, z, y); if (w.inSolid(x, z, y)) { const poly = w.grid.polys.find((q) => q.top > y && q.bottom < y + 1.8 && x >= q.minX - 0.4 && x <= q.maxX + 0.4 && z >= q.minZ - 0.4 && z <= q.maxZ + 0.4 && q.ref <= -3000); hit = `a solid at ${at(x, z)}${poly ? ` (ballpark solid, ${f1(poly.top - bp.baseY)} m high, ${f1(Math.hypot(poly.maxX - poly.minX, poly.maxZ - poly.minZ))} m long)` : ''}`; } }
        px = x; pz = z;
      }
      w.notes.push(`straight walk ${s.id} -> home plate: ${hit ? `stopped by ${hit}` : 'free'}`);
    }
    // the same flood from INSIDE (a player put on home plate): how big is the enclosed region, can it be left, and
    // where is the barrier between it and the outside thinnest (= where a gate would be)
    const inside = terrainReach({ ...w.zone, spawn: [bp.home[0], bp.home[1]] }, w.terrain, { isEnterable: () => false, world: { grid: w.grid, probe: w.probe } });
    const out = w.zone.busStops.filter((s) => inside.reach(s.pos[0], s.pos[1], 4.4)).map((s) => s.id);
    // the rim: cells walkable from inside but not from the spawn, next to a cell that is — what keeps a walker out there
    // (a solid between the two, or a step up that the climb rule refuses)
    const rim: { rise: number; solid: boolean; a: [number, number]; b: [number, number, number] }[] = [];
    for (let x = Math.floor(Math.min(...xs)) - 10; x <= Math.max(...xs) + 10; x++) for (let z = Math.floor(Math.min(...zs)) - 10; z <= Math.max(...zs) + 10; z++) {
      if (!inside.reachCoarse(x, z, 0.1) || r.reachCoarse(x, z, 0.1)) continue;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const n = r.nearestReached(x + dx, z + dz, 0.1);
        if (!n) continue;
        const yIn = w.probe(x, z, n[2] + 0.6);
        let blocked = false;
        for (let k = 1; k <= 4 && !blocked; k++) blocked = w.inSolid(n[0] + ((x - n[0]) * k) / 4, n[1] + ((z - n[1]) * k) / 4, Math.max(yIn, n[2]));
        rim.push({ rise: w.groundAt(x, z, 'top') - n[2], solid: blocked, a: [x, z], b: n });
      }
    }
    const steps = rim.filter((q) => !q.solid).sort((p, q) => p.rise - q.rise), walls = rim.filter((q) => q.solid).length;
    const lows: typeof rim = [];
    for (const t of steps) if (lows.length < 5 && !lows.some((q) => Math.hypot(q.a[0] - t.a[0], q.a[1] - t.a[1]) < 25)) lows.push(t);
    w.notes.push(`flood from home plate: ${inside.floodedCells} cells walkable; ${out.length ? `a player inside CAN walk out to ${out.join(', ')} (one way: drops are allowed, climbs are not)` : 'a player inside cannot walk out to any stop either (map teleport / bus menu only)'}`);
    w.notes.push(`the rim between the outside walkable ground and the ballpark: ${rim.length} cell edges, ${walls} closed by a solid (walls / fence), ${steps.length} by a step up: ${steps.length ? `${steps[0].rise.toFixed(2)} m at the lowest, median ${steps[steps.length >> 1].rise.toFixed(2)} m (the climb rule takes ${MAX_CLIMB} m per ${CLIMB_RUN} m)` : 'none'}`);
    if (lows.length) w.notes.push(`lowest steps up into the ballpark: ${lows.map((t) => `${t.rise.toFixed(2)} m from ${at(t.b[0], t.b[1])} y ${f1(t.b[2])} up to ${at(t.a[0], t.a[1])} y ${f1(t.b[2] + t.rise)}`).join('; ')}`);
    const p: Array<'hard' | 'known' | 'soft'> = [];
    if (!fieldReached) p.push(add('7', id, 'hard', 'gameplay', 'field', `no cell of the playing field (${fieldCells} m2) can be walked to from the zone's spawn / stops`, bp.home));
    else if (fieldReached < fieldCells * 0.9) p.push(add('7', id, 'soft', 'gameplay', 'field', `only ${fieldReached} of ${fieldCells} m2 of the playing field can be walked to`, bp.home));
    ta.item(p);
    const q: Array<'hard' | 'known' | 'soft'> = [];
    if (standCells && !standReached) q.push(add('7', id, 'hard', 'gameplay', 'stands', `no cell of the stands (${standCells} m2) can be walked to from the zone's spawn / stops`, bp.home));
    else if (standReached < standCells * 0.5) q.push(add('7', id, 'soft', 'gameplay', 'stands', `only ${standReached} of ${standCells} m2 of the stands can be walked to`, bp.home));
    ta.item(q);
    ta.done();
  }
  if (w.stadium) {
    const st = w.stadium, ta = new Tally('7', id, 'Rose Bowl: field reachable on foot from the stops', 'covered in the browser: e2e/rosebowl-access.cjs; NEW headless');
    const ok = r.reach(st.centre[0], st.centre[1], 6);
    ta.item(ok ? [] : [add('7', id, 'hard', 'models', 'field', `the middle of the field ${at(st.centre[0], st.centre[1])} (y ${f1(st.fieldY)}) cannot be walked to from the spawn`, st.centre)]);
    ta.done();
    // the manifest's named places (rosebowl/places.ts: the student section, the Field Club, the mascots' spot): each
    // spot walked to from the spawn / stops ON its own layer (a row of the section, not the corridor or deck over it)
    const tp = new Tally('7', id, 'Rose Bowl: student section, Field Club and mascot spot reachable on foot from the stops', 'covered in the browser: e2e/rosebowl-access.cjs; data/arch/rose_bowl/check_manifest.py 13');
    for (const p of st.lm.places ?? []) {
      const n = r.nearestReached(p.pos[0], p.pos[1], 1.5), y = st.groundY + p.y;
      tp.item(n && Math.abs(n[2] - y) < 0.6 ? [] : [add('7', id, 'hard', 'models', `place:${p.id}`, `${p.name} ${at(p.pos[0], p.pos[1])} (y ${f1(y)}) cannot be walked to from the spawn${n ? `: the nearest reached spot is at y ${f1(n[2])}` : ''}`, p.pos)]);
    }
    if (!(st.lm.places ?? []).length) tp.item([add('7', id, 'hard', 'models', 'places', 'the stadium manifest lists no places (student section, Field Club)', st.centre)]);
    tp.done();
  }
}

// ==================================================================== 2. classrooms and dorm rooms (zone ucla's interiors)
if (ZONES.includes('ucla')) {
  const w = worlds.get('ucla')!;
  const file = readWorld<ClassroomFile>('classrooms.json'), dormFile = readWorld<DormFile>('dorms.json');
  const campus = new Campus(w.zone, file);
  // signature interiors: the authored nav grid answers for their classrooms
  const sig = new Map<string, { errors: string[]; plan: ReturnType<typeof toInteriorPlan>; reachable: number; free: number }>();
  for (const e of SIGNATURE_MANIFEST) {
    const load = moduleLoader(e.key), b = campus.buildingById.get(e.buildingId);
    if (!load || !b) continue;
    const def = (await load()).default as SignatureDef, rooms = campus.roomsOf(b.id);
    const L = compileSignature(def, { classrooms: rooms }), v = validateSignature(L, { classrooms: rooms });
    sig.set(b.id, { errors: v.errors, plan: toInteriorPlan(L, b), reachable: v.stats.reachableNodes, free: v.stats.freeNodes });
  }
  const C = new Tally('2a', 'ucla', 'registrar classroom in an enterable building: exactly one door, on its floor, reachable from the building entry', 'covered: check:interiors (one door, floor, signature validator); repeated with the reachability stated per room');
  const S = new Tally('2b', 'ucla', 'signature building classroom: door reachable on the authored nav grid from every entrance', 'covered: check:interiors / validateSignature');
  const plans = new Map<string, ReturnType<typeof generateInterior>>();
  for (const c of file.classrooms) {
    const host = campus.hostBuilding(c.id), p: Array<'hard' | 'known' | 'soft'> = [];
    if (!host) { C.item([add('2a', 'ucla', 'hard', 'data', c.id, `classroom ${c.id}: no host building`)]); continue; }
    // THE ENTERABLE RULE opens only fleshed-out interiors: a room in a building with only a generic interior has no door
    if (!isEnterable(host)) continue;
    const s = sig.get(host.id);
    let plan = s?.plan ?? plans.get(host.id);
    if (!plan) plans.set(host.id, plan = generateInterior(host, campus.roomsOf(host.id)));
    const doors = plan.floors.flatMap((f) => f.doors).filter((d) => d.classroomId === c.id);
    if (doors.length !== 1) p.push(add('2a', 'ucla', 'hard', 'gameplay', c.id, `classroom ${c.id} (${host.name}): ${doors.length} doors`));
    else {
      const d = doors[0], fl = plan.floors.find((f) => f.floor === d.floor);
      if (findDoor(plan, c.id) !== d) p.push(add('2a', 'ucla', 'hard', 'gameplay', c.id, `classroom ${c.id}: findDoor does not return its door`));
      if (d.floor !== Math.round(c.floor)) p.push(add('2a', 'ucla', 'hard', 'gameplay', c.id, `classroom ${c.id}: door on floor ${d.floor}, registrar floor ${c.floor}`));
      if (s) {
        // the authored grid: validateSignature names every classroom whose door cannot be stood at / reached
        const errs = s.errors.filter((e) => e.includes(`classroom ${c.id}`));
        S.item(errs.map((e) => add('2b', 'ucla', 'hard', 'gameplay', c.id, `${host.name}: ${e}`)));
      } else {
        // the generated interior's graph: lobby (entry floor) -> corridor -> stairs / elevator on every floor in between -> the door on the corridor
        const entry = plan.floors.find((f) => f.floor === plan!.entryFloor);
        const lo = Math.min(d.floor, plan.entryFloor), hi = Math.max(d.floor, plan.entryFloor);
        const chain = plan.floors.filter((f) => f.floor >= lo && f.floor <= hi);
        if (!entry?.hasLobby || !plan.exits.length) p.push(add('2a', 'ucla', 'hard', 'gameplay', c.id, `classroom ${c.id}: ${host.name} has no lobby / exit on its entry floor`));
        else if (!fl || chain.length !== hi - lo + 1 || chain.some((f) => !Number.isFinite(f.stairs.x) || !Number.isFinite(f.elevator.x))) p.push(add('2a', 'ucla', 'hard', 'gameplay', c.id, `classroom ${c.id}: no stair / elevator chain from floor ${plan.entryFloor} to floor ${d.floor} in ${host.name}`));
        else if (!(d.x > fl.x0 && d.x < fl.x1)) p.push(add('2a', 'ucla', 'hard', 'gameplay', c.id, `classroom ${c.id}: its door (x ${f1(d.x)}) is outside the corridor ${f1(fl.x0)}..${f1(fl.x1)} of floor ${d.floor}`));
      }
    }
    C.item(p);
  }
  C.done(); S.done();
  for (const [bid, s] of sig) { const b = campus.buildingById.get(bid)!; if (s.errors.length) for (const e of s.errors.filter((x) => !x.includes('classroom '))) add('2b', 'ucla', 'hard', 'gameplay', bid, `${b.name}: ${e}`); worlds.get('ucla')!.notes.push(`signature ${b.name}: ${s.reachable}/${s.free} walkable cells reachable, ${campus.roomsOf(bid).length} classrooms, ${s.errors.length} validator errors`); }

  const R = new Tally('2c', 'ucla', 'dorm room: reachable from the building entrance in the generated layout', 'covered: check:interiors');
  let dormBuildings = 0;
  for (const dorm of dormFile.dorms) {
    if (!dorm.inZone) continue;
    for (const bid of dorm.osmBuildingIds) {
      const b = campus.buildingById.get(bid);
      if (!b) { add('2c', 'ucla', 'hard', 'data', `${dorm.id}:${bid}`, `dorm ${dorm.id}: building ${bid} is not in the zone`); continue; }
      dormBuildings++;
      try {
        const layout = generateDormBuilding(dorm, { footprintHint: footprintHintFromRing(b.footprint) });
        for (const e of validateLayout(layout)) add('2c', 'ucla', 'hard', 'gameplay', `${dorm.id}:${bid}`, `dorm ${dorm.id} (${bid}): ${e}`);
        const reach = reachableRooms(layout);
        void listEnterableRooms;
        for (const f of layout.floors) for (const room of f.rooms) R.item(reach.has(roomKey(f.index, room.id)) ? [] : [add('2c', 'ucla', 'hard', 'gameplay', `${dorm.id}:${bid}:${f.index}:${room.id}`, `dorm ${dorm.id} (${bid}) floor ${f.index}: room ${room.id} is not reachable from the entrance`)]);
      } catch (err) { R.item([add('2c', 'ucla', 'hard', 'gameplay', `${dorm.id}:${bid}`, `dorm ${dorm.id} (${bid}): the generator threw ${(err as Error).message}`)]); }
    }
  }
  R.done();
  w.notes.push(`dorms: ${dormBuildings} buildings of ${dormFile.dorms.filter((d) => d.inZone).length} in-zone dorms`);
}

// ==================================================================== output
const pad = (s: string | number, n: number): string => String(s).padEnd(n);
const num = (s: number, n = 6): string => String(s).padStart(n);
console.log('\nWORLD SWEEP — headless walk of the merged world (see the header of scripts/world-sweep.ts for what is built how)');
for (const t of timing) console.log(`  ${t}`);
console.log(live ? `  running-game dump: ${LIVE_FILE}` : '  no running-game dump (.shots/sweep/live.json): run e2e/sweep.cjs for the destination picker, the live point sets and the cross-check');
console.log(`\n${pad('sec', 4)}${pad('zone', 9)}${num('total')}${num('pass')}${num('HARD')}${num('known')}${num('soft')}  check`);
const order = (r: Row): string => `${r.section.padStart(3, '0')}${r.zone}`;
for (const r of [...rows].sort((a, b) => order(a).localeCompare(order(b)))) console.log(`${pad(r.section, 4)}${pad(r.zone, 9)}${num(r.total)}${num(r.pass)}${num(r.hard)}${num(r.known)}${num(r.soft)}  ${r.what}   [${r.cover}]`);
for (const [id, w] of worlds) for (const n of w.notes) console.log(`  note ${id}: ${n}`);

const list = (level: Finding['level'], title: string, max: number): void => {
  const l = findings.filter((f) => f.level === level);
  if (!l.length) return;
  console.log(`\n${title} (${l.length})`);
  const byOwner = new Map<string, Finding[]>();
  for (const f of l) { const k = f.owner; const a = byOwner.get(k); if (a) a.push(f); else byOwner.set(k, [f]); }
  for (const [owner, fs] of byOwner) {
    console.log(`  owner: ${owner} (${fs.length})`);
    for (const f of fs.slice(0, max)) console.log(`    [${f.section} ${f.zone}] ${f.msg}`);
    if (fs.length > max) console.log(`    ... ${fs.length - max} more (--json=<file> for all)`);
  }
};
const ALL = flag('all');
list('hard', 'HARD FAILURES', 1e9);
list('known', 'KNOWN (listed in scripts/world-sweep.ts KNOWN with the reason; --strict fails on the ones that would be hard)', 1e9);
list('soft', 'SOFT FINDINGS', ALL ? 1e9 : 25);
const jsonOut = opt('json')[0];
if (jsonOut) { mkdirSync(dirname(resolve(jsonOut)), { recursive: true }); writeFileSync(jsonOut, JSON.stringify({ rows, findings }, null, 1)); console.log(`\nwrote ${jsonOut}`); }
const hard = findings.filter((f) => f.level === 'hard').length, kn = findings.filter((f) => f.level === 'known').length, soft = findings.filter((f) => f.level === 'soft').length;
console.log(`\n${hard ? 'FAILED' : 'OK'} — ${hard} hard, ${kn} known, ${soft} soft findings in ${((Date.now() - T0) / 1000).toFixed(1)} s`);
if (hard || (STRICT && findings.some((f) => f.level === 'known' && f.was === 'hard'))) process.exit(1);
