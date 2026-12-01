// DOM HUD shared by all minigames: top bar, banners, score pops, hint line, touch buttons, meters and the
// intro / results cards. Self-contained: injects its own scoped stylesheet (.mg-*) once; nothing global is touched.
import type { ResultsModel } from './hudModels.ts';
import { MEDAL_COLOR, rewardLabel } from './hudModels.ts';

const STYLE_ID = 'mg-style';
const CSS = `
.mg-hud{position:absolute;inset:0;pointer-events:none;font:600 14px/1.25 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#f4f7fb;
  --mg-blue:#2774ae;--mg-gold:#ffd100;--mg-panel:rgba(10,22,38,.78);--mg-line:rgba(255,255,255,.16);user-select:none;-webkit-user-select:none;overflow:hidden;z-index:30;touch-action:none}
.mg-hud *{box-sizing:border-box}
.mg-top{position:absolute;left:0;right:0;top:0;display:grid;grid-template-columns:1fr auto 1fr;align-items:start;gap:8px;
  padding:calc(8px + env(safe-area-inset-top,0px)) calc(10px + env(safe-area-inset-right,0px)) 0 calc(10px + env(safe-area-inset-left,0px))}
.mg-box{background:var(--mg-panel);border:1px solid var(--mg-line);border-radius:12px;padding:6px 12px;min-width:84px;backdrop-filter:blur(6px)}
.mg-box b{display:block;font-size:20px;font-weight:800;letter-spacing:.2px;font-variant-numeric:tabular-nums}
.mg-box span{display:block;font-size:11px;opacity:.78;text-transform:uppercase;letter-spacing:.7px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:38vw}
.mg-left{justify-self:start}.mg-right{justify-self:end;text-align:right}
.mg-center{text-align:center;border-color:rgba(255,209,0,.45)}
.mg-center b{font-size:28px;color:var(--mg-gold)}
.mg-center.mg-urgent b{color:#ff6b5e;animation:mg-pulse .5s ease-in-out infinite alternate}
.mg-leave{pointer-events:auto;position:absolute;right:calc(10px + env(safe-area-inset-right,0px));top:calc(64px + env(safe-area-inset-top,0px));background:var(--mg-panel);color:#f4f7fb;border:1px solid var(--mg-line);
  border-radius:999px;padding:6px 12px;font:inherit;font-size:12px;cursor:pointer;min-height:32px}
.mg-leave:hover{background:rgba(160,40,40,.85)}
.mg-banner{position:absolute;left:0;right:0;top:24%;text-align:center;font-size:clamp(22px,5.2vw,44px);font-weight:900;letter-spacing:.5px;
  text-shadow:0 2px 0 rgba(0,0,0,.55),0 0 18px rgba(0,0,0,.5);opacity:0;padding:0 12px}
.mg-banner.mg-show{animation:mg-banner var(--mg-ms,1400ms) ease-out both}
.mg-tone-gold{color:var(--mg-gold)}.mg-tone-blue{color:#8fd0ff}.mg-tone-red{color:#ff7b6e}.mg-tone-green{color:#8ff0a4}.mg-tone-plain{color:#fff}
.mg-status{position:absolute;left:0;right:0;top:calc(70px + env(safe-area-inset-top,0px));text-align:center;font-size:15px;font-weight:800;text-shadow:0 1px 3px rgba(0,0,0,.8);padding:0 90px}
.mg-pop{position:absolute;transform:translate(-50%,-50%);font-size:clamp(18px,3.6vw,30px);font-weight:900;text-shadow:0 2px 0 rgba(0,0,0,.6);animation:mg-pop 1.1s ease-out forwards;white-space:nowrap}
.mg-hint{position:absolute;left:0;right:0;bottom:calc(96px + env(safe-area-inset-bottom,0px));text-align:center;font-size:13px;font-weight:600;opacity:.92;
  text-shadow:0 1px 3px rgba(0,0,0,.85);padding:0 14px}
.mg-controls{position:absolute;left:0;right:0;bottom:calc(14px + env(safe-area-inset-bottom,0px));display:flex;justify-content:center;gap:10px;padding:0 12px;flex-wrap:wrap}
.mg-btn{pointer-events:auto;min-width:72px;min-height:54px;padding:8px 18px;border-radius:14px;border:1px solid var(--mg-line);background:var(--mg-panel);color:#f4f7fb;
  font:inherit;font-size:15px;font-weight:800;cursor:pointer;touch-action:none;backdrop-filter:blur(6px)}
.mg-btn small{display:block;font-size:10px;font-weight:600;opacity:.7;letter-spacing:.4px}
.mg-btn.mg-primary{background:linear-gradient(180deg,#ffdf3f,#f2b600);color:#1b2433;border-color:#fff3b0;min-width:128px;box-shadow:0 4px 0 rgba(0,0,0,.35)}
.mg-btn:active,.mg-btn.mg-down{transform:translateY(2px);filter:brightness(1.15)}
.mg-btn[disabled]{opacity:.45}
.mg-custom{position:absolute;inset:0}
.mg-meter{position:absolute;background:rgba(6,14,26,.8);border:2px solid rgba(255,255,255,.55);border-radius:10px;overflow:hidden}
.mg-meter .mg-zone{position:absolute;background:rgba(120,235,140,.55)}
.mg-meter .mg-fill{position:absolute;background:linear-gradient(0deg,#2774ae,#8fd0ff)}
.mg-meter .mg-mark{position:absolute;background:#fff;box-shadow:0 0 6px #fff}
.mg-meter-v{width:26px;height:min(42vh,260px);right:calc(18px + env(safe-area-inset-right,0px));top:50%;transform:translateY(-50%)}
.mg-meter-v .mg-zone{left:0;right:0}.mg-meter-v .mg-fill{left:0;right:0;bottom:0}.mg-meter-v .mg-mark{left:-3px;right:-3px;height:4px;transform:translateY(50%)}
.mg-meter-h{height:24px;width:min(72vw,420px);left:50%;bottom:calc(128px + env(safe-area-inset-bottom,0px));transform:translateX(-50%)}
.mg-meter-h .mg-zone{top:0;bottom:0}.mg-meter-h .mg-fill{top:0;bottom:0;left:0;background:linear-gradient(90deg,#2774ae,#8fd0ff)}.mg-meter-h .mg-mark{top:-3px;bottom:-3px;width:4px;transform:translateX(-50%)}
.mg-meter-label{position:absolute;font-size:11px;font-weight:800;letter-spacing:.6px;text-transform:uppercase;text-shadow:0 1px 3px #000;white-space:nowrap}
.mg-flash{position:absolute;inset:0;opacity:0;box-shadow:inset 0 0 90px 30px var(--mg-flash,#ffd100)}
.mg-flash.mg-show{animation:mg-flash .5s ease-out}
.mg-overlay{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(4,10,20,.55);pointer-events:auto;padding:12px;animation:mg-fade .2s ease-out}
.mg-card{width:min(460px,100%);max-height:100%;overflow:auto;background:linear-gradient(180deg,rgba(18,36,60,.97),rgba(9,18,32,.97));border:1px solid rgba(255,209,0,.4);
  border-radius:18px;padding:18px 18px 14px;box-shadow:0 18px 50px rgba(0,0,0,.55);text-align:center}
.mg-card h2{margin:0 0 2px;font-size:22px;font-weight:900;letter-spacing:.2px}
.mg-card .mg-kicker{font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:var(--mg-gold);margin-bottom:6px}
.mg-card p{margin:6px 0 10px;font-weight:500;opacity:.92;font-size:14px}
.mg-card ul{list-style:none;margin:0 0 12px;padding:0;text-align:left;display:grid;gap:6px}
.mg-card li{background:rgba(255,255,255,.07);border-radius:10px;padding:7px 10px 7px 34px;position:relative;font-weight:600;font-size:13px}
.mg-card li i{position:absolute;left:9px;top:50%;transform:translateY(-50%);width:18px;height:18px;border-radius:50%;background:var(--mg-blue);font-style:normal;font-size:11px;line-height:18px;text-align:center}
.mg-card .mg-meta{font-size:12px;opacity:.75;margin-bottom:12px;font-weight:600}
.mg-card .mg-row{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
.mg-card .mg-btn{min-height:48px}
.mg-medal{width:74px;height:74px;border-radius:50%;margin:4px auto 6px;display:grid;place-items:center;font-size:30px;font-weight:900;color:#1b2433;
  background:radial-gradient(circle at 35% 30%,#fff,var(--mg-medal,#8fb4d9) 55%,rgba(0,0,0,.35) 130%);box-shadow:0 0 0 4px rgba(255,255,255,.14),0 6px 18px rgba(0,0,0,.5);animation:mg-medal .6s cubic-bezier(.2,1.6,.4,1) both}
.mg-bigscore{font-size:44px;font-weight:900;font-variant-numeric:tabular-nums;line-height:1.05}
.mg-best{font-size:13px;margin:2px 0 8px;opacity:.9}.mg-best.mg-new{color:var(--mg-gold);opacity:1}
.mg-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:6px;margin:8px 0}
.mg-stats div{background:rgba(255,255,255,.07);border-radius:10px;padding:6px 4px}
.mg-stats b{display:block;font-size:16px}.mg-stats span{font-size:10px;opacity:.72;text-transform:uppercase;letter-spacing:.6px}
.mg-board{margin:8px 0 10px;text-align:left;font-size:13px}
.mg-board h3{margin:0 0 4px;font-size:11px;letter-spacing:1.2px;text-transform:uppercase;opacity:.7;text-align:center}
.mg-board div{display:grid;grid-template-columns:44px 1fr auto;gap:8px;padding:4px 8px;border-radius:8px;font-variant-numeric:tabular-nums}
.mg-board div.mg-me{background:rgba(255,209,0,.18);color:var(--mg-gold)}
.mg-reward{font-size:12px;color:#8ff0a4;margin:4px 0}
.mg-clue{position:absolute;left:50%;transform:translateX(-50%);top:calc(74px + env(safe-area-inset-top,0px));width:min(560px,calc(100% - 20px));background:var(--mg-panel);border:1px solid rgba(255,209,0,.35);
  border-radius:14px;padding:10px 14px;text-align:left;backdrop-filter:blur(6px)}
.mg-clue h4{margin:0 0 3px;font-size:11px;letter-spacing:1.2px;text-transform:uppercase;color:var(--mg-gold)}
.mg-clue b{display:block;font-size:16px;margin-bottom:3px}
.mg-clue p{margin:0;font-weight:500;font-size:14px;line-height:1.35}
.mg-clue .mg-hintline{margin-top:6px;font-size:13px;color:#8fd0ff;font-weight:700}
.mg-clue .mg-src{margin-top:5px;font-size:11px;opacity:.65}
.mg-clue.mg-plaque{border-color:#8ff0a4;pointer-events:auto}
.mg-heat{position:absolute;left:50%;transform:translateX(-50%);bottom:calc(132px + env(safe-area-inset-bottom,0px));width:min(420px,calc(100% - 40px));text-align:center}
.mg-heat .mg-bar{height:14px;border-radius:999px;background:rgba(6,14,26,.8);border:2px solid rgba(255,255,255,.5);overflow:hidden}
.mg-heat .mg-bar i{display:block;height:100%;width:0;border-radius:999px;transition:width .25s linear,background-color .25s linear}
.mg-heat span{display:block;margin-top:4px;font-size:14px;font-weight:800;text-shadow:0 1px 3px #000}
.mg-minimap{position:absolute;left:calc(10px + env(safe-area-inset-left,0px));top:calc(70px + env(safe-area-inset-top,0px));width:min(34vw,220px);aspect-ratio:1;border-radius:12px;border:1px solid var(--mg-line);background:rgba(4,10,18,.82)}
.mg-count{position:absolute;inset:0;display:grid;place-items:center;font-size:clamp(70px,22vw,170px);font-weight:900;color:var(--mg-gold);text-shadow:0 6px 0 rgba(0,0,0,.45)}
.mg-count span{animation:mg-count .8s ease-out both}
@keyframes mg-banner{0%{opacity:0;transform:scale(.6)}12%{opacity:1;transform:scale(1.12)}22%{transform:scale(1)}80%{opacity:1}100%{opacity:0;transform:translateY(-14px)}}
@keyframes mg-pop{0%{opacity:0;transform:translate(-50%,-30%) scale(.6)}15%{opacity:1;transform:translate(-50%,-60%) scale(1.15)}100%{opacity:0;transform:translate(-50%,-220%) scale(1)}}
@keyframes mg-pulse{from{transform:scale(1)}to{transform:scale(1.12)}}
@keyframes mg-flash{0%{opacity:.9}100%{opacity:0}}
@keyframes mg-fade{from{opacity:0}to{opacity:1}}
@keyframes mg-medal{from{transform:scale(0) rotate(-40deg)}to{transform:scale(1) rotate(0)}}
@keyframes mg-count{0%{opacity:0;transform:scale(2.2)}25%{opacity:1;transform:scale(1)}80%{opacity:1}100%{opacity:0;transform:scale(.7)}}
@media (max-width:520px){.mg-box{padding:5px 9px;min-width:64px}.mg-box b{font-size:17px}.mg-center b{font-size:24px}.mg-status{padding:0 12px;top:calc(104px + env(safe-area-inset-top,0px));font-size:14px}
  .mg-card{padding:14px 12px 12px}.mg-card h2{font-size:19px}.mg-bigscore{font-size:38px}.mg-hint{font-size:12px}.mg-minimap{top:calc(132px + env(safe-area-inset-top,0px));width:min(30vw,150px)!important}}
@media (max-height:460px){.mg-clue{padding:6px 10px}.mg-clue p{font-size:12px}.mg-heat{bottom:calc(84px + env(safe-area-inset-bottom,0px))}.mg-minimap{width:min(22vw,150px)}.mg-hint{bottom:calc(78px + env(safe-area-inset-bottom,0px))}.mg-btn{min-height:44px}.mg-medal{width:52px;height:52px;font-size:22px}.mg-bigscore{font-size:30px}
  .mg-card{padding:10px 14px}.mg-card ul{gap:3px;margin-bottom:8px}.mg-card li{padding-top:4px;padding-bottom:4px}}
@media (prefers-reduced-motion:reduce){.mg-banner.mg-show,.mg-pop,.mg-medal,.mg-count span{animation-duration:.01s}}
`;

function ensureStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const s = doc.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  doc.head.appendChild(s);
}

export type Tone = 'gold' | 'blue' | 'red' | 'green' | 'plain';
const el = <K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = doc.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

interface Box { root: HTMLDivElement; big: HTMLElement; small: HTMLElement; lastBig: string; lastSmall: string }

export interface Meter {
  el: HTMLDivElement;
  /** Fill 0..1 (from the bottom / left). */
  fill(v: number): void;
  /** Marker position 0..1, or null to hide. */
  mark(v: number | null): void;
  /** Highlighted band lo..hi (0..1). */
  zone(lo: number, hi: number): void;
  label(text: string): void;
  show(on: boolean): void;
}

export class MiniHud {
  readonly el: HTMLDivElement;
  readonly custom: HTMLDivElement;
  private readonly doc: Document;
  private readonly boxes: { left: Box; center: Box; right: Box };
  private readonly bannerEl: HTMLDivElement;
  private readonly statusEl: HTMLDivElement;
  private readonly hintEl: HTMLDivElement;
  private readonly controls: HTMLDivElement;
  private readonly pops: HTMLDivElement;
  private readonly flashEl: HTMLDivElement;
  private lastHint = '';
  private lastStatus = '';
  private overlay: HTMLDivElement | null = null;
  private readonly cleanups: (() => void)[] = [];

