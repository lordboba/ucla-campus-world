// Glue between InteriorSystem (interior/index.ts) and signature interiors: the
// registry, lazy loading + compilation, scene creation, indoor guidance along
// the authored floor plan, and the window.__game.signature test helpers.

import type { Building, Classroom } from '../../../../shared/types.ts';
import type { Guide, Waypoint } from '../../core/events.ts';
import { buildingDisplayName } from '../../data/campus.ts';
import { extendImportance } from '../../data/importance.ts';
import type { InteriorData, InteriorHost, InteriorSystem } from '../index.ts';
import type { PortalDoor } from '../floorBuild.ts';
import { exitForEntrance, findDoor, floorOf, type InteriorPlan } from '../plan.ts';
import { compileSignature, type SignatureDef } from './author.ts';
import { floorAnchors, toInteriorPlan } from './compat.ts';
import { dirVec, yawOf, type Dir } from './geom.ts';
import { buildWorld, type SignatureWorld } from './nav.ts';
import { DEMO_BUILDING_ID, registryOptionsFromUrl, SignatureRegistry, type SignatureManifestEntry } from './registry.ts';
import { quietSpot, SignatureScene, signatureQuality, type SpaceInfo } from './scene.ts';
import type { SignatureLayout } from './types.ts';
import { validateSignature, type ValidationReport } from './validate.ts';

/**
 * Said in the HUD while inside a signature interior. The HUD has one location line (ui/hud.ts: LocalState.indoorLabel),
 * so InteriorSystem appends it there: "Powell Library · Second floor · Main Reading Room · hand-authored interior (approximate)".
 */
export const SIGNATURE_HUD_NOTE = 'hand-authored interior (approximate)';
/** Own avatar hidden when the camera boom is squeezed shorter than this (m); the controller's default is 1.0. */
export const SIG_AVATAR_HIDE = 1.5;

export interface CompiledSignature { def: SignatureDef; layout: SignatureLayout; plan: InteriorPlan; world: SignatureWorld; compileMs: number }

/** window.__game.signature */
export interface SignatureHelpers {
  /** Registered signature interiors (file present). */
  list(): (SignatureManifestEntry & { loaded: boolean })[];
  /** Load + enter a signature interior by key ('powell', '_demo' with ?sigdemo ...). */
  enter(key: string, entranceIndex?: number): Promise<boolean>;
  /** Spaces of the signature interior the player is in. */
  spaces(): SpaceInfo[];
  /** Teleport to a walkable point in a named space (id). Returns the point or null. */
  goSpace(id: string): { x: number; y: number; z: number } | null;
  /** Aim avatar + camera: a Dir ('n', 'se', yaw radians, [dx, dz]); optional pitch (rad) and boom length (m). */
  look(dir: Dir, pitch?: number, dist?: number): void;
  /** First-person screenshot camera at eye height: direction + pitch in degrees (+ = up); null restores the orbit camera. */
  view(dir: Dir | null, pitchDeg?: number): void;
  /** Validation report of a signature interior (default: the current one). */
  validate(key?: string): ValidationReport | null;
  /** Current scene snapshot (space, floor, stats). */
  describe(): Record<string, unknown> | null;
}

export class SignatureSupport {
  readonly registry: SignatureRegistry;
  private compiled = new Map<string, CompiledSignature>();
  private noteShown = false;
  private walking: SignatureScene | null = null;
  private demoRegistered = false;
  /** Where the player stood on the previous frame of the active signature scene. */
  private last: { scene: SignatureScene; x: number; z: number; y: number } | null = null;
  private savedHide: number | null = null;

  constructor(private host: InteriorHost, private data: InteriorData) {
    this.registry = new SignatureRegistry(registryOptionsFromUrl());
    if (typeof window !== 'undefined') window.setTimeout(() => { void this.registry.preloadAll(); }, 1500);
    host.addSystem(() => this.frame());
  }

