// Start screen: name + shirt colour + Play. The world renders behind it.
// The colours are a ui-sdk radio group (arrow keys move the choice); Play is a ui-sdk button.

import { h } from './dom.ts';
import type { UiHost } from './host.ts';
import { ArrowUpRight, Play, icon } from './kit.ts';

const PLAYER_COLORS = ['#2774ae', '#ffd100', '#e4572e', '#3bb273', '#8e5fd0', '#ff8fab', '#00a5b5', '#f2f2f2'];
const LS_NAME = 'ucw.name', LS_COLOR = 'ucw.color';

function stored(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
function store(key: string, v: string): void { try { localStorage.setItem(key, v); } catch { /* private mode */ } }

export function sanitizeName(raw: string): string {
  const name = raw.replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
  return name || `Bruin${Math.floor(100 + Math.random() * 900)}`;
}

export class StartScreen {
  readonly el: HTMLElement;
  private status: HTMLElement;
  private play: HTMLButtonElement;
  private playWrap: HTMLElement;
  private nameInput: HTMLInputElement;
  private color: string;

  constructor(private host: UiHost) {
    this.color = stored(LS_COLOR) ?? PLAYER_COLORS[0];
    this.nameInput = h('input', { type: 'text', maxlength: 20, placeholder: 'Name', id: 'player-name', autocomplete: 'off', 'aria-label': 'Name' });
    this.nameInput.value = stored(LS_NAME) ?? '';

    // preset colours + the stored custom one (if any) as radios; a colour input adds any other
    const colors = PLAYER_COLORS.includes(this.color) ? PLAYER_COLORS : [...PLAYER_COLORS, this.color];
    const swatch = (c: string): HTMLElement => h('ui-radio', { value: c, class: 'swatch', 'data-color': c, 'aria-label': c, style: `--swatch:${c}` }, h('ui-radio-indicator', {}));
    const swatches = h('ui-radio-group', { class: 'swatches kit-swatches', 'default-value': this.color, 'aria-label': 'Colour' }, ...colors.map(swatch));
    const custom = h('input', { type: 'color', class: 'swatch-custom', 'aria-label': 'Custom colour', value: this.color });
    swatches.addEventListener('valuechange', (e) => { const v = (e as CustomEvent<{ value: string | null }>).detail.value; if (v) { this.color = v; custom.value = v; } });
    custom.addEventListener('input', () => {
      this.color = custom.value;
      let r = swatches.querySelector<HTMLElement>(`[data-color="${this.color}"]`);
      if (!r) { r = swatch(this.color); swatches.append(r); }
      (swatches as unknown as { value: string }).value = this.color;
    });

    this.play = h('button', { class: 'play', id: 'play', type: 'button' }, icon(Play, 20), h('span', {}, 'Play'));
    this.playWrap = h('ui-button', { disabled: true }, this.play);
    this.playWrap.addEventListener('action', () => this.submit());
    this.play.disabled = true;
    this.status = h('div', { class: 'start-status', role: 'status' }, 'Loading…');
    this.nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.submit(); });

    this.el = h('div', { class: 'start' },
      h('div', { class: 'start-card' },
        h('h1', {}, 'UCLA ', h('span', {}, 'Campus World')),
        this.nameInput,
        h('div', { class: 'start-colors' }, swatches, custom),
        this.playWrap, this.status,
        h('a', { class: 'start-credits', href: 'credits.html', target: '_blank', rel: 'noopener', 'aria-label': 'Credits' }, 'Credits', icon(ArrowUpRight, 12)),
      ));
  }

  /** Called by the game when the world is ready to be played. */
  setReady(text: string): void { this.playWrap.removeAttribute('disabled'); this.play.disabled = false; this.status.textContent = text; }
  setStatus(text: string): void { this.status.textContent = text; }

  private submit(): void {
    if (this.play.disabled) return;
    const name = sanitizeName(this.nameInput.value);
    store(LS_NAME, name); store(LS_COLOR, this.color);
    this.host.start(name, this.color);
  }

  hide(): void { this.el.classList.add('hidden'); }
}