  constructor(root: HTMLElement, onLeave: () => void) {
    const doc = root.ownerDocument;
    this.doc = doc;
    ensureStyle(doc);
    this.el = el(doc, 'div', 'mg-hud');
    this.flashEl = el(doc, 'div', 'mg-flash');
    this.custom = el(doc, 'div', 'mg-custom');
    const top = el(doc, 'div', 'mg-top');
    const box = (cls: string): Box => {
      const r = el(doc, 'div', `mg-box ${cls}`);
      const small = el(doc, 'span', ''), big = el(doc, 'b', '');
      r.append(big, small);
      top.append(r);
      return { root: r, big, small, lastBig: '', lastSmall: '' };
    };
    this.boxes = { left: box('mg-left'), center: box('mg-center'), right: box('mg-right') };
    this.statusEl = el(doc, 'div', 'mg-status');
    this.bannerEl = el(doc, 'div', 'mg-banner');
    this.pops = el(doc, 'div', 'mg-custom');
    this.hintEl = el(doc, 'div', 'mg-hint');
    this.controls = el(doc, 'div', 'mg-controls');
    const leave = el(doc, 'button', 'mg-leave', 'Leave');
    leave.type = 'button';
    leave.setAttribute('aria-label', 'Leave the minigame');
    leave.addEventListener('click', onLeave);
    this.cleanups.push(() => leave.removeEventListener('click', onLeave));
    this.el.append(this.flashEl, this.custom, top, this.statusEl, this.bannerEl, this.pops, this.hintEl, this.controls, leave);
    root.appendChild(this.el);
  }

