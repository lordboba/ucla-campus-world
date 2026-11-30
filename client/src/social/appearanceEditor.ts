// Appearance editor: a phone-friendly panel with a live 3D preview (its own small renderer, created while the
// panel is open and disposed when it closes), swatches / chips for every slot, a randomise button and locked
// quest-reward pieces shown greyed out.
import * as THREE from 'three';
import {
  BOTTOM_IDS, GLASSES_IDS, HAIR_PALETTE, HAT_IDS, PACK_IDS, TONE_PALETTE, TOP_IDS, isRewardPiece, normalizeHex,
  type Appearance,
} from '../../../shared/social.ts';
import { BODY_SWATCHES, PIECE_LABELS, randomAppearance, sanitizeAppearance, saveAppearance, type IsUnlocked, type StorageLike } from './appearance.ts';
import { applyAppearance, removeAppearance } from './outfit.ts';
import { createTestAvatarGroup } from './rig.ts';
import { el, ensureSocialStyles } from './styles.ts';

/** Structural subset of player/avatar.ts Avatar. */
export interface PreviewAvatar { group: THREE.Object3D; update(dt: number, anim: 'idle', speed: number): void; dispose(): void }

export interface AppearanceEditorOptions {
  parent: HTMLElement;
  initial: Appearance;
  /** Quest rewards the player owns (cosmetic only). Default: none. */
  isUnlocked?: IsUnlocked;
  /** `() => new Avatar(color)` — the real avatar for the preview. Without it a plain box rig is shown. */
  makeAvatar?: (color: string) => PreviewAvatar;
  /** Live: called on every change (apply it to the player's avatar for an in-world preview too). */
  onChange?: (a: Appearance) => void;
  /** Called when the panel closes; `saved` is the final appearance (already written to storage) or null on cancel. */
  onClose?: (saved: Appearance | null) => void;
  storage?: StorageLike | null;
  /** Skip the WebGL preview (very low-end devices / tests). */
  noPreview?: boolean;
}

export class AppearanceEditor {
  readonly root: HTMLDivElement;
  private value: Appearance;
  private readonly original: Appearance;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private avatar: PreviewAvatar | null = null;
  private previewBox: HTMLDivElement;
  private scroll: HTMLDivElement;
  private raf = 0; private last = 0; private spin = 0.5; private dragging = false; private dragX = 0;
  private closed = false;
  private ro: ResizeObserver | null = null;

  constructor(private opts: AppearanceEditorOptions) {
    ensureSocialStyles();
    this.value = sanitizeAppearance(opts.initial, opts.isUnlocked);
    this.original = { ...this.value };
    this.root = el('div', 'so-root so-editor');
    this.root.setAttribute('role', 'dialog'); this.root.setAttribute('aria-label', 'Customise character');
    const card = el('div', 'so-editor-card');
    this.previewBox = el('div', 'so-editor-preview');
    this.previewBox.appendChild(el('div', 'so-hint', 'drag to turn'));
    const body = el('div', 'so-editor-body');
    const head = el('div', 'so-editor-head');
    head.appendChild(el('h2', undefined, 'Your look'));
    const rnd = el('button', 'so-btn', 'Randomise'); rnd.type = 'button'; rnd.dataset.act = 'random';
    rnd.addEventListener('click', () => this.set(randomAppearance(Math.random, opts.isUnlocked)));
    head.appendChild(rnd);
    this.scroll = el('div', 'so-editor-scroll');
    const foot = el('div', 'so-editor-foot');
    const cancel = el('button', 'so-btn', 'Cancel'); cancel.type = 'button'; cancel.dataset.act = 'cancel';
    const done = el('button', 'so-btn so-primary', 'Done'); done.type = 'button'; done.dataset.act = 'done';
    cancel.addEventListener('click', () => this.close(false));
    done.addEventListener('click', () => this.close(true));
    foot.append(cancel, done);
    body.append(head, this.scroll, foot);
    card.append(this.previewBox, body);
    this.root.appendChild(card);
    this.root.addEventListener('pointerdown', (e) => { if (e.target === this.root) this.close(false); });
    this.root.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') this.close(false); });
    opts.parent.appendChild(this.root);
    this.buildFields();
    if (!opts.noPreview) this.startPreview();
  }

  get appearance(): Appearance { return { ...this.value }; }

  /** Replace the edited appearance (sanitised; locked pieces dropped). */
  set(a: Appearance): void {
    this.value = sanitizeAppearance(a, this.opts.isUnlocked);
    this.buildFields();
    if (this.avatar) applyAppearance(this.avatar.group, this.value);
    this.opts.onChange?.({ ...this.value });
  }

  private patch(p: Partial<Appearance>): void { this.set({ ...this.value, ...p }); }

