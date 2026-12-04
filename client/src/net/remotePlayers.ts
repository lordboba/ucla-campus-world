// Remote players: one Avatar + name tag per other player, positioned by snapshot
// interpolation. A remote player is visible only when it is in the same zone, the
// same interior and the same room (PlayerState.room is the Classroom.id, or the
// generic door key of a generated room) as the local player.
// The server sends a player's movement every tick only while they are near (shared netNear), at most once per
// NET_FAR_MS otherwise, and nothing while they stand still: far players are drawn further in the past so they still
// glide between their sparse updates (Remote.delay). No update means no change: a player whose last update is
// idle is held where they stopped, and one who starts again glides from rest (bufferMove).

import * as THREE from 'three';
import { NET_FAR_MS, netNear, type PlayerState } from '../../../shared/types.ts';
import type { GameBus } from '../core/events.ts';
import type { LocalState } from '../core/state.ts';
import { Avatar } from '../player/avatar.ts';
import { makeTextSprite, type TextSprite } from '../world/textSprite.ts';
import { INTERP_DELAY_MS, SnapshotBuffer, TELEPORT_DIST, type Sample } from './interp.ts';

interface Remote {
  id: string; name: string; color: string;
  avatar: Avatar; tag: TextSprite; buffer: SnapshotBuffer; last: PlayerState;
  /** How far in the past (ms) this player is drawn: eases between FAR_DELAY_MS and INTERP_DELAY_MS (interpDelayStep). */
  delay: number;
}

/** Server tick (server/src/room.ts tickMs): a near player's updates are at least this far apart. */
const NEAR_GAP_MS = 100;
/** A far player's updates are up to NET_FAR_MS apart: draw them that much further in the past, so a bracket exists. */
export const FAR_DELAY_MS = NET_FAR_MS + INTERP_DELAY_MS;
/** The draw delay changes at most this many ms per ms: the player's clock runs at 0.5x - 1.5x, never backwards. */
const DELAY_EASE = 0.5;

/**
 * Buffer one update of a remote player (pure, unit tested). `prevAnim`: the anim of their previous update.
 *   * An idle update is their last one until they move again (the server sends nothing while nothing changes): a
 *     second sample on the same spot makes the buffer hold there instead of dead-reckoning past where they stopped.
 *   * Moving again after standing: start the glide from where they stood one update gap ago, not from the moment
 *     they stopped (that would crawl the whole way across the long gap).
 * Silence alone is never read as stopping: a sender on a slow device updates less often than every tick.
 */
export function bufferMove(buf: SnapshotBuffer, prevAnim: PlayerState['anim'] | null, p: Pick<PlayerState, 'p' | 'yaw' | 'anim'>, now: number, near: boolean): void {
  const gap = near ? NEAR_GAP_MS : NET_FAR_MS, latest = buf.latest;
  if (latest && prevAnim === 'idle' && now - latest.t > gap) buf.push(now - gap, latest.x, latest.y, latest.z, latest.yaw);
  // a far player covers up to NET_FAR_MS of running between two updates: only a longer jump is a teleport
  buf.push(now, p.p[0], p.p[1], p.p[2], p.yaw, near ? TELEPORT_DIST : 2 * TELEPORT_DIST);
  if (p.anim === 'idle') buf.push(now + 1, p.p[0], p.p[1], p.p[2], p.yaw);
}

/** Next draw delay (pure, unit tested): moves from `delay` toward `target` by at most DELAY_EASE * dtMs. */
export function interpDelayStep(delay: number, target: number, dtMs: number): number {
  const step = DELAY_EASE * Math.max(0, dtMs);
  return delay + Math.max(-step, Math.min(step, target - delay));
}

/** Pure visibility rule (unit tested). */
export function sharesSpace(a: Pick<PlayerState, 'zone' | 'interior'> & { room?: string | null }, b: Pick<PlayerState, 'zone' | 'interior'> & { room?: string | null }): boolean {
  return a.zone === b.zone && (a.interior ?? null) === (b.interior ?? null) && (a.room ?? null) === (b.room ?? null);
}

/** Indoors every storey is a separate space: floors are FLOOR_H apart in y. */
export function sameStorey(interior: string | null, ya: number, yb: number): boolean {
  return !interior || Math.abs(ya - yb) < 3;
}

/** World height (m) of a name tag at full size, and its height above the feet. */
export const TAG_H = 0.42, TAG_Y = 2.25;
/** Height of one plate (name + title line + gap) when plates of players on the same spot are stacked. */
export const TAG_STACK = 0.78;

/** Name plates closer than this (horizontal metres) stack one above the other. */
export const TAG_STACK_RADIUS = 1.2;