  private setBox(b: Box, big: string, small: string): void {
    if (big !== b.lastBig) { b.big.textContent = big; b.lastBig = big; }
    if (small !== b.lastSmall) { b.small.textContent = small; b.lastSmall = small; }
  }
  /** Text is only written to the DOM when it changes, so these are safe to call every frame. */
  left(big: string, small = ''): void { this.setBox(this.boxes.left, big, small); }
  center(big: string, small = '', urgent = false): void { this.setBox(this.boxes.center, big, small); this.boxes.center.root.classList.toggle('mg-urgent', urgent); }
  right(big: string, small = ''): void { this.setBox(this.boxes.right, big, small); }
  hint(text: string): void { if (text !== this.lastHint) { this.hintEl.textContent = text; this.lastHint = text; } }
  /** A persistent line under the top bar (round name, streak state). */
  status(text: string, tone: Tone = 'plain'): void {
    const key = `${tone}|${text}`;
    if (key !== this.lastStatus) { this.statusEl.textContent = text; this.statusEl.className = `mg-status mg-tone-${tone}`; this.lastStatus = key; }
  }

  banner(text: string, tone: Tone = 'gold', ms = 1400): void {
    const b = this.bannerEl;
    b.textContent = text;
    b.className = `mg-banner mg-tone-${tone}`;
    b.style.setProperty('--mg-ms', `${ms}ms`);
    void b.offsetWidth;                       // restart the animation
    b.classList.add('mg-show');
  }

