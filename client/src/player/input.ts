// Input: keyboard (WASD/arrows, Shift, Space, E), mouse-look via pointer lock
// (with drag-to-look fallback when the lock is unavailable), wheel zoom, and
// hooks for the touch controls (ui/touchControls.ts feeds setMove/addLook/press).
// The controller reads the aggregated values once per frame.

export type Action = 'jump' | 'interact';

export class Input {
  /** When false (start screen, chat focused, map open) all gameplay input reads as neutral. */
  enabled = false;
  locked = false;
  /** While true mouse / touch look is ignored (a radial wheel is open and steers with the pointer). */
  lookFrozen = false;
  private keys = new Set<string>();
  private pressed = new Set<Action>();
  private lookX = 0; private lookY = 0; private zoom = 0;
  private touchX = 0; private touchY = 0; private touchRun = false;
  private dragging = false;
  /** Right mouse button / touch buttons held (swing, jump): see grappleHeld / jumpHeld. */
  private rmb = false; private touchSwing = false; private touchJump = false;
  private listeners: Array<() => void> = [];

  constructor(private canvas: HTMLCanvasElement) {
    const on = <K extends keyof WindowEventMap>(target: Window | Document | HTMLElement, type: K | string, fn: (e: never) => void, opts?: AddEventListenerOptions): void => {
      target.addEventListener(type, fn as EventListener, opts);
      this.listeners.push(() => target.removeEventListener(type, fn as EventListener, opts));
    };
    on(window, 'keydown', (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      if (!this.enabled) return;
      this.keys.add(e.code);
      if (e.code === 'Space') { this.pressed.add('jump'); e.preventDefault(); }
      if (e.code === 'KeyE' && !e.repeat) this.pressed.add('interact');
      if (e.code.startsWith('Arrow')) e.preventDefault();
    });
    on(window, 'keyup', (e: KeyboardEvent) => { this.keys.delete(e.code); });
    on(window, 'blur', () => { this.keys.clear(); this.dragging = false; this.rmb = false; });
    on(document, 'pointerlockchange', () => { this.locked = document.pointerLockElement === this.canvas; });
    on(canvas, 'mousedown', (e: MouseEvent) => {
      if (!this.enabled) return;
      this.dragging = true;
      if (e.button === 2) this.rmb = true; // hold right mouse = swing (traversal)
      if (e.button === 0 && !this.locked) this.requestLock();
    });
    on(window, 'mouseup', (e: MouseEvent) => { this.dragging = false; if (e.button === 2) this.rmb = false; });
    on(window, 'mousemove', (e: MouseEvent) => {
      if (!this.enabled || this.lookFrozen || !(this.locked || this.dragging)) return;
      this.lookX += e.movementX; this.lookY += e.movementY;
    });
    on(canvas, 'wheel', (e: WheelEvent) => { if (this.enabled) { this.zoom += Math.sign(e.deltaY); e.preventDefault(); } }, { passive: false });
    on(canvas, 'contextmenu', (e: Event) => e.preventDefault());
  }

  requestLock(): void {
    try {
      const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.(() => { /* lock refused (e.g. headless) — drag-to-look still works */ });
    } catch { /* unsupported */ }
  }

  releaseLock(): void { if (document.pointerLockElement) document.exitPointerLock(); }

  setEnabled(v: boolean): void {
    this.enabled = v;
    if (!v) { this.keys.clear(); this.pressed.clear(); this.lookX = this.lookY = this.zoom = 0; this.dragging = false; this.rmb = this.touchSwing = this.touchJump = false; }
  }

  // ---- touch controls feed these ----
  setMove(x: number, y: number, run = false): void { this.touchX = x; this.touchY = y; this.touchRun = run; }
  addLook(dx: number, dy: number): void { if (this.enabled && !this.lookFrozen) { this.lookX += dx; this.lookY += dy; } }
  press(a: Action): void { if (this.enabled) this.pressed.add(a); }
  /** Held state of a touch button ('swing': press = fire, hold = stay attached, release = launch; 'jump': hold for a higher jump). */
  setHeld(button: 'swing' | 'jump', held: boolean): void {
    if (button === 'swing') this.touchSwing = held && this.enabled; else this.touchJump = held && this.enabled;
  }

  // ---- read by the controller ----
  /** Strafe axis: -1 (left) … 1 (right). */
  get moveX(): number {
    const k = (this.down('KeyD') || this.down('ArrowRight') ? 1 : 0) - (this.down('KeyA') || this.down('ArrowLeft') ? 1 : 0);
    return Math.max(-1, Math.min(1, k + this.touchX));
  }
  /** Forward axis: -1 (back) … 1 (forward). */
  get moveY(): number {
    const k = (this.down('KeyW') || this.down('ArrowUp') ? 1 : 0) - (this.down('KeyS') || this.down('ArrowDown') ? 1 : 0);
    return Math.max(-1, Math.min(1, k + this.touchY));
  }
  get run(): boolean { return this.down('ShiftLeft') || this.down('ShiftRight') || this.touchRun; }
  get jumpHeld(): boolean { return this.down('Space') || (this.enabled && this.touchJump); }
  /** Swing button held: Q, right mouse button or the touch SWING button. */
  get grappleHeld(): boolean { return this.enabled && (this.keys.has('KeyQ') || this.rmb || this.touchSwing); }

  private down(code: string): boolean { return this.enabled && this.keys.has(code); }

  /** True once per press. */
  consume(a: Action): boolean { return this.pressed.delete(a); }
  consumeLook(out: { x: number; y: number }): void { out.x = this.lookX; out.y = this.lookY; this.lookX = 0; this.lookY = 0; }
  consumeZoom(): number { const z = this.zoom; this.zoom = 0; return z; }

  dispose(): void { for (const off of this.listeners) off(); this.listeners.length = 0; }
}

export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}