/**
 * Counts, for each plate in turn, how many earlier-added plates stand within TAG_STACK_RADIUS (strictly, horizontal
 * distance): the same answer as comparing with every earlier plate, but through a grid of TAG_STACK_RADIUS cells, so
 * only the 3x3 cells around a plate are looked at (O(n) per frame instead of O(n^2)). Buckets are reused across
 * frames: no allocation once warm.
 */
export class TagStackGrid {
  private readonly cells = new Map<number, number[]>();
  private readonly used: number[][] = [];
  private readonly keys: number[] = [];

  /** Forget every plate (call once per frame before the first add). */
  reset(): void {
    for (const b of this.used) b.length = 0;
    this.used.length = 0;
    if (this.cells.size > 4096) this.cells.clear(); // a long session across the whole map: do not keep every cell ever touched
  }

  /** Plates added so far with Math.hypot(dx, dz) < TAG_STACK_RADIUS from (x, z). */
  count(x: number, z: number): number {
    const cx = Math.floor(x / TAG_STACK_RADIUS), cz = Math.floor(z / TAG_STACK_RADIUS);
    const keys = this.keys;
    keys.length = 0;
    let n = 0;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const key = cellKey(cx + i, cz + j);
        if (keys.includes(key)) continue; // only possible for coordinates far outside any world (key collisions)
        keys.push(key);
        const b = this.cells.get(key);
        if (!b) continue;
        for (let k = 0; k < b.length; k += 2) if (Math.hypot(b[k]! - x, b[k + 1]! - z) < TAG_STACK_RADIUS) n++;
      }
    }
    return n;
  }

  add(x: number, z: number): void {
    const key = cellKey(Math.floor(x / TAG_STACK_RADIUS), Math.floor(z / TAG_STACK_RADIUS));
    let b = this.cells.get(key);
    if (!b) this.cells.set(key, b = []);
    if (b.length === 0) this.used.push(b);
    b.push(x, z);
  }
}

/** One number per grid cell; unique for |cell| < 500,000 (600 km), and the exact distance test covers the rest. */
function cellKey(cx: number, cz: number): number { return cx * 1_000_003 + cz; }

/** Largest height (CSS px) a name tag may take on screen: small screens get a smaller cap (24 - 40 px). */
export function tagCapPx(viewW: number, viewH: number): number {
  return Math.max(24, Math.min(40, 0.055 * Math.min(viewW, viewH)));
}

/**
 * Scale factor (0 < k <= 1) that keeps a name tag of world height `worldH` at most `capPx` tall on screen when it is
 * `dist` metres from a camera with vertical field of view `fovDeg` in a viewport `viewH` px tall. Far tags keep their
 * world size (k = 1); a player standing next to you no longer gets a tag that fills a phone screen.
 */
export function tagScale(dist: number, fovDeg: number, viewH: number, capPx: number, worldH = TAG_H): number {
  if (!(dist > 0) || !(viewH > 0) || !(capPx > 0)) return 1;
  const worldPerPx = (2 * dist * Math.tan((fovDeg * Math.PI) / 360)) / viewH;
  return Math.max(0.02, Math.min(1, (capPx * worldPerPx) / worldH));
}

export class RemotePlayers {
  /** Add this group to the active scene (Game does it through SceneManager.carry). */
  readonly group = new THREE.Group();
  private remotes = new Map<string, Remote>();
  private sample: Sample = { x: 0, y: 0, z: 0, yaw: 0, speed: 0 };
  private readonly stackGrid = new TagStackGrid();

  constructor(bus: GameBus, private state: LocalState) {
    this.group.name = 'remote-players';
    bus.on('net:welcome', ({ players }) => { this.clear(); this.apply(players); });
    bus.on('net:snap', ({ players, moved }) => this.apply(players, moved));
    bus.on('net:look', ({ player }) => { const r = this.remotes.get(player.id); if (r) r.last = { ...r.last, cos: player.cos }; });
    bus.on('net:joined', ({ player }) => this.upsert(player, performance.now()));
    bus.on('net:left', ({ id }) => this.remove(id));
    bus.on('net:status', ({ status }) => { if (status !== 'online') this.clear(); });
  }

  get count(): number { return this.remotes.size; }
  /** Number of remote players currently in the local player's zone + interior. */
  get visibleCount(): number { let n = 0; for (const r of this.remotes.values()) if (r.avatar.group.visible) n++; return n; }
  /** Latest known states of the other players (for the minimap). */
  states(): PlayerState[] { return Array.from(this.remotes.values(), (r) => r.last); }

  /** `players`: everybody who should exist (the rest are removed); `moved`: the ones with a new position to buffer. */
  private apply(players: PlayerState[], moved: PlayerState[] = players): void {
    const now = performance.now();
    for (const p of moved) this.upsert(p, now);
    const keep = new Set<string>();
    for (const p of players) { keep.add(p.id); if (!this.remotes.has(p.id)) this.upsert(p, now); }
    for (const id of [...this.remotes.keys()]) if (!keep.has(id)) this.remove(id);
  }

