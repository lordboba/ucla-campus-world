// Squirrel encounter overlay: the Feed-or-Fight chooser and the first-person squirrel showdown.
// Same Canvas2D lawn and squirrel as the feeding cutscene (mount/squirrelFeed.ts); the rules live in
// mount/squirrelBattle.ts and this file only plays the events they return. No WebGL, no assets.

import {
  BATTLE_RULES,
  PLAYER_ACTIONS,
  canUse,
  playRound,
  runAway,
  type BattleEvent,
  type BattleOutcome,
  type BattleState,
  type PlayerActionId,
  type SquirrelFightRecord,
} from './squirrelBattle.ts';
import { drawCampusSquirrel, drawSquirrelLawn } from './squirrelFeed.ts';

export interface SquirrelChoiceInfo {
  friendshipLevel: number;
  fedCount: number;
  record: SquirrelFightRecord;
  /** ms until this squirrel will fight again (0 = ready). */
  grudgeMs: number;
}

export type FightCue = 'pick' | 'hit' | 'miss' | 'buff' | 'heal' | 'won' | 'lost' | 'ran';

export interface SquirrelFightHooks {
  /** Player picked Feed: the overlay closes (onClose runs first) and the caller opens the feeding scene. */
  onFeed(): void;
  /** Player picked Fight: return a fresh battle. */
  onFightStart(): BattleState;
  /** Fight is over: apply rewards and return the closing line to show. */
  onEnd(outcome: BattleOutcome, st: BattleState): string;
  onCue?(cue: FightCue): void;
  onClose(): void;
}

type Phase = 'choose' | 'menu' | 'play' | 'end';

const BTN = 'min-height:44px;padding:9px 12px;border-radius:10px;font-weight:800;font-size:14px;cursor:pointer;text-align:left;touch-action:manipulation;';
const ACTION_KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'];
const EVENT_SECS = 1.25;

export class SquirrelFightCutscene {
  private readonly root: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly meters: HTMLDivElement;
  private readonly youBar: HTMLDivElement;
  private readonly sqBar: HTMLDivElement;
  private readonly youNum: HTMLSpanElement;
  private readonly sqNum: HTMLSpanElement;
  private readonly dialogText: HTMLDivElement;
  private readonly choices: HTMLDivElement;
  private readonly footer: HTMLDivElement;
  private open = false;
  private phase: Phase = 'choose';
  private hooks: SquirrelFightHooks | null = null;
  private battle: BattleState | null = null;
  private queue: BattleEvent[] = [];
  private ev: BattleEvent | null = null;
  private et = 0;
  private endT = 0;
  private barsApplied = false;
  private grudge = false;
  private raf = 0;
  private lastTs = 0;

