// Floating world labels (building names, bus stops). Sprites are created lazily
// for the nearest items only and recycled through a small cache, so hundreds of
// named buildings cost nothing until the player gets close.

import * as THREE from 'three';
import { clamp } from '../core/math.ts';
import { makeTextSprite, type TextSprite } from './textSprite.ts';

export interface LabelItem { id: string; text: string; x: number; y: number; z: number; accent?: string; /** visible range in metres */ range?: number; /** world height (m) when the camera is close; default 0.7 */ minSize?: number; }

const MAX_VISIBLE = 18;
const CACHE_LIMIT = 72;
const REFRESH_S = 0.3;

export class LabelManager {
  readonly group = new THREE.Group();
  private items: LabelItem[] = [];
  private cache = new Map<string, TextSprite>();
  private active: { item: LabelItem; ts: TextSprite }[] = [];
  private timer = REFRESH_S;
  private scratch: { item: LabelItem; d: number }[] = [];

  constructor() { this.group.name = 'labels'; }

  setItems(items: LabelItem[]): void { this.items = items; this.timer = REFRESH_S; }

  /** ref = point labels are selected around (the player); camera drives size/fade. */
  update(dt: number, refX: number, refZ: number, camera: THREE.Camera): void {
    this.timer += dt;
    if (this.timer >= REFRESH_S) { this.timer = 0; this.reselect(refX, refZ); }
    const cp = camera.position;
    for (let i = 0; i < this.active.length; i++) {
      const { item, ts } = this.active[i];
      const d = Math.hypot(item.x - cp.x, item.y - cp.y, item.z - cp.z);
      const range = item.range ?? 230;
      const s = clamp(d * 0.028, item.minSize ?? 0.7, 9);
      ts.sprite.scale.set(s * ts.aspect, s, 1);
      ts.sprite.material.opacity = clamp((range - Math.hypot(item.x - refX, item.z - refZ)) / 50, 0, 1);
    }
  }

  private reselect(x: number, z: number): void {
    const near = this.scratch; near.length = 0;
    for (const item of this.items) {
      const d = Math.hypot(item.x - x, item.z - z);
      if (d < (item.range ?? 230)) near.push({ item, d });
    }
    near.sort((a, b) => a.d - b.d);
    if (near.length > MAX_VISIBLE) near.length = MAX_VISIBLE;
    for (const a of this.active) this.group.remove(a.ts.sprite);
    this.active.length = 0;
    for (const { item } of near) {
      let ts = this.cache.get(item.id);
      if (ts) this.cache.delete(item.id); // re-insert below → most recently used
      else {
        ts = makeTextSprite(item.text, { accent: item.accent });
        ts.sprite.position.set(item.x, item.y, item.z);
      }
      this.cache.set(item.id, ts);
      this.group.add(ts.sprite);
      this.active.push({ item, ts });
    }
    while (this.cache.size > CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value as string;
      this.cache.get(oldest)!.dispose();
      this.cache.delete(oldest);
    }
  }

  dispose(): void {
    for (const ts of this.cache.values()) ts.dispose();
    this.cache.clear(); this.active.length = 0; this.group.clear();
  }
}
