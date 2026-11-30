// Field-goal minigame view: three timing meters (aim, power, angle), one big button (tap / click / Space /
// Enter), an accessible slider mode, and an original 2D canvas showing the launch arrow, the flight from the
// side and where the ball crosses the posts. All rules live in kickModel.ts + the shared physics.
import { KICK, kickPosition } from '../../../../shared/quests.ts';
import type { KickSetup } from '../../../../shared/quests.ts';
import {
  angleToSweep, createKickMeter, goalText, KICK_OUTCOME_TEXT, meterValues, pressMeter, sampleTrajectory, windText,
} from '../kickModel.ts';
import type { KickMeter, KickResult } from '../kickModel.ts';
import type { QuestManager } from '../manager.ts';
import { h, setText } from './dom.ts';

const SAMPLES = 40;
const PLAYBACK = 1.5;      // flight is shown a little faster than real time
const GOLD = '#ffd100';

interface MeterEls { box: HTMLElement; value: HTMLElement; mark: HTMLElement; track: HTMLElement; range: HTMLInputElement }

export class KickOverlay {
  readonly el: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly info: HTMLElement;
  private readonly windEl: HTMLElement;
  private readonly tally: HTMLElement;
  private readonly verdict: HTMLElement;
  private readonly go: HTMLButtonElement;
  private readonly help: HTMLElement;
  private readonly modeBtn: HTMLButtonElement;
  private readonly meters: Record<'aim' | 'power' | 'angle', MeterEls>;
  private readonly path = new Float32Array((SAMPLES + 1) * 3);
  private meter: KickMeter;
  private setup: KickSetup | null = null;
  private index = 0;
  private total = 0;
  private outcomes: (boolean | undefined)[] = [];
  private result: KickResult | null = null;
  private flightStart = 0;
  private landed = false;
  private sliders = false;
  private raf = 0;
  private disposed = false;

  constructor(private readonly manager: QuestManager, private readonly onDone: () => void) {
    this.meter = createKickMeter(performance.now());
    this.info = h('b');
    this.windEl = h('span', { class: 'qs-wind' });
    this.tally = h('span', { class: 'qs-tally', role: 'img' });
    this.canvas = h('canvas', { 'aria-hidden': 'true' });
    this.ctx = this.canvas.getContext('2d');
    this.verdict = h('div', { class: 'qs-verdict qs-hidden', role: 'status', 'aria-live': 'polite' });
    const field = h('div', { class: 'qs-field', onpointerdown: (e: PointerEvent) => { e.preventDefault(); this.press(); } }, this.canvas, this.verdict);
    const mk = (key: 'aim' | 'power' | 'angle', label: string, min: number, max: number, step: number): MeterEls => {
      const value = h('b');
      const mark = h('div', { class: 'qs-meter-mark' });
      const track = h('div', { class: 'qs-meter-track' }, mark);
      const range = h('input', {
        type: 'range', min, max, step, class: 'qs-hidden', 'aria-label': label,
        oninput: () => { this.fromSliders(); },
      });
      const box = h('div', { class: `qs-meter qs-${key}` }, h('div', { class: 'qs-meter-top' }, h('span', { text: label }), value), track, range);
      return { box, value, mark, track, range };
    };
    this.meters = { aim: mk('aim', 'Aim', -1, 1, 0.02), power: mk('power', 'Power', 0, 1, 0.01), angle: mk('angle', 'Angle', KICK.minAngle, KICK.maxAngle, 1) };
    this.go = h('button', { class: 'qs-btn qs-primary qs-kick-go', type: 'button', 'data-fk': 'kick-go', 'data-autofocus': '', onclick: () => { this.press(); } });
    this.help = h('p', { class: 'qs-kick-help' });
    this.modeBtn = h('button', { class: 'qs-btn qs-quiet qs-small', type: 'button', 'data-fk': 'kick-mode', onclick: () => { this.setSliders(!this.sliders); } });
    this.el = h('div', { class: 'qs-kick' },
      h('div', { class: 'qs-kick-info' }, this.info, this.windEl, this.tally),
      field,
      h('div', { class: 'qs-meters' }, this.meters.aim.box, this.meters.power.box, this.meters.angle.box),
      this.go, this.help,
      h('div', { style: 'text-align:center;margin-top:4px' }, this.modeBtn),
    );
    this.el.addEventListener('keydown', (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if ((e.key === ' ' || e.key === 'Enter') && t && t.tagName !== 'BUTTON' && t.tagName !== 'INPUT') { e.preventDefault(); this.press(); }
    });
    this.nextKick();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  focus(): void { this.go.focus({ preventScroll: true }); }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
  }

