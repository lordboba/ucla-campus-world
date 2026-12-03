// remoteSync: other players see your Banana Man costume and your 40 m/s HYPER scooter underglow.
//
// Wire: no new message. The live status ids of shared/types.ts STATUS_COS_IDS ('banana-suit' | 'banana-gold' |
// 'hyper-glow') ride in PlayerState.cos next to the equipped quest cosmetics (the quests feature writes those; we only
// ever add / remove our own ids). The server lets them through on top of the 5 quest slots (server/src/validation.ts)
// and broadcasts a 'look' frame when a player's cos changes; a change here flushes our state frame right away.
//
// Remote side: 'banana-suit' / 'banana-gold' hang the black market's Banana Man costume (buildBananaSuit, golden for
// 'banana-gold') on that player's avatar; 'hyper-glow' draws a pulsing additive magenta / cyan ring on the ground
// under them. Everything is removed when the id goes away or the player leaves. Registered from app/index.ts.
import * as THREE from 'three';
import { STATUS_COS_IDS, type PlayerState, type StatusCosId } from '../../../shared/types.ts';
import type { AppContext } from '../app/context.ts';
import type { VehiclesService } from '../app/features/vehicles.ts';
import { buildBananaSuit, type BananaSuitHandle } from './blackMarket.ts';

export type BananaLook = 'plain' | 'gold' | null;

/** What the blackMarket feature publishes as services 'blackMarket'. */
export interface BlackMarketLookService { bananaLook(): BananaLook }

export interface StatusLook { banana: BananaLook; hyperGlow: boolean }

const STATUS: ReadonlySet<string> = new Set(STATUS_COS_IDS);

/** The status ids the local player should send for this look (stable order). */
export function localStatusIds(look: StatusLook): StatusCosId[] {
  const out: StatusCosId[] = [];
  if (look.banana === 'gold') out.push('banana-gold');
  else if (look.banana === 'plain') out.push('banana-suit');
  if (look.hyperGlow) out.push('hyper-glow');
  return out;
}

/**
 * The cos list to send: every non-status id of `cos` kept in its order (the quest cosmetics), then `status`.
 * Status ids already in `cos` are replaced, never duplicated.
 */
export function mergeStatusCos(cos: readonly string[] | undefined | null, status: readonly StatusCosId[]): string[] {
  const out: string[] = [];
  if (Array.isArray(cos)) for (const id of cos) if (!STATUS.has(id)) out.push(id);
  for (const id of status) if (!out.includes(id)) out.push(id);
  return out;
}

/** True when `cos` already carries exactly `status` as its status ids (in that order: no rewrite needed). */
export function hasStatusCos(cos: readonly string[] | undefined | null, status: readonly StatusCosId[]): boolean {
  let i = 0;
  if (Array.isArray(cos)) {
    for (const id of cos) {
      if (!STATUS.has(id)) continue;
      if (status[i] !== id) return false;
      i++;
    }
  }
  return i === status.length;
}

/** What a remote player's cos says about their costume / underglow ('banana-gold' wins over 'banana-suit'). */
export function parseRemoteCos(cos: readonly unknown[] | undefined | null): StatusLook {
  let banana: BananaLook = null, hyperGlow = false;
  if (Array.isArray(cos)) {
    for (const id of cos) {
      if (id === 'banana-gold') banana = 'gold';
      else if (id === 'banana-suit' && banana === null) banana = 'plain';
      else if (id === 'hyper-glow') hyperGlow = true;
    }
  }
  return { banana, hyperGlow };
}

// ---------------------------------------------------------------------------
// HYPER underglow ring
// ---------------------------------------------------------------------------

export interface Underglow {
  readonly group: THREE.Group;
  /** `t`: seconds (any running clock); pulses size, brightness and swaps the two neon colours. */
  update(t: number): void;
  dispose(): void;
}

const MAGENTA = new THREE.Color(0xf038ff), CYAN = new THREE.Color(0x22e8ff);

/** A flat additive neon ring (outer magenta, inner cyan), stretched along the deck (local -z = forward). */
export function buildUnderglow(): Underglow {
  const group = new THREE.Group();
  group.name = 'hyper-underglow';
  const mk = (inner: number, outer: number, color: THREE.Color): THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> => {
    const geo = new THREE.RingGeometry(inner, outer, 40, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: color.clone(), transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = 2;
    m.frustumCulled = false;
    group.add(m);
    return m;
  };
  const outer = mk(0.62, 0.98, MAGENTA), inner = mk(0.32, 0.62, CYAN);
  group.scale.set(1, 1, 1.45);
  return {
    group,
    update(t: number) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 7.5), swap = 0.5 + 0.5 * Math.sin(t * 1.9);
      outer.material.color.copy(MAGENTA).lerp(CYAN, swap * 0.35);
      inner.material.color.copy(CYAN).lerp(MAGENTA, swap * 0.35);
      outer.material.opacity = 0.42 + 0.38 * pulse;
      inner.material.opacity = 0.3 + 0.3 * (1 - pulse);
      const k = 0.94 + 0.1 * pulse;
      group.scale.set(k, 1, 1.45 * k);
    },
    dispose() {
      group.removeFromParent();
      for (const m of [outer, inner]) { m.geometry.dispose(); m.material.dispose(); }
    },
  };
}

// ---------------------------------------------------------------------------
// Per-avatar costume + underglow layer
// ---------------------------------------------------------------------------

interface Entry {
  avatar: THREE.Object3D;
  look: StatusLook;
  suit: BananaSuitHandle | null;
  glow: Underglow | null;
  seen: boolean;
}

