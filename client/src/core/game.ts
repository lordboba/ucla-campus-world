// Game: owns the renderer, camera, main loop and all systems, and wires them
// together. Extension points for further work:
//   - game.bus            typed events (core/events.ts), e.g. on('interact', ...)
//   - game.scenes         register interior scenes (core/sceneManager.ts)
//   - game.interactions   add/remove Interactables
//   - game.player         PlayerController (teleport, groundY, canMove)
//   - game.state          shared mutable state (set state.interior / state.room when going indoors)
//   - game.addSystem(fn)  per-frame callback run before rendering
//   - game.ui.root        DOM container for extra overlay widgets
//   - game.perf           PerfSystem: quality settings, post chain, dynamic resolution, frame stats
//                         (change settings through game.applyQuality(); 'quality:changed' on the bus)
//   - game.sky            SkySystem: real LA time + server weather; attached to outdoor scenes
//                         (game.setWeather() feeds it; the instance is REBUILT on preset changes)

import * as THREE from 'three';
import type { PlayerState, Zone, ZoneId } from '../../../shared/types.ts';
import { NetClient } from '../net/client.ts';
import { RemotePlayers } from '../net/remotePlayers.ts';
import { PlayerController } from '../player/controller.ts';
import { Input } from '../player/input.ts';
import { InteractionSystem } from '../player/interaction.ts';
import type { UiHost } from '../ui/host.ts';
import { Ui } from '../ui/index.ts';
import { ExteriorScene, exteriorSceneId, type BusStopData, type EntranceData, type ExteriorOptions } from '../world/exteriorScene.ts';
import { loadClassrooms, loadZone, loadZoneTerrain } from '../world/loader.ts';
import type { Weather } from '../../../shared/protocol-ext.ts';
import { overlayRequested } from '../perf/overlay.ts';
import { PRESET_LABELS, resolveQuality, saveSettings, type QualitySettings, type StorageLike } from '../perf/settings.ts';
import { PerfSystem, readNavigator, readRendererCaps, safeLocalStorage } from '../perf/system.ts';
import { SkySystem } from '../sky/skySystem.ts';
import type { SkyTestOverride } from '../sky/skyState.ts';
import { EventBus, type GameBus, type GameEvents, type Waypoint } from './events.ts';
import { MainLoop } from './loop.ts';
import { SceneManager, type GameScene } from './sceneManager.ts';
import { createState, type LocalState } from './state.ts';

export type FrameSystem = (dt: number, now: number) => void;

export class Game implements UiHost {
  readonly bus: GameBus = new EventBus<GameEvents>();
  readonly state: LocalState = createState();
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  readonly scenes: SceneManager;
  readonly input: Input;
  readonly interactions: InteractionSystem;
  readonly player: PlayerController;
  readonly net: NetClient;
  readonly remotes: RemotePlayers;
  readonly ui: Ui;
  readonly loop: MainLoop;
  /** Quality settings, post-processing chain, dynamic resolution and frame statistics (perf/system.ts). */
  readonly perf: PerfSystem;
  /** Real-time sky; replaced by a new instance when the graphics preset changes — always read game.sky. */
  sky: SkySystem;
  /** Legacy view of the render resolution (game/host.ts GameplayHost.quality). */
  readonly quality = { get ratio(): number { return 1; } };
  /** Resolves when the first zone is built and the render loop is running. */
  readonly ready: Promise<void>;

  private zones = new Map<ZoneId, { zone: Zone; fixture: boolean }>();
  private blocks = new Set<string>();
  private systems: FrameSystem[] = [];
  private classroomCount = 0;
  private fixture = false;
  private storage: StorageLike | null = null;
  private weather: Weather[] = [];
  private skyOverride: SkyTestOverride | null = null;
  /** Builds the exterior scene of a freshly loaded zone (main.ts swaps in the Rose Bowl aware factory). */
  createExterior: (zone: Zone, opts: ExteriorOptions) => ExteriorScene = (zone, opts) => new ExteriorScene(zone, this.bus, this.state, this.interactions, opts);

