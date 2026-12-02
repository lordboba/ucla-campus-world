// Feature wiring: the Hill's dining venues (world/dining.json, client/src/dining — loaded on first use).
//   - Venues with their own building (De Neve Commons, Covel Commons) are an InteriorProvider placed FIRST in
//     interiors.providers, so the building's door opens the restaurant.
//   - Venues inside a residence hall (FEAST, Bruin Plate / Bruin Café at Sproul, The Study, The Drey, Rendezvous,
//     Café 1919) are entered through the venue doors of the dorm's ground-floor foyer (dorms/venues.ts hook);
//     leaving puts the player back in that dorm's lobby.
//   - The dining code is a separate chunk: prefetched when the browser is idle, otherwise imported on the first
//     entry (the scene fills in a moment later; the player is re-placed at the venue's entrance).
//   - Seats: scene id "room:dining:<id>" + scene.layout.seats -> the social feature's sit prompt works unchanged.
//   - services 'dining' (NPC hooks for feature/campus-life: current()?.npcHooks()), window.__game.dining test hooks.

import * as THREE from 'three';
import type { DiningFile, DiningVenue } from '../../../../shared/dining.ts';
import type { Building } from '../../../../shared/types.ts';
import type { GameScene, SceneBounds } from '../../core/sceneManager.ts';
import type { InteractEvent, Guide, Waypoint } from '../../core/events.ts';
import type { Collider } from '../../world/collision.ts';
import { CollisionGrid } from '../../world/collision.ts';
import type { AltInterior, InteriorProvider } from '../../interior/index.ts';
import type { DirectoryEntry } from '../../data/campus.ts';
import { setDormVenueHook } from '../../dorms/index.ts';
import type { AppContext } from '../context.ts';
import { infoCard } from './interiorsPlus.ts';
import { signMesh, signTexture } from '../../interior/signs.ts';

type DiningModule = typeof import('../../dining/index.ts');
type RealScene = InstanceType<DiningModule['DiningScene']>;

export interface DiningService {
  venues(): DiningVenue[];
  /** The venue scene the player is in (null outside / not loaded yet). */
  current(): RealScene | null;
  /** Enter a venue by id (from anywhere). */
  enter(venueId: string): boolean;
  /** Load the dining chunk now. */
  load(): Promise<DiningModule>;
}
export const diningService = (ctx: AppContext): DiningService | undefined => ctx.services.get('dining') as DiningService | undefined;

const PERIOD_SHORT: Record<string, string> = { breakfast: 'Breakfast', brunch: 'Brunch', lunch: 'Lunch', dinner: 'Dinner', 'late-night': 'Late night', 'all-day': 'Open' };
let mod: DiningModule | null = null;
let loading: Promise<DiningModule> | null = null;
const loadDining = (): Promise<DiningModule> => (loading ??= import('../../dining/index.ts').then((m) => (mod = m)));

class SwapCollider implements Collider {
  inner: Collider = new CollisionGrid(4);
  resolveCircle(pos: { x: number; z: number }, r: number, y: number): boolean { return this.inner.resolveCircle(pos, r, y); }
  segmentCast(ax: number, az: number, bx: number, bz: number, ay: number, by: number): number { return this.inner.segmentCast(ax, az, bx, bz, ay, by); }
}

