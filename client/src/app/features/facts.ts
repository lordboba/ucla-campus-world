// Feature wiring: fun facts in the world, the Bruin Almanac and the Campus Explorer stamp book (client/src/facts).
// All logic lives in the module; this file only connects it to the game:
//   - loads world/facts.json (+ classrooms / dorms / pois / tunnels / both zone files) and builds the stamp
//     catalog with the SAME keys and totals as shared/quests' buildStampBook();
//   - plaque markers per zone on ctx.world().groundAt at street level (re-seated automatically when the terrain /
//     surfaces of the ZoneWorld change, or on demand through factsService(ctx).reground()); a plaque the player
//     cannot walk up to in the live world (inside a statue, in a walled basin, on an unclimbable ledge) stands at
//     the nearest spot that can be walked to (facts/reach.ts openGroundSpot);
//   - stamps from the real game events: building / dorm entered, classroom entered, landmark + POI proximity,
//     POIs inside a building on entering it, tunnel stamps through the service;
//   - a lobby plaque (building / dorm info + its facts) in every generated interior;
//   - HUD button (ui/hudButtons.ts), key B, toasts, and window.__game.facts test helpers.
// Other features use ctx.services 'facts' through factsService(ctx).

import type { Building, Dorm, DormFile, FactFile, Fact, FactPlace, PoiFile, XZ, Zone, ZoneId } from '../../../../shared/types.ts';
import { questDataFromFiles, resolveLandmarks } from '../../../../shared/quests/data.ts';
import { buildStampBook } from '../../../../shared/quests/stamps.ts';
import { hasUsableDoor, isEnterable } from '../../data/campus.ts';
import { importanceCtx, onImportanceChanged } from '../../data/importance.ts';
import {
  FactsFeature, PROXIMITY_CATEGORIES, PlaquePop, STAMP_CATEGORIES, buildingPlaque, createLobbyPlaque, dormPlaque,
  landmarksFromStampKeys, loadFactsData, stampKey,
  type Almanac, type AlmanacChange, type AlmanacTab, type InfoPlaqueModel, type LandmarkDef, type LobbyPlaque,
  type PlaqueInfo, type ShowResult, type StampCategory, type StampDef,
} from '../../facts/index.ts';
import { STREET_SIDE_RADIUS, indoorStamps, openGroundSearch, relocatePlaces, streetSideStamps, type ReachBuilding, type StandWorld, type StreetSideStamp } from '../../facts/reach.ts';
import { PLAYER_RADIUS } from '../../player/playerConst.ts';
import { isTyping } from '../../player/input.ts';
import { addHudButton } from '../../ui/hudButtons.ts';
import { loadZone } from '../../world/loader.ts';
import type { AppContext } from '../context.ts';
import { SIGNATURE_NOTE } from '../../interior/signature/system.ts';

const OWNER = 'facts';
const LOBBY_OWNER = 'facts:lobby';
/**
 * Zones counted in the stamp book. A zone whose file is not published (the loader then falls back to a dev
 * fixture) is skipped, and everything in it leaves the totals; it joins the catalog if the game loads it later.
 */
const KNOWN_ZONES: readonly ZoneId[] = ['ucla', 'rosebowl', 'jrs'];

/** What other features get from ctx.services.get('facts'). */
export interface FactsService {
  /** Record a stamp ('building' | 'classroom' | 'dorm' | 'tunnel' | ...). True when it is a NEW stamp of the book (toasts then). */
  stamp(category: StampCategory, id: string): boolean;
  /** Fact places (with facts + how many are found) for a Building.id, Dorm.id, Classroom.id or place id. */
  plaquesFor(id: string): PlaqueInfo[];
  /** Show the next fact of a place (discovering it when new) — for plaques inside interiors / tunnels. */
  readPlaque(placeId: string): ShowResult | null;
  /** Discover one fact by id (shows its card). False when unknown or already found. */
  discover(factId: string): boolean;
  /** The persistent collection (facts + stamps). Stamp keys are `${category}:${id}`, as in shared/quests. */
  readonly almanac: Almanac;
  /** Almanac changes: { type: 'fact', id } | { type: 'stamp', key } | bulk changes. Returns unsubscribe. */
  onChange(cb: (c: AlmanacChange) => void): () => void;
  /** Re-seat the live markers on ctx.world().groundAt (call after changing a ZoneWorld's ground). */
  reground(): void;
  /**
   * Reachability rule: return false for a stamp the game cannot award (it then leaves the totals, so 100 %
   * stays reachable). Filters are AND-ed; returns a function that removes the filter again.
   */
  addStampFilter(fn: (def: StampDef) => boolean): () => void;
  /** Show the info plaque pop-up of a building (Building.id) or dorm (Dorm.id). */
  showInfo(id: string): boolean;
  /**
   * A "Read a fact (2/5 found)" action for another feature's own plaque card (the dorm plaque): reads the next
   * fact of the places tied to these Building / Dorm / Classroom ids. Null when there are no facts for them.
   */
  factAction(ids: readonly string[]): { label: string; run(): void } | null;
  openAlmanac(tab?: AlmanacTab): void;
  /** Have / total per category from the real data (same keys as shared/quests' stamp book). */
  totals(): Record<string, { have: number; total: number }>;
  readonly feature: FactsFeature;
}

