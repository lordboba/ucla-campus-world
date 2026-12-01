// Game: owns the renderer, camera, main loop and all systems, and wires them
// together. Extension points for further work:
//   - game.bus            typed events (core/events.ts), e.g. on('interact', ...)
//   - game.scenes         register interior scenes (core/sceneManager.ts)
//   - game.interactions   add/remove Interactables
//   - game.player         PlayerController (teleport, groundY, canMove)
//   - game.state          shared mutable state (set state.interior / state.room when going indoors)
//   - game.addSystem(fn)  per-frame callback run before rendering
//   - game.ui.root        DOM container for extra overlay widgets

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
import { loadClassrooms, loadZone } from '../world/loader.ts';
import { loadTerrain } from '../world/terrain.ts';
import { TONE_MAPPING_EXPOSURE } from '../world/grading.ts';
import { FOG_FAR, loadSkyEnvironment } from '../world/sky.ts';
import { EventBus, type GameBus, type GameEvents, type Waypoint } from './events.ts';
import { MainLoop } from './loop.ts';
import { AdaptiveResolution, readQualityOptions } from './quality.ts';
import { SceneManager } from './sceneManager.ts';
import { createState, type LocalState } from './state.ts';

export type FrameSystem = (dt: number, now: number) => void;
/** Sections of a frame's CPU work, timed while Game.profileCpu is set (debug/profiler.ts). */
export type CpuSection = 'player' | 'scene' | 'network' | 'systems' | 'ui';

