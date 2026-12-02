// FactsFeature: one object that owns the Almanac, the fact card, the Almanac panel and (per zone) the world
// markers + proximity stamps, so integration into Game is a handful of lines (see index.ts).

import type { Object3D } from 'three';
import type {
  ClassroomFile, DormFile, Fact, FactFile, PoiFile, TunnelFile, Zone, ZoneId,
} from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { Almanac, GentleHint, safeLocalStorage, type NearestHint, type StorageLike } from './almanac.ts';
import { StampCatalog, type CatalogSources } from './catalog.ts';
import { FactIndex } from './factIndex.ts';
import { FactMarkers } from './factMarkers.ts';
import { buildLandmarks } from './landmarks.ts';
import type { FactFieldOptions, FactInteractable, PlaqueInfo, ShowResult } from './markerModel.ts';
import { ProximityStamper } from './stamper.ts';
import type { LandmarkDef, StampCategory, StampDef } from './types.ts';
import { AlmanacPanel } from './ui/almanacPanel.ts';
import { FactCardView } from './ui/factCard.ts';
import { loadJson } from '../data/json.ts';

export interface FactsData {
  facts?: FactFile | null;
  /** The loaded Zone files (id, bounds and buildings are read). */
  zones?: ReadonlyArray<Pick<Zone, 'id' | 'buildings'> & Partial<Pick<Zone, 'bounds'>>> | null;
  classrooms?: ClassroomFile | null;
  dorms?: DormFile | null;
  pois?: PoiFile | null;
  tunnels?: TunnelFile | null;
  /** Landmarks tab content. Omit to derive it from the data with buildLandmarks(). */
  landmarks?: readonly LandmarkDef[] | null;
  /** Which buildings count for the 'building' stamps (default: named and not a building part). */
  isEnterable?: CatalogSources['isEnterable'];
  /** Which classroom hosts can be entered (the 'classroom' stamps; default: every host). */
  roomHostEnterable?: CatalogSources['roomHostEnterable'];
  /** Reachability filter for every stamp (StampCatalog `include`): return false for what the game cannot award. */
  include?: CatalogSources['include'];
}

export interface FactsFeatureOptions {
  /** Overlay container for the card and the panel (game.ui.root). */
  uiRoot: HTMLElement;
  /** Defaults to window.localStorage when usable; pass null to keep the Almanac in memory only. */
  storage?: StorageLike | null;
  quality?: QualityPreset;
  /** Bind B / Escape on window (default true). */
  bindKeys?: boolean;
  /** Panel opened / closed — wire to game.blockInput('almanac', open). */
  onOpenChange?: (open: boolean) => void;
  /** Facts newly discovered (the card is already queued). */
  onDiscover?: (facts: readonly Fact[]) => void;
  /** Proximity stamps newly awarded (landmarks, dining, libraries, sports venues, sculptures). */
  onStamp?: (stamps: readonly StampDef[]) => void;
  /** Optional gentle hint (rate-limited, see GentleHint). Not called unless provided. */
  onHint?: (text: string, hint: NearestHint) => void;
  /**
   * setData() replaced the fact set while a zone was active (facts.json arrived late), so the markers were
   * rebuilt: the new `markers.object` is already attached to the old one's parent; re-register the interactables.
   */
  onMarkersChanged?: (markers: FactMarkers) => void;
}

const fetchJson = loadJson; // shared with every other reader of these files (data/json.ts)

/** Fetches the optional data files the Almanac counts from. Missing files simply come back as null. */
export async function loadFactsData(base = 'world/'): Promise<Required<Pick<FactsData, 'facts' | 'classrooms' | 'dorms' | 'pois' | 'tunnels'>>> {
  const [facts, classrooms, dorms, pois, tunnels] = await Promise.all([
    fetchJson<FactFile>(`${base}facts.json`), fetchJson<ClassroomFile>(`${base}classrooms.json`),
    fetchJson<DormFile>(`${base}dorms.json`), fetchJson<PoiFile>(`${base}pois.json`), fetchJson<TunnelFile>(`${base}tunnels.json`),
  ]);
  return { facts, classrooms, dorms, pois, tunnels };
}