  /**
   * Per-frame glue while a signature scene is the active scene (runs after the player moved this frame):
   *   - WALKABLE STAIRS: interior scenes manage player.groundY themselves (core/game.ts follows a height field only
   *     outdoors), so the floor under the player — the scene's height function, SignatureScene.groundAt = the highest
   *     surface not more than SIG_MAX_CLIMB above the feet — is written to player.groundY here; the controller's
   *     built-in walker then stands the player on it (steps up, any drop down). Walls, rails and balustrades are the
   *     scene collider's job.
   *   - the own avatar is hidden a little earlier when the camera is squeezed in (small rooms, stair halls).
   */
  private frame(): void {
    const { host } = this, cur = host.scenes.current;
    if (!(cur instanceof SignatureScene)) {
      if (this.walking) this.stopWalking();
      return;
    }
    const p = host.player;
    if (this.walking !== cur) {
      this.walking = cur;
      this.savedHide ??= p.avatarHideDist;
      p.avatarHideDist = SIG_AVATAR_HIDE;
    }
    // Follow the floor along this frame's move in short pieces: at low frame rates one frame can cross two seating
    // tiers or risers, and judged in one go the next floor "within a step" would be the hall underneath the balcony.
    const x = p.position.x, z = p.position.z, feet = p.position.y, last = this.last;
    let y = feet;
    if (last && last.scene === cur) {
      const dx = x - last.x, dz = z - last.z, d = Math.hypot(dx, dz);
      if (d > 0.25 && d < 4) { // longer = a teleport (floor picker, leaving a room): judged at the new place only
        y = Math.max(feet, last.y);
        const n = Math.ceil(d / 0.25);
        for (let i = 1; i < n; i++) {
          const h = cur.world.surfaces.ground(last.x + (dx * i) / n, last.z + (dz * i) / n, y)?.h;
          if (h !== undefined) y = Math.max(h, Math.min(y, feet)); // up by steps; down only as far as the player already is
        }
      }
    }
    const g = cur.world.surfaces.ground(x, z, y)?.h ?? feet;
    p.groundY = g;
    // a step up (riser, seating tier, stage edge): stand on it in the same frame instead of one frame later, so the
    // feet are never drawn (or sent to the server) inside the floor at low frame rates
    if (p.position.y < g) { p.position.y = g; p.avatar.group.position.y = g; host.state.pos[1] = g; }
    if (last) { last.scene = cur; last.x = x; last.z = z; last.y = p.position.y; } else this.last = { scene: cur, x, z, y: p.position.y };
  }

  private stopWalking(): void {
    this.walking = null; this.last = null;
    if (this.savedHide !== null) { this.host.player.avatarHideDist = this.savedHide; this.savedHide = null; }
  }

  /** InteriorSystem.cleanup(): the player left the building (any way). */
  onLeave(): void { this.stopWalking(); }

  registered(buildingId: string): boolean { return this.registry.has(buildingId); }
  ready(buildingId: string): boolean { return !!this.registry.loaded(buildingId); }
  whenLoaded(buildingId: string, fn: () => void): void { void this.registry.load(buildingId).then(() => fn()); }
  isScene(s: unknown): s is SignatureScene { return s instanceof SignatureScene; }