export function factsService(ctx: AppContext): FactsService | undefined {
  return ctx.services.get('facts') as FactsService | undefined;
}

/** The slice of interior/interiorScene.ts InteriorScene the lobby plaque needs (duck-typed on purpose). */
interface LobbyScene {
  id: string;
  scene: { add(o: unknown): void };
  floor: number;
  floorPlan: { y: number };
  plan: { buildingId: string; entryFloor: number; lobby: { depth: number; width: number }; infoSpot?: { x: number; y: number; z: number }; procedural?: boolean };
}
function asLobbyScene(s: unknown): LobbyScene | null {
  const c = s as Partial<LobbyScene> | null;
  return c && typeof c.id === 'string' && c.id.startsWith('interior:') && !!c.plan?.lobby && typeof c.floor === 'number' && !!c.floorPlan ? (c as LobbyScene) : null;
}

export async function register(ctx: AppContext): Promise<void> {
  const { game, campus } = ctx;
  const toast = (text: string, ms = 2400): void => game.bus.emit('ui:toast', { text, ms });

  // ------------------------------------------------------------------ the module
  const refreshPrompt = (placeId: string): void => {
    if (!exteriorActive()) return;
    const fresh = facts.markers?.interactable(placeId, OWNER);
    if (fresh) game.interactions.add(fresh); // add() replaces the entry with the same id
  };
  const registerMarkers = (): void => {
    game.interactions.removeByOwner(OWNER);
    if (exteriorActive()) for (const it of facts.interactables(OWNER)) game.interactions.add(it);
  };
  const facts = new FactsFeature({
    uiRoot: game.ui.root,
    quality: ctx.quality,
    bindKeys: false, // B / Esc are bound below so the panel respects the game's input blocking
    onOpenChange: (open) => { game.blockInput('almanac', open); if (open) game.input.releaseLock(); },
    onStamp: (stamps) => announce(stamps),
    onDiscover: (fs) => { for (const f of fs) refreshPrompt(f.placeId); },
    onMarkersChanged: () => registerMarkers(),
  });
  const pop = new PlaquePop(game.ui.root);

  // ------------------------------------------------------------------ data
  const zones = new Map<ZoneId, Zone>();
  const ucla = game.zoneData('ucla') ?? campus.zone;
  zones.set('ucla', ucla);
  for (const id of KNOWN_ZONES) {
    if (zones.has(id)) continue;
    const loaded = game.zoneData(id) ?? (await loadZone(id).then((l) => (l.fixture ? undefined : l.zone), () => undefined));
    if (loaded) zones.set(id, loaded);
  }
  const files = await loadFactsData('world/');
  const classrooms = files.classrooms ?? { generatedAt: '', sources: [], classrooms: campus.classrooms } as never;
  const dormsFile: DormFile | null = files.dorms;
  const poisFile: PoiFile | null = files.pois;
  let rawFacts: FactFile | null = files.facts;
  if (!rawFacts) console.warn('[facts] world/facts.json is not available, so the Almanac starts without facts');

  const buildingOf = (id: string): Building | undefined => {
    for (const z of zones.values()) { const b = z.buildings.find((x) => x.id === id); if (b) return b; }
    return campus.buildingById.get(id);
  };
  // THE ENTERABLE RULE (shared/importance.ts): stamps "for entering" only exist for buildings with a door + interior
  const enterable = (b: ReachBuilding): boolean => isEnterable(b as Building);
  // any solid building with a door in the data, enterable or not: a fact plaque inside it stands at that door
  const solidWithDoor = (b: ReachBuilding): boolean => hasUsableDoor(b);
  const dormsByBuilding = new Map<string, Dorm[]>();
  for (const d of dormsFile?.dorms ?? []) {
    for (const id of d.osmBuildingIds ?? []) { const l = dormsByBuilding.get(id); if (l) l.push(d); else dormsByBuilding.set(id, [d]); }
  }
  const poiBuilding = new Map<string, string>();
  for (const p of poisFile?.pois ?? []) if (p.buildingId) poiBuilding.set(p.id, p.buildingId);

  // ---- stamp filters (data-driven reachability; other features may add theirs) ----
  const filters: Array<(def: StampDef) => boolean> = [
    // a building stamp needs a door the player can use: only IMPORTANT buildings have one (data/campus.ts isEnterable)
    (def) => { if (def.category !== 'building') return true; const b = buildingOf(def.id); return !b || isEnterable(b); },
    // a fact / POI / landmark of a zone that is not published cannot be reached
    (def) => !def.zone || zones.has(def.zone),
  ];
  const include = (def: StampDef): boolean => filters.every((f) => f(def));

  let landmarks: LandmarkDef[] = [];
  let indoor = new Map<string, StampDef[]>();
  /** Proximity stamps inside an exterior-only building: also awarded at its door, from the street. */
  let street: StreetSideStamp[] = [];
  let moved: Array<{ placeId: string; buildingId: string }> = [];
  /** The places after relocatePlaces (data only), before the live-world moves below. */
  let reachFile: FactFile | null = null;
  /** Per zone: place id -> where its plaque stands because the published spot cannot be walked up to (live world). */
  const standMoves = new Map<ZoneId, Map<string, XZ>>();
  const withStand = (file: FactFile | null): FactFile | null => {
    if (!file || ![...standMoves.values()].some((m) => m.size)) return file;
    return { ...file, places: file.places.map((p) => { const to = standMoves.get(p.zone)?.get(p.id); return to ? { ...p, pos: to } : p; }) };
  };
  const rebuild = (): void => {
    const zoneList = [...zones.values()];
    // landmark list = the quest stamp book's, so 'landmark:<id>' keys agree between the Almanac and the quests
    const qd = questDataFromFiles({ ucla, rosebowl: zones.get('rosebowl') ?? null, jrs: zones.get('jrs') ?? null, classrooms, dorms: dormsFile, facts: rawFacts, pois: poisFile, tunnels: files.tunnels });
    qd.importance = importanceCtx(); // the installed rule (also what `include` below filters the building stamps by)
    const book = buildStampBook(qd);
    landmarks = landmarksFromStampKeys(book.keys.landmark, resolveLandmarks(qd).values(), poisFile);
    // fact places inside a building's solid get their marker at that building's door
    const reach = rawFacts ? relocatePlaces(rawFacts, zoneList, solidWithDoor) : null;
    reachFile = reach?.file ?? null;
    moved = [...(reach?.moved ?? []), ...[...standMoves.values()].flatMap((m) => [...m.keys()].map((placeId) => ({ placeId, buildingId: '' })))];
    facts.setData({ facts: withStand(reachFile), zones: zoneList, classrooms, dorms: dormsFile, pois: poisFile, tunnels: files.tunnels, landmarks, include,
      // 'Buildings entered': named whole buildings the rule lets the player enter (= shared/quests/stamps.ts)
      isEnterable: (b) => !!b.name && b.kind !== 'part' && isEnterable(b as Building),
      // 'Classrooms': only rooms in a building the player can enter (= shared/quests/data.ts indexQuestData)
      roomHostEnterable: (b) => isEnterable(b as Building) });
    const lmBuilding = new Map(landmarks.map((l) => [l.id, l.buildingId]));
    const prox: StampDef[] = [];
    for (const c of PROXIMITY_CATEGORIES) prox.push(...facts.catalog.list(c));
    indoor = indoorStamps(prox, zoneList, enterable, (def) => {
      const id = def.category === 'landmark' ? lmBuilding.get(def.id) : poiBuilding.get(def.id);
      const b = id ? buildingOf(id) : undefined;
      return b && isEnterable(b) ? id : undefined; // an exterior-only building is never entered
    });
    street = streetSideStamps(prox, zoneList, enterable);
  };
  rebuild();
  // a zone the game loads later (a fixture is never counted) joins the catalog
  game.bus.on('zone:loaded', ({ zone, fixture }) => { if (!fixture && !zones.has(zone.id)) { zones.set(zone.id, zone); rebuild(); } });
  onImportanceChanged(rebuild); // a registry was extended (e.g. a signature interior): the building stamps follow

  // ------------------------------------------------------------------ stamps
  function announce(stamps: readonly StampDef[]): void {
    if (!stamps.length) return;
    const first = stamps[0];
    const names = [...new Set(stamps.map((s) => s.name))]; // a library is often a building, a library and a landmark at once
    const p = facts.almanac.progress(facts.catalog).categories.find((c) => c.category === first.category);
    toast(stamps.length === 1
      ? `Stamp collected: ${first.name}${p ? ` · ${p.label} ${p.have}/${p.total}` : ''}`
      : `${stamps.length} stamps collected: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ' …' : ''}`, 2600);
  }
  /** Stamp + toast when the key is part of the book; unknown keys are still remembered (they count once listed). */
  const award = (list: Array<[StampCategory, string]>): number => {
    const got: StampDef[] = [];
    for (const [category, id] of list) {
      if (!facts.stamp(category, id)) continue;
      const def = facts.catalog.get(stampKey(category, id));
      if (def) got.push(def);
    }
    announce(got);
    return got.length;
  };
  const onEnterBuilding = (buildingId: string): void => {
    const list: Array<[StampCategory, string]> = [];
    if (facts.catalog.has(stampKey('building', buildingId))) list.push(['building', buildingId]);
    for (const d of dormsByBuilding.get(buildingId) ?? []) if (facts.catalog.has(stampKey('dorm', d.id))) list.push(['dorm', d.id]);
    for (const def of indoor.get(buildingId) ?? []) list.push([def.category, def.id]);
    award(list);
  };
  const onEnterRoom = (room: string): void => {
    if (facts.catalog.has(stampKey('classroom', room))) award([['classroom', room]]);
  };

  // ------------------------------------------------------------------ markers per zone
  let liveZone: ZoneId | null = null;
  let groundKey = '';
  const exteriorActive = (): boolean => { const ext = game.exterior(); return !!ext && game.scenes.current === ext; };
  // plaques stand on the street-level walk surface (where the open-ground check below walks), not on a deck above it
  const groundFn = (zone: ZoneId) => (x: number, z: number): number => ctx.world(zone).groundAt(x, z, 'street');
  const worldKey = (zone: ZoneId): string => { const w = ctx.worlds.get(zone); return w ? `${w.heightfield ? 'h' : 'f'}${w.surfaces.length}` : '-'; };
  /** The live world the open-ground check walks; changes when solids or surfaces arrive. */
  const standKey = (zone: ZoneId): string => `${worldKey(zone)}:${game.exterior(zone)?.collider.polys.length ?? '-'}`;
  const checkedStand = new Map<ZoneId, string>();
  let standStats: { zone: ZoneId; ms: number; slices: number; moved: number } | null = null;
  /**
   * The open-ground check of a zone's plaques runs a few milliseconds per frame (a flood per suspect plaque costs
   * tens of milliseconds); when it ends, plaques that cannot be walked up to stand at the nearest open ground.
   */
  let standJob: { zone: ZoneId; key: string; world: StandWorld; places: FactPlace[]; i: number; search: Generator<void, XZ | null> | null; next: Map<string, XZ>; ms: number; searched: number } | null = null;
  const startOpenGround = (zone: ZoneId): void => {
    const ext = game.exterior(zone), key = standKey(zone);
    if (!ext || !reachFile || checkedStand.get(zone) === key || (standJob?.zone === zone && standJob.key === key)) return;
    const w = ctx.world(zone), col = ext.collider, probe = { x: 0, z: 0 };
    const world: StandWorld = {
      ground: (x, z) => w.groundAt(x, z, 'street'),
      blocked: (x, z, y) => { probe.x = x; probe.z = z; return col.resolveCircle(probe, PLAYER_RADIUS, y); },
    };
    const places = reachFile.places.filter((p) => p?.zone === zone && Array.isArray(p.pos));
    standJob = { zone, key, world, places, i: 0, search: null, next: new Map(), ms: 0, searched: 0 };
  };
  /** Runs the check for up to `budget` ms; true when it ended and a plaque moved (the caller rebuilds). */
  const stepOpenGround = (budget: number): boolean => {
    const job = standJob;
    if (!job) return false;
    const t0 = performance.now(), reach = (facts.markers?.field.radius ?? 3) - 0.5;
    while (job.i < job.places.length && performance.now() - t0 < budget) {
      const p = job.places[job.i];
      job.search ??= openGroundSearch(job.world, p.pos[0], p.pos[1], reach);
      const r = job.search.next();
      if (!r.done) { job.searched++; continue; }
      if (r.value) job.next.set(p.id, r.value);
      job.search = null;
      job.i++;
    }
    job.ms += performance.now() - t0;
    if (job.i < job.places.length) return false;
    standJob = null;
    checkedStand.set(job.zone, job.key);
    standStats = { zone: job.zone, ms: Math.round(job.ms), slices: job.searched, moved: job.next.size };
    const prev = standMoves.get(job.zone), next = job.next;
    const same = (prev?.size ?? 0) === next.size && [...next].every(([id, to]) => { const q = prev?.get(id); return !!q && q[0] === to[0] && q[1] === to[1]; });
    if (same) return false;
    standMoves.set(job.zone, next);
    return true;
  };
  const syncZone = (): void => {
    const zone = game.state.zone, ext = game.exterior(zone);
    if (!ext) return;
    if (liveZone !== zone || !facts.markers) {
      const markers = facts.enterZone(zone, groundFn(zone));
      ext.scene.add(markers.object);
      liveZone = zone;
      groundKey = worldKey(zone);
    } else if (facts.markers.object.parent !== ext.scene) ext.scene.add(facts.markers.object); // the exterior was rebuilt
    startOpenGround(zone);
    registerMarkers();
  };
  const reground = (): void => {
    if (!liveZone) return;
    groundKey = worldKey(liveZone);
    facts.reground(groundFn(liveZone)); // -> onMarkersChanged -> registerMarkers
  };
  ctx.onZone((w) => { if (w.zone.id === liveZone) reground(); });

  // ------------------------------------------------------------------ lobby plaque (generated interiors)
  let lobby: { scene: LobbyScene; sceneId: string; buildingId: string; plaque: LobbyPlaque; x: number; z: number; entry: number; shown: boolean } | null = null;
  const infoModel = (id: string): { model: InfoPlaqueModel; refs: string[]; note?: string } | null => {
    const dorm = dormsFile?.dorms.find((d) => d.id === id) ?? dormsByBuilding.get(id)?.[0];
    const b = buildingOf(id) ?? (dorm?.primaryOsmBuildingId ? buildingOf(dorm.primaryOsmBuildingId) : undefined);
    if (dorm) return { model: dormPlaque(dorm), refs: [dorm.id, ...(b ? [b.id] : [])], note: 'Dorm interiors are procedural approximations, not real floor plans.' };
    if (!b) return null;
    // signature buildings (Powell, Royce, Kerckhoff: interior/signature) are hand-authored, not procedural: their own wording
    return { model: buildingPlaque(b, { classrooms: campus.roomsOf(b.id).length }), refs: [b.id], note: ctx.interiors.signature.registered(b.id) ? SIGNATURE_NOTE : 'Interiors are procedural approximations, not real floor plans.' };
  };
  /** Fact places reachable from a building's lobby: its own, its dorms', and its rooms' ("place/<room slug>"). */
  const lobbyPlaces = (refs: string[]): PlaqueInfo[] => {
    const seen = new Set<string>(), out: PlaqueInfo[] = [];
    for (const r of refs) for (const p of facts.plaquesFor(r)) if (!seen.has(p.place.id)) { seen.add(p.place.id); out.push(p); }
    return out;
  };
  let lobbyCycle = 0;
  const readLobbyFact = (refs: string[]): ShowResult | null => {
    const places = lobbyPlaces(refs);
    if (!places.length) return null;
    const open = places.find((p) => p.discovered < p.facts.length);
    const pick = open ?? places[lobbyCycle++ % places.length];
    return facts.readPlaque(pick.place.id);
  };
  const factAction = (refs: readonly string[]): { label: string; run(): void } | null => {
    const places = lobbyPlaces([...refs]);
    const total = places.reduce((n, p) => n + p.facts.length, 0), have = places.reduce((n, p) => n + p.discovered, 0);
    return total ? { label: have < total ? `Read a fact (${have}/${total} found)` : `Re-read a fact (${total} found)`, run: () => { readLobbyFact([...refs]); } } : null;
  };
  const showInfo = (id: string): boolean => {
    const info = infoModel(id);
    if (!info) return false;
    if (pop.current === id) { pop.hide(); readLobbyFact(info.refs); return true; } // second press: straight to a fact
    pop.show(id, info.model, factAction(info.refs), info.note);
    return true;
  };
  const dropLobby = (): void => {
    game.interactions.removeByOwner(LOBBY_OWNER);
    lobby?.plaque.dispose();
    lobby = null;
    pop.hide();
  };
  const syncLobbyInteractable = (): void => {
    game.interactions.removeByOwner(LOBBY_OWNER);
    const cur = asLobbyScene(game.scenes.current);
    if (!lobby || cur !== lobby.scene) return;
    lobby.shown = cur.floor === lobby.entry;
    lobby.plaque.object.visible = lobby.shown;
    if (!lobby.shown) return;
    const name = lobby.plaque.model.title;
    game.interactions.add({ id: `factinfo:${lobby.buildingId}`, kind: 'fact:info', owner: LOBBY_OWNER, x: lobby.x, z: lobby.z + 0.5, radius: 1.9, prompt: `Read the plaque: ${name}`, data: { buildingId: lobby.buildingId } });
  };
  const syncLobby = (): void => {
    const cur = asLobbyScene(game.scenes.current);
    if (!cur) {
      // a classroom scene keeps the interior (and its plaque) alive behind it; anything else drops it
      if (lobby && (exteriorActive() || game.scenes.get(lobby.sceneId) !== (lobby.scene as unknown))) dropLobby();
      else { game.interactions.removeByOwner(LOBBY_OWNER); pop.hide(); }
      return;
    }
    if (lobby && lobby.scene !== cur) dropLobby();
    if (!lobby) {
      const info = infoModel(cur.plan.buildingId);
      if (!info) return;
      // generated interiors: a corner of the lobby box; a plan that names its own spot (signature interiors) is followed
      const L = cur.plan.lobby, at = cur.plan.infoSpot, x = at?.x ?? -L.depth + 2.4, z = at?.z ?? -(L.width / 2) + 0.9;
      const entryY = at?.y ?? (cur.floor === cur.plan.entryFloor ? cur.floorPlan.y : 0);
      const plaque = createLobbyPlaque(info.model, x, entryY, z, 0);
      cur.scene.add(plaque.object);
      lobby = { scene: cur, sceneId: cur.id, buildingId: cur.plan.buildingId, plaque, x, z, entry: cur.plan.entryFloor, shown: false };
    }
    syncLobbyInteractable();
  };

  // ------------------------------------------------------------------ bus + frame
  game.bus.on('scene:changed', () => { syncZone(); syncLobby(); });
  game.bus.on('interact', (ev) => {
    if (ev.target.kind === 'fact') { if (facts.handleInteract(ev.target)) ev.handled = true; }
    else if (ev.target.kind === 'fact:info') ev.handled = showInfo((ev.target.data as { buildingId: string }).buildingId);
  });
  const benchRunning = (): boolean => (ctx.services.get('benchmark') as { running?: boolean } | undefined)?.running === true;
  let lastInterior: string | null = null, lastRoom: string | null = null, slow = 0, lastFloor: number | null = null, streetClock = 0, standClock = 0;
  let calm = 1, quietAcc = 1, otherMessage = false;
  game.addSystem((dt) => {
    const s = game.state;
    facts.update(dt, s.pos[0], s.pos[2], s.started && s.interior === null && exteriorActive() && !benchRunning()); // nothing is collected behind the start screen or by the benchmark fly-through
    pop.update(dt);
    // Fact cards wait (hidden, timer paused) while the player sprints / swings and while a toast or a tip is up: one
    // transient message at a time, and never a card over the view mid-swing. A card asked for with E shows at once.
    calm = s.anim === 'idle' || s.anim === 'walk' || s.anim === 'bus' ? calm + dt : 0;
    quietAcc += dt;
    if (quietAcc >= 0.25) { quietAcc = 0; otherMessage = !!game.ui.root.querySelector('.toast, .ucw-tip'); }
    facts.card.setSuppressed(calm < 0.6 || otherMessage);
    if (s.interior !== lastInterior) { lastInterior = s.interior; if (s.interior) onEnterBuilding(s.interior); }
    if (s.room !== lastRoom) { lastRoom = s.room; if (s.room) onEnterRoom(s.room); }
    if (lobby && s.floor !== lastFloor) { lastFloor = s.floor; syncLobbyInteractable(); }
    if (standJob && exteriorActive() && !benchRunning() && stepOpenGround(3)) rebuild(); // -> setData -> fresh markers
    slow += dt;
    // street-side stamps (4 Hz is plenty at walking speed)
    if ((streetClock += dt) > 0.25) {
      streetClock = 0;
      if (s.started && s.interior === null && exteriorActive() && !benchRunning()) {
        const list: Array<[StampCategory, string]> = [];
        for (const st of street) {
          if (st.def.zone !== s.zone || facts.almanac.hasKey(st.def.key)) continue;
          if (Math.hypot(st.pos[0] - s.pos[0], st.pos[1] - s.pos[2]) <= STREET_SIDE_RADIUS) list.push([st.def.category, st.def.id]);
        }
        if (list.length) award(list);
      }
    }
    if (slow < 0.5) return;
    slow = 0;
    facts.setQuality(ctx.quality);
    if (liveZone && worldKey(liveZone) !== groundKey) reground(); // terrain / surfaces arrived after the markers
    if (liveZone && exteriorActive() && (standClock += 0.5) >= 3) { standClock = 0; startOpenGround(liveZone); } // solids / surfaces arrived
    if (pop.visible && lobby && Math.hypot(s.pos[0] - lobby.x, s.pos[2] - lobby.z) > 6) pop.hide();
  });
  syncZone();
  syncLobby();

  // ------------------------------------------------------------------ HUD button + keys
  const button = facts.panel.createHudButton();
  button.id = 'almanac-toggle';
  // "Almanac (B) 12%": the key hint is dropped on phone-width screens (ui/hudButtons.ts .hud-wide)
  const label = button.firstChild;
  if (label && label.nodeType === 3) {
    const hint = document.createElement('span');
    hint.className = 'hud-wide';
    hint.textContent = ' (B)';
    label.textContent = 'Almanac';
    label.after(hint);
  }
  const mount = (): void => { if (!addHudButton(button, { narrow: 'row', root: game.ui.root })) game.ui.root.append(button); };
  mount();
  // Esc closes the fact card on screen first; only the next Esc opens the menu
  ctx.gameplay.menu.escapeGuards.push(() => { if (!facts.card.visible || facts.card.waiting) return false; facts.card.dismiss(); return true; });
  const openAlmanac = (tab?: AlmanacTab): void => { if (game.state.started) facts.panel.setOpen(true, tab); };
  button.addEventListener('click', (e) => { if (!game.state.started) { e.stopImmediatePropagation(); } }, true);
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Escape') { if (facts.panel.isOpen) { e.preventDefault(); facts.panel.setOpen(false); } else if (pop.visible) pop.hide(); return; }
    if (e.code !== 'KeyB' || e.repeat || isTyping(e.target) || !game.state.started) return;
    if (facts.panel.isOpen) { e.preventDefault(); facts.panel.setOpen(false); }
    else if (game.input.enabled) { e.preventDefault(); facts.panel.setOpen(true); } // not over the menu / map / chat
  });

  // ------------------------------------------------------------------ service + test API
  const totals = (): Record<string, { have: number; total: number }> => {
    const out: Record<string, { have: number; total: number }> = {};
    const prog = facts.almanac.progress(facts.catalog);
    for (const c of STAMP_CATEGORIES) out[c] = { have: 0, total: facts.catalog.total(c) };
    for (const c of prog.categories) out[c.category] = { have: c.have, total: c.total };
    out.all = { have: prog.have, total: prog.total };
    return out;
  };
  const service: FactsService = {
    stamp: (category, id) => award([[category, id]]) > 0,
    plaquesFor: (id) => facts.plaquesFor(id),
    readPlaque: (placeId) => facts.readPlaque(placeId),
    discover: (factId) => facts.discover(factId),
    almanac: facts.almanac,
    onChange: (cb) => facts.almanac.onChange(cb),
    reground,
    addStampFilter: (fn) => { filters.push(fn); rebuild(); return () => { const i = filters.indexOf(fn); if (i >= 0) { filters.splice(i, 1); rebuild(); } }; },
    showInfo,
    factAction,
    openAlmanac,
    totals,
    feature: facts,
  };
  ctx.services.set('facts', service);

  const placeView = (p: FactPlace): Record<string, unknown> => ({
    id: p.id, name: p.name, zone: p.zone, pos: p.pos, buildingId: p.buildingId ?? null, dormId: p.dormId ?? null, classroomId: p.classroomId ?? null,
    facts: facts.index.factsAt(p.id).map((f) => f.id), found: facts.almanac.placeProgress(facts.index, p.id).have,
    marker: facts.markers?.field.marker(p.id) ? (() => { const m = facts.markers!.field.marker(p.id)!; return { x: m.x, y: m.y, z: m.z }; })() : null,
  });
  /** window.__game.facts — see the report / README of the facts stage for semantics. */
  ctx.testApi.facts = {
    /** Every fact: { id, placeId, zone, title, category, legend, found }. */
    list: () => facts.index.facts.map((f: Fact) => ({ id: f.id, placeId: f.placeId, zone: facts.index.placeOf(f)?.zone ?? null, title: f.title, category: f.category, legend: f.legend === true || f.category === 'legend', found: facts.almanac.hasFact(f.id) })),
    /** Fact places of a zone (default: current), with marker positions when that zone is live. */
    places: (zone: ZoneId = game.state.zone) => facts.index.placesIn(zone).map(placeView),
    /** Discover one fact by id (card + Almanac); false when unknown / already found. */
    discover: (id: string) => facts.discover(id),
    /** Like pressing E at the plaque of a place: shows (and discovers) its next fact. Returns the fact id or null. */
    discoverAt: (placeId: string) => facts.readPlaque(placeId)?.fact.id ?? null,
    /** Teleport next to a place's marker (zone must be current); proximity then discovers one fact. */
    gotoPlace: (placeId: string) => { const m = facts.markers?.field.marker(placeId); if (!m) return false; game.teleport(m.x + 1.2, m.z + 1.2); return true; },
    state: () => ({
      zone: liveZone, markers: facts.markers?.field.markers.length ?? 0, visibleMarkers: facts.markers?.visibleCount ?? 0,
      facts: { found: facts.almanac.factCount, total: facts.index.facts.length },
      stamps: totals().all, almanacOpen: facts.panel.isOpen, cardVisible: facts.card.visible, cardWaiting: facts.card.waiting, plaque: pop.current,
      lobbyPlaque: lobby ? { buildingId: lobby.buildingId, x: lobby.x, z: lobby.z, shown: lobby.shown } : null,
      relocatedPlaces: moved, openGround: standJob ? { zone: standJob.zone, running: `${standJob.i}/${standJob.places.length}`, ms: Math.round(standJob.ms), slices: standJob.searched } : standStats, excludedStamps: facts.catalog.excluded.map((d) => d.key), warnings: facts.index.warnings,
      unresolvedLandmarks: facts.unresolvedLandmarks, quality: ctx.quality,
    }),
    openAlmanac: (tab?: AlmanacTab) => { openAlmanac(tab); return facts.panel.isOpen; },
    closeAlmanac: () => facts.panel.setOpen(false),
    /** { fact: { have, total }, landmark: …, all: … } computed from the real data. */
    stampTotals: totals,
    /** Record a stamp exactly like the game events do. */
    stamp: (category: StampCategory, id: string) => service.stamp(category, id),
    /** Every collectible stamp of a category: { key, id, name, zone, pos, have, via } (via: how the game awards it). */
    stamps: (category: StampCategory) => facts.catalog.list(category).map((d) => ({
      key: d.key, id: d.id, name: d.name, zone: d.zone ?? null, pos: d.pos ?? null, have: facts.almanac.hasKey(d.key),
      via: category === 'fact' ? 'plaque' : category === 'building' || category === 'dorm' ? 'enter-building' : category === 'classroom' ? 'enter-room'
        : category === 'tunnel' ? 'tunnel' : [...indoor.entries()].some(([, l]) => l.includes(d)) ? 'proximity-or-enter-building' : street.some((st) => st.def === d) ? 'proximity-or-street' : 'proximity',
      /** 'proximity-or-street': the award point at the door of the exterior-only building the place is in. */
      streetPos: street.find((st) => st.def === d)?.pos ?? null,
      buildings: category === 'dorm' ? (dormsFile?.dorms.find((x) => x.id === d.id)?.osmBuildingIds ?? []) : [...indoor.entries()].filter(([, l]) => l.includes(d)).map(([id]) => id),
    })),
    landmarks: () => landmarks.map((l) => ({ ...l, have: facts.almanac.hasStamp('landmark', l.id) })),
    /** Show a building / dorm info plaque pop-up (what the lobby plaque does). */
    showInfo,
    reground,
    /** Finish the open-ground check of the plaques now instead of a few ms per frame; returns its stats. */
    settle: () => { if (liveZone) startOpenGround(liveZone); while (standJob) if (stepOpenGround(Infinity)) rebuild(); return standStats; },
    /** Test-only: wipe the stored Almanac. */
    reset: () => facts.almanac.reset(),
  };
}
