// TunnelScene: the explorable underground level as a GameScene (client/src/core/sceneManager.ts).
// It needs nothing from Game: interactables go through a tiny host interface, everything that leaves the
// tunnels (going back up, a collected stamp, toasts) goes through callbacks supplied by the integrator.

import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { Building, TunnelFile, TunnelNode, TunnelStamp, XZ } from '../../../shared/types.ts';
import type { GameScene, SceneBounds } from '../core/sceneManager.ts';
import { buildTunnelCollision, type TunnelCollider } from './collision.ts';
import { buildTunnelDecor, type TunnelDecor } from './decor.ts';
import { buildTunnelLayout, type TunnelLayout } from './layout.ts';
import { drawTunnelMap, ExploreTracker } from './mapview.ts';
import { makeBuildingLocator, TunnelNav } from './nav.ts';
import { FOG_COLOR, LightPool, SteamPuffs, TunnelRenderer, type ClusterView } from './render.ts';
import { exitName, tunnelDisclaimer, TunnelSignage } from './signage.ts';
import { buildClusters, ClusterStreamer, type Cluster } from './stream.ts';

/** The part of InteractionSystem (client/src/player/interaction.ts) the scene uses. */
export interface TunnelInteractionHost {
  add(item: { id: string; kind: string; x: number; z: number; radius: number; prompt: string; owner: string; data?: unknown }): void;
  removeByOwner(owner: string): void;
}

export interface TunnelExitEvent {
  node: TunnelNode;
  accessKind: NonNullable<TunnelNode['accessKind']>;
  /** Where the player should appear at grade (zone coordinates). */
  surfacePos: XZ;
  /** Set for basement doors: the building the door leads into. */
  buildingId?: string;
  /** e.g. "BOELTER HALL". */
  name: string;
}

export interface TunnelStampEvent { stamp: TunnelStamp; firstTime: boolean; collected: number; total: number; }
export interface TunnelLocationEvent { segmentId?: string; segmentName?: string; nodeId: string; nodeLabel?: string; real: boolean; building: { id: string; name?: string } | null; }

export interface TunnelHooks {
  /** The player used an exit. Switch back to the exterior scene / into the building here. */
  onExit?(ev: TunnelExitEvent): void;
  /** A stamp pedestal was used (firstTime = false when it was already collected). */
  onStamp?(ev: TunnelStampEvent): void;
  /** A chamber map board was used. Return true when you show the map yourself (scene.mapCanvas is kept up to date). */
  onMap?(canvas: HTMLCanvasElement): boolean | void;
  /** The built-in map overlay opened / closed: block game input while it is up (else Esc also opens the menu). */
  onMapToggle?(open: boolean): void;
  /** The player moved into another segment / node (HUD area name, "which building is above me"). */
  onLocation?(ev: TunnelLocationEvent): void;
  toast?(text: string): void;
}

export interface TunnelSceneOptions {
  file: TunnelFile;
  quality?: QualityPreset;
  interactions?: TunnelInteractionHost;
  hooks?: TunnelHooks;
  /** Zone buildings (world/ucla.json) for exact "which building is above me"; optional. */
  buildings?: readonly Building[];
  /** Stamp ids the player already has. */
  collectedStamps?: Iterable<string>;
  /** Element the built-in map overlay is appended to (omit to rely on hooks.onMap only). */
  uiRoot?: HTMLElement;
}

export const TUNNEL_KIND_EXIT = 'tunnel-exit';
export const TUNNEL_KIND_STAMP = 'tunnel-stamp';
export const TUNNEL_KIND_MAP = 'tunnel-map';

export interface TunnelStats { clusters: number; loaded: number; vertices: number; triangles: number; builds: number; disposals: number; lamps: number; pending: number; }

const MAP_SIZE = 512;

export class TunnelScene implements GameScene {
  readonly id: string;
  readonly scene = new THREE.Scene();
  readonly collider: TunnelCollider;
  readonly bounds: SceneBounds;
  readonly layout: TunnelLayout;
  readonly decor: TunnelDecor;
  readonly nav: TunnelNav;
  readonly signage: TunnelSignage;
  readonly explored: ExploreTracker;
  readonly clusters: Cluster[];
  /** Full disclaimer text (README / credits); the in-world entrance signs carry a shortened version. */
  readonly disclaimer: string;
  readonly collected = new Set<string>();
  /** Schematic of the explored network (also shown on the chamber map boards). */
  readonly mapCanvas: HTMLCanvasElement;
  hooks: TunnelHooks;
  quality: QualityPreset;

