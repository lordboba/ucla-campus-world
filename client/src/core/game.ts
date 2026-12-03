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
//   - game.sky            SkyDriver: real LA time + server weather driving the lit exterior's rig
//                         (world/sky.ts) and the rain; game.setWeather() feeds it

import * as THREE from 'three';
import type { PlayerState, Zone, ZoneId } from '../../../shared/types.ts';
import { NetClient } from '../net/client.ts';
import { RemotePlayers } from '../net/remotePlayers.ts';
import { PlayerController } from '../player/controller.ts';
import { Input } from '../player/input.ts';
import { InteractionSystem } from '../player/interaction.ts';
import type { UiHost } from '../ui/host.ts';
import { Ui } from '../ui/index.ts';
import { zoneWithout } from '../ui/mapDraw.ts';
import { ExteriorScene, exteriorSceneId, type BusStopData, type EntranceData, type ExteriorOptions } from '../world/exteriorScene.ts';
import { setLabelKeepOut } from '../world/labels.ts';
import { loadClassrooms, loadZone } from '../world/loader.ts';
import { TONE_MAPPING_EXPOSURE } from '../world/grading.ts';
import { LIGHTING, loadSkyEnvironment } from '../world/sky.ts';
import { worldQuality } from '../world/worldQuality.ts';
import { loadZoneLandmarks } from '../world/landmarks.ts';
import { setDownloadFocus } from '../world/downloads.ts';
import { attachTileRenderer, flushTileUploads } from '../world/groundTiles.ts';
import { loadZoneTerrain, type TerrainSource } from '../world/zoneTerrain.ts';
import type { Weather } from '../../../shared/protocol-ext.ts';
import { overlayRequested } from '../perf/overlay.ts';
import { PRESET_LABELS, resolveQuality, saveSettings, type QualitySettings, type StorageLike } from '../perf/settings.ts';
import { isSoftwareRenderer } from '../perf/benchmark.ts';
import { PerfSystem, readNavigator, readRendererCaps, safeLocalStorage } from '../perf/system.ts';
import { SkyDriver } from '../sky/driver.ts';
import { ungradeNeutral, ungradeToSrgb } from '../sky/gradeInverse.ts';
import type { SkyTestOverride } from '../sky/skyState.ts';
import { EventBus, type GameBus, type GameEvents, type Waypoint } from './events.ts';
import { FrameThrottle, MainLoop } from './loop.ts';
import { SceneManager, type GameScene } from './sceneManager.ts';
import { createState, type LocalState } from './state.ts';

export type FrameSystem = (dt: number, now: number) => void;
/** Sections of a frame's CPU work, timed while Game.profileCpu is set (debug/profiler.ts). */
export type CpuSection = 'player' | 'scene' | 'network' | 'systems' | 'ui' | 'sky';

/** The loading backdrop's frame interval where it is throttled (about 15 fps: smooth enough that the orbit and the
 *  DOM name labels, which move every tick, do not visibly stutter against each other). */
