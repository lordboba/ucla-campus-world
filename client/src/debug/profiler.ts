// Microprofiler: what each group of the scene costs to draw. Toggle with ` (the Backquote key), or
// open on load with ?prof.
//
//   `          open / close            1-9  open that group (its sub-groups)
//   Shift+`    pause / resume          0 or Backspace  back up one level
//
// Why ablation instead of GPU timer queries: timers are missing in Safari and on many ANGLE back
// ends, and where they exist on tiled GPUs (Apple silicon, phones) they miss most of the pixel work,
// which runs when a render pass ends (M4 / Chrome: the grass timed at 2.8 ms by
// EXT_disjoint_timer_query_webgl2 takes 13.8 ms of real frame throughput). So while the panel is
// open each frame is drawn three times: whole and untimed (a warm-up that soaks up buffer uploads,
// GPU wake-up and the compositor; without it the first timed render ran up to ~1 ms slow, which
// pushed every group's cost down and the cheap ones below zero), then without one group (timed,
// thrown away), then whole (timed, and the one on screen: the canvas only shows the last render of
// a frame, so nothing flickers). A render is timed from its first WebGL call until a 1-pixel
// readPixels returns, which waits for the GPU to finish it. A group's cost is the median of
// (whole - without it) over its last samples: everything it adds to a frame, i.e. its draws, its
// part of the shadow map, its overdraw and fill. Single samples scatter by about +-2 ms at Retina
// size, so each cost comes with a 95% range (the ± column) and reads ≈0 while it is inside it.
// The "cpu" column is the same difference for the time renderer.render() itself took on the main
// thread (three.js + WebGL calls); the rest of a group's cost is the GPU's.
// Every render is a whole frame through the post chain (perf/postfx.ts), so its passes count too;
// the last one goes through perf.render, so the frame statistics still see one frame per tick.
// Dynamic resolution is held while the panel is open (a thrice-drawn frame would make it drop).
//
// Rows are the scene's top-level objects, keyed by name with ids stripped (the 133 terrain chunks
// are one row), trees and shrubs by detail level, and a group of a few objects (the landmark
// models) one row per object.

import * as THREE from 'three';
import type { Game } from '../core/game.ts';
import { isTyping } from '../player/input.ts';
import { h } from '../ui/dom.ts';
import './profiler.css';

/** Samples kept per row (the median of these is shown; more samples, narrower range). */
const WINDOW = 32;
/** performance.now() is coarsened to 0.1 ms (Chrome without cross-origin isolation): no range is narrower. */
const RESOLUTION = 0.1;
/** A group of at most this many objects opens into one row per object. */
const MAX_SPLIT = 16;
const SHADOW_KEY = '\u0000shadow';

const LABELS: Record<string, string> = {
  ground: 'Terrain + ground', terrain: 'Terrain chunks', 'terrain apron': 'Terrain apron (beyond the map)',
  grass: 'Grass + ground cover', 'carpet lawn': 'Lawn carpet', 'carpet planting': 'Mulch / soil / ivy carpet', 'lawn-clumps': 'Lawn clumps (3D)',
  greenery: 'Trees', shrubs: 'Shrubs', trees: 'Trees (placeholder)',
  buildings: 'Buildings (OSM blocks)', 'chunk walls': 'Walls', 'chunk roofs': 'Roofs',
  landmark: 'Landmark models', 'landmark-foundations': 'Landmark foundations',
  sky: 'Sky dome + shadow catcher', stairs: 'Outdoor stairs', sites: 'Courts, pools, markings',
  labels: 'Name labels', 'bus-stops': 'Bus stops', doors: 'Doors', avatar: 'Your avatar',
  'remote-players': 'Other players', 'waypoint-beacon': 'Waypoint beacon',
};

// ------------------------------------------------------------------ pure helpers (unit tested)

export function isRenderable(o: THREE.Object3D): boolean {
  const r = o as Partial<THREE.Mesh & THREE.Points & THREE.Line & THREE.Sprite>;
  return !!(r.isMesh || r.isPoints || r.isLine || r.isSprite);
}

