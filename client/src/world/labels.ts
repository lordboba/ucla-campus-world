// Floating world labels (building names, bus stops). Sprites are created lazily
// for the nearest items only and recycled through a small cache, so hundreds of
// named buildings cost nothing until the player gets close. A label only shows
// while its spot is in the camera's line of sight (see setSight); it fades in
// and out instead of popping.

import * as THREE from 'three';
import { clamp } from '../core/math.ts';
import { makeTextSprite, type TextSprite } from './textSprite.ts';

export interface LabelItem { id: string; text: string; x: number; y: number; z: number; accent?: string; /** visible range in metres */ range?: number; /** world height (m) when the camera is close; default 0.7 */ minSize?: number; /** collider ref of the label's own building, if any */ ref?: number; }

/** True when the camera at `cam` can see the label's spot. */
export type SightTest = (item: LabelItem, cam: THREE.Vector3) => boolean;

const MAX_VISIBLE = 18;
const CACHE_LIMIT = 72;
const REFRESH_S = 0.3;
const FADE_PER_S = 5;
const NO_BOXES: ReadonlyArray<readonly [number, number, number, number]> = [];

/**
 * Screen areas (normalised device coordinates: x0, y0, x1, y1 with y up, each -1 .. 1) that world labels keep out
 * of - the HUD's location line and the minimap. Game sets it; a label whose anchor is inside one fades out.
 */
export type LabelKeepOut = () => ReadonlyArray<readonly [number, number, number, number]>;
let keepOut: LabelKeepOut | null = null;
export function setLabelKeepOut(fn: LabelKeepOut | null): void { keepOut = fn; }
const ndc = new THREE.Vector3();

export class LabelManager {
  readonly group = new THREE.Group();
  private items: LabelItem[] = [];
  private cache = new Map<string, TextSprite>();
  /** fade: 0 hidden … 1 fully shown; moves towards `seen`. */
  private active: { item: LabelItem; ts: TextSprite; seen: boolean; fade: number }[] = [];
  private sight: SightTest = () => true;
  private timer = REFRESH_S;
  private scratch: { item: LabelItem; d: number }[] = [];

  constructor() { this.group.name = 'labels'; }

  setItems(items: LabelItem[]): void { this.items = items; this.timer = REFRESH_S; }

  /** Hide labels the camera has no line of sight to (default: everything is in sight). */
  setSight(test: SightTest): void { this.sight = test; }

  /** ref = point labels are selected around (the player); camera drives size/fade. */
  update(dt: number, refX: number, refZ: number, camera: THREE.Camera): void {
    this.timer += dt;
    const cp = camera.position;
    if (this.timer >= REFRESH_S) { this.timer = 0; this.reselect(refX, refZ, cp); }
    const boxes = keepOut?.() ?? NO_BOXES;
    for (let i = 0; i < this.active.length; i++) {
      const a = this.active[i], { item, ts } = a;
      let shown = a.seen;
      if (shown && boxes.length) {
        ndc.set(item.x, item.y, item.z).project(camera);
        if (ndc.z < 1) for (const b of boxes) if (ndc.x > b[0] && ndc.x < b[2] && ndc.y > b[1] && ndc.y < b[3]) { shown = false; break; }
      }
      a.fade = clamp(a.fade + (shown ? dt : -dt) * FADE_PER_S, 0, 1);
      const d = Math.hypot(item.x - cp.x, item.y - cp.y, item.z - cp.z);
      const range = item.range ?? 230;
      const s = clamp(d * 0.028, item.minSize ?? 0.7, 9);
      ts.sprite.scale.set(s * ts.aspect, s, 1);
      ts.sprite.material.opacity = a.fade * clamp((range - Math.hypot(item.x - refX, item.z - refZ)) / 50, 0, 1);
      ts.sprite.visible = a.fade > 0;
    }
  }

  private reselect(x: number, z: number, cam: THREE.Vector3): void {
    const near = this.scratch; near.length = 0;
    for (const item of this.items) {
      const d = Math.hypot(item.x - x, item.z - z);
      if (d < (item.range ?? 230)) near.push({ item, d });
    }
    near.sort((a, b) => a.d - b.d);
    if (near.length > MAX_VISIBLE) near.length = MAX_VISIBLE;
    const fades = new Map(this.active.map((a) => [a.item.id, a.fade]));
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
      this.active.push({ item, ts, seen: this.sight(item, cam), fade: fades.get(item.id) ?? 0 });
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