const BACKDROP_INTERVAL_MS = 66;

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
  /** Real time + weather for the outdoor rig (sun, sky light, fog, rain). */
  readonly sky: SkyDriver;
  /** Legacy view of the render resolution (game/host.ts GameplayHost.quality). */
  readonly quality = { get ratio(): number { return 1; } };
  /** Resolves when the first zone is built and the render loop is running. */
  readonly ready: Promise<void>;
  /**
   * True until main.ts has registered every feature (window.__game.ready). On a weak machine (software WebGL or the
   * phone preset: backdropThrottle) the start screen's backdrop is then drawn about 15 times a second (the simulation
   * still ticks every frame), so the features load faster. Pressing Play, or the features being ready, gives the
   * full frame rate back. A real desktop / laptop GPU draws the backdrop at full rate: it costs little there.
   */
  loadingFeatures = true;
  /** Set in the constructor only where throttling the loading backdrop pays (see loadingFeatures). */
  private readonly backdropThrottle: FrameThrottle | null;

  private zones = new Map<ZoneId, { zone: Zone; fixture: boolean; terrain: TerrainSource }>();
  /** Leave whatever interior the player is in (main.ts wires the interior system); true when now outdoors. */
  leaveInterior: (() => boolean) | null = null;
  /** Set by a feature (group B, fun-fix r1): a reason why a map teleport / bus ride is refused right now (a timed run is on), else null. */
  travelGuard: ((how: 'teleport' | 'bus') => string | null) | null = null;
  private blocks = new Set<string>();
  private systems: FrameSystem[] = [];
  private classroomCount = 0;
  private fixture = false;
  private storage: StorageLike | null = null;
  private envLoading = false;
  /** Debug (debug/profiler.ts): when set, draws the frame instead of perf.render. */
  renderOverride: ((scene: THREE.Scene, camera: THREE.PerspectiveCamera, dt: number) => void) | null = null;
  /** Film mode (debug/film.ts): places the camera each frame after the player's own camera, before the scene updates. */
  cameraOverride: ((camera: THREE.PerspectiveCamera) => void) | null = null;
  /** Debug: when set, each frame's CPU sections are timed into cpuTimes (ms). */
  profileCpu = false;
  readonly cpuTimes: Record<CpuSection, number> = { player: 0, scene: 0, network: 0, systems: 0, ui: 0, sky: 0 };
  private lapAt = 0;
  /** Builds the exterior scene of a freshly loaded zone (main.ts swaps in the Rose Bowl aware factory). */
  createExterior: (zone: Zone, opts: ExteriorOptions) => ExteriorScene = (zone, opts) => new ExteriorScene(zone, this.bus, this.state, this.interactions, opts);

  constructor(readonly canvas: HTMLCanvasElement) {
    // Graphics preset: ?q=phone|laptop|desktop > saved choice > device heuristic; per-feature URL overrides
    // (?aa=0, ?res=<n>, ?shadows=0 ...) on top. Canvas MSAA is fixed at context creation, so the preset is
    // resolved once without WebGL info and refined afterwards with the real capabilities.
    this.storage = safeLocalStorage();
    const early = resolveQuality({ search: location.search, storage: this.storage, nav: readNavigator() });
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !early.settings.post && early.settings.msaa > 0, powerPreference: 'high-performance' });
    attachTileRenderer(this.renderer); // ground tiles go into their textures as they arrive (larger than the GPU takes: single file)
    const caps = readRendererCaps(this.renderer);
    const q = resolveQuality({ search: location.search, storage: this.storage, nav: readNavigator(), caps });
    this.backdropThrottle = isSoftwareRenderer(caps.rendererString ?? '') || q.settings.preset === 'phone' ? new FrameThrottle(BACKDROP_INTERVAL_MS) : null;
    this.perf = new PerfSystem(this.renderer, {
      settings: q.settings,
      overlay: overlayRequested(location.search),
      overlayKey: null, // no key: the detailed overlay is ?perf=1 / __game.perfOverlay()
      onPixelRatio: () => this.resize(),
      onSuggestDowngrade: (_cur, lower) => { if (lower) this.bus.emit('ui:toast', { text: `Performance is low. Try graphics "${PRESET_LABELS[lower]}" in Menu › Settings`, ms: 6000 }); },
    });
    Object.defineProperty(this.quality, 'ratio', { get: () => this.perf.pixelRatio });
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.3, Game.farPlane(q.settings.drawDistance));
    const wq = worldQuality(q.settings);
    this.sky = new SkyDriver({ preset: q.settings.preset, zone: this.state.zone, rig: LIGHTING, drawDistance: wq.drawDistance, fogStart: wq.fogStart, envLighting: wq.envLighting });
    this.scenes = new SceneManager(this.bus);
    this.input = new Input(canvas);
    this.interactions = new InteractionSystem(this.bus);
    this.player = new PlayerController(this.camera, this.input, this.state, () => this.bus.emit('player:teleport', {}));
    this.net = new NetClient(this.bus, this.state);
    this.remotes = new RemotePlayers(this.bus, this.state);
    this.ui = new Ui(this, this.input, canvas);
    // world labels (building names) fade out behind the location line and the minimap instead of reading through them
    let boxes: Array<[number, number, number, number]> = [], boxesAt = -1e9;
    setLabelKeepOut(() => {
      const now = performance.now();
      if (now - boxesAt < 400) return boxes;
      boxesAt = now; boxes = [];
      const w = window.innerWidth, h = window.innerHeight;
      for (const el of this.ui.root.querySelectorAll<HTMLElement>('#hud-info, .minimap')) {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        // a label is about 120 x 28 px around its anchor
        boxes.push([((r.left - 70) / w) * 2 - 1, 1 - ((r.bottom + 18) / h) * 2, ((r.right + 70) / w) * 2 - 1, 1 - ((r.top - 18) / h) * 2]);
      }
      return boxes;
    });
    // indoor minimap: exits, stairs, lifts and room doors of the interior the player is in (their interactables)
    this.ui.minimap.indoorMarks = () => this.interactions.filter((k) => k.startsWith('int:') || k === 'room:exit').map((it) => ({
      x: it.x, z: it.z, kind: it.kind === 'int:exit' || it.kind === 'room:exit' ? 'exit' as const : it.kind === 'int:stairs' ? 'stairs' as const : it.kind === 'int:elevator' ? 'lift' as const : 'door' as const,
    }));
    this.loop = new MainLoop((dt, now) => this.tick(dt, now));

    this.scenes.carry(this.player.avatar.group);
    this.scenes.carry(this.remotes.group);
    // the avatar casts a real sun shadow (its blob shadow is the transparent quad under the feet)
    this.player.avatar.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !(m.material as THREE.Material).transparent) m.castShadow = true;
    });
    this.bus.on('scene:changed', () => this.onSceneChanged());
    window.addEventListener('resize', () => this.resize());
    this.resize();

    // Fallback feedback when nobody handled an interaction (interiors / bus travel hook in before this).
    this.bus.on('interact', (ev) => {
      queueMicrotask(() => {
        if (ev.handled) return;
        if (ev.target.kind === 'entrance') {
          const d = ev.target.data as EntranceData;
          this.bus.emit('ui:toast', { text: `${d.building.name ?? 'This building'} is locked.` });
        } else if (ev.target.kind === 'busStop') {
          const d = ev.target.data as BusStopData;
          this.bus.emit('ui:toast', { text: d.stop.routes.length ? `${d.stop.name} routes: ${d.stop.routes.join(', ')}` : `${d.stop.name}: no bus runs here yet.` });
        }
      });
    });

    this.ready = this.init();
  }

  private async init(): Promise<void> {
    try {
      await this.setZone(this.state.zone);
      this.loop.start();
      this.ui.start.setReady(this.fixture ? 'Fixture data' : '');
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

  /**
   * Load a zone and build its exterior scene WITHOUT switching to it (the bus picker does this for the zone a ride
   * is about to go to, so stepping off does not wait for the build). `cancelled` is asked before each stage; the
   * scene build itself (one synchronous step) cannot be interrupted. Resolves true when the zone is ready.
   */
  async preloadZone(id: ZoneId, cancelled: () => boolean = () => false): Promise<boolean> {
    if (this.zones.has(id)) return true;
    const loaded = await loadZone(id);
    if (cancelled()) return false;
    const zt = await loadZoneTerrain(loaded.zone, loaded.fixture);
    await loadZoneLandmarks(id);
    if (this.zones.has(id)) return true;
    if (cancelled()) return false;
    const entry = { ...loaded, terrain: zt.source };
    this.zones.set(id, entry);
    this.scenes.register(this.createExterior(entry.zone, { terrain: zt.terrain, usgs: zt.usgs, quality: worldQuality(this.perf.settings) }));
    this.loadEnvironment();
    this.bus.emit('zone:loaded', entry);
    return true;
  }

  /** Load (if needed) and switch to a zone's exterior scene; places the player at `at` or the zone spawn. */
  async setZone(id: ZoneId, at?: { x: number; z: number }): Promise<void> {
    let entry = this.zones.get(id);
    if (!entry) {
      const loaded = await loadZone(id);
      // the zone's large downloads (ground tiles, landmark models) start where the player will stand: nearest first
      const first = at ?? { x: loaded.zone.spawn[0], z: loaded.zone.spawn[1] };
      setDownloadFocus(id, first.x, first.z);
      // ONE terrain per zone (world/zoneTerrain.ts; flat fallback when the zone has none); the exterior is built ON it
      const zt = await loadZoneTerrain(loaded.zone, loaded.fixture);
      await loadZoneLandmarks(id); // the zone's lazily loaded landmark manifests (the Rose Bowl's), before the scene is built
      if (this.zones.has(id)) entry = this.zones.get(id)!; // loaded concurrently by another caller
      else {
        entry = { ...loaded, terrain: zt.source };
        this.zones.set(id, entry);
        this.scenes.register(this.createExterior(entry.zone, { terrain: zt.terrain, usgs: zt.usgs, quality: worldQuality(this.perf.settings) }));
        this.loadEnvironment();
        this.bus.emit('zone:loaded', entry);
      }
    }
    this.fixture = entry.fixture;
    this.state.zone = id; this.state.interior = null; this.state.room = null;
    const scene = this.scenes.switchTo(exteriorSceneId(id));
    this.onSceneChanged(); // also when the scene did not change (same zone): zone-dependent state below
    const spawn = at ?? { x: entry.zone.spawn[0], z: entry.zone.spawn[1] };
    this.player.groundY = scene.groundAt?.(spawn.x, spawn.z, Infinity) ?? 0;
    this.player.teleport(spawn.x, spawn.z, scene.collider, this.player.groundY); // lands on the terrain (player.groundProbe)
    // compile shaders up-front so the first frames do not hitch
    this.renderer.compile(scene.scene, this.camera);
  }

  /** Per-scene wiring: terrain following, tone mapping, rain and the post chain's scene. */
  private onSceneChanged(): void {
    const scene = this.scenes.current;
    if (!scene) return;
    // height field: only outdoor exteriors are followed by the controller; interiors manage groundY themselves
    const ext = scene instanceof ExteriorScene ? scene : null;
    this.player.groundProbe = ext ? (x, z, fromY) => ext.groundAt(x, z, fromY) : null;
    // hillsides: the camera boom is shortened where it would pass under the bare terrain
    this.player.cameraGround = ext && !ext.terrain.flat ? ext.terrainHeight : null;
    this.attachSky(scene);
    this.perf.setScene(scene.scene, this.camera);
    // the lit exterior brings its own grading (AgX "Punchy"); other scenes follow the tone mapping setting
    this.perf.setSceneToneMapping(scene.toneMapping ?? null);
  }

  private attachSky(scene: GameScene): void {
    if (scene.outdoor) { this.sky.setZone(this.state.zone); this.sky.attach(scene.scene); }
    else this.sky.detach(); // indoors: no rain; interiors bring their own lights
  }

  /** The HDR sky light (env/sky.hdr, prefiltered once) for every exterior that wants it; skipped while the settings say so. */
  private loadEnvironment(): void {
    if (this.envLoading) return;
    const want = (): ExteriorScene[] => this.scenes.ids().map((id) => this.scenes.get(id)).filter((sc): sc is ExteriorScene => sc instanceof ExteriorScene && sc.wantsEnvironment);
    if (!want().length) return;
    this.envLoading = true;
    loadSkyEnvironment(this.renderer).then((env) => { for (const sc of want()) sc.setEnvironment(env); })
      .catch((err) => console.warn('[sky] sky.hdr failed to load; keeping the hemisphere light', err))
      .finally(() => { this.envLoading = false; });
  }

  // ------------------------------------------------------------ quality / sky / weather
  /**
   * Apply graphics settings (menu panel, automatic downgrade, tests): renderer + post chain at once, then
   * the lit exterior layer of every loaded zone (world/worldQuality.ts: shadows, tree detail, grass, HDR sky
   * light, landmark models), the fog range, the rain budget and the camera far plane. Emits 'quality:changed'.
   */
  applyQuality(settings: QualitySettings, opts: { persist?: boolean } = {}): void {
    const prev = this.perf.settings;
    this.perf.setSettings(settings);
    const cur = this.perf.settings;
    if (opts.persist !== false) saveSettings(this.storage, cur);
    const far = Game.farPlane(cur.drawDistance);
    if (this.camera.far !== far) { this.camera.far = far; this.camera.updateProjectionMatrix(); }
    const wq = worldQuality(cur);
    for (const id of this.scenes.ids()) { const sc = this.scenes.get(id); if (sc instanceof ExteriorScene) sc.setQuality(wq); }
    this.sky.configure(cur.preset, wq);
    this.loadEnvironment();
    this.resize();
    this.bus.emit('quality:changed', { settings: cur, previous: prev });
  }

  /** Far plane for a draw distance: the fog ends at drawDistance, so nothing is lost just beyond it (the sky background ignores the far plane). */
  static farPlane(drawDistance: number): number { return Math.round(drawDistance * 1.25); }

  /** Latest weather reports from the server (all zones); the sky picks the current zone's entry. */
  setWeather(list: Weather[]): void { this.sky.setWeatherList(list); }

  /** TEST ONLY — pin the sky's clock and/or weather (window.__game.setSkyForTest). Never wired to player UI. */
  setSkyTestOverride(override: SkyTestOverride | null): void { this.sky.setTestOverride(override); }

  /** Where a loaded zone's terrain comes from: 'lidar' (the zone's own terrain file), 'usgs' (our 3DEP heightfield) or 'flat'. */
  terrainSource(id: ZoneId = this.state.zone): TerrainSource | null { return this.zones.get(id)?.terrain ?? null; }

  /** Move the player within the current scene (pushed out of solids). An explicit teleport for the server (net.markTeleport). */
  teleport(x: number, z: number): void {
    this.net.markTeleport();
    this.player.teleport(x, z, this.scenes.current?.collider);
  }

  zoneData(id: ZoneId): Zone | undefined { return this.zones.get(id)?.zone; }
  /** Ids of the zones loaded so far (their exterior scenes exist). */
  loadedZones(): ZoneId[] { return [...this.zones.keys()]; }
  exterior(id: ZoneId = this.state.zone): ExteriorScene | undefined { return this.scenes.get(exteriorSceneId(id)) as ExteriorScene | undefined; }

  // ------------------------------------------------------------ UiHost
  currentZone(): Zone | null { return this.zones.get(this.state.zone)?.zone ?? null; }
  mapZone(): Zone | null { const z = this.currentZone(); return z && zoneWithout(z, this.exterior()?.hiddenOutlines); }
  cameraYaw(): number { return this.player.camYaw; }
  remoteStates(): PlayerState[] { return this.remotes.states(); }

  /**
   * Map teleport (double-click / Shift+click / "Go"): move within the current zone, optionally facing a point.
   * The target is kept inside the zone's soft boundary; from indoors the player steps out of the building first,
   * and where that is not possible (tunnels, a bus ride) nothing moves and a hint says why.
   */
  teleportTo(x: number, z: number, face?: { x: number; z: number }): void {
    const refused = this.travelGuard?.('teleport');
    if (refused) { this.bus.emit('ui:toast', { text: refused, ms: 3600 }); return; }
    if (this.state.interior || this.state.room || !(this.scenes.current instanceof ExteriorScene)) {
      const out = this.leaveInterior?.() === true && this.scenes.current instanceof ExteriorScene && !this.state.interior;
      if (!out) { this.bus.emit('ui:toast', { text: 'Teleporting works outdoors only. Leave this place first.', ms: 2600 }); return; }
    }
    const zone = this.currentZone(), sb = zone?.softBounds;
    if (zone) {
      const b = zone.bounds;
      x = Math.min(Math.max(x, sb?.minX ?? b.minX), sb?.maxX ?? b.maxX);
      z = Math.min(Math.max(z, sb?.minZ ?? b.minZ), sb?.maxZ ?? b.maxZ);
    }
    this.teleport(x, z);
    if (face) {
      const p = this.player.position;
      if (Math.hypot(face.x - p.x, face.z - p.z) > 0.5) this.player.face(Math.atan2(-(face.x - p.x), -(face.z - p.z)));
    }
    this.bus.emit('ui:toast', { text: 'Teleported', ms: 1200 });
  }

  setWaypoint(w: Waypoint | null): void {
    this.state.waypoint = w;
    this.bus.emit('waypoint:changed', { waypoint: w });
    if (w) this.bus.emit('ui:toast', { text: `Waypoint set: ${w.label}`, ms: 1800 });
  }

  blockInput(reason: string, blocked: boolean): void {
    const was = this.blocks.has(reason);
    if (blocked) this.blocks.add(reason); else this.blocks.delete(reason);
    this.refreshInput();
    // hook for the audio feature (panel open / close sounds): every modal panel goes through here
    if (was !== blocked) this.bus.emit('ui:panel', { reason, open: blocked });
    // one class for "a panel / menu / modal is up": ambient DOM layers (NPC chatter bubbles) hide behind it with CSS
    this.ui?.root.classList.toggle('panel-open', this.blocks.size > 0);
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
    const s = this.state, prof = this.profileCpu;
    if (prof) this.lapAt = performance.now();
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
    if (this.cameraOverride) this.cameraOverride(this.camera);
    if (prof) this.lap('player');
    scene.update(dt, this.camera, s.pos[0], s.pos[2]);
    // large world downloads go nearest to the player first (world/downloads.ts); indoors and on a bus ride (its own
    // frame) the last outdoor spot stays
    if (s.interior === null && scene instanceof ExteriorScene) setDownloadFocus(s.zone, s.pos[0], s.pos[2]);
    flushTileUploads(this.renderer); // ground tiles' mips, rebuilt in batches (world/groundTiles.ts)
    if (prof) this.lap('scene');
    this.remotes.update(dt, { camera: this.camera, width: window.innerWidth, height: window.innerHeight });
    this.net.update(dt);
    if (prof) this.lap('network');
    for (let i = 0; i < this.systems.length; i++) this.systems[i](dt, now);
    if (prof) this.lap('systems');
    this.ui.update(dt);
    if (prof) this.lap('ui');
    // sky last, so the rain follows the camera where the systems above left it this frame: real time + weather
    // drive the exterior's rig (sun, sky light, fog, ground light); the grading exposure is the rig's
    const look = this.sky.update(dt, this.net.serverNow(), this.camera);
    const exposure = TONE_MAPPING_EXPOSURE * look.exposure;
    if (scene.outdoor && scene.applySky) { // exteriors and the bus ride
      if (this.perf.getPostStatus().usingComposer) {
        // post chain: the scene is graded AFTER fog / background are mixed in, so give those display colours
        // as the linear values that grade to them (sky/gradeInverse.ts)
        for (let c = 0; c < 3; c++) {
          look.fogColor[c] = ungradeNeutral(look.fogColor[c], exposure);
          look.backgroundColor[c] = ungradeToSrgb(look.backgroundColor[c], exposure);
        }
      }
      scene.applySky(look);
    }
    this.renderer.toneMappingExposure = scene.outdoor ? exposure : 1;
    if (prof) this.lap('sky');
    if (this.renderOverride) this.renderOverride(scene.scene, this.camera, dt);
    else if (this.backdropThrottle && !s.started && this.loadingFeatures) {
      // the start screen's backdrop while the features load: a few frames a second, kept out of the frame statistics
      // (their interval is the throttle's, not the GPU's: dynamic resolution must not react to it)
      const due = this.backdropThrottle.due(dt, now);
      if (due !== null) this.perf.render(due, false);
    } else this.perf.render(dt);
  }

  private lap(section: CpuSection): void {
    const t = performance.now();
    this.cpuTimes[section] = t - this.lapAt;
    this.lapAt = t;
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