  /** Compile (once) a loaded signature interior. */
  compiled_(buildingId: string): CompiledSignature | null {
    const have = this.compiled.get(buildingId);
    if (have) return have;
    const def = this.registry.loaded(buildingId);
    if (!def) return null;
    const t0 = performance.now();
    const fixtures = def.fixtureClassrooms ?? [];
    for (const c of fixtures) { this.data.classroomById.set(c.id, c); this.data.hostOf.set(c.id, buildingId); }
    const rooms: Classroom[] = [...this.data.roomsOf(buildingId), ...fixtures.filter((c) => !this.data.roomsOf(buildingId).some((r) => r.id === c.id))];
    const b = this.data.buildingById.get(buildingId);
    const layout = compileSignature(def, { classrooms: rooms }, b ? buildingDisplayName(b) : undefined);
    const plan = toInteriorPlan(layout, b);
    const world = buildWorld(layout);
    // where a feature may stand its own info plaque (app/features/facts.ts): a quiet spot near the first entrance
    const e0 = plan.exits.length ? exitForEntrance(plan, 0) : null;
    if (e0?.spawn) {
      const taken = [
        ...plan.floors.flatMap((f) => f.doors.map((d) => ({ kind: 'door', x: d.out!.x, z: d.out!.z, y: d.out!.y }))),
        ...layout.entrances.map((e) => ({ kind: 'exit', x: e.at[0] + e.inward[0], z: e.at[1] + e.inward[1], y: e.y })),
        ...layout.lifts.map((l) => ({ kind: 'elevator', x: l.at[0], z: l.at[1], y: l.y })),
        ...layout.plaques.map((q) => ({ kind: 'plaque', x: q.at[0], z: q.at[1], y: q.y })),
      ];
      const at = quietSpot(world, taken, e0.spawn.x, e0.spawn.y, e0.spawn.z, 3.2);
      if (at) plan.infoSpot = { x: at.x, y: at.y, z: at.z };
    }
    const out = { def, layout, plan, world, compileMs: Math.round(performance.now() - t0) };
    if (import.meta.env?.DEV) {
      const r = validateSignature(layout, { world });
      if (r.errors.length) console.warn(`[signature] ${def.key}: ${r.errors.length} validation error(s)`, r.errors);
    }
    this.compiled.set(buildingId, out);
    return out;
  }

  planFor(buildingId: string): InteriorPlan | null { return this.registered(buildingId) ? this.compiled_(buildingId)?.plan ?? null : null; }

  /** `portals`: doors out of the building registered with InteriorSystem.addPortal (floors resolved): shown as floor hatches. */
  createScene(buildingId: string, portals: readonly PortalDoor[] = []): SignatureScene | null {
    const c = this.registered(buildingId) ? this.compiled_(buildingId) : null;
    if (!c) return null;
    return new SignatureScene(c.layout, c.plan, c.world, this.host.bus, this.host.state, this.host.interactions, signatureQuality(this.host.perf?.settings), portals);
  }

  onEnter(plan: InteriorPlan): void {
    const c = this.compiled.get(plan.buildingId);
    if (c?.layout.summary) this.host.bus.emit('ui:toast', { text: c.layout.summary, ms: 4500 });
    if (!this.noteShown) {
      this.noteShown = true;
      this.host.bus.emit('ui:toast', { text: 'Hand-authored interior based on published descriptions and photos of the real building. Room numbers and capacities are real.', ms: 6000 });
    }
  }

  anchorYaw(scene: SignatureScene, floor: number): number { return floorAnchors(scene.layout).find((a) => a.floor === floor)?.yaw ?? 0; }

  /** Indoor guidance along the authored plan (InteriorSystem.guide delegates here). */
  guide(scene: SignatureScene, w: Waypoint, pos: readonly number[]): Guide | null {
    const plan = scene.plan, key = w.classroomId;
    const [x, y, z] = pos;
    const here = w.buildingId === plan.buildingId;
    const door = here && key ? findDoor(plan, key) : undefined;
    if (!here || (key && !door)) {
      const r = scene.routeTo('exit', x, y, z);
      return r ? { text: 'Exit the building', x: r.x, y: r.y, z: r.z, arrived: false } : { text: 'Exit the building', x, y, z, arrived: false };
    }
    if (!door || !key) return { text: `You are in ${plan.title}`, x, y, z, arrived: true };
    const r = scene.routeTo(key, x, y, z);
    const fl = floorOf(plan, door.floor)?.label ?? `floor ${door.floor}`;
    const text = door.floor !== scene.floor ? `Room ${door.label} is on ${fl} — follow the marker${r ? ` (${Math.round(r.remaining)} m)` : ''}` : `Room ${door.label}${r ? ` — ${Math.round(r.remaining)} m` : ''}`;
    if (!r) return { text, x: door.out?.x ?? door.x, y: door.out?.y ?? y, z: door.out?.z ?? door.z, arrived: false };
    return { text, x: r.x, y: r.y, z: r.z, arrived: false };
  }

