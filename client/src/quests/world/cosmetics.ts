// Equipped quest cosmetics made VISIBLE on avatars (local player and remotes): a title tag over the head, a
// simple hat (accessory), a fading trail ribbon, and the grapple-line colour for the traversal feature.
// Cosmetic only by construction: this file reads reward ids and adds display objects, nothing else.
//
//   const layer = new CosmeticsLayer({ trailParent: () => game.remotes.group, makeLabel });
//   every frame, per avatar:  layer.apply(key, avatarGroup, rewardIds, visible, dt);   then  layer.sweep();
//
// Cost per decorated avatar: title 1 draw call, hat 1, trail 1 (only while moving). Objects are built when an
// avatar's set of ids changes and disposed when the avatar is gone (sweep) or the set shrinks.
import * as THREE from 'three';
import { getReward } from '../../../../shared/quests.ts';
import type { CosmeticReward, CosmeticSlot } from '../../../../shared/quests.ts';
import { createAccessory, createTrailRibbon } from './extras.ts';
import type { TrailRibbon } from './extras.ts';
import type { QuestProp } from './props.ts';

export interface LabelSprite { object: THREE.Object3D; dispose(): void }

export interface CosmeticsLayerOptions {
  /** World-space parent (at the origin) of the scene the avatars are in, for trail ribbons; null = no trails now. */
  trailParent(): THREE.Object3D | null;
  /** A small billboard label (the game's text sprite). `accent` is a hex colour. */
  makeLabel(text: string, accent: string): LabelSprite;
  /** Height of the title above the avatar's feet (remote avatars carry a name tag at 2.25 m). */
  titleY?: number;
}

interface Entry {
  sig: string; seen: boolean; avatar: THREE.Object3D;
  title: LabelSprite | null; hat: QuestProp | null; trail: TrailRibbon | null; badge: LabelSprite | null; badgeText: string;
}

/** At most one reward per slot, in the order given; unknown ids are ignored. */
export function rewardsBySlot(ids: readonly string[] | undefined | null): Partial<Record<CosmeticSlot, CosmeticReward>> {
  const out: Partial<Record<CosmeticSlot, CosmeticReward>> = {};
  if (!Array.isArray(ids)) return out;
  for (const id of ids.slice(0, 8)) {
    const r = typeof id === 'string' ? getReward(id) : undefined;
    if (r && out[r.slot] === undefined) out[r.slot] = r;
  }
  return out;
}

/** Hex colour of the grapple-line cosmetic among these reward ids, or null (traversal draws its default line). */
export function lineColorOf(ids: readonly string[] | undefined | null): string | null {
  return rewardsBySlot(ids)['line-color']?.color ?? null;
}

export class CosmeticsLayer {
  private readonly entries = new Map<string, Entry>();
  private readonly titleY: number;
  constructor(private readonly opts: CosmeticsLayerOptions) { this.titleY = opts.titleY ?? 2.62; }

  get count(): number { return this.entries.size; }
  has(key: string): boolean { return this.entries.has(key); }
  /** What is shown for an avatar (tests): { title, accessory, trail, badge }. */
  describe(key: string): { title: string | null; accessory: string | null; trail: string | null; badge: string | null } | null {
    const e = this.entries.get(key);
    if (!e) return null;
    const r = rewardsBySlot(e.sig ? e.sig.split('|') : []);
    return { title: e.title ? r.title?.name ?? null : null, accessory: e.hat ? r.accessory?.id ?? null : null, trail: e.trail ? r.trail?.id ?? null : null, badge: e.badge ? e.badgeText : null };
  }

  /**
   * Call every frame for every avatar that may wear something. `badge` is an optional short role label
   * (e.g. "IT" during Bruin Bear Tag) shown above the title. Cheap when nothing changed.
   */
  apply(key: string, avatar: THREE.Object3D, rewardIds: readonly string[] | undefined | null, visible: boolean, dt: number, badge: string | null = null, titleY = this.titleY): void {
    const sig = Array.isArray(rewardIds) ? rewardIds.join('|') : '';
    let e = this.entries.get(key);
    if (!e) {
      if (sig === '' && badge === null) return;
      e = { sig: '\u0000', seen: true, avatar, title: null, hat: null, trail: null, badge: null, badgeText: '' };
      this.entries.set(key, e);
    }
    e.seen = true;
    if (e.sig !== sig || e.avatar !== avatar) {
      this.strip(e);
      e.sig = sig; e.avatar = avatar;
      const r = rewardsBySlot(rewardIds);
      if (r.title) {
        e.title = this.opts.makeLabel(r.title.name, '#ffd100');
        e.title.object.position.y = titleY;
        avatar.add(e.title.object);
      }
      if (r.accessory) { e.hat = createAccessory(r.accessory.id, r.accessory.color); avatar.add(e.hat.object); }
      if (r.trail) e.trail = createTrailRibbon(r.trail.color ?? '#ffd100');
    }
    if ((badge ?? '') !== e.badgeText || (e.badge && e.badge.object.parent !== avatar)) {
      if (e.badge) { e.badge.object.removeFromParent(); e.badge.dispose(); e.badge = null; }
      e.badgeText = badge ?? '';
      if (badge !== null) {
        e.badge = this.opts.makeLabel(badge, '#ff5a4d');
        e.badge.object.position.y = titleY + (e.title ? 0.4 : 0);
        avatar.add(e.badge.object);
      }
    }
    if (e.trail) {
      const parent = this.opts.trailParent();
      if (parent && e.trail.object.parent !== parent) { e.trail.clear(); parent.add(e.trail.object); }
      const p = avatar.position;
      e.trail.track(p.x, p.y, p.z, dt, visible && parent !== null);
    }
  }

  /** Show / hide the labels (title, badge) of one avatar - the local player's when the camera is right behind the head. */
  setLabelsVisible(key: string, visible: boolean): void {
    const e = this.entries.get(key);
    if (!e) return;
    if (e.title) e.title.object.visible = visible;
    if (e.badge) e.badge.object.visible = visible;
  }

  /** Drop the decorations of avatars that were not passed to apply() since the last sweep. */
  sweep(): void {
    for (const [key, e] of this.entries) {
      if (e.seen) { e.seen = false; continue; }
      this.strip(e);
      if (e.badge) { e.badge.object.removeFromParent(); e.badge.dispose(); }
      this.entries.delete(key);
    }
  }

  dispose(): void { for (const e of this.entries.values()) { this.strip(e); if (e.badge) { e.badge.object.removeFromParent(); e.badge.dispose(); } } this.entries.clear(); }

  private strip(e: Entry): void {
    if (e.title) { e.title.object.removeFromParent(); e.title.dispose(); e.title = null; }
    if (e.hat) { e.hat.object.removeFromParent(); e.hat.dispose(); e.hat = null; }
    if (e.trail) { e.trail.object.removeFromParent(); e.trail.dispose(); e.trail = null; }
  }
}
