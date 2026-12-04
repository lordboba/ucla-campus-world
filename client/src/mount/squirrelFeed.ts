// Pokemon-style First-Person UCLA Squirrel Feeding Cutscene & friendship tracker.
// Pure state + animated first-person Canvas2D cutscene (zero extra WebGL contexts).

export type SquirrelSnackId = 'fry' | 'peanut' | 'muffin' | 'banana';

export interface SquirrelSnack {
  id: SquirrelSnackId;
  name: string;
  reaction: string;
  color: string;
  accent: string;
}

export const SQUIRREL_SNACKS: readonly SquirrelSnack[] = [
  {
    id: 'fry',
    name: 'De Neve French Fry',
    reaction: 'Wild UCLA Squirrel devoured the De Neve French Fry! Peak Bruin energy!',
    color: '#f5c242',
    accent: '#d98a1c',
  },
  {
    id: 'peanut',
    name: 'Roasted Peanut',
    reaction: 'Wild UCLA Squirrel stuffed its cheeks with the Roasted Peanut!',
    color: '#d4a36a',
    accent: '#9c6b35',
  },
  {
    id: 'muffin',
    name: 'Bruin Cafe Muffin',
    reaction: 'Wild UCLA Squirrel happily munched the Bruin Cafe Muffin!',
    color: '#c9884f',
    accent: '#4a55a2',
  },
  {
    id: 'banana',
    name: 'Banana Slice',
    reaction: 'Wild UCLA Squirrel loved the Banana Slice! Banana Man approves!',
    color: '#ffe135',
    accent: '#fff6b3',
  },
];

export interface SquirrelFeedState {
  fedCount: number;
  friendshipLevel: number;
}

const STORAGE_KEY = 'ucw.squirrelFeed';

export function loadSquirrelFeed(): SquirrelFeedState {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return { fedCount: 0, friendshipLevel: 1 };
    const p = JSON.parse(raw) as Partial<SquirrelFeedState>;
    const fedCount = typeof p.fedCount === 'number' && Number.isFinite(p.fedCount) ? Math.max(0, Math.floor(p.fedCount)) : 0;
    return { fedCount, friendshipLevel: 1 + Math.floor(fedCount / 3) };
  } catch {
    return { fedCount: 0, friendshipLevel: 1 };
  }
}

export function recordSquirrelFeed(state: SquirrelFeedState): SquirrelFeedState {
  state.fedCount += 1;
  state.friendshipLevel = 1 + Math.floor(state.fedCount / 3);
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch { /* ignore private mode */ }
  return state;
}

export interface SquirrelPose {
  /** Ground shadow centre height on the canvas. */
  shadowY: number;
  tailWag: number;
  eyes: 'open' | 'happy' | 'angry' | 'dizzy';
  /** Mouth opening in px (0 = closed). */
  mouth: number;
  /** Paw height (defaults to resting at the belly). */
  pawY?: number;
}

/** Sunny campus lawn, sky and soft bokeh: the backdrop shared by the squirrel cutscenes. */
export function drawSquirrelLawn(g: CanvasRenderingContext2D, w: number, h: number, clock: number): void {
  const sky = g.createLinearGradient(0, 0, 0, h * 0.62);
  sky.addColorStop(0, '#72b8f0');
  sky.addColorStop(1, '#d7eefc');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h * 0.62);

  const grass = g.createLinearGradient(0, h * 0.56, 0, h);
  grass.addColorStop(0, '#6db356');
  grass.addColorStop(1, '#3d7a34');
  g.fillStyle = grass;
  g.fillRect(0, h * 0.56, w, h * 0.44);

  // Distant sunny bokeh circles + warm brick campus silhouette
  g.fillStyle = 'rgba(255,255,255,0.22)';
  for (let i = 0; i < 6; i++) {
    g.beginPath();
    g.arc(90 + i * 125 + Math.sin(clock + i) * 6, 85 + (i % 2) * 38, 28 + (i % 3) * 10, 0, Math.PI * 2);
    g.fill();
  }
}

