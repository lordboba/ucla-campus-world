// Traversal HUD (DOM): a subtle reticle on the anchor the swing button would grab, and the chained-swing combo
// chip (grows with the count, pulses when it grows, shows the speed while flying). Pointer-events: none.

const CSS = `
.trav-reticle { position: absolute; left: 0; top: 0; width: 26px; height: 26px; margin: -13px 0 0 -13px; border-radius: 50%;
  border: 2px solid rgba(255,255,255,0.78); box-shadow: 0 0 0 1px rgba(15,28,44,0.35), inset 0 0 0 1px rgba(15,28,44,0.25);
  pointer-events: none; opacity: 0; transition: opacity 0.12s linear; will-change: transform, opacity; }
.trav-reticle::after { content: ''; position: absolute; left: 50%; top: 50%; width: 4px; height: 4px; margin: -2px 0 0 -2px; border-radius: 50%; background: #ffd100; }
.trav-reticle.on { opacity: 0.85; }
.trav-reticle.far { border-style: dashed; border-color: rgba(255,209,0,0.9); }
.trav-combo { position: absolute; left: 50%; top: 17%; transform: translate(-50%, 0) scale(var(--s, 1)); transform-origin: 50% 0; pointer-events: none;
  padding: 4px 14px 5px; border-radius: 18px; background: rgba(15,28,44,0.62); color: #ffd100; font: 800 22px/1.1 system-ui, sans-serif;
  letter-spacing: 0.02em; text-align: center; opacity: 0; transition: opacity 0.25s linear, transform 0.18s cubic-bezier(.2,1.6,.4,1); white-space: nowrap; }
.trav-combo.on { opacity: 1; }
.trav-combo small { display: block; font: 600 10px/1.2 system-ui, sans-serif; color: #e8eef5; letter-spacing: 0.12em; opacity: 0.85; }
.trav-combo.pulse { color: #fff; }
.trav-speed { position: absolute; left: 50%; bottom: 14%; transform: translateX(-50%); pointer-events: none; font: 700 13px/1 system-ui, sans-serif; color: rgba(255,255,255,0.9);
  text-shadow: 0 1px 2px rgba(0,0,0,0.6); opacity: 0; transition: opacity 0.2s linear; }
.trav-speed.on { opacity: 0.9; }
@media (max-height: 460px) { .trav-combo { top: 10%; font-size: 18px; } .trav-speed { bottom: 6%; } }
@media (prefers-reduced-motion: reduce) { .trav-combo { transition: opacity 0.25s linear; } }
`;

export class TraversalHud {
  readonly reticle: HTMLElement;
  readonly chip: HTMLElement;
  readonly speed: HTMLElement;
  private style: HTMLStyleElement;
  private count = -1;
  private speedShown = -1;
  private chipOn = false; private reticleOn = false; private speedOn = false; private far = false;
  private holdT = 0;
  private label: HTMLElement; private num: HTMLElement;

  constructor(root: HTMLElement) {
    const doc = root.ownerDocument;
    this.style = doc.createElement('style'); this.style.textContent = CSS; doc.head.appendChild(this.style);
    this.reticle = doc.createElement('div'); this.reticle.className = 'trav-reticle'; this.reticle.id = 'trav-reticle';
    this.chip = doc.createElement('div'); this.chip.className = 'trav-combo'; this.chip.id = 'trav-combo';
    this.num = doc.createElement('span'); this.label = doc.createElement('small'); this.label.textContent = 'SWINGS CHAINED · STYLE ONLY'; // the count has no effect on speed or score: say so (fun review r1)
    this.chip.append(this.num, this.label);
    this.speed = doc.createElement('div'); this.speed.className = 'trav-speed'; this.speed.id = 'trav-speed';
    root.append(this.reticle, this.chip, this.speed);
  }

  /** Reticle at a screen position in CSS pixels (visible = an anchor is in reach; far = dashed: this anchor is a zip to the ledge, not a swing). */
  setReticle(visible: boolean, x = 0, y = 0, far = false): void {
    if (visible) this.reticle.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    if (visible !== this.reticleOn) { this.reticleOn = visible; this.reticle.classList.toggle('on', visible); }
    if (far !== this.far) { this.far = far; this.reticle.classList.toggle('far', far); }
  }

  /** Combo chip: shown from 2 chained swings, lingers a moment after the chain ends. `age` = seconds since it last grew. */
  setCombo(count: number, age: number, dt: number): void {
    if (count >= 2) {
      this.holdT = 1.1;
      if (count !== this.count) {
        this.count = count;
        this.num.textContent = `×${count}`;
        this.chip.style.setProperty('--s', String(Math.min(1.9, 1 + (count - 2) * 0.09)));
      }
    } else if (this.holdT > 0) this.holdT -= dt;
    const on = count >= 2 || this.holdT > 0;
    if (on !== this.chipOn) { this.chipOn = on; this.chip.classList.toggle('on', on); if (!on) this.count = -1; }
    this.chip.classList.toggle('pulse', count >= 2 && age < 0.22);
  }

  /** Speed readout (m/s shown as km/h), only while moving faster than a sprint. */
  setSpeed(mps: number, visible: boolean): void {
    if (visible !== this.speedOn) { this.speedOn = visible; this.speed.classList.toggle('on', visible); }
    if (!visible) return;
    const v = Math.round(mps * 3.6);
    if (v !== this.speedShown) { this.speedShown = v; this.speed.textContent = `${v} km/h`; }
  }

  hide(): void { this.setReticle(false); this.setSpeed(0, false); if (this.chipOn) { this.chipOn = false; this.holdT = 0; this.count = -1; this.chip.classList.remove('on', 'pulse'); } }

  dispose(): void { this.reticle.remove(); this.chip.remove(); this.speed.remove(); this.style.remove(); }
}