/** Highest step (m) the player can walk up in one go; anything taller blocks like a wall. */
export const MAX_CLIMB = 0.55;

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
  readonly quality: AdaptiveResolution;
  /** Resolves when the first zone is built and the render loop is running. */
  readonly ready: Promise<void>;

  private zones = new Map<ZoneId, { zone: Zone; fixture: boolean }>();
  private blocks = new Set<string>();
  private systems: FrameSystem[] = [];
  private classroomCount = 0;
  private fixture = false;
  /** Debug (debug/profiler.ts): when set, draws the frame instead of renderer.render. */
  renderOverride: ((scene: THREE.Scene, camera: THREE.PerspectiveCamera) => void) | null = null;
  /** Debug: when set, each frame's CPU sections are timed into cpuTimes (ms). */
  profileCpu = false;
  readonly cpuTimes: Record<CpuSection, number> = { player: 0, scene: 0, network: 0, systems: 0, ui: 0 };
  private lapAt = 0;
  /** Builds the exterior scene of a freshly loaded zone (main.ts swaps in the Rose Bowl aware factory). */
  createExterior: (zone: Zone, opts?: ExteriorOptions) => ExteriorScene = (zone, opts = {}) => new ExteriorScene(zone, this.bus, this.state, this.interactions, opts);

  constructor(readonly canvas: HTMLCanvasElement) {
    const q = readQualityOptions();
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: q.antialias, powerPreference: 'high-performance' });
    this.quality = new AdaptiveResolution(this.renderer, q, () => this.resize());
    this.renderer.shadowMap.enabled = q.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMappingExposure = TONE_MAPPING_EXPOSURE;
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.3, FOG_FAR + 400);
    this.scenes = new SceneManager(this.bus);
    this.input = new Input(canvas);
    this.interactions = new InteractionSystem(this.bus);
    this.player = new PlayerController(this.camera, this.input, this.state);
    this.net = new NetClient(this.bus, this.state);
    this.remotes = new RemotePlayers(this.bus, this.state);
    this.ui = new Ui(this, this.input, canvas);
    this.loop = new MainLoop((dt, now) => this.tick(dt, now));

    // the avatar casts a real sun shadow (its blob shadow is the transparent quad under the feet)
    this.player.avatar.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !(m.material as THREE.Material).transparent) m.castShadow = true;
    });
    this.scenes.carry(this.player.avatar.group);
    this.scenes.carry(this.remotes.group);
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
      const [loaded, terrain] = await Promise.all([loadZone(id), loadTerrain(id)]);
      entry = loaded;
      this.zones.set(id, entry);
      const ext = this.createExterior(entry.zone, { terrain });
      this.scenes.register(ext);
      loadSkyEnvironment(this.renderer).then((env) => ext.setEnvironment(env))
        .catch((err) => console.warn('[sky] sky.hdr failed to load; keeping the hemisphere light', err));
      this.bus.emit('zone:loaded', entry);
    }
    this.fixture = entry.fixture;
    this.state.zone = id; this.state.interior = null; this.state.room = null;
    const scene = this.scenes.switchTo(exteriorSceneId(id));
    const spawn = at ?? { x: entry.zone.spawn[0], z: entry.zone.spawn[1] };
    this.player.groundY = scene.groundAt?.(spawn.x, spawn.z) ?? 0;
    this.player.teleport(spawn.x, spawn.z, scene.collider, this.player.groundY);
    // compile shaders up-front so the first frames do not hitch
    this.applyToneMapping(scene);
    this.renderer.compile(scene.scene, this.camera);
  }

  /** Move the player within the current scene (pushed out of solids). */
  teleport(x: number, z: number): void {
    const scene = this.scenes.current;
    if (scene?.groundAt) this.player.groundY = scene.groundAt(x, z);
    this.player.teleport(x, z, scene?.collider);
  }

  zoneData(id: ZoneId): Zone | undefined { return this.zones.get(id)?.zone; }
  exterior(id: ZoneId = this.state.zone): ExteriorScene | undefined { return this.scenes.get(exteriorSceneId(id)) as ExteriorScene | undefined; }

  // ------------------------------------------------------------ UiHost
  currentZone(): Zone | null { return this.zones.get(this.state.zone)?.zone ?? null; }
  cameraYaw(): number { return this.player.camYaw; }
  remoteStates(): PlayerState[] { return this.remotes.states(); }

  teleportTo(x: number, z: number, face?: { x: number; z: number }): void {
    const go = (): void => {
      this.teleport(x, z);
      if (face) {
        const p = this.player.position;
        if (Math.hypot(face.x - p.x, face.z - p.z) > 0.5) this.player.face(Math.atan2(-(face.x - p.x), -(face.z - p.z)));
      }
    };
    // from inside a building, step back out into the zone first
    if (this.state.interior || this.state.room || !(this.scenes.current instanceof ExteriorScene)) {
      void this.setZone(this.state.zone, { x, z }).then(go);
    } else go();
    this.bus.emit('ui:toast', { text: 'Teleported', ms: 1200 });
  }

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
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  private tick(dt: number, now: number): void {
    const scene = this.scenes.current;
    if (!scene) return;
    const s = this.state, prof = this.profileCpu;
    if (prof) this.lapAt = performance.now();
    s.fps = this.loop.fps;
    if (s.started) this.quality.update(dt, s.fps);
    this.player.cameraGround = scene instanceof ExteriorScene && !scene.terrain.flat ? scene.terrainHeight : null;
    if (s.started) {
      const fromX = this.player.position.x, fromZ = this.player.position.z;
      if (scene.groundAt) this.player.groundY = scene.groundAt(fromX, fromZ);
      this.player.update(dt, scene.collider, scene.bounds);
      if (scene.groundAt) {
        // stairs and landings: follow the height field, but refuse steps taller than MAX_CLIMB
        const p = this.player.position;
        const g = scene.groundAt(p.x, p.z);
        if (g - Math.max(p.y, this.player.groundY) > MAX_CLIMB) this.player.blockMove(fromX, fromZ);
        else this.player.groundY = g;
      }
      this.interactions.update(s.pos[0], s.pos[2]);
      if (this.input.consume('interact')) this.interactions.trigger();
    } else {
      // attract mode behind the start screen: slow orbit around the spawn
      this.player.camYaw += dt * 0.07;
      this.player.avatar.update(dt, 'idle', 0);
      this.player.updateCamera(dt, scene.collider);
    }
    if (prof) this.lap('player');
    scene.update(dt, this.camera, s.pos[0], s.pos[2]);
    if (prof) this.lap('scene');
    this.remotes.update(dt);
    this.net.update(dt);
    if (prof) this.lap('network');
    for (let i = 0; i < this.systems.length; i++) this.systems[i](dt, now);
    if (prof) this.lap('systems');
    this.ui.update(dt);
    this.applyToneMapping(scene);
    if (prof) this.lap('ui');
    if (this.renderOverride) this.renderOverride(scene.scene, this.camera);
    else this.renderer.render(scene.scene, this.camera);
  }

  private lap(section: CpuSection): void {
    const t = performance.now();
    this.cpuTimes[section] = t - this.lapAt;
    this.lapAt = t;
  }

  private applyToneMapping(scene: { toneMapping?: THREE.ToneMapping }): void {
    const tm = scene.toneMapping ?? THREE.NoToneMapping;
    if (this.renderer.toneMapping !== tm) this.renderer.toneMapping = tm;
  }

  /** Snapshot for automated tests and debugging (window.__game.getState()). */
  getState(): Record<string, unknown> {
    const s = this.state, zone = this.currentZone(), ext = this.exterior();
    const info = this.renderer.info.render;
    return {
      started: s.started, zone: s.zone, zoneName: zone?.name ?? null, fixture: this.fixture, scene: this.scenes.current?.id ?? null,
      position: { x: s.pos[0], y: s.pos[1], z: s.pos[2] }, yaw: s.yaw, anim: s.anim,
      interior: s.interior, room: s.room, nearBuilding: s.nearBuilding,
      fps: Math.round(this.loop.fps * 10) / 10, frameMs: Math.round(this.loop.frameMs * 100) / 100, pixelRatio: Math.round(this.quality.ratio * 100) / 100,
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
        drawCalls: info.calls, triangles: info.triangles,
      },
    };
  }
}