  describe(scene: SignatureScene): Record<string, unknown> {
    const c = this.compiled.get(scene.plan.buildingId);
    return {
      key: scene.layout.key, space: scene.space ? { id: scene.space.id, name: scene.space.name, floor: scene.space.floor } : null,
      spaces: scene.layout.spaces.length, stairs: scene.layout.stairs.length, classroomDoors: scene.layout.doors.length,
      stats: scene.stats, compileMs: c?.compileMs ?? null, quality: scene.quality, sources: scene.layout.sources,
    };
  }

  helpers(sys: InteriorSystem): SignatureHelpers {
    const host = this.host;
    const current = (): SignatureScene | null => { const s = host.scenes.current; return s instanceof SignatureScene ? s : null; };
    return {
      list: () => this.registry.list().map((e) => ({ ...e, loaded: !!this.registry.loaded(e.buildingId) })),
      enter: async (key, entranceIndex = 0) => {
        const e = this.registry.byKey(key);
        if (!e) return false;
        if (!(await this.registry.load(e.buildingId))) return false;
        let b = this.data.buildingById.get(e.buildingId);
        if (!b && e.buildingId === DEMO_BUILDING_ID) b = demoBuilding(host.state.pos[0], host.state.pos[2]);
        // the enterable rule (shared/importance.ts) knows only real buildings: the ?sigdemo fixture registers itself
        if (e.buildingId === DEMO_BUILDING_ID && !this.demoRegistered) { this.demoRegistered = true; extendImportance({ signature: [DEMO_BUILDING_ID] }); }
        if (!b) return false;
        if (sys.inside && sys.currentPlan?.buildingId !== b.id) sys.exitBuilding();
        return sys.enterBuilding(b, entranceIndex);
      },
      spaces: () => current()?.spaces() ?? [],
      goSpace: (id) => {
        if (sys.currentRoom) sys.leaveRoom();
        const s = current();
        const p = s?.standIn(id);
        if (!s || !p) return null;
        host.state.pos[1] = p.y;
        host.player.groundY = p.y;
        host.player.teleport(p.x, p.z, s.collider, p.y);
        s.locatePlayer(p.x, p.y, p.z);
        return p;
      },
      look: (dir, pitch, dist) => {
        const yaw = typeof dir === 'number' ? dir : yawOf(dirVec(dir));
        host.player.face(yaw);
        if (pitch !== undefined) host.player.camPitch = pitch;
        if (dist !== undefined) host.player.camDist = dist;
      },
      view: (dir, pitchDeg = 0) => {
        const s = current();
        if (!s) return;
        s.viewOverride = dir === null ? null : { yaw: typeof dir === 'number' ? dir : yawOf(dirVec(dir)), pitch: (pitchDeg * Math.PI) / 180 };
        if (dir !== null) host.player.face(s.viewOverride!.yaw);
      },
      validate: (key) => {
        const e = key ? this.registry.byKey(key) : null;
        const id = e?.buildingId ?? current()?.plan.buildingId;
        const c = id ? this.compiled_(id) : null;
        return c ? validateSignature(c.layout, { world: c.world }) : null;
      },
      describe: () => { const s = current(); return s ? this.describe(s) : null; },
    };
  }
}

/** Synthetic building the demo interior is attached to (8 m north of a point; not part of the map). */
export function demoBuilding(x: number, z: number): Building {
  const cx = x, cz = z - 8;
  return {
    id: DEMO_BUILDING_ID, name: 'Signature Demo Hall', kind: 'university', levels: 2, height: 10,
    footprint: [[cx - 4, cz - 4], [cx + 4, cz - 4], [cx + 4, cz + 4], [cx - 4, cz + 4]], centroid: [cx, cz], entrances: [[cx, cz + 4]],
  };
}