  /** Floating text at a screen position (fractions of the HUD, y down). */
  pop(text: string, x: number, y: number, tone: Tone = 'gold'): void {
    while (this.pops.childElementCount >= 10) this.pops.firstElementChild?.remove();
    const p = el(this.doc, 'div', `mg-pop mg-tone-${tone}`, text);
    p.style.left = `${Math.max(6, Math.min(94, x * 100))}%`;
    p.style.top = `${Math.max(12, Math.min(88, y * 100))}%`;
    p.addEventListener('animationend', () => p.remove(), { once: true });
    this.pops.appendChild(p);
  }

  flash(color: string): void {
    this.flashEl.style.setProperty('--mg-flash', color);
    this.flashEl.classList.remove('mg-show');
    void this.flashEl.offsetWidth;
    this.flashEl.classList.add('mg-show');
  }

  /** A touch / mouse button in the bottom row. `hold` gives press-and-hold semantics (onDown / onUp). */
  button(label: string, sub: string, onPress: (() => void) | null, opts: { primary?: boolean; hold?: { down(): void; up(): void } } = {}): HTMLButtonElement {
    const b = el(this.doc, 'button', `mg-btn${opts.primary ? ' mg-primary' : ''}`);
    b.type = 'button';
    b.append(label);
    if (sub) b.append(el(this.doc, 'small', '', sub));
    let held = false;
    const down = (e: Event): void => {
      e.preventDefault();
      if (held) return;
      held = true;
      b.classList.add('mg-down');
      if (opts.hold) opts.hold.down(); else onPress?.();
    };
    const up = (): void => {
      if (!held) return;
      held = false;
      b.classList.remove('mg-down');
      opts.hold?.up();
    };
    b.addEventListener('pointerdown', down);
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('pointerleave', up);
    // keyboard activation (Enter on a focused button) still works; pointer presses are handled above
    const click = (e: MouseEvent): void => { if (e.detail === 0 && !opts.hold) onPress?.(); };
    b.addEventListener('click', click);
    this.cleanups.push(() => { b.removeEventListener('pointerdown', down); b.removeEventListener('pointerup', up); b.removeEventListener('pointercancel', up); b.removeEventListener('pointerleave', up); b.removeEventListener('click', click); });
    this.controls.appendChild(b);
    return b;
  }