export class FactsFeature {
  readonly almanac: Almanac;
  readonly card: FactCardView;
  readonly panel: AlmanacPanel;
  readonly hint = new GentleHint();
  index: FactIndex = new FactIndex(null);
  catalog: StampCatalog = new StampCatalog();
  landmarks: readonly LandmarkDef[] = [];
  /** Landmarks buildLandmarks() could not place (only when the list was derived). */
  unresolvedLandmarks: string[] = [];
  /** World markers of the current zone (null between zones). */
  markers: FactMarkers | null = null;

  private data: FactsData = {};
  private stamper: ProximityStamper | null = null;
  private zone: ZoneId | null = null;
  private quality: QualityPreset;
  private groundAt: ((x: number, z: number) => number) | undefined;
  private fieldOpts: FactFieldOptions = {};
  private slowT = 0;
  private clock = 0;
  private readonly opts: FactsFeatureOptions;

  constructor(opts: FactsFeatureOptions) {
    this.opts = opts;
    this.quality = opts.quality ?? 'laptop';
    this.almanac = new Almanac({ storage: opts.storage === undefined ? safeLocalStorage() : opts.storage });
    this.almanac.load();
    this.card = new FactCardView(opts.uiRoot);
    this.panel = new AlmanacPanel(opts.uiRoot, {
      almanac: this.almanac, index: this.index, catalog: this.catalog, landmarks: this.landmarks,
      onOpenChange: opts.onOpenChange,
    });
    if (opts.bindKeys !== false) this.panel.bindKeys();
  }

  /** Give (or update) the loaded data files. Safe to call again when a file arrives late. */
  setData(data: FactsData): void {
    const factsChanged = data.facts !== undefined && data.facts !== this.data.facts;
    this.data = { ...this.data, ...data };
    const d = this.data;
    this.index = new FactIndex(d.facts ?? null);
    if (d.landmarks) { this.landmarks = d.landmarks; this.unresolvedLandmarks = []; } else {
      const r = buildLandmarks({ zones: d.zones as never, pois: d.pois, facts: d.facts, classrooms: d.classrooms });
      this.landmarks = r.landmarks;
      this.unresolvedLandmarks = r.unresolved;
    }
    this.catalog = new StampCatalog({ ...d, landmarks: this.landmarks });
    this.panel.setData({ index: this.index, catalog: this.catalog, landmarks: this.landmarks });
    if (!this.zone) return;
    // a zone is live: the proximity stamper always follows the new catalog; the markers only when the facts changed
    if (factsChanged && this.markers) {
      const parent = this.markers.object.parent;
      const fresh = this.enterZone(this.zone, this.groundAt, this.fieldOpts);
      parent?.add(fresh.object);
      this.opts.onMarkersChanged?.(fresh);
    } else {
      this.stamper = new ProximityStamper(this.catalog, this.zone, this.almanac);
    }
  }

  /**
   * Creates the markers for a zone (disposing the previous zone's). Add the returned `object` to the zone's
   * scene and register `interactables(owner)` with the InteractionSystem.
   */
  enterZone(zone: ZoneId, groundAt?: (x: number, z: number) => number, fieldOpts: FactFieldOptions = {}): FactMarkers {
    this.leaveZone();
    this.zone = zone;
    this.groundAt = groundAt;
    this.fieldOpts = fieldOpts;
    this.markers = new FactMarkers({
      ...fieldOpts, index: this.index, zone, almanac: this.almanac, quality: this.quality, groundAt,
      onDiscover: (facts) => {
        this.hint.noteDiscovery(this.clock);
        this.card.push(facts.map((fact) => this.cardItem(fact, true)));
        this.opts.onDiscover?.(facts);
      },
      onShow: (r) => this.card.showNow({ fact: r.fact, place: r.place, isNew: r.isNew, position: r.position, count: r.count }),
    });
    this.stamper = new ProximityStamper(this.catalog, zone, this.almanac);
    return this.markers;
  }

  /**
   * The ground under the markers changed (real terrain arrived, a landmark surface was added): rebuild the
   * current zone's markers in place on the new heights. Returns the fresh markers (already attached to the
   * old parent; re-register the interactables) or null when no zone is live.
   */
  reground(groundAt: ((x: number, z: number) => number) | undefined = this.groundAt): FactMarkers | null {
    if (!this.zone || !this.markers) return null;
    const parent = this.markers.object.parent;
    const fresh = this.enterZone(this.zone, groundAt, this.fieldOpts);
    parent?.add(fresh.object);
    this.opts.onMarkersChanged?.(fresh);
    return fresh;
  }

  leaveZone(): void {
    this.markers?.dispose();
    this.markers = null;
    this.stamper = null;
    this.zone = null;
  }

