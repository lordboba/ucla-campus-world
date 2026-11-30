// Photo mode: free camera, HUD hidden, composition grid, tone filters (CSS on the canvas while framing, the same
// filter string on a 2D canvas for the capture — no post-processing changes), optional tilt-shift blur and caption
// stamp, capture to PNG (render one frame, read it back in the same task: no preserveDrawingBuffer) and
// download / share. The camera maths lives in photoCamera.ts (pure).
import * as THREE from 'three';
import {
  GRID_KINDS, PHOTO_FILTERS, PHOTO_LIMITS, emptyPhotoInput, gridLines, photoCamEuler, photoCamFrom, photoCaption, photoFileName, stepPhotoCam,
  toneToCssFilter, type GridKind, type PhotoCamInput, type PhotoCamState, type PhotoFilter,
} from './photoCamera.ts';
import { el, ensureSocialStyles } from './styles.ts';

export interface PhotoHost {
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  /** Where the photo UI is mounted (e.g. game.ui.root or document.body). */
  uiRoot: HTMLElement;
  /** Render ONE frame with the game's normal pipeline right now (default: renderer.render(scene(), camera)). */
  renderFrame?: () => void;
  scene?: () => THREE.Scene;
  /** Show / hide the game HUD. */
  setHudVisible?: (visible: boolean) => void;
  /** Block gameplay input while photo mode is open (game.blockInput('photo', b)). */
  blockInput?: (blocked: boolean) => void;
  /** Freeze / unfreeze avatar animation ("pose freeze"): the integrator skips Avatar.update / emote time while frozen. */
  setFrozen?: (frozen: boolean) => void;
  /** Leash anchor: the player's head position. */
  anchor: () => readonly [number, number, number];
  groundAt?: (x: number, z: number) => number;
  ceilingAt?: (x: number, z: number) => number;
  /** "Royce Hall", "Bruin Plaza", ... for the caption and the file name. */
  placeName?: () => string | null;
  /** Epoch ms for the caption (default Date.now(); pass the server clock). */
  now?: () => number;
  onExit?: () => void;
}

export interface PhotoSettings { filter: string; grid: GridKind; tiltShift: boolean; caption: boolean; frozen: boolean; uiHidden: boolean }

type Axis = 'forward' | 'right' | 'up' | 'roll';
const KEYMAP: Record<string, [Axis, number]> = {
  KeyW: ['forward', 1], KeyS: ['forward', -1], KeyD: ['right', 1], KeyA: ['right', -1], KeyE: ['up', 1], KeyQ: ['up', -1],
  Space: ['up', 1], KeyC: ['roll', 1], KeyZ: ['roll', -1], ArrowUp: ['forward', 1], ArrowDown: ['forward', -1], ArrowRight: ['right', 1], ArrowLeft: ['right', -1],
};

/** Draw the caption stamp onto a 2D canvas (bottom-left). Exported for the harness / tests with a canvas. */
export function drawCaption(g: CanvasRenderingContext2D, w: number, h: number, place: string | null, epochMs: number): void {
  const c = photoCaption(place, epochMs), s = Math.max(1, Math.min(w, h) / 720);
  const pad = 14 * s, x = 22 * s, lineH = 17 * s, titleH = 22 * s;
  g.save();
  g.font = `700 ${Math.round(17 * s)}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  let tw = g.measureText(c.title).width;
  g.font = `500 ${Math.round(13 * s)}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  for (const l of c.lines) tw = Math.max(tw, g.measureText(l).width);
  const bh = pad * 1.4 + titleH + c.lines.length * lineH, by = h - 22 * s - bh;
  g.fillStyle = 'rgba(10, 18, 30, 0.55)'; g.fillRect(x, by, tw + pad * 2, bh);
  g.fillStyle = '#ffd100'; g.fillRect(x, by, 3 * s, bh);
  g.textBaseline = 'top';
  g.font = `700 ${Math.round(17 * s)}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  g.fillText(c.title, x + pad, by + pad * 0.7);
  g.fillStyle = '#f3f6fa';
  g.font = `500 ${Math.round(13 * s)}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  c.lines.forEach((l, i) => g.fillText(l, x + pad, by + pad * 0.7 + titleH + i * lineH));
  g.restore();
}