  meter(dir: 'v' | 'h'): Meter {
    const doc = this.doc;
    const m = el(doc, 'div', `mg-meter mg-meter-${dir}`);
    const zone = el(doc, 'div', 'mg-zone'), fill = el(doc, 'div', 'mg-fill'), mark = el(doc, 'div', 'mg-mark');
    const label = el(doc, 'div', 'mg-meter-label');
    m.append(zone, fill, mark);
    this.custom.append(m, label);
    if (dir === 'v') { label.style.right = 'calc(12px + env(safe-area-inset-right,0px))'; label.style.top = 'calc(50% + min(21vh,130px) + 8px)'; }
    else { label.style.left = '50%'; label.style.transform = 'translateX(-50%)'; label.style.bottom = 'calc(158px + env(safe-area-inset-bottom,0px))'; }
    const pct = (v: number): string => `${(Math.max(0, Math.min(1, v)) * 100).toFixed(1)}%`;
    let lf = -1, lm = -2;
    return {
      el: m,
      fill: (v) => { if (Math.abs(v - lf) < 0.002) return; lf = v; if (dir === 'v') fill.style.height = pct(v); else fill.style.width = pct(v); },
      mark: (v) => {
        const key = v === null ? -1 : v;
        if (Math.abs(key - lm) < 0.002) return;
        lm = key;
        mark.style.display = v === null ? 'none' : 'block';
        if (v !== null) { if (dir === 'v') mark.style.bottom = pct(v); else mark.style.left = pct(v); }
      },
      zone: (lo, hi) => { if (dir === 'v') { zone.style.bottom = pct(lo); zone.style.height = pct(hi - lo); } else { zone.style.left = pct(lo); zone.style.width = pct(hi - lo); } },
      label: (t) => { if (label.textContent !== t) label.textContent = t; },
      show: (on) => { const d = on ? 'block' : 'none'; if (m.style.display !== d) { m.style.display = d; label.style.display = d; } },
    };
  }

  /** Hides / shows the in-game chrome (while a card is up). */
  private closeOverlay(): void { this.overlay?.remove(); this.overlay = null; }
  get overlayOpen(): boolean { return this.overlay !== null; }

  private card(build: (card: HTMLDivElement, row: HTMLDivElement) => void): void {
    this.closeOverlay();
    const o = el(this.doc, 'div', 'mg-overlay');
    const card = el(this.doc, 'div', 'mg-card');
    card.setAttribute('role', 'dialog');
    const row = el(this.doc, 'div', 'mg-row');
    build(card, row);
    card.append(row);
    o.append(card);
    this.el.append(o);
    this.overlay = o;
  }
  private cardButton(row: HTMLElement, label: string, primary: boolean, onPress: () => void): void {
    const b = el(this.doc, 'button', `mg-btn${primary ? ' mg-primary' : ''}`, label);
    b.type = 'button';
    if (primary) b.dataset.primary = '1'; else b.dataset.secondary = '1';
    b.addEventListener('click', onPress, { once: true });
    row.append(b);
  }