/** GameScene shell around the lazily built DiningScene (same id, so seats / audio see a "room:" scene). */
class LazyDiningScene implements GameScene {
  readonly id: string;
  readonly scene = new THREE.Scene();
  readonly collider = new SwapCollider();
  bounds: SceneBounds;
  real: RealScene | null = null;
  private active = false;
  private disposed = false;
  constructor(readonly venue: DiningVenue, private make: (m: DiningModule) => RealScene, private onReady: (s: RealScene) => void) {
    this.id = `room:dining:${venue.id}`;
    this.bounds = { minX: 0.3, maxX: venue.size.w - 0.3, minZ: 0.3, maxZ: venue.size.d - 0.3 };
    this.scene.background = new THREE.Color(0x9fc0d8);
    if (mod) this.attach(mod); else void loadDining().then((m) => this.attach(m));
  }
  /** social reads scene.layout.seats */
  get layout(): RealScene['layout'] | undefined { return this.real?.layout; }
  private attach(m: DiningModule): void {
    if (this.disposed || this.real) return;
    const r = this.make(m);
    this.real = r;
    this.collider.inner = r.collider;
    this.bounds = r.bounds;
    // render the real scene's content through this shell's THREE.Scene
    this.scene.background = r.scene.background;
    for (const c of [...r.scene.children]) this.scene.add(c);
    if (this.active) r.enter(null);
    this.onReady(r);
  }
  enter(prev: string | null): void { this.active = true; this.real?.enter(prev); }
  exit(next: string | null): void { this.active = false; this.real?.exit(next); }
  update(dt: number, camera: THREE.PerspectiveCamera, x: number, z: number): void {
    if (!this.real) return;
    this.real.update(dt, camera);
    if (this.scene.background !== this.real.scene.background) this.scene.background = this.real.scene.background;
    void x; void z;
  }
  groundAt(): number { return 0; }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // hand the meshes back so the real scene disposes what it built
    if (this.real) { for (const c of [...this.scene.children]) this.real.scene.add(c); this.real.dispose(); }
    this.scene.clear();
  }
}