/** Keeps the Banana Man suit / underglow of many avatars in step with their status look. */
export class StatusLookLayer {
  private readonly entries = new Map<string, Entry>();

  get count(): number { return this.entries.size; }

  /** What is shown for `key` (tests / testApi), null when nothing is. */
  describe(key: string): { banana: BananaLook; hyperGlow: boolean } | null {
    const e = this.entries.get(key);
    return e ? { banana: e.suit ? e.look.banana : null, hyperGlow: e.glow !== null } : null;
  }

  /**
   * Call every frame for every avatar that may wear something. `glowY`: the ring's height in the avatar's local frame
   * (the ground under a rider standing on a deck is below the avatar origin).
   */
  apply(key: string, avatar: THREE.Object3D, look: StatusLook, t: number, glowY = 0.04): void {
    let e = this.entries.get(key);
    if (!e) {
      if (look.banana === null && !look.hyperGlow) return;
      e = { avatar, look: { banana: null, hyperGlow: false }, suit: null, glow: null, seen: true };
      this.entries.set(key, e);
    }
    e.seen = true;
    if (e.avatar !== avatar) { this.strip(e); e.avatar = avatar; }
    if (look.banana !== e.look.banana || (look.banana !== null && !e.suit)) {
      if (look.banana === null) { e.suit?.dispose(); e.suit = null; }
      else {
        if (!e.suit) { e.suit = buildBananaSuit(); avatar.add(e.suit.group); }
        e.suit.setGolden(look.banana === 'gold');
      }
    }
    if (look.hyperGlow && !e.glow) { e.glow = buildUnderglow(); avatar.add(e.glow.group); }
    else if (!look.hyperGlow && e.glow) { e.glow.dispose(); e.glow = null; }
    e.look = { banana: look.banana, hyperGlow: look.hyperGlow };
    if (e.glow) { e.glow.group.position.y = glowY; e.glow.update(t); }
    if (!e.suit && !e.glow) this.entries.delete(key);
  }

  /** Drop everything of `key` (a player who left). */
  remove(key: string): void {
    const e = this.entries.get(key);
    if (!e) return;
    this.strip(e);
    this.entries.delete(key);
  }

  /** Mark every entry unseen; after a frame's apply() calls, sweep() removes the ones not applied (players gone). */
  beginFrame(): void { for (const e of this.entries.values()) e.seen = false; }
  sweep(keep?: (key: string) => boolean): void {
    for (const [key, e] of [...this.entries]) if (!e.seen && !(keep?.(key) ?? false)) this.remove(key);
  }

  clear(): void { for (const key of [...this.entries.keys()]) this.remove(key); }

  private strip(e: Entry): void {
    e.suit?.dispose(); e.suit = null;
    e.glow?.dispose(); e.glow = null;
    e.look = { banana: null, hyperGlow: false };
  }
}

// ---------------------------------------------------------------------------
// Feature
// ---------------------------------------------------------------------------

const ME = '\u0000me';

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const s = game.state;
  const layer = new StatusLookLayer();
  let t = 0, sentKey = '';

  const localLook = (): StatusLook => {
    const bm = ctx.services.get('blackMarket') as BlackMarketLookService | undefined;
    const v = ctx.services.get('vehicles') as VehiclesService | undefined;
    return {
      banana: bm?.bananaLook() ?? null,
      hyperGlow: !!v && v.riding() && v.kind() === 'scooter' && v.scooterMode() === 'hyper' && !s.interior,
    };
  };

  /** Ring height in the avatar's frame: down to the ground under it (a scooter rider stands on the deck). */
  const glowYFor = (zone: PlayerState['zone'], avatar: THREE.Object3D): number => {
    const w = ctx.worlds.get(zone), p = avatar.position;
    if (!w) return 0.04;
    const g = w.groundAt(p.x, p.z, p.y + 0.3);
    return Number.isFinite(g) ? Math.max(-0.8, Math.min(0.08, g - p.y + 0.04)) : 0.04;
  };

  game.addSystem((dt) => {
    t += dt;
    // local: keep our status ids in PlayerState.cos (the quests feature may have rewritten it since last frame)
    const look = localLook();
    const status = localStatusIds(look);
    if (!hasStatusCos(s.cos, status)) {
      const next = mergeStatusCos(s.cos, status);
      if (next.length) s.cos = next; else delete s.cos;
    }
    const key = status.join('|');
    if (key !== sentKey) { sentKey = key; game.net.flush(); } // others see the change now, not at the next send tick
    // our own underglow (the costume is the blackMarket feature's own mesh)
    const me = game.player.avatar.group;
    layer.beginFrame();
    layer.apply(ME, me, { banana: null, hyperGlow: look.hyperGlow }, t, look.hyperGlow ? glowYFor(s.zone, me) : 0.04);
    // remote players
    game.remotes.forEach((id, st, avatar) => {
      if (!st.cos && !layer.describe(id)) return;
      const rl = parseRemoteCos(st.cos);
      layer.apply(id, avatar, rl, t, rl.hyperGlow && !st.interior ? glowYFor(st.zone, avatar) : 0.04);
    });
    layer.sweep((k) => k === ME);
  });

  // a player who left (or everybody, when we go offline) is no longer visited above: sweep() drops their meshes
  Object.assign(ctx.testApi, {
    remoteSync: {
      sent: () => [...(s.cos ?? [])],
      local: () => localStatusIds(localLook()),
      describe: (id: string) => layer.describe(id === 'me' ? ME : id),
      count: () => layer.count,
    },
  });
}