  private buildFields(): void {
    const keep = this.scroll.scrollTop;
    this.scroll.textContent = '';
    const v = this.value, unlocked = this.opts.isUnlocked ?? (() => false);
    const field = (label: string, key: string): HTMLDivElement => {
      const f = el('div', 'so-field'); f.dataset.field = key;
      f.appendChild(el('label', undefined, label));
      this.scroll.appendChild(f);
      return f;
    };
    const colour = (label: string, key: 'body' | 'secondary'): void => {
      const row = el('div', 'so-swatches');
      for (const c of BODY_SWATCHES) {
        const b = el('button', `so-swatch${v[key] === c ? ' so-on' : ''}`); b.type = 'button'; b.style.background = c; b.title = c; b.setAttribute('aria-label', `${label} ${c}`);
        b.addEventListener('click', () => this.patch({ [key]: c }));
        row.appendChild(b);
      }
      const custom = el('input', 'so-swatch-custom'); custom.type = 'color'; custom.value = v[key]; custom.setAttribute('aria-label', `${label} custom colour`);
      custom.addEventListener('change', () => { const c = normalizeHex(custom.value); if (c) this.patch({ [key]: c }); });
      row.appendChild(custom);
      field(label, key).appendChild(row);
    };
    const palette = (label: string, key: 'tone' | 'hair', list: readonly string[]): void => {
      const row = el('div', 'so-swatches');
      list.forEach((c, i) => {
        const b = el('button', `so-swatch${v[key] === i ? ' so-on' : ''}`); b.type = 'button'; b.style.background = c; b.setAttribute('aria-label', `${label} ${i + 1}`);
        b.addEventListener('click', () => this.patch({ [key]: i }));
        row.appendChild(b);
      });
      field(label, key).appendChild(row);
    };
    const chips = <K extends 'top' | 'bottom' | 'pack' | 'hat' | 'glasses'>(label: string, key: K, ids: readonly Appearance[K][]): void => {
      const row = el('div', 'so-chips');
      for (const id of ids) {
        const locked = isRewardPiece(id) && !unlocked(id);
        const b = el('button', `so-chip${v[key] === id ? ' so-on' : ''}`, PIECE_LABELS[id] ?? id); b.type = 'button'; b.dataset.id = id;
        if (isRewardPiece(id)) b.appendChild(el('small', undefined, locked ? 'quest reward' : 'reward'));
        b.disabled = locked;
        b.addEventListener('click', () => this.patch({ [key]: id } as Partial<Appearance>));
        row.appendChild(b);
      }
      field(label, key).appendChild(row);
    };
    colour('Main colour', 'body');
    colour('Second colour', 'secondary');
    chips('Top', 'top', TOP_IDS);
    chips('Bottoms', 'bottom', BOTTOM_IDS);
    chips('Hat', 'hat', HAT_IDS);
    chips('Glasses', 'glasses', GLASSES_IDS);
    chips('Bag', 'pack', PACK_IDS);
    palette('Tone', 'tone', TONE_PALETTE);
    palette('Hair', 'hair', HAIR_PALETTE);
    this.scroll.scrollTop = keep;
  }

  // ---------------------------------------------------------- preview
  private startPreview(): void {
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' }); }
    catch { return; }                                       // no WebGL: the panel still works
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    this.previewBox.insertBefore(renderer.domElement, this.previewBox.firstChild);
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xdfeeff, 0x7a705c, 1.5));
    const sun = new THREE.DirectionalLight(0xfff2dd, 2.2); sun.position.set(-1.5, 3, -2.5); this.scene.add(sun);
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 30);
    this.avatar = this.opts.makeAvatar ? this.opts.makeAvatar(this.value.body) : { group: createTestAvatarGroup(), update: () => {}, dispose: () => {} };
    this.scene.add(this.avatar.group);
    applyAppearance(this.avatar.group, this.value);
    const box = this.previewBox;
    box.addEventListener('pointerdown', (e) => { this.dragging = true; this.dragX = e.clientX; try { box.setPointerCapture(e.pointerId); } catch { /* ignore */ } });
    box.addEventListener('pointermove', (e) => { if (!this.dragging) return; this.spin += (e.clientX - this.dragX) * 0.012; this.dragX = e.clientX; });
    const end = (): void => { this.dragging = false; };
    box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
    this.resize();
    if (typeof ResizeObserver !== 'undefined') { this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(box); }
    this.last = performance.now();
    const loop = (t: number): void => {
      if (this.closed) return;
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (t - this.last) / 1000); this.last = t;
      this.renderPreview(dt);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private resize(): void {
    if (!this.renderer || !this.camera) return;
    const w = Math.max(1, this.previewBox.clientWidth), h = Math.max(1, this.previewBox.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep the whole figure (about 2.3 m with tall hats) in view for any aspect ratio
    const vFov = THREE.MathUtils.degToRad(this.camera.fov), fit = Math.max(1.35 / Math.tan(vFov / 2), 0.75 / (Math.tan(vFov / 2) * this.camera.aspect));
    this.camera.position.set(0, 1.25, -fit);
    this.camera.lookAt(0, 1.08, 0);
    this.camera.updateProjectionMatrix();
  }

  /** Render one preview frame (also called by the internal loop). */
  renderPreview(dt = 0): void {
    if (!this.renderer || !this.scene || !this.camera || !this.avatar) return;
    if (!this.dragging) this.spin += dt * 0.25;
    this.avatar.update(dt, 'idle', 0);
    this.avatar.group.rotation.y = this.spin;
    this.renderer.render(this.scene, this.camera);
  }

  /** Close the panel. save = true persists the appearance (versioned localStorage) and reports it. */
  close(save: boolean): void {
    if (this.closed) return;
    this.closed = true;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    if (this.avatar) { removeAppearance(this.avatar.group); this.avatar.dispose(); this.avatar = null; }
    if (this.renderer) { this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove(); this.renderer = null; }
    this.root.remove();
    if (save) { saveAppearance(this.value, this.opts.storage); this.opts.onClose?.({ ...this.value }); }
    else { this.opts.onChange?.({ ...this.original }); this.opts.onClose?.(null); }
  }

  get isOpen(): boolean { return !this.closed; }
}
