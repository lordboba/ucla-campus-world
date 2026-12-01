// Remote players: one Avatar + name tag per other player, positioned by snapshot
// interpolation. A remote player is visible only when it is in the same zone, the
// same interior and the same room (PlayerState.room is the Classroom.id, or the
// generic door key of a generated room) as the local player.

import * as THREE from 'three';
import type { PlayerState } from '../../../shared/types.ts';
import type { GameBus } from '../core/events.ts';
import type { LocalState } from '../core/state.ts';
import { Avatar } from '../player/avatar.ts';
import { makeTextSprite, type TextSprite } from '../world/textSprite.ts';
import { INTERP_DELAY_MS, SnapshotBuffer, type Sample } from './interp.ts';

interface Remote {
  id: string; name: string; color: string;
  avatar: Avatar; tag: TextSprite; buffer: SnapshotBuffer; last: PlayerState;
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

  constructor(bus: GameBus, private state: LocalState) {
    this.group.name = 'remote-players';
    bus.on('net:welcome', ({ players }) => { this.clear(); this.apply(players); });
    bus.on('net:snap', ({ players }) => this.apply(players));
    bus.on('net:joined', ({ player }) => this.upsert(player, performance.now()));
    bus.on('net:left', ({ id }) => this.remove(id));
    bus.on('net:status', ({ status }) => { if (status !== 'online') this.clear(); });
  }

  get count(): number { return this.remotes.size; }
  /** Number of remote players currently in the local player's zone + interior. */
  get visibleCount(): number { let n = 0; for (const r of this.remotes.values()) if (r.avatar.group.visible) n++; return n; }
  /** Latest known states of the other players (for the minimap). */
  states(): PlayerState[] { return Array.from(this.remotes.values(), (r) => r.last); }

  private apply(players: PlayerState[]): void {
    const now = performance.now();
    const seen = new Set<string>();
    for (const p of players) {
      if (p.id === this.state.playerId) continue;
      seen.add(p.id);
      this.upsert(p, now);
    }
    for (const id of [...this.remotes.keys()]) if (!seen.has(id)) this.remove(id);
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
      r = { id: p.id, name: p.name, color: p.color, avatar, tag, buffer: new SnapshotBuffer(), last: p };
      this.remotes.set(p.id, r);
    }
    // changing zone / interior is a discontinuity: never interpolate across it
    if (r.last.zone !== p.zone || r.last.interior !== p.interior || r.last.room !== p.room) r.buffer.clear(); // rooms have their own coordinates
    r.last = p;
    r.buffer.push(now, p.p[0], p.p[1], p.p[2], p.yaw);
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
    const t = performance.now() - INTERP_DELAY_MS;
    const cap = view ? tagCapPx(view.width, view.height) : 0;
    const me = this.state, myY = me.pos[1];
    for (const r of this.remotes.values()) {
      const visible = sharesSpace(r.last, me) && (me.room !== null || sameStorey(me.interior, r.last.p[1], myY));
      r.avatar.group.visible = visible;
      if (!visible || !r.buffer.sample(t, this.sample)) continue;
      const s = this.sample;
      r.avatar.group.position.set(s.x, s.y, s.z);
      r.avatar.group.rotation.y = s.yaw;
      r.avatar.update(dt, r.last.anim, s.speed, 0);
      if (view) {
        const c = view.camera.position, g = r.avatar.group, ud = g.userData as { tagK?: number; tagLift?: number };
        const k = tagScale(Math.hypot(c.x - s.x, c.y - (s.y + TAG_Y), c.z - s.z), view.camera.fov, view.height, cap);
        ud.tagK = k;
        // players standing on (nearly) the same spot: each plate (name + title) goes one step above the last
        let stack = 0;
        for (const o of this.remotes.values()) {
          if (o === r) break;
          if (o.avatar.group.visible && Math.hypot(o.avatar.group.position.x - s.x, o.avatar.group.position.z - s.z) < 1.2) stack++;
        }
        const raise = stack * TAG_STACK * k;
        (ud as { tagRaise?: number }).tagRaise = raise;
        r.tag.sprite.scale.set(TAG_H * r.tag.aspect * k, TAG_H * k, 1);
        r.tag.sprite.position.y = TAG_Y + (ud.tagLift ?? 0) * k + raise;
      }
    }
  }
}
