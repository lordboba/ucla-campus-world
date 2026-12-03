// PerfSystem: the one object the Game talks to. Owns the PostPipeline, the PerfMonitor (frame stats +
// dynamic resolution + downgrade suggestion) and the debug overlay, and applies QualitySettings to the renderer.

import type * as THREE from 'three';
import { PerfMonitor, type PerfMonitorOptions } from './monitor.ts';
import { createPerfOverlay, type PerfOverlay } from './overlay.ts';
import { PostPipeline, applyRendererSettings, type PostPipelineOptions, type PostStatus } from './postfx.ts';
import type { PerfReport } from './frameStats.ts';
import { cloneSettings, type QualityPreset, type QualitySettings } from './settings.ts';

export interface PerfSystemOptions {
  settings: QualitySettings;
  /** Default: window.devicePixelRatio. */
  devicePixelRatio?: number;
  /** The pixel ratio changed (dynamic resolution): run the game's resize path (camera aspect is unaffected,
   *  but anything sized in device pixels must follow). The renderer + composer are already updated. */
  onPixelRatio?: (ratio: number) => void;
  /** Sustained overload at minimum resolution; show a toast offering `lower` (null = already lowest). */
  onSuggestDowngrade?: (current: QualityPreset, lower: QualityPreset | null) => void;
  /** Show the overlay from the start (`overlayRequested(location.search)`). */
  overlay?: boolean;
  /** Overlay toggle key (KeyboardEvent.code), null = none. Default 'F3'. */
  overlayKey?: string | null;
  overlayParent?: HTMLElement;
  post?: PostPipelineOptions;
  drs?: PerfMonitorOptions['drs'];
  /** Clock in ms. Default performance.now. */
  now?: () => number;
}

export class PerfSystem {
  readonly post: PostPipeline;
  readonly monitor: PerfMonitor;
  readonly overlay: PerfOverlay;
  private current: QualitySettings;
  private lastFrameAt = -1;
  /** performance.now() right after the very first frame was submitted (ms since navigation start); null before it. */
  firstFrameAt: number | null = null;
  private ready = false;
  private dpr: number;
  private readonly now: () => number;

  constructor(readonly renderer: THREE.WebGLRenderer, private readonly opts: PerfSystemOptions) {
    this.current = cloneSettings(opts.settings);
    this.now = opts.now ?? (() => performance.now());
    applyRendererSettings(renderer, this.current);
    this.post = new PostPipeline(renderer, this.current, opts.post);
    this.dpr = opts.devicePixelRatio ?? currentDpr();
    this.monitor = new PerfMonitor(this.current, {
      devicePixelRatio: this.dpr,
      info: renderer.info,
      drs: opts.drs,
      getPostStatus: () => this.post.getStatus(),
      // not forwarded during construction: the integrator's handler typically touches `game.perf`, which is
      // not assigned yet at that point
      onPixelRatio: (r) => { this.post.setPixelRatio(r); if (this.ready) this.opts.onPixelRatio?.(r); },
      onSuggestDowngrade: (cur, lower) => this.opts.onSuggestDowngrade?.(cur, lower),
    });
    this.overlay = createPerfOverlay(() => this.monitor.getReport(), { parent: opts.overlayParent, toggleKey: opts.overlayKey, visible: opts.overlay });
    this.ready = true;
  }

  get settings(): QualitySettings { return this.current; }
  get pixelRatio(): number { return this.monitor.pixelRatio; }

  /** Apply new settings (preset switch, panel change, URL override). Other modules read `settings` or get
   *  them from the integrator's own change event. */
  setSettings(settings: QualitySettings, devicePixelRatio?: number): void {
    this.current = cloneSettings(settings);
    applyRendererSettings(this.renderer, this.current);
    this.post.setSettings(this.current);
    if (devicePixelRatio !== undefined) this.dpr = devicePixelRatio;
    this.monitor.setSettings(this.current, this.dpr);
  }

  /** Scene switch: back in a scene shown before, the resolution it had settled on there (PerfMonitor.setScene). */
  setScene(scene: THREE.Scene, camera: THREE.Camera): void {
    this.post.setScene(scene, camera);
    this.monitor.setScene(scene);
  }

  /** Tone mapping the shown scene asks for (GameScene.toneMapping); null = the `toneMapping` setting decides. */
  setSceneToneMapping(mode: THREE.ToneMapping | null): void { this.post.setSceneToneMapping(mode); }

  /** Canvas CSS size changed (call after renderer.setSize(w, h, false)). */
  setSize(width: number, height: number): void {
    this.post.setSize(width, height);
    // window moved to another monitor / browser zoom: the native ratio caps the preset maximum
    if (this.opts.devicePixelRatio === undefined) {
      const dpr = currentDpr();
      if (dpr !== this.dpr) { this.dpr = dpr; this.monitor.setSettings(this.current, dpr); }
    }
  }

  /**
   * Render the frame through the chain and account for it. `dt` in seconds (only used by time-based passes).
   * `measured` false: a frame drawn on a throttled schedule (Game's start screen backdrop while loading), left out of
   * the frame statistics and the resolution controller; the next measured frame starts a fresh interval.
   */
  render(dt = 1 / 60, measured = true): void {
    const t = this.now();
    this.monitor.beginFrame();
    this.post.render(dt);
    if (this.firstFrameAt === null) this.firstFrameAt = this.stampFirstFrame();
    if (measured && this.lastFrameAt >= 0) this.monitor.endFrame(t - this.lastFrameAt);
    this.lastFrameAt = measured ? t : -1;
    this.overlay.update(t);
  }

  /** One-time: wait for the GPU to finish the first frame (a 1-pixel read-back), so the time is when the frame
   *  really existed and not when its commands were queued. */
  private stampFirstFrame(): number {
    try {
      const gl = this.renderer.getContext();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // whatever target is bound: only the wait matters
    } catch { /* timing only */ }
    return this.now();
  }

  getReport(): PerfReport { return this.monitor.getReport(); }
  getPostStatus(): PostStatus { return this.post.getStatus(); }

  dispose(): void {
    this.ready = false;
    this.overlay.dispose();
    this.post.dispose();
    this.renderer.info.autoReset = true;
  }
}

function currentDpr(): number {
  const d = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
  return Number.isFinite(d) && d > 0 ? d : 1;
}

/** Read the navigator fields `detectPreset` uses (browser only; safe when APIs are missing). */
export function readNavigator(): import('./settings.ts').NavigatorLike {
  if (typeof navigator === 'undefined') return {};
  const n = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } };
  let coarse: boolean | undefined;
  try { coarse = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)').matches : undefined; } catch { coarse = undefined; }
  return { userAgent: n.userAgent, maxTouchPoints: n.maxTouchPoints, deviceMemory: n.deviceMemory, hardwareConcurrency: n.hardwareConcurrency, userAgentData: n.userAgentData, coarsePointer: coarse };
}

/** Read the renderer capabilities `detectPreset` uses. */
export function readRendererCaps(renderer: THREE.WebGLRenderer): import('./settings.ts').RendererCapsLike {
  const gl = renderer.getContext();
  let rendererString = '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    rendererString = String((ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) ?? '');
  } catch { rendererString = ''; }
  return { maxTextureSize: renderer.capabilities.maxTextureSize, rendererString, isWebGL2: renderer.capabilities.isWebGL2 };
}

/** localStorage, or null when it is unavailable / blocked. */
export function safeLocalStorage(): import('./settings.ts').StorageLike | null {
  try {
    const s = window.localStorage;
    const k = '__ucw_probe__';
    s.setItem(k, '1'); s.removeItem(k);
    return s;
  } catch { return null; }
}