export class PhotoMode {
  readonly settings: PhotoSettings = { filter: 'none', grid: 'thirds', tiltShift: false, caption: true, frozen: false, uiHidden: false };
  /** Current free-camera state (valid while active). */
  cam: PhotoCamState = photoCamFrom([0, 0, 0], 0, 0);
  private isActive = false;
  private input: PhotoCamInput = emptyPhotoInput();
  private keys = new Set<string>();
  private root: HTMLDivElement | null = null;
  private grid: SVGSVGElement | null = null;
  private vignette: HTMLDivElement | null = null; private dofTop: HTMLDivElement | null = null; private dofBottom: HTMLDivElement | null = null;
  private captionEl: HTMLDivElement | null = null; private flash: HTMLDivElement | null = null;
  private fovInput: HTMLInputElement | null = null; private rollInput: HTMLInputElement | null = null;
  private saved = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 50, filter: '' };
  private euler: [number, number, number] = [0, 0, 0];
  private anchor: [number, number, number] = [0, 0, 0];
  private bounds: { anchor: [number, number, number]; groundAt?: (x: number, z: number) => number; ceilingAt?: (x: number, z: number) => number };
  private drag = { id: -1, x: 0, y: 0 };
  private pad = { id: -1, cx: 0, cy: 0, fx: 0, fy: 0, knob: null as HTMLElement | null };
  private lookDX = 0; private lookDY = 0; private zoomImpulse = 0; private touchUp = 0;
  private unbind: (() => void)[] = [];
  private captionTimer = 0;

  constructor(private host: PhotoHost) {
    this.bounds = { anchor: this.anchor, groundAt: host.groundAt, ceilingAt: host.ceilingAt };
  }

  get active(): boolean { return this.isActive; }
  private filterDef(): PhotoFilter { return PHOTO_FILTERS.find((f) => f.id === this.settings.filter) ?? PHOTO_FILTERS[0]; }

  /** Enter photo mode from the current game camera. While `active`, the game must not move the camera itself. */
  enter(): void {
    if (this.isActive) return;
    ensureSocialStyles();
    const cam = this.host.camera;
    this.isActive = true;
    this.saved.pos.copy(cam.position); this.saved.quat.copy(cam.quaternion); this.saved.fov = cam.fov;
    this.saved.filter = this.host.renderer.domElement.style.filter;
    const e = new THREE.Euler().setFromQuaternion(cam.quaternion, 'YXZ');
    this.cam = photoCamFrom([cam.position.x, cam.position.y, cam.position.z], e.y, e.x, cam.fov);
    this.host.setHudVisible?.(false);
    this.host.blockInput?.(true);
    this.buildUi();
    this.bindInput();
    this.applySettings();
    this.apply();
  }

  /** Leave photo mode: restores the camera, the HUD, the canvas filter and un-freezes. */
  exit(): void {
    if (!this.isActive) return;
    this.isActive = false;
    for (const u of this.unbind) u();
    this.unbind.length = 0; this.keys.clear();
    window.clearInterval(this.captionTimer);
    const cam = this.host.camera;
    cam.position.copy(this.saved.pos); cam.quaternion.copy(this.saved.quat); cam.fov = this.saved.fov; cam.updateProjectionMatrix();
    this.host.renderer.domElement.style.filter = this.saved.filter;
    if (this.settings.frozen) { this.settings.frozen = false; this.host.setFrozen?.(false); }
    this.settings.uiHidden = false;
    this.root?.remove(); this.root = null;
    this.host.setHudVisible?.(true);
    this.host.blockInput?.(false);
    this.host.onExit?.();
  }

  toggle(): void { if (this.isActive) this.exit(); else this.enter(); }

  // ------------------------------------------------------------ settings
  set<K extends keyof PhotoSettings>(key: K, value: PhotoSettings[K]): void {
    if (key === 'frozen' && this.settings.frozen !== value) this.host.setFrozen?.(value as boolean);
    this.settings[key] = value;
    this.applySettings();
  }
  setFov(deg: number): void { this.cam.fov = Math.max(PHOTO_LIMITS.minFov, Math.min(PHOTO_LIMITS.maxFov, deg)); this.syncSliders(); }
  setRoll(rad: number): void { this.cam.roll = Math.max(-PHOTO_LIMITS.maxRoll, Math.min(PHOTO_LIMITS.maxRoll, rad)); this.syncSliders(); }

  private syncSliders(): void {
    if (this.fovInput && document.activeElement !== this.fovInput) this.fovInput.value = String(Math.round(this.cam.fov));
    if (this.rollInput && document.activeElement !== this.rollInput) this.rollInput.value = String(Math.round(THREE.MathUtils.radToDeg(this.cam.roll)));
  }

  private applySettings(): void {
    if (!this.root) return;
    const s = this.settings, f = this.filterDef();
    this.host.renderer.domElement.style.filter = toneToCssFilter(f.tone);
    if (this.vignette) this.vignette.style.background = f.tone.vignette > 0 ? `radial-gradient(ellipse at center, rgba(0,0,0,0) 52%, rgba(0,0,0,${(f.tone.vignette * 0.85).toFixed(2)}) 100%)` : 'none';
    this.dofTop?.classList.toggle('so-hidden', !s.tiltShift); this.dofBottom?.classList.toggle('so-hidden', !s.tiltShift);
    this.captionEl?.classList.toggle('so-hidden', !s.caption);
    this.root.classList.toggle('so-hide-ui', s.uiHidden);
    if (this.grid) {
      while (this.grid.firstChild) this.grid.firstChild.remove();
      for (const l of gridLines(s.uiHidden ? 'off' : s.grid)) {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', String(l.x1 * 100)); line.setAttribute('y1', String(l.y1 * 100)); line.setAttribute('x2', String(l.x2 * 100)); line.setAttribute('y2', String(l.y2 * 100));
        this.grid.appendChild(line);
      }
    }
    const fs = this.root.querySelector<HTMLSelectElement>('select[data-ctl=filter]'), gs = this.root.querySelector<HTMLSelectElement>('select[data-ctl=grid]');
    if (fs && fs.value !== s.filter) fs.value = s.filter;
    if (gs && gs.value !== s.grid) gs.value = s.grid;
    this.root.querySelectorAll<HTMLElement>('[data-toggle]').forEach((b) => b.classList.toggle('so-on', !!s[b.dataset.toggle as keyof PhotoSettings]));
    this.refreshCaption();
  }

  private refreshCaption(): void {
    if (!this.captionEl) return;
    const c = photoCaption(this.host.placeName?.() ?? null, this.host.now?.() ?? Date.now());
    this.captionEl.textContent = '';
    this.captionEl.appendChild(el('b', undefined, c.title));
    for (const l of c.lines) this.captionEl.appendChild(el('div', undefined, l));
  }

  // ------------------------------------------------------------ UI
  private buildUi(): void {
    const root = el('div', 'so-root so-photo'); this.root = root;
    const grid = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    grid.setAttribute('class', 'so-photo-grid'); grid.setAttribute('viewBox', '0 0 100 100'); grid.setAttribute('preserveAspectRatio', 'none');
    this.grid = grid;
    this.vignette = el('div', 'so-photo-vignette');
    this.dofTop = el('div', 'so-photo-dof so-top'); this.dofBottom = el('div', 'so-photo-dof so-bottom');
    this.captionEl = el('div', 'so-photo-caption');
    this.flash = el('div', 'so-photo-flash');
    const help = el('div', 'so-photo-help', 'WASD move · Q/E down/up · drag to look · Z/C roll · wheel zoom · Shift fast · H hide UI · Enter capture · Esc exit');
    // touch pads
    const pads = el('div', 'so-photo-pads');
    const move = el('div', 'so-photo-pad so-move'); const knob = el('i'); move.appendChild(knob); this.pad.knob = knob;
    const updown = el('div', 'so-photo-updown');
    const upB = el('button', 'so-btn so-round', '▲'), downB = el('button', 'so-btn so-round', '▼');
    upB.type = downB.type = 'button'; upB.setAttribute('aria-label', 'Up'); downB.setAttribute('aria-label', 'Down');
    updown.append(upB, downB); pads.append(move, updown);
    const hold = (b: HTMLElement, v: number): void => {
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.touchUp = v; });
      const end = (): void => { if (this.touchUp === v) this.touchUp = 0; };
      b.addEventListener('pointerup', end); b.addEventListener('pointercancel', end); b.addEventListener('pointerleave', end);
    };
    hold(upB, 1); hold(downB, -1);
    move.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      const r = move.getBoundingClientRect();
      this.pad.id = e.pointerId; this.pad.cx = r.left + r.width / 2; this.pad.cy = r.top + r.height / 2;
      try { move.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.padMove(e);
    });
    move.addEventListener('pointermove', (e) => { if (e.pointerId === this.pad.id) this.padMove(e); });
    const padEnd = (e: PointerEvent): void => { if (e.pointerId !== this.pad.id) return; this.pad.id = -1; this.pad.fx = this.pad.fy = 0; knob.style.transform = ''; };
    move.addEventListener('pointerup', padEnd); move.addEventListener('pointercancel', padEnd);

    // top-right buttons
    const top = el('div', 'so-photo-top');
    const hide = el('button', 'so-btn', 'Hide UI'); hide.type = 'button'; hide.dataset.act = 'hide';
    hide.addEventListener('click', () => this.set('uiHidden', true));
    const exit = el('button', 'so-btn', 'Exit'); exit.type = 'button'; exit.dataset.act = 'exit';
    exit.addEventListener('click', () => this.exit());
    top.append(hide, exit);

    // bottom bar
    const bar = el('div', 'so-photo-bar');
    const range = (label: string, min: number, max: number, value: number, on: (v: number) => void): HTMLInputElement => {
      const l = el('label', undefined, label), i = el('input');
      i.type = 'range'; i.min = String(min); i.max = String(max); i.step = '1'; i.value = String(value);
      i.addEventListener('input', () => on(Number(i.value)));
      l.appendChild(i); bar.appendChild(l);
      return i;
    };
    this.fovInput = range('FOV', PHOTO_LIMITS.minFov, PHOTO_LIMITS.maxFov, this.cam.fov, (v) => { this.cam.fov = v; });
    this.fovInput.dataset.ctl = 'fov';
    this.rollInput = range('Roll', -90, 90, 0, (v) => { this.cam.roll = THREE.MathUtils.degToRad(v); });
    this.rollInput.dataset.ctl = 'roll';
    const select = (label: string, options: readonly { id: string; label: string }[], value: string, on: (v: string) => void): void => {
      const l = el('label', undefined, label), s = el('select');
      for (const o of options) { const op = el('option', undefined, o.label); op.value = o.id; s.appendChild(op); }
      s.value = value; s.dataset.ctl = label.toLowerCase();
      s.addEventListener('change', () => on(s.value));
      l.appendChild(s); bar.appendChild(l);
    };
    select('Filter', PHOTO_FILTERS, this.settings.filter, (v) => this.set('filter', v));
    select('Grid', GRID_KINDS.map((g) => ({ id: g, label: g[0].toUpperCase() + g.slice(1) })), this.settings.grid, (v) => this.set('grid', v as GridKind));
    const toggle = (label: string, key: 'tiltShift' | 'caption' | 'frozen'): void => {
      const b = el('button', 'so-btn', label); b.type = 'button'; b.dataset.toggle = key;
      b.addEventListener('click', () => this.set(key, !this.settings[key]));
      bar.appendChild(b);
    };
    toggle('Freeze pose', 'frozen'); toggle('Soft focus', 'tiltShift'); toggle('Caption', 'caption');
    const shutter = el('button', 'so-photo-shutter'); shutter.type = 'button'; shutter.title = 'Capture (Enter)'; shutter.setAttribute('aria-label', 'Capture photo'); shutter.dataset.act = 'capture';
    shutter.addEventListener('click', () => { void this.captureAndDeliver(); });
    bar.appendChild(shutter);

    root.append(grid, this.dofTop, this.dofBottom, this.vignette, this.captionEl, pads, help, top, bar, this.flash);
    this.host.uiRoot.appendChild(root);
    this.captionTimer = window.setInterval(() => this.refreshCaption(), 15_000);
  }

  private padMove(e: PointerEvent): void {
    let dx = (e.clientX - this.pad.cx) / 50, dy = (e.clientY - this.pad.cy) / 50;
    const d = Math.hypot(dx, dy);
    if (d > 1) { dx /= d; dy /= d; }
    this.pad.fx = dx; this.pad.fy = -dy;
    if (this.pad.knob) this.pad.knob.style.transform = `translate(${dx * 36}px, ${dy * 36}px)`;
  }

  private bindInput(): void {
    const canvas = this.host.renderer.domElement;
    const on = <K extends keyof WindowEventMap>(target: Window | HTMLElement, type: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions): void => {
      target.addEventListener(type, fn as EventListener, opts);
      this.unbind.push(() => target.removeEventListener(type, fn as EventListener, opts));
    };
    on(window, 'keydown', (e) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT') && e.code !== 'Escape') return;
      if (e.code === 'Escape') { if (this.settings.uiHidden) this.set('uiHidden', false); else this.exit(); e.preventDefault(); return; }
      if (e.code === 'KeyH' && !e.repeat) { this.set('uiHidden', !this.settings.uiHidden); return; }
      if (e.code === 'KeyG' && !e.repeat) { this.set('grid', GRID_KINDS[(GRID_KINDS.indexOf(this.settings.grid) + 1) % GRID_KINDS.length]); return; }
      if (e.code === 'Enter' && !e.repeat) { void this.captureAndDeliver(); return; }
      if (KEYMAP[e.code] || e.code === 'ShiftLeft' || e.code === 'ShiftRight') { this.keys.add(e.code); e.preventDefault(); }
    }, { capture: true });
    on(window, 'keyup', (e) => { this.keys.delete(e.code); }, { capture: true });
    on(window, 'blur', () => this.keys.clear());
    // look: drag on the canvas (mouse or a finger that is not on a pad)
    on(canvas, 'pointerdown', (e) => {
      if (this.drag.id >= 0) return;
      if (this.settings.uiHidden && e.pointerType !== 'mouse') { this.set('uiHidden', false); return; }
      this.drag.id = e.pointerId; this.drag.x = e.clientX; this.drag.y = e.clientY;
      try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    on(canvas, 'pointermove', (e) => {
      if (e.pointerId !== this.drag.id) return;
      this.lookDX += e.clientX - this.drag.x; this.lookDY += e.clientY - this.drag.y;
      this.drag.x = e.clientX; this.drag.y = e.clientY;
    });
    const end = (e: PointerEvent): void => { if (e.pointerId === this.drag.id) this.drag.id = -1; };
    on(canvas, 'pointerup', end); on(canvas, 'pointercancel', end);
    on(canvas, 'wheel', (e) => { this.zoomImpulse += -Math.sign(e.deltaY) * 3; e.preventDefault(); }, { passive: false });
  }

  // ------------------------------------------------------------ frame
  /** Call every frame while active, INSTEAD of the game's camera controller. */
  update(dt: number): void {
    if (!this.isActive) return;
    const i = this.input;
    i.forward = i.right = i.up = i.roll = 0;
    for (const code of this.keys) { const m = KEYMAP[code]; if (m) i[m[0]] += m[1]; }
    i.forward += this.pad.fy; i.right += this.pad.fx; i.up += this.touchUp;
    i.fast = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    i.yawDelta = -this.lookDX * 0.0042; i.pitchDelta = -this.lookDY * 0.0042;
    this.lookDX = this.lookDY = 0;
    i.zoom = 0;
    if (this.zoomImpulse !== 0) { this.cam.fov = Math.max(PHOTO_LIMITS.minFov, Math.min(PHOTO_LIMITS.maxFov, this.cam.fov - this.zoomImpulse)); this.zoomImpulse = 0; }
    const a = this.host.anchor();
    this.anchor[0] = a[0]; this.anchor[1] = a[1]; this.anchor[2] = a[2];
    const rollBefore = this.cam.roll, fovBefore = this.cam.fov;
    stepPhotoCam(this.cam, i, dt, this.bounds);
    if (rollBefore !== this.cam.roll || fovBefore !== this.cam.fov) this.syncSliders();
    this.apply();
  }

  private apply(): void {
    const c = this.host.camera, s = this.cam;
    c.position.set(s.x, s.y, s.z);
    const e = photoCamEuler(s, this.euler);
    c.rotation.set(e[0], e[1], e[2], 'YXZ');
    if (c.fov !== s.fov) { c.fov = s.fov; c.updateProjectionMatrix(); }
  }

  // ------------------------------------------------------------ capture
  /**
   * Render one frame and return it as a PNG blob with the current filter / vignette / soft focus / caption baked
   * in (the grid and the UI never are). Null when the canvas cannot be read.
   */
  capture(): Promise<Blob | null> {
    const r = this.host.renderer, src = r.domElement;
    if (this.host.renderFrame) this.host.renderFrame(); else if (this.host.scene) r.render(this.host.scene(), this.host.camera);
    // read back in the same task as the render: the drawing buffer is still intact without preserveDrawingBuffer
    const w = src.width, h = src.height;
    const out = document.createElement('canvas'); out.width = w; out.height = h;
    const g = out.getContext('2d');
    if (!g || w === 0 || h === 0) return Promise.resolve(null);
    const f = this.filterDef(), css = toneToCssFilter(f.tone);
    g.filter = css; g.drawImage(src, 0, 0); g.filter = 'none';
    if (this.settings.tiltShift) {
      const blur = document.createElement('canvas'); blur.width = w; blur.height = h;
      const b = blur.getContext('2d');
      if (b) {
        b.filter = `blur(${Math.max(2, Math.round(h / 240))}px)`; b.drawImage(out, 0, 0); b.filter = 'none';
        b.globalCompositeOperation = 'destination-in';
        const m = b.createLinearGradient(0, 0, 0, h);
        m.addColorStop(0, 'rgba(0,0,0,1)'); m.addColorStop(0.36, 'rgba(0,0,0,0)'); m.addColorStop(0.64, 'rgba(0,0,0,0)'); m.addColorStop(1, 'rgba(0,0,0,1)');
        b.fillStyle = m; b.fillRect(0, 0, w, h);
        g.drawImage(blur, 0, 0);
      }
    }
    if (f.tone.vignette > 0) {
      const v = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.36, w / 2, h / 2, Math.hypot(w, h) / 2);
      v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, `rgba(0,0,0,${(f.tone.vignette * 0.85).toFixed(2)})`);
      g.fillStyle = v; g.fillRect(0, 0, w, h);
    }
    if (this.settings.caption) drawCaption(g, w, h, this.host.placeName?.() ?? null, this.host.now?.() ?? Date.now());
    return new Promise((resolve) => { try { out.toBlob((b) => resolve(b), 'image/png'); } catch { resolve(null); } });
  }

  /** Capture, flash, then share (when the platform can share files) or download. Resolves with what happened. */
  async captureAndDeliver(): Promise<'shared' | 'downloaded' | 'failed'> {
    if (!this.isActive) return 'failed';
    const blob = await this.capture();
    if (this.flash) { this.flash.classList.add('so-on'); requestAnimationFrame(() => requestAnimationFrame(() => this.flash?.classList.remove('so-on'))); }
    if (!blob) return 'failed';
    const name = photoFileName(this.host.placeName?.() ?? null, this.host.now?.() ?? Date.now());
    return deliverPhoto(blob, name);
  }
}

/** Share through the system sheet when files can be shared (phones), else trigger a download. */
export async function deliverPhoto(blob: Blob, fileName: string): Promise<'shared' | 'downloaded' | 'failed'> {
  try {
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (typeof File !== 'undefined' && nav.share && nav.canShare) {
      const file = new File([blob], fileName, { type: 'image/png' });
      if (nav.canShare({ files: [file] })) {
        try { await nav.share({ files: [file], title: 'UCLA Campus World' }); return 'shared'; }
        catch (err) { if ((err as DOMException)?.name === 'AbortError') return 'failed'; /* else fall back to download */ }
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = fileName; a.style.display = 'none';
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return 'downloaded';
  } catch { return 'failed'; }
}