  private interactions?: TunnelInteractionHost;
  private renderer!: TunnelRenderer;
  private streamer!: ClusterStreamer<ClusterView>;
  private pool!: LightPool;
  private steam: SteamPuffs | null = null;
  private ambient: THREE.AmbientLight;
  private mapTexture: THREE.CanvasTexture;
  private mapVersion = -1;
  private markers: { mesh: THREE.Mesh; stamp: TunnelStamp; baseY: number }[] = [];
  private markerGeo = new THREE.OctahedronGeometry(0.13);
  private markerMat = new THREE.MeshBasicMaterial({ color: 0xffc233, toneMapped: false, fog: false });
  private markerDoneMat = new THREE.MeshBasicMaterial({ color: 0x2f7d6b, toneMapped: false });
  private playerY = 0;
  private px = 0; private pz = 0;
  private time = 0; private tick = 0; private pending = 0; private streamTick = 0;
  private lastLocKey = '';
  private active = false;
  private overlay: HTMLElement | null = null;
  private uiRoot?: HTMLElement;
  private onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') this.closeMap(); };

  constructor(opts: TunnelSceneOptions) {
    this.id = `tunnels:${opts.file.zone}`;
    this.quality = opts.quality ?? 'laptop';
    this.hooks = opts.hooks ?? {};
    this.interactions = opts.interactions;
    this.uiRoot = opts.uiRoot;
    this.layout = buildTunnelLayout(opts.file);
    this.collider = buildTunnelCollision(this.layout);
    this.decor = buildTunnelDecor(this.layout);
    this.collider.addObstacles(this.decor.obstacles);
    this.nav = new TunnelNav(this.layout, opts.buildings ? makeBuildingLocator(opts.buildings) : undefined);
    this.signage = new TunnelSignage(this.layout, this.nav);
    this.explored = new ExploreTracker(this.layout);
    this.clusters = buildClusters(this.layout);
    this.disclaimer = tunnelDisclaimer(opts.file);
    for (const id of opts.collectedStamps ?? []) this.collected.add(id);

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of this.layout.pieces) { minX = Math.min(minX, p.minX); maxX = Math.max(maxX, p.maxX); minZ = Math.min(minZ, p.minZ); maxZ = Math.max(maxZ, p.maxZ); }
    this.bounds = { minX: minX - 1, maxX: maxX + 1, minZ: minZ - 1, maxZ: maxZ + 1 };

    this.scene.name = this.id;
    this.scene.background = new THREE.Color(FOG_COLOR);
    this.ambient = new THREE.AmbientLight(0x90a4b4, 0.14);
    this.scene.add(this.ambient);

    this.mapCanvas = document.createElement('canvas');
    this.mapCanvas.width = this.mapCanvas.height = MAP_SIZE;
    this.mapTexture = new THREE.CanvasTexture(this.mapCanvas);
    this.mapTexture.colorSpace = THREE.SRGBColorSpace;
    this.redrawMap();