  /** Loads the next attempt from the manager; false when the contest is over. */
  private nextKick(): boolean {
    const k = this.manager.kickSetup();
    if (!k) { this.setup = null; return false; }
    this.setup = k.setup;
    this.index = k.index;
    this.total = k.total;
    this.result = null;
    this.landed = false;
    this.meter = createKickMeter(performance.now(), k.index);
    this.verdict.classList.add('qs-hidden');
    setText(this.info, `Kick ${k.index + 1} of ${k.total}: ${goalText(k.setup.goal)}`);
    setText(this.windEl, `Wind: ${windText(k.setup)}`);
    this.meters.aim.range.value = '0';
    this.meters.power.range.value = '0.6';
    this.meters.angle.range.value = '40';
    this.renderTally();
    this.renderControls();
    return true;
  }

  private renderTally(): void {
    this.tally.replaceChildren();
    let good = 0;
    for (let i = 0; i < this.total; i++) {
      const o = this.outcomes[i];
      if (o === true) good++;
      this.tally.append(h('i', { class: `qs-pip${o === true ? ' qs-yes' : o === false ? ' qs-no' : i === this.index && !this.result ? ' qs-now' : ''}` }));
    }
    this.tally.setAttribute('aria-label', `${good} good so far`);
  }

  private setSliders(on: boolean): void {
    this.sliders = on;
    if (!this.result) this.meter = createKickMeter(performance.now(), this.index);
    this.renderControls();
  }

  private renderControls(): void {
    const s = this.sliders;
    for (const m of Object.values(this.meters)) {
      m.track.classList.toggle('qs-hidden', s);
      m.range.classList.toggle('qs-hidden', !s);
      m.range.disabled = this.result !== null;
    }
    setText(this.modeBtn, s ? 'Use the timing meters' : 'Prefer sliders? No timing needed');
    const more = this.manager.kickSetup() !== null;
    let label: string, help: string;
    if (this.result) {
      label = !this.landed ? '...' : more ? 'Next kick' : 'Finish';
      help = this.landed ? (more ? 'Space or tap for the next attempt.' : 'That was the last attempt.') : '';
    } else if (s) {
      label = 'Kick!';
      help = 'Set aim, power and angle, then kick. Mind the wind.';
    } else {
      label = this.meter.phase === 'aim' ? 'Lock aim' : this.meter.phase === 'power' ? 'Lock power' : 'Kick!';
      help = 'Tap the field, or press Space, to stop each meter. Esc leaves; your kicks are kept.';
    }
    setText(this.go, label);
    // never really disabled: a disabled button drops keyboard focus mid-flight; press() ignores it instead
    this.go.setAttribute('aria-disabled', String(this.result !== null && !this.landed));
    setText(this.help, help);
    (['aim', 'power', 'angle'] as const).forEach((k) => this.meters[k].box.classList.toggle('qs-now', !this.result && !s && this.meter.phase === k));
  }

  private fromSliders(): void {
    if (this.result) return;
    this.meter = { ...this.meter, aimX: Number(this.meters.aim.range.value), power: Number(this.meters.power.range.value), angle: Number(this.meters.angle.range.value) };
  }

  /** The one button: lock a meter, kick, or move on. */
  press(): void {
    if (this.disposed) return;
    const now = performance.now();
    if (this.result) {
      if (!this.landed) return;
      if (!this.nextKick()) this.onDone();
      return;
    }
    if (!this.setup) { this.onDone(); return; }
    if (this.sliders) { this.fromSliders(); this.meter = { ...this.meter, phase: 'locked' }; }
    else this.meter = pressMeter(this.meter, now);
    if (this.meter.phase !== 'locked') { this.renderControls(); return; }
    const res = this.manager.kick(this.meter.power, this.meter.angle, this.meter.aimX);
    if (!res) { this.onDone(); return; }
    this.result = res;
    this.outcomes[res.index] = res.outcome === 'good';
    sampleTrajectory(res.flight, SAMPLES, this.path);
    this.flightStart = now;
    this.landed = false;
    this.renderControls();
  }