/** Row key of an object: its name without id segments ("chunk:3,-2:walls" -> "chunk walls"), LOD n for detail levels. */
export function groupKey(o: THREE.Object3D): string {
  if (!o.name) return o.type;
  const lod = /(?:^|[_:\-\s])lod(\d+)/i.exec(o.name);
  if (lod) return `LOD ${lod[1]}`;
  const parts = o.name.split(':').filter((s) => s && !/\d/.test(s));
  return parts.length ? parts.join(' ') : o.type;
}

export function labelOf(key: string): string {
  if (key === SHADOW_KEY) return 'Shadow map pass (overlaps)';
  return LABELS[key] ?? key;
}

export function median(xs: readonly number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface Estimate { value: number; /** 95% half-range of the median */ half: number }

/** Median of the samples and its 95% half-range (robust: from the median absolute deviation); null under 3 samples. */
export function estimate(xs: readonly number[]): Estimate | null {
  if (xs.length < 3) return null;
  const value = median(xs);
  const sigma = 1.4826 * median(xs.map((x) => Math.abs(x - value)));
  return { value, half: Math.max(RESOLUTION, (2 * 1.2533 * sigma) / Math.sqrt(xs.length)) };
}

/** True when the estimate is clear of zero (outside its own range). */
export const significant = (e: Estimate | null): e is Estimate => !!e && Math.abs(e.value) > e.half;

function hasRenderable(o: THREE.Object3D): boolean {
  let found = false;
  o.traverseVisible((x) => { if (!found && isRenderable(x)) found = true; });
  return found;
}

/** Hide every visible renderable under `roots` (lights stay, so no shader recompiles); returns the undo. */
export function hideRenderables(roots: readonly THREE.Object3D[]): () => void {
  const hidden: THREE.Object3D[] = [];
  for (const root of roots) root.traverseVisible((o) => { if (isRenderable(o)) hidden.push(o); });
  for (const o of hidden) o.visible = false;
  return () => { for (const o of hidden) o.visible = true; };
}

export interface Group { key: string; objects: THREE.Object3D[] }

/** The rows one level below `objs`: one per object when there are a few (each landmark), else their visible children grouped by key. */
export function rowsOf(objs: readonly THREE.Object3D[]): Group[] {
  const live = objs.filter((o) => o.visible && hasRenderable(o));
  if (live.length > 1 && live.length <= MAX_SPLIT) {
    const seen = new Map<string, number>();
    return live.map((o) => {
      const base = o.name || o.type, n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return { key: n > 1 ? `${base} #${n}` : base, objects: [o] };
    });
  }
  const map = new Map<string, THREE.Object3D[]>();
  for (const p of live) {
    for (const c of p.children) {
      if (!c.visible || !hasRenderable(c)) continue;
      const k = groupKey(c), list = map.get(k);
      if (list) list.push(c); else map.set(k, [c]);
    }
  }
  return [...map].map(([key, objects]) => ({ key, objects }));
}

/** Objects at a drill path (row keys from the root), or null when the scene no longer has it. */
export function resolvePath(root: THREE.Object3D, path: readonly string[]): THREE.Object3D[] | null {
  let objs: THREE.Object3D[] = [root];
  for (const key of path) {
    const row = rowsOf(objs).find((g) => g.key === key);
    if (!row) return null;
    objs = row.objects;
  }
  return objs;
}

/** The part of WebGLRenderer the measurement uses (a fake in the unit tests). */
export interface RendererLike {
  render(scene: THREE.Object3D, camera: THREE.Camera): void;
  /** The frame's last render, the one left on screen (default: render). */
  present?(scene: THREE.Object3D, camera: THREE.Camera): void;
  /** reset: zero the counters (the perf monitor switches renderer.info.autoReset off). */
  info: { render: { calls: number; triangles: number }; reset?(): void };
  shadowMap: { enabled: boolean; autoUpdate: boolean; needsUpdate: boolean };
}
export interface RenderTiming { total: number; cpu: number; calls: number; tris: number }
/** What to leave out of the first render: some objects, the shadow map pass, or nothing. */
export type Ablation = THREE.Object3D[] | 'shadow' | null;

function timedRender(r: RendererLike, scene: THREE.Object3D, camera: THREE.Camera, sync: () => void, now: () => number, last = false): RenderTiming {
  r.info.reset?.();
  const t0 = now();
  if (last && r.present) r.present(scene, camera); else r.render(scene, camera);
  const t1 = now();
  sync();
  return { total: now() - t0, cpu: t1 - t0, calls: r.info.render.calls, tris: r.info.render.triangles };
}

/**
 * One profiled frame: the whole scene untimed (warm-up), the scene without `ablate` (timed,
 * discarded), then the whole scene (timed; drawn last, so it is the one on screen). `sync` must
 * block until the GPU has finished.
 */
export function profileFrame(r: RendererLike, scene: THREE.Object3D, camera: THREE.Camera, ablate: Ablation, sync: () => void, now: () => number = () => performance.now()): { full: RenderTiming; without: RenderTiming | null } {
  let without: RenderTiming | null = null;
  if (ablate) {
    // uploads, GPU wake-up and the compositor's share land here, not in whichever timed render is first
    r.render(scene, camera);
    sync();
    let undo: () => void;
    if (ablate === 'shadow') {
      const auto = r.shadowMap.autoUpdate;
      r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = false; // keep last frame's map, skip the pass
      undo = () => { r.shadowMap.autoUpdate = auto; };
    } else undo = hideRenderables(ablate);
    try { without = timedRender(r, scene, camera, sync, now); } finally { undo(); }
  } else sync();
  return { full: timedRender(r, scene, camera, sync, now, true), without };
}

class Series {
  total: number[] = []; cpu: number[] = []; calls = 0; tris = 0;
  push(total: number, cpu: number, calls: number, tris: number): void {
    this.total.push(total); this.cpu.push(cpu);
    if (this.total.length > WINDOW) { this.total.shift(); this.cpu.shift(); }
    this.calls = calls; this.tris = tris;
  }
  get n(): number { return this.total.length; }
}

// ------------------------------------------------------------------ the panel

// browsers coarsen performance.now() to 0.1 ms (Chrome, without cross-origin isolation): one decimal is all there is
const fmtMs = (v: number): string => { if (!Number.isFinite(v)) return '…'; const x = Math.round(v * 10) / 10; return (x === 0 ? 0 : x).toFixed(1); };
/** A cost: '…' until there are samples, '≈0' while zero is inside its range. */
const fmtEst = (e: Estimate | null): string => (!e ? '…' : significant(e) ? fmtMs(e.value) : '≈0');
const fmtCount = (v: number): string => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : `${Math.round(v)}`);