/** The chubby close-up campus squirrel shared by the feed and fight cutscenes. Returns head and paw anchors. */
export function drawCampusSquirrel(g: CanvasRenderingContext2D, cx: number, cy: number, pose: SquirrelPose): { hx: number; hy: number; pawY: number } {
  // Ground shadow
  g.fillStyle = 'rgba(20,45,18,0.34)';
  g.beginPath();
  g.ellipse(cx, pose.shadowY, 92, 22, 0, 0, Math.PI * 2);
  g.fill();

  // Big fluffy curved squirrel tail (wagging when happy!)
  g.save();
  g.translate(cx - 58, cy + 14);
  g.rotate(pose.tailWag);
  g.fillStyle = '#8b5a34';
  g.beginPath();
  g.ellipse(-34, -52, 42, 78, -0.45, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#a87248';
  g.beginPath();
  g.ellipse(-28, -56, 26, 56, -0.45, 0, Math.PI * 2);
  g.fill();
  g.restore();

  // Chubby body & cream belly
  g.fillStyle = '#9c673c';
  g.beginPath();
  g.ellipse(cx, cy + 4, 62, 74, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#ead7bd';
  g.beginPath();
  g.ellipse(cx + 8, cy + 14, 38, 52, 0, 0, Math.PI * 2);
  g.fill();

  // Head + twitching ears
  const hx = cx + 10;
  const hy = cy - 72;
  for (const ex of [-26, 22]) {
    g.fillStyle = '#8b5a34';
    g.beginPath();
    g.ellipse(hx + ex, hy - 34, 13, 22, ex < 0 ? -0.25 : 0.25, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#e6b8a2';
    g.beginPath();
    g.ellipse(hx + ex, hy - 32, 6, 12, ex < 0 ? -0.25 : 0.25, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = '#a46e42';
  g.beginPath();
  g.ellipse(hx, hy, 48, 42, 0, 0, Math.PI * 2);
  g.fill();

  // Expressive eyes: happy arcs, cross 'grumpy' brows, dizzy swirls, or big sparkling eyes
  if (pose.eyes === 'happy') {
    g.strokeStyle = '#1f1610';
    g.lineWidth = 4.5;
    for (const ex of [-16, 18]) {
      g.beginPath();
      g.arc(hx + ex, hy - 4, 9, Math.PI * 1.1, Math.PI * 1.9);
      g.stroke();
    }
    // Rosy cheeks
    g.fillStyle = 'rgba(255,110,140,0.45)';
    g.beginPath();
    g.ellipse(hx - 28, hy + 8, 10, 6, 0, 0, Math.PI * 2);
    g.ellipse(hx + 30, hy + 8, 10, 6, 0, 0, Math.PI * 2);
    g.fill();
  } else if (pose.eyes === 'dizzy') {
    g.strokeStyle = '#1f1610';
    g.lineWidth = 3.5;
    for (const ex of [-16, 18]) {
      g.beginPath();
      g.moveTo(hx + ex - 7, hy - 13);
      g.lineTo(hx + ex + 7, hy + 1);
      g.moveTo(hx + ex + 7, hy - 13);
      g.lineTo(hx + ex - 7, hy + 1);
      g.stroke();
    }
  } else {
    for (const ex of [-16, 18]) {
      g.fillStyle = '#16110d';
      g.beginPath();
      g.arc(hx + ex, hy - 6, 8.5, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.arc(hx + ex - 2.5, hy - 9, 3, 0, Math.PI * 2);
      g.fill();
    }
  }

  if (pose.eyes === 'angry') {
    g.strokeStyle = '#3a2416';
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(hx - 28, hy - 22);
    g.lineTo(hx - 8, hy - 15);
    g.moveTo(hx + 30, hy - 22);
    g.lineTo(hx + 10, hy - 15);
    g.stroke();
  }

  // Little pink nose + munching mouth
  g.fillStyle = '#47271c';
  g.beginPath();
  g.ellipse(hx + 2, hy + 8, 6, 4.5, 0, 0, Math.PI * 2);
  g.fill();
  if (pose.mouth > 0) {
    const openAmt = pose.mouth;
    g.fillStyle = '#d9536f';
    g.beginPath();
    g.ellipse(hx + 2, hy + 20, 9, openAmt, 0, 0, Math.PI * 2);
    g.fill();
  }

  // Paws (holding snack when munching!)
  g.fillStyle = '#8b5a34';
  const pawY = pose.pawY ?? cy + 4;
  g.beginPath();
  g.ellipse(cx - 18, pawY, 13, 10, 0.3, 0, Math.PI * 2);
  g.ellipse(cx + 28, pawY, 13, 10, -0.3, 0, Math.PI * 2);
  g.fill();
  return { hx, hy, pawY };
}

export interface SquirrelCutsceneHooks {
  onChime?: (step: 'pick' | 'munch' | 'happy') => void;
  onComplete: (snack: SquirrelSnack) => void;
  onClose: () => void;
}

/**
 * Full-screen Pokemon-style first-person squirrel feeding cutscene overlay.
 * Phase 1: Choose a snack from the classic dialog box.
 * Phase 2: First-person hand extends the snack toward the squirrel (0..1.4s).
 * Phase 3: Squirrel grabs & munches the snack with crumbs (1.4..3.0s).
 * Phase 4: Happy bounce + floating pink hearts + friendship level-up (3.0..4.8s).
 */
export class SquirrelFeedCutscene {
  private readonly root: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly dialogText: HTMLDivElement;
  private readonly choicesBox: HTMLDivElement;
  private readonly footerHint: HTMLDivElement;
  private raf = 0;
  private open = false;
  private phase: 'choose' | 'extend' | 'munch' | 'happy' = 'choose';
  private t = 0;
  private snack: SquirrelSnack = SQUIRREL_SNACKS[0]!;
  private lastTs = 0;
  private hooks: SquirrelCutsceneHooks | null = null;
  private munchPlayed = false;
  private happyPlayed = false;

  constructor() {
    this.root = document.createElement('div');
    this.root.style.cssText = 'position:fixed;inset:0;z-index:55;display:none;flex-direction:column;align-items:center;justify-content:center;background:rgba(8,14,10,0.82);backdrop-filter:blur(8px);font-family:system-ui,-apple-system,sans-serif;color:#f5f7fa;';

    const frame = document.createElement('div');
    frame.style.cssText = 'width:min(760px,94vw);border-radius:18px;overflow:hidden;border:3px solid #ffd100;box-shadow:0 24px 70px rgba(0,0,0,0.72);background:#121820;';

    this.canvas = document.createElement('canvas');
    this.canvas.width = 760;
    this.canvas.height = 420;
    this.canvas.style.cssText = 'display:block;width:100%;height:auto;max-height:46vh;object-fit:cover;object-position:50% 70%;';
    frame.appendChild(this.canvas);

    // Classic Pokemon-style bottom dialog panel
    const dialog = document.createElement('div');
    dialog.style.cssText = 'padding:16px 20px;background:#f8fafc;color:#111827;border-top:4px solid #2774ae;';

    this.dialogText = document.createElement('div');
    this.dialogText.style.cssText = 'font-size:16px;font-weight:800;line-height:1.35;margin-bottom:10px;';
    dialog.appendChild(this.dialogText);

    this.choicesBox = document.createElement('div');
    this.choicesBox.style.cssText = 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;';
    dialog.appendChild(this.choicesBox);

    this.footerHint = document.createElement('div');
    this.footerHint.style.cssText = 'margin-top:10px;font-size:12px;color:#64748b;display:flex;justify-content:space-between;align-items:center;';
    dialog.appendChild(this.footerHint);

    frame.appendChild(dialog);
    this.root.appendChild(frame);
    document.body.appendChild(this.root);

    this.root.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest('[data-snack],[data-close]') as HTMLElement | null;
      if (btn?.dataset.close) {
        this.close();
        return;
      }
      if (btn?.dataset.snack && this.phase === 'choose') {
        const picked = SQUIRREL_SNACKS.find((s) => s.id === btn.dataset.snack);
        if (picked) this.startFeedAnimation(picked);
        return;
      }
      if (this.phase === 'happy' && this.t > 0.6) {
        this.close();
      }
    });
  }

  isOpen(): boolean {
    return this.open;
  }

  show(state: SquirrelFeedState, hooks: SquirrelCutsceneHooks): void {
    this.hooks = hooks;
    this.open = true;
    this.phase = 'choose';
    this.t = 0;
    this.munchPlayed = false;
    this.happyPlayed = false;
    this.lastTs = performance.now();

    this.dialogText.textContent = `A chubby UCLA Squirrel scurried right up to you! (Friendship Lv.${state.friendshipLevel}) What will you feed it?`;
    this.choicesBox.style.display = 'grid';
    this.choicesBox.innerHTML = SQUIRREL_SNACKS.map((s, i) => `
      <button data-snack="${s.id}" style="padding:10px 12px;border-radius:10px;border:2px solid #2774ae;background:#ffffff;color:#0f172a;font-weight:700;font-size:13.5px;cursor:pointer;text-align:left;display:flex;align-items:center;gap:8px;">
        <span style="width:14px;height:14px;border-radius:50%;background:${s.color};border:2px solid ${s.accent};flex:none;"></span>
        <span>${i + 1}. ${s.name}</span>
      </button>
    `).join('');
    this.footerHint.innerHTML = `<span>Squirrels fed: ${state.fedCount}</span><button data-close="1" style="padding:5px 12px;border-radius:7px;border:1px solid #cbd5e1;background:#e2e8f0;color:#1e293b;font-weight:700;cursor:pointer;">Leave (Esc)</button>`;

    this.root.style.display = 'flex';
    this.loop(performance.now());
  }

  private startFeedAnimation(snack: SquirrelSnack): void {
    this.snack = snack;
    this.phase = 'extend';
    this.t = 0;
    this.choicesBox.style.display = 'none';
    this.dialogText.textContent = `You hold out the ${snack.name}...`;
    this.footerHint.innerHTML = '<span>First-person feeding cutscene</span><button data-close="1" style="padding:5px 12px;border-radius:7px;border:1px solid #cbd5e1;background:#e2e8f0;color:#1e293b;font-weight:700;cursor:pointer;">Skip (Esc)</button>';
    this.hooks?.onChime?.('pick');
  }

  handleKey(code: string): boolean {
    if (!this.open) return false;
    if (code === 'Escape') {
      this.close();
      return true;
    }
    if (this.phase === 'choose') {
      const idx = code === 'Digit1' ? 0 : code === 'Digit2' ? 1 : code === 'Digit3' ? 2 : code === 'Digit4' ? 3 : -1;
      if (idx >= 0 && SQUIRREL_SNACKS[idx]) {
        this.startFeedAnimation(SQUIRREL_SNACKS[idx]!);
        return true;
      }
    } else if (this.phase === 'happy' && (code === 'Space' || code === 'Enter' || code === 'KeyE')) {
      this.close();
      return true;
    }
    return true;
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    cancelAnimationFrame(this.raf);
    this.root.style.display = 'none';
    const cb = this.hooks?.onClose;
    this.hooks = null;
    cb?.();
  }

  private loop = (now: number): void => {
    if (!this.open) return;
    const dt = Math.min(0.05, Math.max(0, (now - this.lastTs) / 1000));
    this.lastTs = now;
    this.t += dt;

    if (this.phase === 'extend' && this.t >= 1.35) {
      this.phase = 'munch';
      this.t = 0;
      this.dialogText.textContent = `*sniff sniff* ... *munch munch!* The squirrel grabs the ${this.snack.name} with both paws!`;
      if (!this.munchPlayed) {
        this.munchPlayed = true;
        this.hooks?.onChime?.('munch');
      }
    } else if (this.phase === 'munch' && this.t >= 1.75) {
      this.phase = 'happy';
      this.t = 0;
      this.dialogText.textContent = this.snack.reaction;
      this.footerHint.innerHTML = '<span>Press Space / Click to continue</span><button data-close="1" style="padding:5px 12px;border-radius:7px;border:none;background:#2774ae;color:#fff;font-weight:700;cursor:pointer;">Done (E)</button>';
      if (!this.happyPlayed) {
        this.happyPlayed = true;
        this.hooks?.onChime?.('happy');
        this.hooks?.onComplete(this.snack);
      }
    }

    this.draw(now / 1000);
    this.raf = requestAnimationFrame(this.loop);
  };

  private draw(clock: number): void {
    const g = this.canvas.getContext('2d');
    if (!g) return;
    const w = this.canvas.width, h = this.canvas.height;

    // 1. Sunny UCLA park lawn + soft bokeh sky background
    drawSquirrelLawn(g, w, h, clock);

    // 2. Cute close-up UCLA Squirrel in center
    const bounce = this.phase === 'happy'
      ? Math.abs(Math.sin(this.t * 8)) * -28
      : this.phase === 'munch'
        ? Math.sin(this.t * 22) * 3
        : Math.sin(clock * 3.2) * 3;
    const lean = this.phase === 'extend' ? Math.min(1, this.t / 1.2) * 18 : 0;
    const cx = w * 0.5 + lean * 0.35;
    const cy = h * 0.68 + bounce;

    const { hy, pawY } = drawCampusSquirrel(g, cx, cy, {
      shadowY: h * 0.80,
      tailWag: this.phase === 'happy' ? Math.sin(this.t * 16) * 0.16 : Math.sin(clock * 2.5) * 0.05,
      eyes: this.phase === 'happy' ? 'happy' : 'open',
      mouth: this.phase === 'munch' ? 4 + Math.abs(Math.sin(this.t * 20)) * 7 : 0,
      pawY: this.phase === 'munch' ? cy - 22 + Math.sin(this.t * 18) * 4 : cy + 4,
    });

    // Snack held by squirrel while munching + flying crumbs
    if (this.phase === 'munch') {
      const biteScale = Math.max(0.2, 1 - this.t / 1.75);
      g.save();
      g.translate(cx + 5, pawY - 4);
      g.scale(biteScale, biteScale);
      this.drawSnack(g, this.snack);
      g.restore();

      g.fillStyle = this.snack.color;
      for (let i = 0; i < 6; i++) {
        const a = i * 1.1 + this.t * 4;
        const r = 18 + ((this.t * 55 + i * 11) % 34);
        g.beginPath();
        g.arc(cx + 5 + Math.cos(a) * r, pawY - 6 + Math.sin(a) * r * 0.6, 3.2, 0, Math.PI * 2);
        g.fill();
      }
    }

    // 3. First-Person Hand extending snack from bottom-right during 'extend'
    if (this.phase === 'extend') {
      const p = Math.min(1, this.t / 1.1);
      const ease = 1 - Math.pow(1 - p, 3);
      const handX = w * 0.88 - ease * (w * 0.28);
      const handY = h * 1.08 - ease * (h * 0.34);

      // Forearm & Bruin sleeve
      g.save();
      g.translate(handX, handY);
      g.rotate(-0.42);
      g.fillStyle = '#2774ae';
      g.fillRect(28, -22, 190, 56);
      g.fillStyle = '#ffd100';
      g.fillRect(28, -22, 14, 56);
      // Hand & fingers
      g.fillStyle = '#e6b894';
      g.beginPath();
      g.ellipse(0, 4, 34, 24, 0, 0, Math.PI * 2);
      g.fill();
      // Held snack at fingertips
      g.save();
      g.translate(-28, -6);
      this.drawSnack(g, this.snack);
      g.restore();
      g.restore();
    }

    // 4. Floating Pokemon-style pink hearts & sparkles in 'happy' phase!
    if (this.phase === 'happy') {
      for (let i = 0; i < 7; i++) {
        const prog = (this.t * 0.7 + i * 0.22) % 1.4;
        const x = cx - 90 + i * 32 + Math.sin(this.t * 4 + i) * 10;
        const y = hy - 20 - prog * 95;
        const alpha = Math.max(0, 1 - prog / 1.35);
        g.save();
        g.globalAlpha = alpha;
        g.fillStyle = i % 2 === 0 ? '#ff4f8b' : '#ffd100';
        g.font = 'bold 26px system-ui, sans-serif';
        g.fillText(i % 2 === 0 ? '♥' : '★', x, y);
        g.restore();
      }
    }
  }

  private drawSnack(g: CanvasRenderingContext2D, s: SquirrelSnack): void {
    g.fillStyle = s.color;
    g.strokeStyle = s.accent;
    g.lineWidth = 3;
    if (s.id === 'fry') {
      g.fillRect(-26, -7, 52, 14);
      g.strokeRect(-26, -7, 52, 14);
    } else if (s.id === 'peanut') {
      g.beginPath();
      g.ellipse(-10, 0, 14, 10, 0, 0, Math.PI * 2);
      g.ellipse(10, 0, 14, 10, 0, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    } else if (s.id === 'muffin') {
      g.beginPath();
      g.arc(0, -2, 18, Math.PI, 0);
      g.lineTo(14, 14);
      g.lineTo(-14, 14);
      g.closePath();
      g.fill();
      g.stroke();
    } else {
      g.beginPath();
      g.arc(0, 0, 17, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
  }

  dispose(): void {
    this.close();
    this.root.remove();
  }
}