  private loop(): void {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (!this.el.isConnected) return;
    const now = performance.now();
    const v = this.result ? { aimX: this.result.aimX, power: this.result.power, angle: this.result.angle } : meterValues(this.sliders ? { ...this.meter, phase: 'locked' } : this.meter, now);
    this.placeMark(this.meters.aim, (v.aimX + 1) / 2, `${v.aimX >= 0 ? '+' : ''}${(v.aimX * ((KICK.maxAimYaw * 180) / Math.PI)).toFixed(0)}°`, this.meter.phase !== 'aim' || this.sliders || this.result !== null);
    this.placeMark(this.meters.power, v.power, `${Math.round(v.power * 100)}%`, (this.meter.phase !== 'aim' && this.meter.phase !== 'power') || this.sliders || this.result !== null);
    this.placeMark(this.meters.angle, angleToSweep(v.angle), `${Math.round(v.angle)}°`, this.meter.phase === 'locked' || this.sliders || this.result !== null);
    let t = -1;
    if (this.result) {
      t = ((now - this.flightStart) / 1000) * PLAYBACK;
      if (!this.landed && t >= this.result.flight.flightTime) {
        this.landed = true;
        const good = this.result.outcome === 'good';
        setText(this.verdict, KICK_OUTCOME_TEXT[this.result.outcome]);
        this.verdict.className = `qs-verdict${good ? ' qs-yes' : ''}`;
        this.renderTally();
        this.renderControls();
      }
    }
    this.draw(v, t);
  }

  private placeMark(m: MeterEls, frac: number, text: string, known: boolean): void {
    const w = m.track.clientWidth;
    m.mark.style.transform = `translateX(${(Math.max(0, Math.min(1, frac)) * w).toFixed(1)}px)`;
    setText(m.value, known ? text : '');
  }