  constructor(readonly canvas: HTMLCanvasElement) {
    // Graphics preset: ?q=phone|laptop|desktop > saved choice > device heuristic; per-feature URL overrides
    // (?aa=0, ?res=<n>, ?shadows=0 ...) on top. Canvas MSAA is fixed at context creation, so the preset is
    // resolved once without WebGL info and refined afterwards with the real capabilities.
    this.storage = safeLocalStorage();
    const early = resolveQuality({ search: location.search, storage: this.storage, nav: readNavigator() });
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !early.settings.post && early.settings.msaa > 0, powerPreference: 'high-performance' });
    const q = resolveQuality({ search: location.search, storage: this.storage, nav: readNavigator(), caps: readRendererCaps(this.renderer) });
    this.perf = new PerfSystem(this.renderer, {
      settings: q.settings,
      overlay: overlayRequested(location.search),
      overlayKey: null, // F3 already toggles the HUD's fps line; the detailed overlay is ?perf=1 / __game.perfOverlay()
      onPixelRatio: () => this.resize(),
      onSuggestDowngrade: (_cur, lower) => { if (lower) this.bus.emit('ui:toast', { text: `Performance is low — try graphics "${PRESET_LABELS[lower]}" in Menu › Settings`, ms: 6000 }); },
    });
    Object.defineProperty(this.quality, 'ratio', { get: () => this.perf.pixelRatio });
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.3, Game.farPlane(q.settings.drawDistance));
    this.sky = new SkySystem({ preset: q.settings.preset, zone: this.state.zone, drawDistance: q.settings.drawDistance });
    this.scenes = new SceneManager(this.bus);
    this.input = new Input(canvas);
    this.interactions = new InteractionSystem(this.bus);
    this.player = new PlayerController(this.camera, this.input, this.state);
    this.net = new NetClient(this.bus, this.state);
    this.remotes = new RemotePlayers(this.bus, this.state);
    this.ui = new Ui(this, this.input, canvas);
    this.loop = new MainLoop((dt, now) => this.tick(dt, now));

    this.scenes.carry(this.player.avatar.group);
    this.scenes.carry(this.remotes.group);
    this.player.avatar.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
    this.bus.on('scene:changed', () => this.onSceneChanged());
    window.addEventListener('resize', () => this.resize());
    this.resize();

    // Fallback feedback when nobody handled an interaction (interiors / bus travel hook in before this).
    this.bus.on('interact', (ev) => {
      queueMicrotask(() => {
        if (ev.handled) return;
        if (ev.target.kind === 'entrance') {
          const d = ev.target.data as EntranceData;
          this.bus.emit('ui:toast', { text: `${d.building.name ?? 'This building'} — the doors are locked for now.` });
        } else if (ev.target.kind === 'busStop') {
          const d = ev.target.data as BusStopData;
          this.bus.emit('ui:toast', { text: d.stop.routes.length ? `${d.stop.name} — routes: ${d.stop.routes.join(', ')}` : `${d.stop.name} — no bus is running yet.` });
        }
      });
    });

    this.ready = this.init();
  }

  private async init(): Promise<void> {
    try {
      await this.setZone(this.state.zone);
      this.loop.start();
      const z = this.currentZone()!;
      this.ui.start.setReady(`${z.name}: ${z.buildings.length} buildings, ${z.paths.length + z.roads.length} roads & paths${this.fixture ? ' (fixture data)' : ''}`);
      void loadClassrooms().then((f) => { this.classroomCount = f.classrooms.length; });
    } catch (err) {
      console.error('[game] failed to initialise', err);
      this.ui.start.setStatus(`Failed to load the world: ${(err as Error).message}`);
      throw err;
    }
  }

  // ------------------------------------------------------------ public API
  /** Leave the start screen: enable input and go online. Safe to call once. */
  start(name: string, color: string): void {
    if (this.state.started) return;
    this.state.name = name; this.state.color = color; this.state.started = true;
    this.player.avatar.setColor(color);
    this.refreshInput();
    this.bus.emit('game:started', { name, color });
    this.net.connect();
  }

  /** Register a per-frame callback (runs after the built-in systems, before rendering). */
  addSystem(fn: FrameSystem): () => void {
    this.systems.push(fn);
    return () => { const i = this.systems.indexOf(fn); if (i >= 0) this.systems.splice(i, 1); };
  }

  /** Load (if needed) and switch to a zone's exterior scene; places the player at `at` or the zone spawn. */
  async setZone(id: ZoneId, at?: { x: number; z: number }): Promise<void> {
    let entry = this.zones.get(id);
    if (!entry) {
      entry = await loadZone(id);
      // real terrain (flat fallback when the zone has none); the exterior is built ON it
      const terrain = await loadZoneTerrain(entry.zone, entry.fixture);
      if (this.zones.has(id)) entry = this.zones.get(id)!; // loaded concurrently by another caller
      else {
        this.zones.set(id, entry);
        this.scenes.register(this.createExterior(entry.zone, { terrain, quality: this.perf.settings.preset }));
        this.bus.emit('zone:loaded', entry);
      }
    }
    this.fixture = entry.fixture;
    this.state.zone = id; this.state.interior = null; this.state.room = null;
    const scene = this.scenes.switchTo(exteriorSceneId(id));
    this.onSceneChanged(); // also when the scene did not change (same zone): zone-dependent state below
    this.player.groundY = 0;
    const spawn = at ?? { x: entry.zone.spawn[0], z: entry.zone.spawn[1] };
    this.player.teleport(spawn.x, spawn.z, scene.collider, 0); // lands on the terrain (player.groundProbe)
    // compile shaders up-front so the first frames do not hitch
    this.renderer.compile(scene.scene, this.camera);
  }

  /** Per-scene wiring: terrain following, sky attachment and the post chain's scene. */
  private onSceneChanged(): void {
    const scene = this.scenes.current;
    if (!scene) return;
    // height field: only outdoor exteriors are followed by the controller; interiors manage groundY themselves
    this.player.groundProbe = scene instanceof ExteriorScene ? (x, z, fromY) => scene.groundAt(x, z, fromY) : null;
    this.attachSky(scene);
    this.perf.setScene(scene.scene, this.camera);
  }

  private attachSky(scene: GameScene): void {
    if (scene.outdoor) { this.sky.setZone(this.state.zone); this.sky.attach(scene.scene); }
    else this.sky.detach(); // indoors: no dome, rain or fog; interiors bring their own lights
  }

  // ------------------------------------------------------------ quality / sky / weather
  /**
   * Apply graphics settings (menu panel, automatic downgrade, tests): renderer + post chain at once,
   * then everything that was BUILT for the old settings is rebuilt — terrain LOD tiles of every loaded
   * exterior and the sky (dome tessellation, rain budget, shadow rig) on a preset change, the sky's
   * fog range and the camera far plane on a draw-distance change. Emits 'quality:changed'.
   */
  applyQuality(settings: QualitySettings, opts: { persist?: boolean } = {}): void {
    const prev = this.perf.settings;
    this.perf.setSettings(settings);
    const cur = this.perf.settings;
    if (opts.persist !== false) saveSettings(this.storage, cur);
    const far = Game.farPlane(cur.drawDistance);
    if (this.camera.far !== far) { this.camera.far = far; this.camera.updateProjectionMatrix(); }
    if (cur.preset !== prev.preset) {
      for (const id of this.scenes.ids()) { const sc = this.scenes.get(id); if (sc instanceof ExteriorScene) sc.setQuality(cur.preset); }
    }
    if (cur.preset !== prev.preset || cur.drawDistance !== prev.drawDistance) this.rebuildSky();
    this.resize();
    this.bus.emit('quality:changed', { settings: cur, previous: prev });
  }

  /** Far plane for a draw distance: the sky's fog is ~95 % at drawDistance, so little is lost just beyond it (the dome ignores the far plane). */
  static farPlane(drawDistance: number): number { return Math.round(drawDistance * 1.25); }

  private rebuildSky(): void {
    const s = this.perf.settings;
    this.sky.dispose();
    this.sky = new SkySystem({ preset: s.preset, zone: this.state.zone, drawDistance: s.drawDistance });
    if (this.weather.length) this.sky.setWeatherList(this.weather);
    if (this.skyOverride) this.sky.setTestOverride(this.skyOverride);
    const scene = this.scenes.current;
    if (scene) this.attachSky(scene);
    this.bus.emit('sky:rebuilt', { sky: this.sky });
  }

  /** Latest weather reports from the server (all zones); the sky picks the current zone's entry. */
  setWeather(list: Weather[]): void {
    this.weather = list;
    this.sky.setWeatherList(list);
  }

  /** TEST ONLY — pin the sky's clock and/or weather (window.__game.setSkyForTest). Never wired to player UI. */
  setSkyTestOverride(override: SkyTestOverride | null): void {
    this.skyOverride = override;
    this.sky.setTestOverride(override);
  }

  /** Move the player within the current scene (pushed out of solids). */
  teleport(x: number, z: number): void {
    this.player.teleport(x, z, this.scenes.current?.collider);
  }

  zoneData(id: ZoneId): Zone | undefined { return this.zones.get(id)?.zone; }
  /** Ids of the zones loaded so far (their exterior scenes exist). */
  loadedZones(): ZoneId[] { return [...this.zones.keys()]; }
  exterior(id: ZoneId = this.state.zone): ExteriorScene | undefined { return this.scenes.get(exteriorSceneId(id)) as ExteriorScene | undefined; }

  // ------------------------------------------------------------ UiHost
  currentZone(): Zone | null { return this.zones.get(this.state.zone)?.zone ?? null; }
  cameraYaw(): number { return this.player.camYaw; }
  remoteStates(): PlayerState[] { return this.remotes.states(); }

  setWaypoint(w: Waypoint | null): void {
    this.state.waypoint = w;
    this.bus.emit('waypoint:changed', { waypoint: w });
    if (w) this.bus.emit('ui:toast', { text: `Waypoint set: ${w.label}`, ms: 1800 });
  }

  blockInput(reason: string, blocked: boolean): void {
    if (blocked) this.blocks.add(reason); else this.blocks.delete(reason);
    this.refreshInput();
  }

  interact(): void { this.interactions.trigger(); }

  private refreshInput(): void { this.input.setEnabled(this.state.started && this.blocks.size === 0); }

  // ------------------------------------------------------------ frame
  private resize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.perf.setSize(w, h);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  private tick(dt: number, now: number): void {
    const scene = this.scenes.current;
    if (!scene) return;
    const s = this.state;
    s.fps = this.loop.fps;
    if (s.started) {
      this.player.update(dt, scene.collider, scene.bounds);
      this.interactions.update(s.pos[0], s.pos[2]);
      if (this.input.consume('interact')) this.interactions.trigger();
    } else {
      // attract mode behind the start screen: slow orbit around the spawn
      this.player.camYaw += dt * 0.07;
      this.player.avatar.update(dt, 'idle', 0);
      this.player.updateCamera(dt, scene.collider);
    }
    scene.update(dt, this.camera, s.pos[0], s.pos[2]);
    this.remotes.update(dt);
    this.net.update(dt);
    for (let i = 0; i < this.systems.length; i++) this.systems[i](dt, now);
    this.ui.update(dt, this.loop.frameMs);
    // sky last, so shadows / rain / dome follow the camera where the systems above left it this frame
    const sky = this.sky.update(dt, this.net.serverNow(), this.camera, this.player.position, this.perf.pixelRatio);
    this.renderer.toneMappingExposure = scene.outdoor ? sky.exposure : 1;
    if (scene instanceof ExteriorScene) scene.setWetness(sky.wetness);
    this.perf.render(dt);
  }

  /** Snapshot for automated tests and debugging (window.__game.getState()). */
  getState(): Record<string, unknown> {
    const s = this.state, zone = this.currentZone(), ext = this.exterior();
    const info = this.renderer.info.render;
    return {
      started: s.started, zone: s.zone, zoneName: zone?.name ?? null, fixture: this.fixture, scene: this.scenes.current?.id ?? null,
      position: { x: s.pos[0], y: s.pos[1], z: s.pos[2] }, yaw: s.yaw, anim: s.anim,
      interior: s.interior, room: s.room, nearBuilding: s.nearBuilding,
      fps: Math.round(this.loop.fps * 10) / 10, frameMs: Math.round(this.loop.frameMs * 100) / 100, pixelRatio: Math.round(this.perf.pixelRatio * 100) / 100, quality: this.perf.settings.preset,
      net: { status: s.netStatus, playerId: s.playerId, pingMs: s.pingMs },
      focus: this.interactions.focus ? { id: this.interactions.focus.id, kind: this.interactions.focus.kind, prompt: this.interactions.focus.prompt } : null,
      waypoint: s.waypoint, inputEnabled: this.input.enabled, pointerLocked: this.input.locked,
      camera: { yaw: this.player.camYaw, pitch: this.player.camPitch, dist: this.player.camDist },
      counts: {
        buildings: zone?.buildings.length ?? 0, namedBuildings: zone?.buildings.filter((b) => b.name).length ?? 0,
        roads: zone?.roads.length ?? 0, paths: zone?.paths.length ?? 0, areas: zone?.areas.length ?? 0,
        trees: ext?.stats.trees ?? 0, busStops: zone?.busStops.length ?? 0, doors: ext?.stats.doors ?? 0,
        chunks: ext?.stats.chunks ?? 0, buildingTriangles: ext?.stats.triangles ?? 0,
        interactables: this.interactions.count, classrooms: this.classroomCount,
        players: s.players.size, remotePlayers: this.remotes.count, remoteVisible: this.remotes.visibleCount,
        // whole frame incl. shadow and post passes (renderer.info is reset once per frame by the PerfSystem)
        drawCalls: info.calls, triangles: info.triangles,
      },
    };
  }
}