  /** The rules card shown before a round. */
  showIntro(o: { kicker: string; title: string; blurb: string; rules: readonly string[]; meta: string; startLabel?: string; onStart(): void; onLeave(): void; extra?: { label: string; onPress(): void }[] }): void {
    this.card((card, row) => {
      card.append(el(this.doc, 'div', 'mg-kicker', o.kicker), el(this.doc, 'h2', '', o.title), el(this.doc, 'p', '', o.blurb));
      const ul = el(this.doc, 'ul', '');
      o.rules.forEach((r, i) => { const li = el(this.doc, 'li', ''); li.append(el(this.doc, 'i', '', String(i + 1)), r); ul.append(li); });
      card.append(ul);
      if (o.meta) card.append(el(this.doc, 'div', 'mg-meta', o.meta));
      this.cardButton(row, o.startLabel ?? 'Start', true, () => { this.closeOverlay(); o.onStart(); });
      for (const x of o.extra ?? []) this.cardButton(row, x.label, false, () => { this.closeOverlay(); x.onPress(); });
      this.cardButton(row, 'Not now', false, () => { this.closeOverlay(); o.onLeave(); });
    });
  }

  /** The common results screen. */
  showResults(m: ResultsModel, onRetry: () => void, onLeave: () => void): void {
    this.card((card, row) => {
      card.append(el(this.doc, 'div', 'mg-kicker', m.title), el(this.doc, 'h2', '', m.headline));
      if (m.medal) {
        const medal = el(this.doc, 'div', 'mg-medal', m.medal === 'gold' ? '1' : m.medal === 'silver' ? '2' : m.medal === 'bronze' ? '3' : '✓');
        medal.style.setProperty('--mg-medal', MEDAL_COLOR[m.medal]);
        medal.setAttribute('aria-label', m.medalText);
        card.append(medal);
      }
      card.append(el(this.doc, 'div', 'mg-bigscore', m.score));
      card.append(el(this.doc, 'div', `mg-best${m.newBest ? ' mg-new' : ''}`, [m.bestText, m.nextGoal].filter(Boolean).join('  ·  ')));
      if (m.stats.length > 0) {
        const stats = el(this.doc, 'div', 'mg-stats');
        for (const s of m.stats) { const d = el(this.doc, 'div', ''); d.append(el(this.doc, 'b', '', s.value), el(this.doc, 'span', '', s.label)); stats.append(d); }
        card.append(stats);
      }
      for (const r of m.rewards) card.append(el(this.doc, 'div', 'mg-reward', `Unlocked (cosmetic): ${rewardLabel(r)}`));
      const board = el(this.doc, 'div', 'mg-board');
      board.dataset.board = '1';
      card.append(board);
      this.fillBoard(m);
      if (m.canRetry) this.cardButton(row, 'Play again', true, () => { this.closeOverlay(); onRetry(); });
      this.cardButton(row, 'Leave', !m.canRetry, () => { this.closeOverlay(); onLeave(); });
    });
  }

  /** (Re)fills the leaderboard part of an open results card, e.g. when the online board arrives later. */
  fillBoard(m: Pick<ResultsModel, 'board' | 'boardTitle'>): void {
    const board = this.overlay?.querySelector<HTMLDivElement>('[data-board]');
    if (!board) return;
    board.textContent = '';
    if (m.board.length === 0) return;
    board.append(el(this.doc, 'h3', '', m.boardTitle));
    for (const r of m.board) {
      const d = el(this.doc, 'div', r.me ? 'mg-me' : '');
      d.append(el(this.doc, 'span', '', r.rank), el(this.doc, 'span', '', r.name), el(this.doc, 'span', '', r.score));
      board.append(d);
    }
  }

  /** Big 3-2-1 numbers. */
  count(text: string): void {
    let c = this.el.querySelector<HTMLDivElement>('.mg-count');
    if (!text) { c?.remove(); return; }
    if (!c) { c = el(this.doc, 'div', 'mg-count'); this.el.append(c); }
    c.textContent = '';
    c.append(el(this.doc, 'span', '', text));
  }

  /** Clicks the primary (or secondary) button of the open card: keyboard / script access. */
  pressCard(which: 'primary' | 'secondary' = 'primary'): boolean {
    const b = this.overlay?.querySelector<HTMLButtonElement>(which === 'primary' ? '[data-primary]' : '[data-secondary]');
    if (!b) return false;
    b.click();
    return true;
  }

  clearControls(): void { this.controls.textContent = ''; }

  dispose(): void {
    for (const c of this.cleanups) c();
    this.cleanups.length = 0;
    this.el.remove();
  }
}