export class Profiler {
  readonly el: HTMLElement;
  open = false;
  paused = false;
  private path: string[] = [];
  private sceneId = '';
  private rows: Group[] = [];
  private rowsAt = -Infinity;
  private next = 0;
  private series = new Map<string, Series>();
  private full = new Series();
  private shown: { key: string; drill: boolean }[] = [];
  private uiAt = 0;
  private px = new Uint8Array(4);
  private head: HTMLElement; private frame: HTMLElement; private table: HTMLElement; private cpu: HTMLElement;
  private dt = 1 / 60;
  private drsWasEnabled = true;
  /** The renderer as profileFrame sees it: each render a whole frame through the post chain, the last through perf.render. */
  private readonly view: RendererLike;

  constructor(private game: Game) {
    const r = game.renderer;
    this.view = {
      render: () => game.perf.post.render(this.dt),
      present: () => game.perf.render(this.dt),
      info: r.info, shadowMap: r.shadowMap,
    };
    this.head = h('div', { class: 'prof-head' });
    this.frame = h('div', { class: 'prof-frame' });
    this.table = h('div', { class: 'prof-rows' });
    this.cpu = h('div', { class: 'prof-cpu' });
    this.el = h('div', { class: 'prof hidden', id: 'microprofiler' }, this.head, this.frame, this.table, this.cpu,
      h('div', { class: 'prof-help', text: '± 95% range (narrows as samples come in) · ≈0 within noise · ` close · 1-9 open group · 0 back · Shift+` pause · while open every frame is drawn 3 times' }));
    game.ui.root.append(this.el);
    window.addEventListener('keydown', (e) => this.onKey(e), true);
  }