  // ------------------------------------------------------------ canvas
  private draw(v: { aimX: number; power: number; angle: number }, t: number): void {
    const ctx = this.ctx, setup = this.setup ?? this.result?.setup;
    if (!ctx || !setup) return;
    const cw = this.canvas.clientWidth, ch = this.canvas.clientHeight;
    if (cw === 0 || ch === 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.canvas.width !== Math.round(cw * dpr) || this.canvas.height !== Math.round(ch * dpr)) {
      this.canvas.width = Math.round(cw * dpr);
      this.canvas.height = Math.round(ch * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const wide = cw >= 560;
    const sideW = wide ? Math.round(cw * 0.62) : cw, sideH = wide ? ch : Math.round(ch * 0.54);
    this.drawSide(ctx, 0, 0, sideW, sideH, setup, v, t);
    if (wide) this.drawGoal(ctx, sideW, 0, cw - sideW, ch, setup, v, t);
    else this.drawGoal(ctx, 0, sideH, cw, ch - sideH, setup, v, t);
  }

  private drawSide(ctx: CanvasRenderingContext2D, x0: number, y0: number, w: number, h2: number, setup: KickSetup, v: { power: number; angle: number }, t: number): void {
    const D = setup.goal.distance;
    ctx.save();
    ctx.beginPath(); ctx.rect(x0, y0, w, h2); ctx.clip();
    const sky = ctx.createLinearGradient(0, y0, 0, y0 + h2);
    sky.addColorStop(0, '#17365c'); sky.addColorStop(1, '#3f79ad');
    ctx.fillStyle = sky; ctx.fillRect(x0, y0, w, h2);
    const groundH = 24;
    const gy = y0 + h2 - groundH;
    drawStands(ctx, x0, gy, w);
    const spanX = Math.max(D * 1.28 + 4, 30);
    const s = Math.min((w - 34) / spanX, (h2 - groundH - 18) / 17);
    const ox = x0 + 22;
    const px = (m: number): number => ox + m * s;
    const py = (m: number): number => gy - m * s;
    // turf with 10-yard stripes
    ctx.fillStyle = '#2f7d4a'; ctx.fillRect(x0, gy, w, groundH);
    ctx.fillStyle = 'rgba(255,255,255,0.09)';
    for (let yd = 0, i = 0; px(yd * 0.9144) < x0 + w; yd += 10, i++) if (i % 2 === 0) ctx.fillRect(px(yd * 0.9144), gy, 9.144 * s, groundH);
    ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.font = '600 10px system-ui, sans-serif'; ctx.textAlign = 'center';
    for (let yd = 10; px(yd * 0.9144) < x0 + w - 8; yd += 10) ctx.fillText(String(yd), px(yd * 0.9144), gy + 16);
    // posts (side on): support, crossbar height, uprights above
    const gx = px(D), top = setup.goal.crossbarHeight + (setup.goal.uprightHeight ?? 9);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#c9cfd8'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx, py(setup.goal.crossbarHeight)); ctx.stroke();
    ctx.strokeStyle = GOLD; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(gx, py(setup.goal.crossbarHeight)); ctx.lineTo(gx, py(top)); ctx.stroke();
    ctx.fillStyle = GOLD; ctx.beginPath(); ctx.arc(gx, py(setup.goal.crossbarHeight), 4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.textAlign = 'left'; ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillText('Side view', x0 + 10, y0 + 16);
    // launch arrow (before the kick)
    if (t < 0) {
      const a = (v.angle * Math.PI) / 180, len = 22 + v.power * 58;
      const ex = px(0) + Math.cos(a) * len, ey = py(0) - Math.sin(a) * len;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 2.5; ctx.setLineDash([5, 5]);
      ctx.beginPath(); ctx.moveTo(px(0), py(0)); ctx.lineTo(ex, ey); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#fff'; ctx.beginPath();
      ctx.moveTo(ex + Math.cos(a) * 7, ey - Math.sin(a) * 7);
      ctx.lineTo(ex + Math.cos(a + 2.5) * 6, ey - Math.sin(a + 2.5) * 6);
      ctx.lineTo(ex + Math.cos(a - 2.5) * 6, ey - Math.sin(a - 2.5) * 6);
      ctx.closePath(); ctx.fill();
    }
    // flight trail + ball
    let bx = px(0), by = py(0.11);
    if (t >= 0 && this.result) {
      const f = this.result.flight;
      const tt = Math.min(t, f.flightTime);
      const upto = Math.min(SAMPLES, Math.floor((tt / f.flightTime) * SAMPLES));
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2; ctx.setLineDash([2, 6]);
      ctx.beginPath(); ctx.moveTo(px(0), py(0));
      for (let i = 1; i <= upto; i++) ctx.lineTo(px(this.path[i * 3 + 2]), py(this.path[i * 3 + 1]));
      const p = kickPosition(f, tt);
      bx = px(p[2]); by = py(Math.max(0.11, p[1]));
      ctx.lineTo(bx, by); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.fillStyle = '#8a5a2b'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.ellipse(bx, by - 3, 6.5, 4.4, -0.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  private drawGoal(ctx: CanvasRenderingContext2D, x0: number, y0: number, w: number, h2: number, setup: KickSetup, v: { aimX: number }, t: number): void {
    const g = setup.goal;
    ctx.save();
    ctx.beginPath(); ctx.rect(x0, y0, w, h2); ctx.clip();
    const bg = ctx.createLinearGradient(0, y0, 0, y0 + h2);
    bg.addColorStop(0, '#122b49'); bg.addColorStop(1, '#2c5d8c');
    ctx.fillStyle = bg; ctx.fillRect(x0, y0, w, h2);
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(x0, y0, 1, h2); ctx.fillRect(x0, y0, w, 1);
    const groundH = 24, gy = y0 + h2 - groundH;
    drawStands(ctx, x0, gy, w);
    ctx.fillStyle = '#2f7d4a'; ctx.fillRect(x0, gy, w, groundH);
    const halfSpan = Math.max(9, Math.abs(g.centerX) + g.width / 2 + 4);
    const top = g.crossbarHeight + (g.uprightHeight ?? 9);
    const s = Math.min((w - 20) / (halfSpan * 2), (h2 - groundH - 34) / (top + 1));
    const cx = x0 + w / 2;
    const px = (m: number): number => cx + m * s;
    const py = (m: number): number => gy - m * s;
    ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.font = '600 11px system-ui, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('From behind the ball', x0 + 10, y0 + 16);
    // wind arrow
    if (Math.abs(setup.wind.x) >= 0.5) {
      const dir = Math.sign(setup.wind.x), len = 14 + Math.min(40, Math.abs(setup.wind.x) * 6);
      const wy = y0 + 31, wx = x0 + w - 16 - (dir > 0 ? len : 0);
      ctx.strokeStyle = '#b9d6f2'; ctx.fillStyle = '#b9d6f2'; ctx.lineWidth = 2; ctx.lineCap = 'round';
      const a = dir > 0 ? wx : wx, b = dir > 0 ? wx + len : wx - len;
      ctx.beginPath(); ctx.moveTo(a, wy); ctx.lineTo(b, wy); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(b + dir * 6, wy); ctx.lineTo(b - dir * 2, wy - 5); ctx.lineTo(b - dir * 2, wy + 5); ctx.closePath(); ctx.fill();
      ctx.textAlign = 'right'; ctx.font = '600 10px system-ui, sans-serif';
      ctx.fillText('wind', Math.min(a, b) - 8, wy + 3.5);
    }
    // posts
    const l = px(g.centerX - g.width / 2), r = px(g.centerX + g.width / 2), bar = py(g.crossbarHeight);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#c9cfd8'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(px(g.centerX), gy); ctx.lineTo(px(g.centerX), bar); ctx.stroke();
    ctx.strokeStyle = GOLD; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(l, py(top)); ctx.lineTo(l, bar); ctx.lineTo(r, bar); ctx.lineTo(r, py(top)); ctx.stroke();
    ctx.fillStyle = 'rgba(255,209,0,0.1)'; ctx.fillRect(l, py(top), r - l, bar - py(top));
    // aim line: where a windless ball would cross the goal plane
    const aimX = Math.tan(v.aimX * KICK.maxAimYaw) * g.distance;
    const ax = Math.max(x0 + 8, Math.min(x0 + w - 8, px(aimX)));
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 5]);
    ctx.beginPath(); ctx.moveTo(ax, gy); ctx.lineTo(ax, y0 + 40); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(ax, gy - 1); ctx.lineTo(ax - 6, gy + 10); ctx.lineTo(ax + 6, gy + 10); ctx.closePath(); ctx.fill();
    ctx.textAlign = 'center'; ctx.font = '600 10px system-ui, sans-serif'; ctx.fillText('aim', ax, gy + 20);
    // where the ball crossed
    const res = this.result;
    if (res && t >= 0) {
      const c = res.crossing;
      if (c && t >= c.t) {
        const good = res.outcome === 'good';
        const bx = Math.max(x0 + 8, Math.min(x0 + w - 8, px(c.x))), by = Math.max(y0 + 24, py(Math.max(0, c.y)));
        ctx.fillStyle = good ? '#6fdc8c' : '#e2705f'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(bx, by, 6.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      } else if (!c && t >= res.flight.flightTime) {
        ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.font = '600 12px system-ui, sans-serif';
        ctx.fillText('landed short of the posts', cx, gy - 10);
      }
    }
    ctx.restore();
  }
}

/** A far-away grandstand: three rows of tiny blue / gold / white dots above the turf (deterministic, cheap). */
function drawStands(ctx: CanvasRenderingContext2D, x0: number, gy: number, w: number): void {
  ctx.fillStyle = 'rgba(9, 20, 36, 0.55)';
  ctx.fillRect(x0, gy - 30, w, 30);
  const tints = ['rgba(139,184,232,0.55)', 'rgba(255,209,0,0.5)', 'rgba(243,246,250,0.45)', 'rgba(39,116,174,0.7)'];
  for (let row = 0; row < 3; row++) {
    const y = gy - 26 + row * 8;
    for (let x = x0 + 3 + (row % 2) * 3, i = row * 7; x < x0 + w - 2; x += 6, i++) {
      ctx.fillStyle = tints[(i * 7 + row * 3 + ((i * i) % 5)) % tints.length];
      ctx.fillRect(x, y, 3, 4);
    }
  }
}
