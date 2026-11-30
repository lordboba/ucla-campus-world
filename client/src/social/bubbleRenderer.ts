// DOM renderer for BubbleModel: one absolutely positioned element per visible bubble, projected over the speaker's
// head each frame. Text only ever goes through textContent.
import * as THREE from 'three';
import { BubbleModel, estimateBubbleSize, type Bubble, type BubbleAnchor } from './bubbles.ts';
import { el, ensureSocialStyles } from './styles.ts';

/** Writes the world position of the point a speaker's bubbles hang from (above the head); false = not in this scene. */
export type BubbleAnchorFn = (owner: string, out: THREE.Vector3) => boolean;

interface Entry { el: HTMLDivElement; width: number; height: number; seen: number; a: number; x: number; y: number; s: number; shown: boolean }

export class BubbleRenderer {
  readonly root: HTMLDivElement;
  private entries = new Map<number, Entry>();
  private v = new THREE.Vector3();
  private anchor: BubbleAnchor = { x: 0, y: 0, dist: 0, visible: false };
  private camera: THREE.Camera | null = null;
  private anchorFn: BubbleAnchorFn | null = null;
  private w = 1; private h = 1; private frame = 0;
  private size = { width: 0, height: 0 };

  constructor(parent: HTMLElement, readonly model: BubbleModel) {
    ensureSocialStyles();
    this.root = el('div', 'so-root so-bubbles');
    parent.appendChild(this.root);
  }

  private anchorOf = (owner: string): BubbleAnchor | null => {
    const cam = this.camera!, v = this.v;
    if (!this.anchorFn!(owner, v)) return null;
    const a = this.anchor;
    a.dist = v.distanceTo(cam.position);
    v.project(cam);
    a.visible = v.z > -1 && v.z < 1 && v.x > -1.15 && v.x < 1.15 && v.y > -1.1 && v.y < 1.3;
    a.x = (v.x * 0.5 + 0.5) * this.w; a.y = (-v.y * 0.5 + 0.5) * this.h;
    return a;
  };

  private measure = (b: Bubble): { width: number; height: number } => {
    const e = this.entries.get(b.id);
    if (e) { this.size.width = e.width; this.size.height = e.height; return this.size; }
    return estimateBubbleSize(b);
  };

  private entryFor(b: Bubble): Entry {
    let e = this.entries.get(b.id);
    if (!e) {
      const d = el('div', `so-bubble${b.kind === 'quick' ? ' so-quickchat' : b.kind === 'emote' ? ' so-emote' : ''}`, b.lines.join('\n'));
      this.root.appendChild(d);
      e = { el: d, width: d.offsetWidth || estimateBubbleSize(b).width, height: (d.offsetHeight || estimateBubbleSize(b).height) + 6, seen: 0, a: -1, x: NaN, y: NaN, s: -1, shown: false };
      this.entries.set(b.id, e);
    }
    return e;
  }

  /**
   * Call once per frame after the camera moved. `viewport` is the size of `parent` in CSS pixels.
   * camera.matrixWorldInverse must be current (it is after a render; call camera.updateMatrixWorld() otherwise).
   */
  update(nowMs: number, camera: THREE.Camera, viewport: { width: number; height: number }, anchorFn: BubbleAnchorFn): void {
    this.camera = camera; this.anchorFn = anchorFn; this.w = viewport.width; this.h = viewport.height;
    const frame = ++this.frame;
    for (const b of this.model.all()) if (b.dieMs > nowMs) this.entryFor(b);          // create + measure before layout
    const placed = this.model.layout(nowMs, this.anchorOf, this.measure);
    for (let i = 0; i < placed.length; i++) {
      const p = placed[i], e = this.entries.get(p.bubble.id);
      if (!e) continue;
      e.seen = frame;
      // write styles only when the rounded values changed: a still scene costs no strings and no style recalcs
      const s = e.el.style;
      const a = Math.round(p.alpha * 50) / 50, x = Math.round((p.x - e.width / 2) * 2) / 2, y = Math.round((p.y - e.height + 6) * 2) / 2, sc = Math.round(p.scale * 200) / 200;
      if (a !== e.a) { e.a = a; s.opacity = String(a); }
      if (x !== e.x || y !== e.y || sc !== e.s) { e.x = x; e.y = y; e.s = sc; s.transform = `translate(${x}px, ${y}px) scale(${sc})`; }
      if (!e.shown) { e.shown = true; s.visibility = 'visible'; }
    }
    for (const [id, e] of this.entries) {
      if (e.seen === frame) continue;
      if (e.shown) { e.shown = false; e.el.style.visibility = 'hidden'; }
      let alive = false;
      for (const b of this.model.all()) if (b.id === id) { alive = true; break; }
      if (!alive) { e.el.remove(); this.entries.delete(id); }
    }
  }

  /** Number of bubble elements currently shown. */
  get visibleCount(): number { let n = 0; for (const e of this.entries.values()) if (e.seen === this.frame) n++; return n; }

  dispose(): void { this.entries.clear(); this.root.remove(); }
}