  private cardItem(fact: Fact, isNew: boolean): { fact: Fact; place: ReturnType<FactIndex['place']>; isNew: boolean; position: number; count: number } {
    const list = this.index.factsAt(fact.placeId);
    return { fact, place: this.index.place(fact.placeId), isNew, position: list.indexOf(fact) + 1, count: list.length };
  }

  get object(): Object3D | null { return this.markers?.object ?? null; }

  setQuality(q: QualityPreset): void { this.quality = q; this.markers?.setQuality(q); }

  /**
   * Per frame. `outdoors = false` (player inside a building / tunnel / on the bus) pauses proximity
   * discovery and proximity stamps but keeps the card timer and glow animation running.
   */
  update(dt: number, x: number, z: number, outdoors = true): void {
    if (!(dt > 0) || !Number.isFinite(dt)) dt = 0;
    if (!Number.isFinite(x) || !Number.isFinite(z)) outdoors = false; // no position yet: animate, collect nothing
    this.clock += dt * 1000;
    this.markers?.update(dt, x, z, outdoors);
    this.card.update(dt);
    this.slowT += dt;
    if (this.slowT < 0.25) return;
    this.slowT = 0;
    if (!outdoors || !this.zone) return;
    if (this.stamper) {
      const got = this.stamper.update(x, z);
      if (got.length) this.opts.onStamp?.(got);
    }
    if (this.opts.onHint) {
      const h = this.hint.poll(this.almanac, this.index, this.zone, x, z, this.clock);
      if (h) this.opts.onHint(GentleHint.text(h), h);
    }
  }

  /**
   * Feed 'interact' events here: returns true (and shows the fact) when the target is one of our plaques.
   *   game.bus.on('interact', (ev) => { if (facts.handleInteract(ev.target)) ev.handled = true; });
   */
  handleInteract(target: { kind: string; id: string }): ShowResult | null {
    if (target.kind !== 'fact') return null;
    return this.readPlaque(target.id.startsWith('fact:') ? target.id.slice(5) : target.id);
  }

  /** Show the next fact of a place — with or without a world marker (interior plaques), in any zone state. */
  readPlaque(placeId: string): ShowResult | null {
    const facts = this.index.factsAt(placeId);
    const place = this.index.place(placeId);
    if (!place || !facts.length) return null;
    if (this.markers?.field.marker(placeId)) return this.markers.interact(placeId);
    let k = facts.findIndex((f) => !this.almanac.hasFact(f.id));
    let isNew = false;
    if (k >= 0) isNew = this.almanac.discoverFact(facts[k].id);
    else { k = ((this.cycle.get(placeId) ?? -1) + 1) % facts.length; }
    this.cycle.set(placeId, k);
    const r: ShowResult = { place, fact: facts[k], isNew, position: k + 1, count: facts.length };
    if (isNew) { this.hint.noteDiscovery(this.clock); this.opts.onDiscover?.([r.fact]); }
    this.card.showNow({ fact: r.fact, place, isNew, position: r.position, count: r.count });
    return r;
  }
  private readonly cycle = new Map<string, number>();

  /** Record an explicit stamp: 'building' / 'classroom' / 'dorm' entered, 'tunnel' stamp reached ... */
  stamp(category: StampCategory, id: string): boolean { return this.almanac.stamp(category, id); }

  interactables(owner: string): FactInteractable[] { return this.markers?.interactables(owner) ?? []; }

  /**
   * Discover one fact by id from anywhere (quests, interior plaques, tests). Shows the card when new.
   * Returns false when the fact is unknown or was already discovered.
   */
  discover(factId: string, showCard = true): boolean {
    const fact = this.index.fact(factId);
    if (!fact || !this.almanac.discoverFact(fact.id)) return false;
    this.hint.noteDiscovery(this.clock);
    if (showCard) this.card.push([this.cardItem(fact, true)]);
    this.opts.onDiscover?.([fact]);
    return true;
  }

  /** Places + facts for a building / dorm / classroom id (works without an active zone). */
  plaquesFor(refId: string): PlaqueInfo[] {
    return this.index.placesFor(refId).map((place) => ({
      place, facts: this.index.factsAt(place.id), discovered: this.almanac.placeProgress(this.index, place.id).have,
    }));
  }

  dispose(): void {
    this.leaveZone();
    this.card.dispose();
    this.panel.dispose();
  }
}