export async function register(ctx: AppContext): Promise<void> {
  const { game, campus, interiors, gameplay } = ctx;
  const res = await fetch('./world/dining.json');
  if (!res.ok) { console.warn(`[dining] world/dining.json -> HTTP ${res.status}; dining venues disabled`); return; }
  const file = (await res.json()) as DiningFile;
  const byId = new Map(file.venues.map((v) => [v.id, v]));
  const ownBuilding = new Map<string, DiningVenue>();
  const byDorm = new Map<string, DiningVenue[]>();
  for (const v of file.venues) {
    if (v.entry === 'own' && v.buildingId && campus.buildingById.has(v.buildingId)) ownBuilding.set(v.buildingId, v);
    if (v.entry === 'dorm' && v.hostDormId) { const l = byDorm.get(v.hostDormId) ?? []; l.push(v); byDorm.set(v.hostDormId, l); }
  }
  const dormsSvc = (): { byBuilding(id: string): { id: string; osmBuildingIds: string[]; primaryOsmBuildingId?: string } | undefined; list(): { id: string; osmBuildingIds: string[]; primaryOsmBuildingId?: string }[] } | undefined =>
    ctx.services.get('dorms') as never;
  const hostBuilding = (v: DiningVenue): Building | undefined => {
    const d = dormsSvc()?.list().find((x) => x.id === v.hostDormId);
    const ids = [d?.primaryOsmBuildingId, ...(d?.osmBuildingIds ?? []), v.buildingId].filter((x): x is string => !!x);
    for (const id of ids) { const b = campus.buildingById.get(id); if (b?.entrances.length) return b; }
    return undefined;
  };
  const skyDaylight = (): number | undefined => (ctx.services.get('sky') as { state?: { daylight?: number } } | undefined)?.state?.daylight;
  // the instant the sky shows (= server time, or the pinned test instant of setSkyForTest)
  const skyNow = (): number => { const sky = ctx.services.get('sky') as { now?(): number; state?: { timeMs?: number } } | undefined; return sky?.state?.timeMs ?? sky?.now?.() ?? Date.now(); };

  let pending: DiningVenue | null = null;
  let current: DiningAlt | null = null;

  class DiningAlt implements AltInterior {
    readonly scene: LazyDiningScene;
    readonly title: string;
    private placedReal = false;
    constructor(readonly venue: DiningVenue, readonly building: Building) {
      this.title = venue.shortName;
      this.scene = new LazyDiningScene(venue, (m) => {
        const layout = m.generateDiningLayout(venue);
        return new m.DiningScene(venue, layout, {
          quality: ctx.quality,
          interactions: game.interactions,
          emit: (t, p) => game.bus.emit(t, p),
          now: skyNow,
          daylight: () => skyDaylight() ?? m.clockDaylight(skyNow()),
          exitLabel: venue.entry === 'dorm' ? `Back to ${this.hostName()} lobby` : `Exit ${venue.buildingName}`,
          onExit: () => this.leaveVenue(),
          onStatus: () => interiors.refresh(),
          onSideDoor: () => { interiors.enterBuilding(this.building, interiors.currentEntrance, { generic: true }); },
          emote: (id) => { (ctx.services.get('social') as { system?: { playEmote?(id: string): boolean } } | undefined)?.system?.playEmote?.(id); },
        });
      }, (r) => {
        // the chunk arrived after the switch: put the player at the entrance
        if (game.scenes.current === this.scene && !this.placedReal) { this.placedReal = true; const s = r.spawn; game.player.groundY = 0; game.player.teleport(s.x, s.z, this.scene.collider, 0); game.player.face(s.yaw); }
        interiors.refresh();
      });
      this.placedReal = !!this.scene.real;
      current = this;
    }
    spawn(): { x: number; z: number; y: number; yaw: number } {
      const s = this.scene.real?.spawn ?? { x: this.venue.size.w / 2, z: this.venue.size.d - 0.9, yaw: 0 };
      return { x: s.x, z: s.z, y: 0, yaw: s.yaw };
    }
    /** Name of the dorm the player returns to (Bruin Plate hangs off Sproul Hall, not "Carnesale Commons"). */
    hostName(): string { const d = dormsSvc()?.list().find((x) => x.id === this.venue.hostDormId) as { shortName?: string; name?: string } | undefined; return d?.shortName ?? d?.name ?? this.venue.buildingName; }
    floor(): number { return 1; }
    floors(): number[] { return [1]; }
    /** Short (HUD panel / chip): "Lunch" / "Closed"; the full status is on the hours sign and the podium. */
    floorLabel(): string { const s = this.scene.real?.statusNow; return !s ? '' : s.open && s.period ? PERIOD_SHORT[s.period] : 'Closed'; }
    setFloor(): boolean { return false; }
    roomKey(): string { return `#dining:${this.venue.id}`; }
    where(): string { return ''; }
    chipSub(): string { return [this.venue.style === 'ayce' ? 'All-you-care-to-eat' : 'Quick service', this.floorLabel()].filter(Boolean).join(' · '); }
    describe(): Record<string, unknown> {
      const r = this.scene.real;
      return {
        type: 'dining', venueId: this.venue.id, name: this.venue.name, style: this.venue.style, loaded: !!r,
        open: r?.open ?? null, period: r?.statusNow.period ?? null, status: r?.statusNow.label ?? null,
        seats: r?.layout.seats.length ?? 0, stations: r?.layout.stations.map((s) => s.id) ?? [], plate: r ? { tray: r.plate.tray, items: r.plate.items.map((i) => i.dish) } : null,
        drawCalls: r?.current.drawCalls ?? 0, triangles: r?.current.triangles ?? 0,
      };
    }
    guide(_w: Waypoint): Guide | null {
      const s = game.state, l = this.scene.real?.layout;
      return { text: `Leave ${this.venue.shortName}`, x: l?.entry.x ?? s.pos[0], y: 0, z: (l?.entry.z ?? s.pos[2]) - 0.5, arrived: false };
    }
    handleInteract(ev: InteractEvent): void { if (this.scene.real?.handleInteract(ev.target)) ev.handled = true; }
    frame(): void { if (game.scenes.current === this.scene) game.player.groundY = 0; }
    leave(): void { if (current === this) current = null; }
    leaveVenue(): void {
      const host = this.venue.entry === 'dorm' ? this.building : null;
      interiors.exitBuilding();
      if (host) interiors.enterBuilding(host.id, 0, { silent: true });
    }
  }

  const provider: InteriorProvider = {
    claims: (b) => ownBuilding.has(b.id) || (!!pending && hostBuilding(pending)?.id === b.id),
    enter: (b) => {
      const v = pending && hostBuilding(pending)?.id === b.id ? pending : ownBuilding.get(b.id);
      pending = null;
      return v ? new DiningAlt(v, b) : null;
    },
  };
  interiors.providers.unshift(provider);
  // the generic interior of an own-building venue (classrooms, meeting rooms) gets a door back to the restaurant
  for (const [bid, v] of ownBuilding) {
    interiors.addPortal(bid, {
      id: `dining:${v.id}`, floor: 'entry', style: 'door', label: v.shortName, lines: [v.style === 'ayce' ? 'Residential restaurant' : 'Dining'],
      prompt: `${v.name} (restaurant)`, onUse: () => { interiors.enterBuilding(bid, interiors.currentEntrance); },
    });
  }

  const enter = (venueId: string): boolean => {
    const v = byId.get(venueId);
    if (!v || v.entry === 'none') return false;
    void loadDining();
    if (v.entry === 'own') return !!v.buildingId && interiors.enterBuilding(v.buildingId);
    const b = hostBuilding(v);
    if (!b) return false;
    // same building as the dorm we may be standing in: leave first so the providers are asked again
    if (interiors.currentAlt) interiors.exitBuilding();
    pending = v;
    const ok = interiors.enterBuilding(b.id, 0, { silent: false });
    pending = null;
    return ok;
  };

  setDormVenueHook({
    venuesFor: (dormId) => (byDorm.get(dormId) ?? []).map((v) => ({ id: v.id, name: v.name })),
    enter: (_dormId, venueId) => { enter(venueId); },
  });

  // idle prefetch of the chunk (a few seconds after start-up, off the critical path)
  const idle = (globalThis as { requestIdleCallback?(cb: () => void, o?: { timeout: number }): number }).requestIdleCallback;
  setTimeout(() => { if (idle) idle(() => void loadDining(), { timeout: 20000 }); else void loadDining(); }, 15000);

  const service: DiningService = { venues: () => file.venues, current: () => current?.scene.real ?? null, enter, load: loadDining };
  ctx.services.set('dining', service);

  // ---- outside: a small post sign by the door of every venue building ("FEAST at Rieber · Rieber Hall")
  ctx.onZone((world) => {
    if (world.zone.id !== 'ucla') return;
    const ext = game.scenes.get('exterior:ucla');
    if (!ext) return;
    const group = new THREE.Group();
    group.name = 'dining-signs';
    const byB = new Map<string, DiningVenue[]>();
    for (const v of file.venues) {
      const b = v.entry === 'own' ? (v.buildingId ? campus.buildingById.get(v.buildingId) : undefined) : v.entry === 'dorm' ? hostBuilding(v) : undefined;
      if (b) byB.set(b.id, [...(byB.get(b.id) ?? []), v]);
    }
    for (const [bid, list] of byB) {
      const b = campus.buildingById.get(bid)!;
      const [ex, ez] = b.entrances[0];
      const [cx, cz] = b.centroid;
      const len = Math.hypot(ex - cx, ez - cz) || 1, ox = (ex - cx) / len, oz = (ez - cz) / len;
      // 2.2 m out from the door, 1.8 m to the side: beside the path, never on it
      const px = ex + ox * 2.2 - oz * 1.8, pz = ez + oz * 2.2 + ox * 1.8;
      const y = world.groundAt(px, pz, 'floor');
      const tex = signTexture([
        ...list.map((v) => ({ text: v.name, size: 44, weight: 800, color: '#ffffff', wrap: false, align: 'center' as const })),
        { text: list.length > 1 ? 'Dining inside' : v0Line(list[0]), size: 28, weight: 600, color: '#ffe9a6', wrap: false, align: 'center' as const, gap: 6 },
      ], { width: 512, height: 96 + list.length * 60, background: '#12304d', border: '#ffd100', vcenter: true });
      const h = 0.36 + list.length * 0.24;
      const sign = signMesh(tex, 1.5, h, true);
      sign.position.set(px, y + 1.25 + h / 2, pz);
      sign.rotation.y = Math.atan2(ox, oz);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.25, 0.08), new THREE.MeshLambertMaterial({ color: 0x2b2f36 }));
      post.position.set(px, y + 0.625, pz);
      group.add(sign, post);
    }
    ext.scene.add(group);
  });
  function v0Line(v: DiningVenue): string { return v.style === 'ayce' ? 'Residential restaurant · meal swipe' : 'Quick service · take-out'; }

  // ---- directory: every venue, with where it is
  const entries: DirectoryEntry[] = file.venues.map((v) => {
    const b = v.entry === 'own' ? (v.buildingId ? campus.buildingById.get(v.buildingId) : undefined) : v.entry === 'dorm' ? hostBuilding(v) : undefined;
    const sub = [v.style === 'ayce' ? 'Residential restaurant' : 'Quick service', v.entry === 'none' ? 'location not published, info only' : `in ${v.buildingName}`].join(' · ');
    return {
      kind: 'building', badge: 'Dining', id: `dining:${v.id}`, title: v.name, sub,
      hay: `${v.name} ${v.shortName} ${v.buildingName} ${v.concept} dining hall restaurant food eat meal swipe ${v.stations.map((s) => s.name).join(' ')}`,
      buildingId: b?.id ?? '',
      action: v.entry === 'none' || !b ? () => infoCard(ctx).show({ title: v.name, subtitle: 'Quick service', rows: [['Concept', v.concept]], body: [], note: 'UCLA Dining does not publish this location. It is listed for completeness and has no interior.', sourceUrl: v.claims.find((c) => /^https?:/.test(c.source))?.source }) : () => { enter(v.id); },
    } as DirectoryEntry;
  });
  campus.addDirectoryEntries(entries);
  gameplay.directory?.refresh();

  // ---- test hooks (window.__game.dining)
  ctx.testApi.dining = {
    venues: () => file.venues.map((v) => ({ id: v.id, name: v.name, style: v.style, entry: v.entry, buildingId: v.buildingId, hostDormId: v.hostDormId, stations: v.stations.length })),
    load: async () => { await loadDining(); return true; },
    enter,
    state: () => current?.describe() ?? null,
    /** Re-evaluate open/closed after the sky clock was pinned (setSkyForTest). */
    refresh: () => { current?.scene.real?.refreshStatus(); return current?.describe() ?? null; },
    npcHooks: () => current?.scene.real?.npcHooks() ?? null,
    /** Use one of the venue's interactables by type ('podium' | 'trays' | 'station' | 'dish-return' | 'exit'). */
    use: (type: string, stationId?: string) => {
      const r = current?.scene.real;
      if (!r) return false;
      const it = r.interactables().find((i) => i.data.type === type && (!stationId || i.data.stationId === stationId));
      return !!it && r.handleInteract(it);
    },
    /** Teleport inside the venue (x, z venue-local). */
    goto: (x: number, z: number, yaw = 0) => { const sc = current?.scene; if (!sc) return false; game.player.teleport(x, z, sc.collider, 0); game.player.face(yaw); return true; },
    layout: () => { const l = current?.scene.real?.layout; return l ? { width: l.width, depth: l.depth, stations: l.stations, podium: l.podium, trays: l.trays, dishReturn: l.dishReturn, entry: l.entry, patio: l.patio, seats: l.seats.length } : null; },
  };
}