  /** True when this player's movement reaches us every tick (the server's rule, shared/types.ts netNear). */
  private near(p: PlayerState): boolean {
    const me = this.state;
    return p.zone === me.zone && netNear(p, { interior: me.interior, room: me.room, p: me.pos });
  }

  private upsert(p: PlayerState, now: number): void {
    if (p.id === this.state.playerId) return;
    let r = this.remotes.get(p.id);
    if (r && (r.name !== p.name || r.color !== p.color)) { this.remove(p.id); r = undefined; }
    if (!r) {
      const avatar = new Avatar(p.color);
      const tag = makeTextSprite(p.name, { fontPx: 30, accent: p.color, depthTest: true });
      tag.sprite.position.y = TAG_Y; tag.sprite.scale.set(TAG_H * tag.aspect, TAG_H, 1);
      avatar.group.add(tag.sprite);
      this.group.add(avatar.group);
      const near = this.near(p);
      r = { id: p.id, name: p.name, color: p.color, avatar, tag, buffer: new SnapshotBuffer(), last: p, delay: near ? INTERP_DELAY_MS : FAR_DELAY_MS };
      this.remotes.set(p.id, r);
    }
    // changing zone / interior is a discontinuity: never interpolate across it
    if (r.last.zone !== p.zone || r.last.interior !== p.interior || r.last.room !== p.room) r.buffer.clear(); // rooms have their own coordinates
    bufferMove(r.buffer, r.buffer.length ? r.last.anim : null, p, now, this.near(p));
    r.last = p;
  }

  private remove(id: string): void {
    const r = this.remotes.get(id);
    if (!r) return;
    r.tag.dispose(); r.avatar.dispose();
    this.remotes.delete(id);
  }

  clear(): void { for (const id of [...this.remotes.keys()]) this.remove(id); }

  /** Avatar group of a remote player, null when unknown (the social feature poses and dresses it). */
  avatarGroup(id: string): THREE.Group | null { return this.remotes.get(id)?.avatar.group ?? null; }

  /** Visit every remote avatar (the quests feature hangs cosmetics - title, hat, trail - on them). No allocation. */
  forEach(cb: (id: string, state: PlayerState, avatar: THREE.Group, visible: boolean) => void): void {
    for (const r of this.remotes.values()) cb(r.id, r.last, r.avatar.group, r.avatar.group.visible);
  }

  /**
   * `view` (camera + viewport size in CSS px): name tags are capped in SCREEN size (tagScale). The factor is left in
   * avatar.userData.tagK for features that hang their own labels on the avatar (quest titles); a feature that puts a
   * line under the name sets avatar.userData.tagLift (m at full size) and the name moves up by it.
   */
  update(dt: number, view?: { camera: THREE.PerspectiveCamera; width: number; height: number }): void {
    const now = performance.now();
    const cap = view ? tagCapPx(view.width, view.height) : 0;
    const me = this.state, myY = me.pos[1];
    if (view) this.stackGrid.reset();
    for (const r of this.remotes.values()) {
      r.delay = interpDelayStep(r.delay, this.near(r.last) ? INTERP_DELAY_MS : FAR_DELAY_MS, dt * 1000);
      const visible = sharesSpace(r.last, me) && (me.room !== null || sameStorey(me.interior, r.last.p[1], myY));
      r.avatar.group.visible = visible;
      if (!visible) continue;
      if (!r.buffer.sample(now - r.delay, this.sample)) {
        // shown where it was last frame: still a plate the later ones stack above
        if (view) this.stackGrid.add(r.avatar.group.position.x, r.avatar.group.position.z);
        continue;
      }
      const s = this.sample;
      r.avatar.group.position.set(s.x, s.y, s.z);
      r.avatar.group.rotation.y = s.yaw;
      r.avatar.update(dt, r.last.anim, s.speed, 0);
      if (view) {
        const c = view.camera.position, g = r.avatar.group, ud = g.userData as { tagK?: number; tagLift?: number };
        const k = tagScale(Math.hypot(c.x - s.x, c.y - (s.y + TAG_Y), c.z - s.z), view.camera.fov, view.height, cap);
        ud.tagK = k;
        // players standing on (nearly) the same spot: each plate (name + title) goes one step above the last
        // (visible remotes earlier in this loop within TAG_STACK_RADIUS, counted through the grid)
        const stack = this.stackGrid.count(s.x, s.z);
        this.stackGrid.add(s.x, s.z);
        const raise = stack * TAG_STACK * k;
        (ud as { tagRaise?: number }).tagRaise = raise;
        r.tag.sprite.scale.set(TAG_H * r.tag.aspect * k, TAG_H * k, 1);
        r.tag.sprite.position.y = TAG_Y + (ud.tagLift ?? 0) * k + raise;
      }
    }
  }
}