    for (const s of this.decor.stamps) {
      const mesh = new THREE.Mesh(this.markerGeo, this.collected.has(s.stamp.id) ? this.markerDoneMat : this.markerMat);
      mesh.position.set(s.x, s.y + 1.3, s.z);
      mesh.scale.set(1, 1.5, 1);
      this.scene.add(mesh);
      this.markers.push({ mesh, stamp: s.stamp, baseY: s.y + 1.3 });
    }
    this.buildRenderer();
  }

  private buildRenderer(): void {
    this.renderer = new TunnelRenderer(this.layout, this.decor, this.signage, this.quality, this.mapTexture);
    const q = this.renderer.quality;
    this.scene.fog = new THREE.FogExp2(FOG_COLOR, q.fogDensity);
    this.streamer = new ClusterStreamer<ClusterView>(this.clusters, {
      loadRadius: q.loadRadius, unloadRadius: q.unloadRadius, maxBuildsPerUpdate: 1,
      build: (c) => { const v = this.renderer.buildCluster(c); this.scene.add(v.group); return v; },
      dispose: (v) => v.dispose(),
    });
    this.pool = new LightPool(this.scene, q.lights);
    this.steam = q.steam > 0 ? new SteamPuffs(this.scene, q.steam, this.renderer.puff) : null;
  }

  /** Switch quality preset (rebuilds the loaded clusters). */
  setQuality(q: QualityPreset): void {
    if (q === this.quality) return;
    this.quality = q;
    this.streamer.disposeAll(); this.pool.dispose(); this.steam?.dispose(); this.renderer.dispose();
    this.buildRenderer();
    if (this.active) this.streamer.flush(this.px, this.pz);
  }

  // ------------------------------------------------------------------ GameScene
  enter(_previousId: string | null): void {
    this.active = true;
    this.registerInteractables();
    this.streamer.flush(this.px, this.pz);
  }

  exit(_nextId: string | null): void {
    this.active = false;
    this.interactions?.removeByOwner(this.id);
    this.closeMap();
    // drop GPU memory while the player is on the surface; it is rebuilt lazily on the next visit
    this.streamer.disposeAll();
  }

  update(dt: number, _camera: THREE.PerspectiveCamera, playerX: number, playerZ: number): void {
    if (!Number.isFinite(playerX) || !Number.isFinite(playerZ)) return;
    if (!(dt > 0)) dt = 0; else if (dt > 0.25) dt = 0.25; // NaN / negative / tab-switch spikes
    this.px = playerX; this.pz = playerZ;
    const floor = this.layout.floorAt(playerX, playerZ, this.playerY);
    if (Number.isFinite(floor)) this.playerY = floor;
    this.time += dt;
    // streaming: check a few times a second, or every frame while builds are queued (one cluster per frame)
    this.streamTick -= dt;
    if (this.pending > 0 || this.streamTick <= 0) { this.streamTick = 0.2; this.pending = this.streamer.update(playerX, playerZ); }
    this.pool.update(dt, playerX, this.playerY, playerZ, this.streamer.loaded.values());
    this.steam?.update(dt, playerX, playerZ, this.streamer.loaded.values());
    // flickering bulbs near the player
    for (const v of this.streamer.loaded.values()) {
      if (!v.bulbs || !v.flickers.length) continue;
      for (let i = 0; i < v.flickers.length; i++) {
        const f = v.flickers[i], k = this.pool.flicker(f.lamp) * 1.6;
        v.bulbs.setColorAt(f.i, _c.setRGB(f.lamp.color[0] * k, f.lamp.color[1] * k, f.lamp.color[2] * k));
      }
      if (v.bulbs.instanceColor) v.bulbs.instanceColor.needsUpdate = true;
    }
    for (let i = 0; i < this.markers.length; i++) {
      const m = this.markers[i];
      m.mesh.rotation.y = this.time * 1.4 + i;
      m.mesh.position.y = m.baseY + Math.sin(this.time * 2 + i) * 0.05;
    }
    this.tick -= dt;
    if (this.tick <= 0) {
      this.tick = 0.3;
      this.explored.visit(playerX, playerZ, this.playerY);
      this.emitLocation();
      if (this.explored.version !== this.mapVersion) this.redrawMap();
    }
  }

  /** Floor height under (x, z); the last known floor when (x, z) is outside the tunnels. */
  groundAt(x: number, z: number): number {
    const y = this.layout.floorAt(x, z, this.playerY);
    return Number.isFinite(y) ? y : this.playerY;
  }

  dispose(): void {
    this.interactions?.removeByOwner(this.id);
    this.closeMap();
    this.streamer.disposeAll(); this.pool.dispose(); this.steam?.dispose(); this.renderer.dispose();
    for (const m of this.markers) m.mesh.removeFromParent();
    this.markers.length = 0;
    this.markerGeo.dispose(); this.markerMat.dispose(); this.markerDoneMat.dispose();
    this.mapTexture.dispose();
    this.ambient.removeFromParent(); this.ambient.dispose();
  }

  // ------------------------------------------------------------------ entering / leaving
  /**
   * Where to put the player when they come down through an access node: just inside, facing into the network.
   * Also primes the scene's floor tracking, so call it right before player.teleport(x, z, scene.collider, y).
   */
  entryPoint(nodeId: string): { x: number; z: number; y: number; yaw: number } {
    const n = this.layout.node(nodeId);
    let p = this.layout.standPoint(n.index, 1.2);
    if (n.featureWall >= 0) {
      const w = this.layout.walls[n.featureWall], f = w.feature!;
      const len = Math.hypot(w.bx - w.ax, w.bz - w.az) || 1;
      const x = w.ax + ((w.bx - w.ax) / len) * f.u - w.nx * 1.1, z = w.az + ((w.bz - w.az) / len) * f.u - w.nz * 1.1;
      const y = this.layout.floorAt(x, z, n.y);
      if (Number.isFinite(y)) p = { x, z, y, yaw: n.arms.length === 1 ? p.yaw : Math.atan2(w.nx, w.nz) };
    }
    this.playerY = p.y; this.px = p.x; this.pz = p.z;
    return p;
  }

  /** Access nodes with their surface positions (for surface-side "go down" prompts). */
  accessNodes(): TunnelNode[] { return this.layout.nodes.filter((n) => n.node.kind === 'access').map((n) => n.node); }

  private registerInteractables(): void {
    const host = this.interactions;
    if (!host) return;
    host.removeByOwner(this.id);
    for (const n of this.layout.nodes) {
      if (n.node.kind !== 'access') continue;
      let x = n.node.pos[0], z = n.node.pos[1];
      if (n.featureWall >= 0) {
        const w = this.layout.walls[n.featureWall], f = w.feature!;
        const len = Math.hypot(w.bx - w.ax, w.bz - w.az) || 1;
        x = w.ax + ((w.bx - w.ax) / len) * f.u - w.nx * 0.7; z = w.az + ((w.bz - w.az) / len) * f.u - w.nz * 0.7;
      }
      const name = titleCase(exitName(n.node));
      const kind = n.node.accessKind ?? 'hatch';
      const prompt = kind === 'portal' ? `Walk out into daylight (${name})` : kind === 'stair' ? `Take the stairs up to ${name}` : kind === 'hatch' ? `Climb the ladder to ${name}` : `Enter ${name} (basement door)`;
      host.add({ id: `${this.id}:exit:${n.node.id}`, kind: TUNNEL_KIND_EXIT, x, z, radius: 2.2, prompt, owner: this.id, data: { nodeId: n.node.id } });
    }
    for (const s of this.decor.stamps) this.addStampInteractable(s.stamp, s.x, s.z);
    for (const b of this.decor.boards) {
      host.add({ id: `${this.id}:map:${this.layout.nodes[b.node].node.id}`, kind: TUNNEL_KIND_MAP, x: b.x + b.nx * 0.8, z: b.z + b.nz * 0.8, radius: 2.4, prompt: 'Read the tunnel survey map', owner: this.id, data: { nodeId: this.layout.nodes[b.node].node.id } });
    }
  }

  private addStampInteractable(stamp: TunnelStamp, x: number, z: number): void {
    const done = this.collected.has(stamp.id);
    this.interactions?.add({ id: `${this.id}:stamp:${stamp.id}`, kind: TUNNEL_KIND_STAMP, x, z, radius: 1.9, prompt: done ? `Stamped: ${stamp.name}` : `Stamp your sheet: ${stamp.name}`, owner: this.id, data: { stampId: stamp.id } });
  }

  /**
   * Route an 'interact' event here when target.owner === scene.id. Returns true when it was handled
   * (set ev.handled = true in that case).
   */
  handleInteract(target: { id: string; kind: string; data?: unknown }): boolean {
    const data = (target.data ?? {}) as { nodeId?: string; stampId?: string };
    if (target.kind === TUNNEL_KIND_EXIT && data.nodeId) {
      const ni = this.layout.nodeIndex.get(data.nodeId);
      if (ni === undefined) return false; // stale / foreign target: not ours
      const node = this.layout.nodes[ni].node;
      this.hooks.onExit?.({ node, accessKind: node.accessKind ?? 'hatch', surfacePos: node.surfacePos ?? node.pos, buildingId: node.accessKind === 'basement-door' ? node.buildingId : undefined, name: exitName(node) });
      return true;
    }
    if (target.kind === TUNNEL_KIND_STAMP && data.stampId) {
      if (!this.decor.stamps.some((s) => s.stamp.id === data.stampId)) return false;
      this.collectStamp(data.stampId); return true;
    }
    if (target.kind === TUNNEL_KIND_MAP) { this.openMap(); return true; }
    return false;
  }

  /** Mark a stamp collected (idempotent) and notify hooks.onStamp. */
  collectStamp(stampId: string): boolean {
    const spot = this.decor.stamps.find((s) => s.stamp.id === stampId);
    if (!spot) return false;
    const firstTime = !this.collected.has(stampId);
    this.collected.add(stampId);
    const marker = this.markers.find((m) => m.stamp.id === stampId);
    if (marker) marker.mesh.material = this.markerDoneMat;
    if (firstTime) { if (this.active) this.addStampInteractable(spot.stamp, spot.x, spot.z); this.redrawMap(); }
    this.hooks.onStamp?.({ stamp: spot.stamp, firstTime, collected: this.collected.size, total: this.decor.stamps.length });
    this.hooks.toast?.(firstTime ? `Stamp collected: ${spot.stamp.name}. ${spot.stamp.note}` : `Already stamped: ${spot.stamp.name}`);
    return firstTime;
  }

  // ------------------------------------------------------------------ map
  private redrawMap(): void {
    const g = this.mapCanvas.getContext('2d');
    if (!g) return;
    drawTunnelMap(g, this.layout, MAP_SIZE, MAP_SIZE, {
      explored: this.explored, collectedStamps: this.collected, labels: true,
      footer: `EXPLORED ${Math.round(this.explored.fraction * 100)}%   STAMPS ${this.collected.size}/${this.decor.stamps.length}   LAYOUT IS IMAGINED`,
    });
    this.mapVersion = this.explored.version;
    this.mapTexture.needsUpdate = true;
  }

  /** Show the survey map (hooks.onMap first; otherwise the built-in overlay when a uiRoot was given). */
  openMap(): void {
    this.redrawMap();
    if (this.hooks.onMap?.(this.mapCanvas) === true) return;
    if (!this.uiRoot || this.overlay) return;
    const el = document.createElement('div');
    el.className = 'tunnel-map-overlay';
    el.style.cssText = 'position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;background:rgba(3,6,8,.82);z-index:50;cursor:pointer;pointer-events:auto;font:13px monospace;color:#9fb3bd';
    const c = document.createElement('canvas');
    const size = Math.round(Math.min(720, window.innerWidth - 24, window.innerHeight - 80));
    c.width = c.height = Math.max(256, size);
    c.style.cssText = `width:${c.width}px;height:${c.height}px;border:2px solid #ffb347;border-radius:6px`;
    const g = c.getContext('2d');
    if (g) drawTunnelMap(g, this.layout, c.width, c.height, {
      explored: this.explored, collectedStamps: this.collected, labels: true, player: { x: this.px, z: this.pz },
      footer: `EXPLORED ${Math.round(this.explored.fraction * 100)}%   STAMPS ${this.collected.size}/${this.decor.stamps.length}`,
    });
    const note = document.createElement('div');
    note.style.cssText = 'max-width:680px;margin-top:10px;text-align:center;padding:0 12px';
    note.textContent = 'Imagined tunnel layout, not the real UCLA utility tunnels. Blue lines are real underpasses (OpenStreetMap). Click or press Esc to close.';
    el.append(c, note);
    el.addEventListener('click', () => this.closeMap());
    window.addEventListener('keydown', this.onKey);
    this.uiRoot.appendChild(el);
    this.overlay = el;
    this.hooks.onMapToggle?.(true);
  }

  closeMap(): void {
    if (!this.overlay) return;
    this.overlay.remove(); this.overlay = null;
    window.removeEventListener('keydown', this.onKey);
    this.hooks.onMapToggle?.(false);
  }

  get mapOpen(): boolean { return this.overlay !== null; }

  // ------------------------------------------------------------------ misc
  private emitLocation(): void {
    if (!this.hooks.onLocation) return;
    const loc = this.nav.locate(this.px, this.pz, this.playerY);
    if (!loc) return;
    const key = `${loc.segmentId ?? ''}|${loc.inNode ? loc.nodeId : ''}`;
    if (key === this.lastLocKey) return;
    this.lastLocKey = key;
    const seg = loc.segmentId ? this.layout.segs[this.layout.segIndex.get(loc.segmentId)!].seg : undefined;
    const node = this.layout.node(loc.nodeId).node;
    this.hooks.onLocation({
      segmentId: loc.segmentId, segmentName: seg?.name, nodeId: loc.nodeId, nodeLabel: loc.inNode ? node.label : undefined,
      real: seg ? seg.source === 'osm' : false, building: this.nav.buildingAbove(this.px, this.pz),
    });
  }

  stats(): TunnelStats {
    let vertices = 0, triangles = 0, lamps = 0;
    for (const v of this.streamer.loaded.values()) { vertices += v.vertexCount; triangles += v.triangleCount; lamps += v.lamps.length; }
    return { clusters: this.clusters.length, loaded: this.streamer.loaded.size, vertices, triangles, builds: this.streamer.builds, disposals: this.streamer.disposals, lamps, pending: this.pending };
  }

  /** Build everything within the load radius of a point now (after a teleport inside the tunnels). */
  prebuildAround(x: number, z: number): void { this.px = x; this.pz = z; this.streamer.flush(x, z); }
}

const _c = new THREE.Color();

function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s\-/(])([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase());
}

/** Fetch world/tunnels.json relative to the page (same convention as world/loader.ts). */
export async function loadTunnelFile(baseUrl = './'): Promise<TunnelFile> {
  const res = await fetch(`${baseUrl}world/tunnels.json`);
  if (!res.ok) throw new Error(`tunnels: world/tunnels.json -> HTTP ${res.status}`);
  return (await res.json()) as TunnelFile;
}