  constructor() {
    this.root = document.createElement('div');
    this.root.dataset.squirrelFight = '1';
    this.root.style.cssText = 'position:fixed;inset:0;z-index:55;display:none;flex-direction:column;align-items:center;justify-content:center;background:rgba(8,14,10,0.82);backdrop-filter:blur(8px);font-family:system-ui,-apple-system,sans-serif;color:#f5f7fa;';

    const frame = document.createElement('div');
    frame.style.cssText = 'width:min(760px,96vw);max-height:98vh;overflow:auto;border-radius:18px;border:3px solid #ffd100;box-shadow:0 24px 70px rgba(0,0,0,0.72);background:#121820;';

    // Two meters side by side above the scene: your Composure and the squirrel's Nerve.
    this.meters = document.createElement('div');
    this.meters.style.cssText = 'display:none;grid-template-columns:1fr 1fr;gap:14px;padding:10px 14px;background:#16263a;border-bottom:3px solid #2774ae;font-size:12.5px;font-weight:800;';
    const meter = (label: string, color: string): [HTMLDivElement, HTMLDivElement, HTMLSpanElement] => {
      const box = document.createElement('div');
      const head = document.createElement('div');
      head.style.cssText = 'display:flex;justify-content:space-between;margin-bottom:4px;letter-spacing:0.02em;';
      const num = document.createElement('span');
      head.innerHTML = `<span>${label}</span>`;
      head.appendChild(num);
      const track = document.createElement('div');
      track.style.cssText = 'height:12px;border-radius:999px;background:rgba(255,255,255,0.14);overflow:hidden;';
      const bar = document.createElement('div');
      bar.style.cssText = `height:100%;width:100%;border-radius:999px;background:${color};transition:width 0.45s ease-out;`;
      track.appendChild(bar);
      box.append(head, track);
      return [box, bar, num];
    };
    const [youBox, youBar, youNum] = meter('You: Composure', 'linear-gradient(90deg,#2774ae,#5fb4ff)');
    const [sqBox, sqBar, sqNum] = meter('Squirrel: Nerve', 'linear-gradient(90deg,#c26a2c,#ffd100)');
    this.youBar = youBar; this.youNum = youNum; this.sqBar = sqBar; this.sqNum = sqNum;
    this.meters.append(youBox, sqBox);
    frame.appendChild(this.meters);

    this.canvas = document.createElement('canvas');
    this.canvas.width = 760;
    this.canvas.height = 420;
    this.canvas.style.cssText = 'display:block;width:100%;height:auto;max-height:38vh;object-fit:cover;object-position:50% 70%;';
    frame.appendChild(this.canvas);

    const dialog = document.createElement('div');
    dialog.style.cssText = 'padding:14px 18px;background:#f8fafc;color:#111827;border-top:4px solid #2774ae;';
    this.dialogText = document.createElement('div');
    this.dialogText.style.cssText = 'font-size:16px;font-weight:800;line-height:1.35;margin-bottom:10px;min-height:2.7em;';
    this.choices = document.createElement('div');
    this.choices.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;';
    this.footer = document.createElement('div');
    this.footer.style.cssText = 'margin-top:10px;font-size:12px;color:#64748b;display:flex;justify-content:space-between;align-items:center;gap:8px;';
    dialog.append(this.dialogText, this.choices, this.footer);
    frame.appendChild(dialog);
    this.root.appendChild(frame);
    document.body.appendChild(this.root);

    this.root.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest('button') as HTMLButtonElement | null;
      if (btn?.disabled) return;
      const d = btn?.dataset;
      if (d?.close) { this.leave(); return; }
      if (d?.pick === 'feed') { this.pickFeed(); return; }
      if (d?.pick === 'fight') { this.pickFight(); return; }
      if (d?.act) { this.act(d.act as PlayerActionId); return; }
      if (d?.run) { this.run(); return; }
      if (this.phase === 'play') this.advance();
      else if (this.phase === 'end' && this.endT > 0.8) this.close();
    });
  }

  isOpen(): boolean { return this.open; }
  currentPhase(): Phase { return this.phase; }
  currentBattle(): BattleState | null { return this.battle; }

  /** Open the Feed-or-Fight chooser in front of the squirrel. */
  show(info: SquirrelChoiceInfo, hooks: SquirrelFightHooks): void {
    this.hooks = hooks;
    this.open = true;
    this.phase = 'choose';
    this.battle = null;
    this.queue = [];
    this.ev = null;
    this.grudge = info.grudgeMs > 0;
    this.lastTs = performance.now();
    this.meters.style.display = 'none';
    const mins = Math.ceil(info.grudgeMs / 60000);
    this.dialogText.textContent = this.grudge
      ? `This squirrel remembers you. It is still sulking (about ${mins} min). It would take a snack, though.`
      : 'A campus squirrel stops and stares you down. It looks like it could go either way.';
    const fightLabel = this.grudge ? 'Fight (it is sulking)' : 'Fight';
    this.choices.innerHTML = `
      <button data-pick="feed" style="${BTN}border:2px solid #2774ae;background:#ffffff;color:#0f172a;">1. Feed <span style="font-weight:600;color:#475569">(make a friend)</span></button>
      <button data-pick="fight" ${this.grudge ? 'disabled' : ''} style="${BTN}border:2px solid #c2410c;background:${this.grudge ? '#e2e8f0' : '#fff7ed'};color:${this.grudge ? '#94a3b8' : '#7c2d12'};${this.grudge ? 'cursor:not-allowed;' : ''}">2. ${fightLabel}</button>`;
    const r = info.record;
    this.footer.innerHTML = `<span>Fed: ${info.fedCount} · Friendship Lv.${info.friendshipLevel} · Showdowns won: ${r.wins}</span>${this.closeButton('Leave (Esc)')}`;
    this.root.style.display = 'flex';
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.loop);
  }

  private closeButton(label: string, primary = false): string {
    return `<button data-close="1" style="min-height:36px;padding:5px 12px;border-radius:7px;${primary ? 'border:none;background:#2774ae;color:#fff;' : 'border:1px solid #cbd5e1;background:#e2e8f0;color:#1e293b;'}font-weight:700;cursor:pointer;flex:none;">${label}</button>`;
  }

  private pickFeed(): void {
    if (this.phase !== 'choose') return;
    const h = this.hooks;
    this.close();
    h?.onFeed();
  }

  private pickFight(): void {
    if (this.phase !== 'choose' || this.grudge || !this.hooks) return;
    this.battle = this.hooks.onFightStart();
    this.hooks.onCue?.('pick');
    this.meters.style.display = 'grid';
    this.updateBars(true);
    const friendly = this.battle.friendTrim < 1 ? ' It remembers your snacks, so it might pull its punches.' : '';
    this.showMenu(`The squirrel puffs up its tail and squares off with you.${friendly} What's your move?`);
  }

  private showMenu(text: string): void {
    const st = this.battle;
    if (!st) return;
    this.phase = 'menu';
    this.ev = null;
    this.dialogText.textContent = text;
    this.choices.innerHTML = PLAYER_ACTIONS.map((a, i) => {
      const ok = canUse(st, a.id);
      const left = Number.isFinite(st.uses[a.id]) ? ` (${st.uses[a.id]} left)` : '';
      return `<button data-act="${a.id}" ${ok ? '' : 'disabled'} title="${a.blurb}" style="${BTN}border:2px solid #2774ae;background:${ok ? '#ffffff' : '#e2e8f0'};color:${ok ? '#0f172a' : '#94a3b8'};">${i + 1}. ${a.name}<span style="display:block;font-weight:600;font-size:11.5px;color:#64748b">${a.blurb}${left}</span></button>`;
    }).join('') + `<button data-run="1" style="${BTN}border:2px solid #94a3b8;background:#f1f5f9;color:#334155;">R. Walk away<span style="display:block;font-weight:600;font-size:11.5px;color:#64748b">Always works. Costs a little pride.</span></button>`;
    this.footer.innerHTML = `<span>Round ${st.turn + 1} · Keys 1-5, R walks away</span>${this.closeButton('Walk away (Esc)')}`;
  }

  private act(id: PlayerActionId): void {
    if (this.phase !== 'menu' || !this.battle) return;
    const evs = playRound(this.battle, id);
    if (!evs.length) return;
    this.hooks?.onCue?.('pick');
    this.play(evs);
  }

  private run(): void {
    if (this.phase !== 'menu' || !this.battle) return;
    this.play(runAway(this.battle));
  }

  private play(evs: BattleEvent[]): void {
    this.phase = 'play';
    this.queue = evs.slice();
    this.choices.innerHTML = '';
    this.footer.innerHTML = `<span>Click or Space to speed up</span>${this.closeButton('Walk away (Esc)')}`;
    this.next();
  }

  private next(): void {
    const e = this.queue.shift() ?? null;
    if (!e) {
      this.finishPlay();
      return;
    }
    this.ev = e;
    this.et = 0;
    this.barsApplied = false;
    this.dialogText.textContent = e.text;
    const cue: FightCue = e.move === 'run' ? 'ran'
      : e.actor === 'system' ? (this.battle?.outcome === 'won' ? 'won' : 'lost')
        : e.heal > 0 && e.damage === 0 ? 'heal'
          : e.damage > 0 ? 'hit'
            : e.hit && (e.move === 'clap' || e.move === 'chitter') ? 'buff'
              : e.hit ? 'pick' : 'miss';
    this.hooks?.onCue?.(cue);
  }

  private advance(): void {
    if (this.phase !== 'play' || !this.ev) return;
    if (this.et < 0.35) return; // ignore double taps
    this.updateBars(false, this.ev);
    this.next();
  }

  private finishPlay(): void {
    const st = this.battle;
    if (!st) return;
    if (st.outcome === 'ongoing') {
      this.showMenu('Your move.');
      return;
    }
    this.phase = 'end';
    this.endT = 0;
    const line = this.hooks?.onEnd(st.outcome, st) ?? '';
    this.dialogText.textContent = line;
    this.choices.innerHTML = '';
    this.footer.innerHTML = `<span>Space or click to continue</span>${this.closeButton('Done (E)', true)}`;
  }

  private updateBars(reset: boolean, e?: BattleEvent): void {
    const st = this.battle;
    if (!st) return;
    const you = reset ? st.playerHp : e ? e.playerHp : st.playerHp;
    const sq = reset ? st.squirrelHp : e ? e.squirrelHp : st.squirrelHp;
    this.youBar.style.width = `${(100 * you) / BATTLE_RULES.playerMaxHp}%`;
    this.sqBar.style.width = `${(100 * sq) / BATTLE_RULES.squirrelMaxHp}%`;
    this.youNum.textContent = `${you}/${BATTLE_RULES.playerMaxHp}`;
    this.sqNum.textContent = `${sq}/${BATTLE_RULES.squirrelMaxHp}`;
  }

  /** Esc / Leave: walks away mid-fight (counts as running), otherwise closes. */
  private leave(): void {
    if (this.battle && this.battle.outcome === 'ongoing' && (this.phase === 'menu' || this.phase === 'play')) {
      this.queue = [];
      if (this.ev) this.updateBars(false, this.ev);
      // a round already resolved may have ended the fight; only walk away if it is still on
      if (this.battle.outcome === 'ongoing') {
        this.play(runAway(this.battle));
        return;
      }
    }
    if (this.phase === 'play' && this.battle && this.battle.outcome !== 'ongoing') {
      // skip to the result; walking away has nothing more to show, so Esc leaves at once
      this.queue = [];
      this.finishPlay();
      if (this.battle.outcome !== 'ran') return;
    }
    this.close();
  }

  handleKey(code: string): boolean {
    if (!this.open) return false;
    if (code === 'Escape') { this.leave(); return true; }
    if (this.phase === 'choose') {
      if (code === 'Digit1' || code === 'KeyF') this.pickFeed();
      else if (code === 'Digit2') this.pickFight();
    } else if (this.phase === 'menu') {
      const i = ACTION_KEYS.indexOf(code);
      if (i >= 0 && PLAYER_ACTIONS[i]) this.act(PLAYER_ACTIONS[i]!.id);
      else if (code === 'KeyR') this.run();
    } else if (this.phase === 'play') {
      if (code === 'Space' || code === 'Enter' || code === 'KeyE') this.advance();
    } else if (this.phase === 'end') {
      if ((code === 'Space' || code === 'Enter' || code === 'KeyE') && this.endT > 0.4) this.close();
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
    const dt = Math.min(0.1, Math.max(0, (now - this.lastTs) / 1000));
    this.lastTs = now;
    if (this.phase === 'play' && this.ev) {
      this.et += dt;
      if (!this.barsApplied && this.et > 0.45) {
        this.barsApplied = true;
        this.updateBars(false, this.ev);
      }
      const dur = this.ev.actor === 'system' || this.ev.move === 'run' ? EVENT_SECS + 0.4 : EVENT_SECS + Math.min(1.2, this.ev.text.length * 0.012);
      if (this.et >= dur) {
        this.updateBars(false, this.ev);
        this.next();
      }
    } else if (this.phase === 'end') {
      this.endT += dt;
    }
    this.draw(now / 1000);
    this.raf = requestAnimationFrame(this.loop);
  };

  // ---------------------------------------------------------------- drawing

  private draw(clock: number): void {
    const g = this.canvas.getContext('2d');
    if (!g) return;
    const w = this.canvas.width, h = this.canvas.height;
    const outcome = this.battle?.outcome ?? 'ongoing';
    const ending = this.phase === 'end' || (this.ev?.actor === 'system') || this.ev?.move === 'run';
    const endClock = this.phase === 'end' ? this.endT + EVENT_SECS : this.et;

    if (ending && outcome === 'lost') {
      this.drawOnYourBack(g, w, h, clock, endClock);
      return;
    }

    const e = this.phase === 'play' ? this.ev : null;
    const t = this.et;
    g.save();

    // camera moves: sidestep slides the view, a hit on you shakes it
    let camX = 0, camY = 0;
    if (e?.anim === 'sidestep' || e?.anim === 'dodged') camX = Math.sin(Math.min(1, t / 0.6) * Math.PI) * 70;
    if (e?.actor === 'squirrel' && e.damage > 0 && t > 0.35 && t < 0.7) {
      camX += Math.sin(t * 90) * 9;
      camY += Math.cos(t * 70) * 6;
    }
    if (ending && outcome === 'ran') camY = -Math.min(1, endClock / 1.2) * 40;
    g.translate(camX, camY);
    drawSquirrelLawn(g, w, h, clock);

    // the squirrel
    let cx = w * 0.5, cy = h * 0.68 + Math.sin(clock * 3.2) * 3, scale = 1, tilt = 0;
    let eyes: 'open' | 'happy' | 'angry' | 'dizzy' = this.phase === 'choose' ? 'open' : 'angry';
    let mouth = 0;
    let tailWag = Math.sin(clock * 2.5) * 0.05;
    let pawY: number | undefined;
    let flash = 0;

    if (e) {
      const hitSq = e.actor === 'player' && e.damage > 0;
      if (hitSq && t > 0.4) {
        const k = Math.max(0, 1 - (t - 0.4) / 0.6);
        cx += Math.sin(t * 60) * 10 * k;
        tilt = 0.18 * k;
        eyes = t < 0.95 ? 'dizzy' : 'angry';
        flash = t < 0.55 ? 0.55 : 0;
      }
      if (e.anim === 'whiff' && t > 0.25 && t < 0.8) cy -= Math.sin(((t - 0.25) / 0.55) * Math.PI) * 55; // hop over it
      if (e.anim === 'clap' && e.hit && t > 0.6) { eyes = 'open'; cy += 6; tailWag = -0.25; }
      if (e.actor === 'squirrel') {
        const move = e.move;
        if (move === 'chitter' || e.anim === 'chitter') {
          cx += Math.sin(t * 80) * 4;
          tailWag = Math.sin(t * 30) * 0.2;
          mouth = 4 + Math.abs(Math.sin(t * 25)) * 6;
        } else if (move === 'pounce') {
          const p = Math.sin(Math.min(1, t / 0.7) * Math.PI);
          scale = 1 + p * 0.9;
          cy += p * 70;
          mouth = p * 10;
        } else if (move === 'grab') {
          const p = Math.sin(Math.min(1, t / 0.6) * Math.PI);
          scale = 1 + p * 0.6;
          cy += p * 50;
          pawY = -40 + p * 70;
        } else if (move === 'acorn') {
          pawY = t < 0.3 ? -60 : -20;
        }
      }
      if (e.actor === 'system' && outcome === 'won') eyes = 'dizzy';
    } else if (this.phase === 'end' && outcome === 'won') {
      eyes = 'dizzy';
    }

    // win: it scampers off right and up the tree trunk
    let trunk = false;
    if (ending && outcome === 'won') {
      trunk = true;
      const run = Math.max(0, endClock - 0.5);
      cx += Math.min(1, run / 0.8) * (w * 0.38);
      cy -= Math.max(0, run - 0.8) * 220;
      scale = 0.75;
      tilt = run > 0.8 ? -1.3 : 0;
    }
    if (ending && outcome === 'ran') scale *= 1 - Math.min(0.4, endClock * 0.3);

    if (trunk) {
      g.fillStyle = '#6b4a2f';
      g.fillRect(w * 0.84, 0, 64, h * 0.8);
      g.fillStyle = '#3f7d3a';
      g.beginPath();
      g.ellipse(w * 0.88, 10, 130, 70, 0, 0, Math.PI * 2);
      g.fill();
    }

    g.save();
    g.translate(cx, cy);
    g.rotate(tilt);
    g.scale(scale, scale);
    const { hx, hy } = drawCampusSquirrel(g, 0, 0, { shadowY: h * 0.12, tailWag, eyes, mouth, pawY });
    g.restore();
    if (flash > 0) {
      g.save();
      g.globalAlpha = flash;
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.ellipse(cx, cy - 30, 90, 120, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }

    if (e) this.drawEventFx(g, w, h, e, t, cx + hx * scale, cy + hy * scale);
    g.restore();

    // you took a hit: a soft red edge
    if (e?.actor === 'squirrel' && e.damage > 0 && t > 0.35) {
      const a = Math.max(0, 0.5 - (t - 0.35) * 0.6);
      const vg = g.createRadialGradient(w / 2, h / 2, h * 0.35, w / 2, h / 2, w * 0.62);
      vg.addColorStop(0, 'rgba(255,60,60,0)');
      vg.addColorStop(1, `rgba(255,60,60,${a})`);
      g.fillStyle = vg;
      g.fillRect(0, 0, w, h);
    }
    if (e) this.drawNumber(g, w, h, e, t, cx, cy);
  }

  private drawEventFx(g: CanvasRenderingContext2D, w: number, h: number, e: BattleEvent, t: number, headX: number, headY: number): void {
    const ease = (p: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, p)), 3);
    if (e.anim === 'swing' || (e.anim === 'whiff' && e.move === 'swing')) {
      // a backpack arcs in from the bottom right
      const p = ease(t / 0.45);
      const back = t > 0.6 ? ease((t - 0.6) / 0.4) : 0;
      const x = w * 0.95 - p * w * 0.4 + back * w * 0.4 + (e.hit ? 0 : p * 60);
      const y = h * 1.1 - p * h * 0.55 + back * h * 0.55;
      g.save();
      g.translate(x, y);
      g.rotate(-0.9 * p);
      g.fillStyle = '#2774ae';
      g.fillRect(-55, -45, 110, 95);
      g.fillStyle = '#1d5a88';
      g.fillRect(-40, 5, 80, 35);
      g.fillStyle = '#ffd100';
      g.fillRect(-55, -45, 110, 10);
      g.restore();
    } else if (e.anim === 'textbook' || (e.anim === 'whiff' && e.move === 'textbook')) {
      // the book flies from the bottom toward the squirrel (or wide of it), spinning
      const p = ease(t / 0.5);
      const x = w * 0.5 + (e.hit ? 0 : p * 190);
      const y = h * 1.05 - p * (h * 0.6);
      const s = 1.6 - p * 0.9;
      g.save();
      g.translate(x, y);
      g.rotate(p * 5);
      g.scale(s, s);
      g.fillStyle = '#8c2f39';
      g.fillRect(-40, -28, 80, 56);
      g.fillStyle = '#f3ead8';
      g.fillRect(34, -26, 6, 52);
      g.fillStyle = '#ffd100';
      g.font = 'bold 15px system-ui, sans-serif';
      g.fillText('CHEM', -24, 6);
      g.restore();
    } else if (e.anim === 'clap') {
      // two hands clapping eight times, with a shout bubble
      const n = Math.min(8, Math.floor(t / 0.11));
      const closed = Math.floor(t / 0.055) % 2 === 0 && n < 8;
      for (const side of [-1, 1]) {
        g.fillStyle = '#e6b894';
        g.beginPath();
        g.ellipse(w * 0.5 + side * (closed ? 22 : 70), h * 0.95, 40, 55, side * 0.3, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#2774ae';
        g.fillRect(w * 0.5 + side * (closed ? 22 : 70) - 30, h * 0.98 + 20, 60, 40);
      }
      g.fillStyle = '#ffd100';
      g.strokeStyle = '#0f2a44';
      g.lineWidth = 4;
      g.font = 'bold 26px system-ui, sans-serif';
      const txt = n >= 8 ? 'U! C! L! A!' : `${n}`;
      g.strokeText(txt, w * 0.14, h * 0.2);
      g.fillText(txt, w * 0.14, h * 0.2);
    } else if (e.anim === 'eat') {
      const p = Math.sin(Math.min(1, t / 0.9) * Math.PI);
      g.save();
      g.translate(w * 0.3, h * 1.15 - p * h * 0.35);
      g.fillStyle = '#e6b894';
      g.beginPath();
      g.ellipse(0, 30, 40, 30, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#d9a441';
      g.fillRect(-30, -40, 60, 70);
      g.fillStyle = '#ffffff';
      g.font = 'bold 12px system-ui, sans-serif';
      g.fillText('TRAIL', -18, -14);
      g.fillText('MIX', -11, 2);
      g.restore();
    } else if (e.actor === 'squirrel' && e.move === 'acorn') {
      // acorn grows from the squirrel's paw toward the camera (or zips past when it misses)
      const p = Math.min(1, Math.max(0, (t - 0.25) / 0.5));
      if (p > 0 && p < 1) {
        const miss = !e.hit || e.anim === 'dodged';
        const x = headX + (w * 0.5 - headX) * p + (miss ? p * p * 300 : 0);
        const y = headY + 40 + (h * 0.45 - headY) * p;
        const r = 8 + p * 46;
        g.fillStyle = '#8a5a2b';
        g.beginPath();
        g.ellipse(x, y + r * 0.2, r * 0.8, r, 0, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#5b3a1c';
        g.beginPath();
        g.ellipse(x, y - r * 0.6, r * 0.95, r * 0.45, 0, 0, Math.PI * 2);
        g.fill();
      }
      if (e.hit && e.anim !== 'dodged' && t > 0.75 && t < 1.1) this.drawBurst(g, w * 0.5, h * 0.45, 'BONK');
    } else if (e.actor === 'squirrel' && e.move === 'chitter' && t < 1.1) {
      g.fillStyle = '#c2410c';
      g.font = 'bold 22px system-ui, sans-serif';
      for (let i = 0; i < 3; i++) {
        const a = -1.2 + i * 0.8;
        const r = 70 + ((t * 120 + i * 20) % 40);
        g.fillText(i === 1 ? '!!' : 'chk', headX + Math.cos(a) * r - 12, headY - 30 + Math.sin(a) * r * 0.5);
      }
    }
    if (e.actor === 'squirrel' && (e.move === 'pounce' || e.move === 'grab') && e.hit && e.anim !== 'dodged' && t > 0.4 && t < 0.8) {
      this.drawBurst(g, w * 0.5, h * 0.6, e.move === 'grab' ? 'SNATCH' : 'OOF');
    }
  }

  private drawBurst(g: CanvasRenderingContext2D, x: number, y: number, word: string): void {
    g.save();
    g.fillStyle = '#ffd100';
    g.strokeStyle = '#0f2a44';
    g.lineWidth = 3;
    g.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const r = i % 2 === 0 ? 70 : 42;
      g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.7);
    }
    g.closePath();
    g.fill();
    g.stroke();
    g.fillStyle = '#0f2a44';
    g.font = 'bold 22px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(word, x, y + 8);
    g.restore();
  }

  private drawNumber(g: CanvasRenderingContext2D, w: number, h: number, e: BattleEvent, t: number, cx: number, cy: number): void {
    if (t < 0.45 || t > 1.4) return;
    let txt = '';
    let color = '#ffffff';
    let x = cx, y = cy - 150;
    if (e.damage > 0) {
      txt = `-${e.damage}`;
      color = e.actor === 'player' ? '#ffd100' : '#ff5a5a';
      if (e.actor === 'squirrel') { x = w * 0.5; y = h * 0.32; }
    } else if (e.heal > 0 && e.actor === 'player') {
      txt = `+${e.heal}`; color = '#5fe08a'; x = w * 0.3; y = h * 0.5;
    } else if (!e.hit && e.actor !== 'system') {
      txt = 'miss'; color = '#e2e8f0';
    } else if (e.anim === 'dodged') {
      txt = 'dodged!'; color = '#e2e8f0'; x = w * 0.5; y = h * 0.3;
    }
    if (!txt) return;
    const rise = (t - 0.45) * 40;
    g.save();
    g.globalAlpha = Math.max(0, 1 - (t - 0.45) / 0.95);
    g.font = `bold ${e.crit ? 42 : 34}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.lineWidth = 5;
    g.strokeStyle = '#0f172a';
    g.strokeText(txt, x, y - rise);
    g.fillStyle = color;
    g.fillText(txt, x, y - rise);
    g.restore();
  }

  /** Lost: you are flat on your back looking at the sky, the squirrel peers down at you, tiny stars circle. */
  private drawOnYourBack(g: CanvasRenderingContext2D, w: number, h: number, clock: number, t: number): void {
    const tip = Math.min(1, t / 0.7);
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#5aa6e6');
    sky.addColorStop(1, '#cfe9fb');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    // grass blades framing the bottom of the view
    g.fillStyle = '#4f9a42';
    for (let i = 0; i < 40; i++) {
      const x = (i / 40) * w;
      g.beginPath();
      g.moveTo(x, h);
      g.lineTo(x + 9, h - 30 - (i % 3) * 14 + (1 - tip) * 80);
      g.lineTo(x + 18, h);
      g.fill();
    }
    // a branch overhead
    g.strokeStyle = '#6b4a2f';
    g.lineWidth = 16;
    g.beginPath();
    g.moveTo(w, 40);
    g.quadraticCurveTo(w * 0.6, 70, w * 0.35, 20);
    g.stroke();
    // the squirrel looks down at you, upside down from the top of the view
    const peek = Math.min(1, Math.max(0, (t - 0.5) / 0.6));
    g.save();
    g.translate(w * 0.5, -150 + peek * 260);
    g.rotate(Math.PI + Math.sin(clock * 2) * 0.05);
    drawCampusSquirrel(g, 0, 0, { shadowY: -1000, tailWag: Math.sin(clock * 6) * 0.15, eyes: 'happy', mouth: 0 });
    g.restore();
    // stars circling your head
    g.fillStyle = '#ffd100';
    g.font = 'bold 24px system-ui, sans-serif';
    for (let i = 0; i < 5; i++) {
      const a = clock * 2.2 + (i / 5) * Math.PI * 2;
      g.fillText('★', w * 0.5 + Math.cos(a) * 160 - 10, h * 0.78 + Math.sin(a) * 30);
    }
  }

  /** Test hook: the battle so far (read only). */
  snapshot(): { phase: Phase; outcome: BattleOutcome | null; playerHp: number; squirrelHp: number; turn: number; usable: PlayerActionId[] } {
    const st = this.battle;
    return {
      phase: this.phase, outcome: st?.outcome ?? null, playerHp: st?.playerHp ?? 0, squirrelHp: st?.squirrelHp ?? 0, turn: st?.turn ?? 0,
      usable: st ? PLAYER_ACTIONS.filter((a) => canUse(st, a.id)).map((a) => a.id) : [],
    };
  }

  /** Test hook: press an action or walk away as if clicked. */
  choose(what: 'feed' | 'fight' | PlayerActionId | 'run'): void {
    if (what === 'feed') this.pickFeed();
    else if (what === 'fight') this.pickFight();
    else if (what === 'run') this.run();
    else this.act(what);
  }

  /** Test hook: skip the current animation. */
  skip(): void {
    if (this.phase !== 'play' || !this.ev) return;
    this.et = Math.max(this.et, 0.35);
    this.advance();
  }

  dispose(): void {
    this.close();
    this.root.remove();
  }
}