  setOpen(v: boolean): void {
    if (v === this.open) return;
    this.open = v;
    this.el.classList.toggle('hidden', !v);
    this.game.renderOverride = v ? (scene, camera, dt) => this.render(scene, camera, dt) : null;
    this.game.profileCpu = v;
    // a thrice-drawn frame would make the dynamic resolution drop, changing what is measured: hold the ratio
    const drs = this.game.perf.monitor.drs;
    if (v) { this.drsWasEnabled = drs.enabled; drs.enabled = false; } else drs.enabled = this.drsWasEnabled;
    this.reset();
  }

  private onKey(e: KeyboardEvent): void {
    if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Backquote') {
      e.preventDefault();
      if (e.repeat) return;
      if (e.shiftKey && this.open) { this.paused = !this.paused; this.draw(); } else if (!e.shiftKey) this.setOpen(!this.open);
      return;
    }
    if (!this.open) return;
    if (e.code === 'Digit0' || e.code === 'Backspace') { e.preventDefault(); this.back(); return; }
    const d = /^Digit([1-9])$/.exec(e.code);
    if (d) { const row = this.shown[Number(d[1]) - 1]; if (row?.drill) { e.preventDefault(); this.enter(row.key); } }
  }

  private enter(key: string): void { this.path.push(key); this.reset(); }
  private back(): void { if (this.path.length) { this.path.pop(); this.reset(); } }
  private reset(): void { this.series.clear(); this.full = new Series(); this.rowsAt = -Infinity; this.next = 0; this.uiAt = 0; }

  private sync = (): void => {
    const gl = this.game.renderer.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.px);
  };

  /** Draws the frame in place of perf.render while open (Game.renderOverride). */
  private render(scene: THREE.Scene, camera: THREE.Camera, dt: number): void {
    const r = this.game.renderer;
    this.dt = dt;
    if (this.paused) { this.game.perf.render(dt); this.maybeDraw(); return; }
    if (scene.uuid !== this.sceneId) { this.sceneId = scene.uuid; this.path = []; this.reset(); }
    const t = performance.now();
    if (t - this.rowsAt > 500) {
      const objs = resolvePath(scene, this.path);
      if (!objs) { this.path = []; this.reset(); }
      this.rows = rowsOf(objs ?? [scene]);
      this.rowsAt = t;
    }
    const withShadow = this.path.length === 0 && r.shadowMap.enabled;
    const n = this.rows.length + (withShadow ? 1 : 0);
    const i = n ? this.next++ % n : -1;
    const ablate: Ablation = i < 0 ? null : i < this.rows.length ? this.rows[i].objects : 'shadow';
    const { full, without } = profileFrame(this.view, scene, camera, ablate, this.sync);
    this.full.push(full.total, full.cpu, full.calls, full.tris);
    if (without) {
      const key = i < this.rows.length ? this.rows[i].key : SHADOW_KEY;
      let s = this.series.get(key);
      if (!s) this.series.set(key, s = new Series());
      s.push(full.total - without.total, full.cpu - without.cpu, full.calls - without.calls, full.tris - without.tris);
    }
    this.maybeDraw();
  }

  private maybeDraw(): void {
    const t = performance.now();
    if (t - this.uiAt < 250) return;
    this.uiAt = t;
    this.draw();
  }

  private draw(): void {
    const r = this.game.renderer, canvas = r.domElement;
    const where = ['scene', ...this.path.map(labelOf)].join(' › ');
    this.head.replaceChildren(h('b', { text: 'Microprofiler' }), h('span', { class: 'prof-path', text: where }),
      h('span', { class: this.paused ? 'prof-state paused' : 'prof-state', text: this.paused ? 'paused' : 'live' }));
    const ft = median(this.full.total), fc = median(this.full.cpu);
    this.frame.textContent = `render ${fmtMs(ft)} ms = cpu ${fmtMs(fc)} + gpu wait ${fmtMs(ft - fc)} · ${fmtCount(this.full.calls)} draws · ${fmtCount(this.full.tris)} tris · ${canvas.width}×${canvas.height} @${r.getPixelRatio().toFixed(2)}x`;

    const rows = this.rows.map((g) => { const s = this.series.get(g.key); return { key: g.key, s, e: s ? estimate(s.total) : null, drill: rowsOf(g.objects).length >= 2 }; });
    rows.sort((a, b) => (b.e?.value ?? -1e9) - (a.e?.value ?? -1e9));
    this.shown = rows.slice(0, 9).map((x) => ({ key: x.key, drill: x.drill }));
    const cell = (text: string, cls?: string): HTMLElement => h('span', cls ? { class: cls, text } : { text });
    const lines: HTMLElement[] = [h('div', { class: 'prof-row prof-th' }, cell('#'), cell('group'), cell('ms'), cell('±'), cell('cpu'), cell('%'), cell('draws'), cell('tris'))];
    const line = (num: string, key: string, s: Series | undefined, drill: boolean): HTMLElement => {
      const e = s ? estimate(s.total) : null, c = s ? estimate(s.cpu) : null;
      const pct = significant(e) && e.value > 0 && ft > 0 ? (e.value / ft) * 100 : NaN;
      const el = h('div', { class: drill ? 'prof-row drill' : 'prof-row' },
        cell(num), cell(labelOf(key) + (drill ? ' ›' : ''), 'prof-name'),
        cell(fmtEst(e)), cell(e ? fmtMs(e.half) : '', 'prof-dim'), cell(fmtEst(c), 'prof-dim'),
        cell(Number.isFinite(pct) ? pct.toFixed(0) : ''),
        cell(s ? fmtCount(s.calls) : '', 'prof-dim'), cell(s ? fmtCount(s.tris) : '', 'prof-dim'));
      el.style.setProperty('--w', `${Number.isFinite(pct) ? Math.min(100, pct) : 0}%`);
      if (drill) el.addEventListener('click', () => this.enter(key));
      return el;
    };
    rows.forEach((x, k) => lines.push(line(k < 9 ? String(k + 1) : '', x.key, x.s, x.drill)));
    const sh = this.series.get(SHADOW_KEY);
    if (sh) lines.push(line('', SHADOW_KEY, sh, false));
    // what no row accounts for: the frame minus every row's cost (ranges add in quadrature)
    if (rows.length && rows.every((x) => x.e) && Number.isFinite(ft)) {
      const sum = rows.reduce((a, x) => a + x.e!.value, 0), half = Math.sqrt(rows.reduce((a, x) => a + x.e!.half ** 2, 0));
      const rest: Estimate = { value: ft - sum, half }, pct = significant(rest) && rest.value > 0 ? (rest.value / ft) * 100 : NaN;
      lines.push(h('div', { class: 'prof-row prof-rest' }, cell(''), cell('rest: clear, MSAA, overlaps', 'prof-name'), cell(fmtEst(rest)), cell(fmtMs(half), 'prof-dim'), cell(''), cell(Number.isFinite(pct) ? pct.toFixed(0) : ''), cell(''), cell('')));
    }
    if (this.path.length) {
      const up = h('div', { class: 'prof-row drill prof-back' }, cell('0'), cell('‹ back', 'prof-name'), cell(''), cell(''), cell(''), cell(''), cell(''), cell(''));
      up.addEventListener('click', () => this.back());
      lines.push(up);
    }
    this.table.replaceChildren(...lines);
    const c = this.game.cpuTimes;
    this.cpu.textContent = `cpu tick: player ${fmtMs(c.player)} · scene ${fmtMs(c.scene)} · network ${fmtMs(c.network)} · systems ${fmtMs(c.systems)} · ui ${fmtMs(c.ui)} · sky ${fmtMs(c.sky)} ms`;
  }
}
