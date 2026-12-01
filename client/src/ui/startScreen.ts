// Start screen: name + shirt colour + Play. The world renders behind it.

import { h } from './dom.ts';
import type { UiHost } from './host.ts';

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
  private nameInput: HTMLInputElement;
  private color: string;

  constructor(private host: UiHost) {
    this.color = stored(LS_COLOR) ?? PLAYER_COLORS[0];
    this.nameInput = h('input', { type: 'text', maxlength: 20, placeholder: 'Your name', id: 'player-name', autocomplete: 'off' });
    this.nameInput.value = stored(LS_NAME) ?? '';
    const swatches = h('div', { class: 'swatches' });
    const custom = h('input', { type: 'color', title: 'Custom colour', value: this.color });
    const select = (c: string): void => {
      this.color = c;
      for (const s of swatches.querySelectorAll<HTMLElement>('.swatch')) s.classList.toggle('sel', s.dataset.color === c);
    };
    for (const c of PLAYER_COLORS) {
      const b = h('button', { class: 'swatch', type: 'button', title: c, style: `background:${c}`, 'data-color': c, onclick: () => { select(c); custom.value = c; } });
      swatches.append(b);
    }
    custom.addEventListener('input', () => select(custom.value));
    swatches.append(custom);
    select(this.color);

    this.play = h('button', { class: 'play', id: 'play', type: 'button', onclick: () => this.submit() }, 'Play');
    this.play.disabled = true;
    this.status = h('div', { class: 'start-status' }, 'Loading campus…');
    this.nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.submit(); });

    this.el = h('div', { class: 'start' },
      h('div', { class: 'start-card' },
        h('h1', {}, 'UCLA ', h('span', {}, 'Campus World')),
        h('p', { class: 'sub' }, 'Explore every building and classroom on campus with other Bruins — and catch the bus to the Rose Bowl.'),
        h('label', { for: 'player-name' }, 'Name'), this.nameInput,
        h('label', {}, 'Colour'), swatches,
        this.play, this.status,
        h('div', { class: 'start-keys' }, 'WASD move · Mouse look (click to capture) · Shift run · Space jump · hold Q or right mouse to swing · E interact · Enter chat · M map'),
      ));
  }

  /** Called by the game when the world is ready to be played. */
  setReady(text: string): void { this.play.disabled = false; this.status.textContent = text; }
  setStatus(text: string): void { this.status.textContent = text; }

  private submit(): void {
    if (this.play.disabled) return;
    const name = sanitizeName(this.nameInput.value);
    store(LS_NAME, name); store(LS_COLOR, this.color);
    this.host.start(name, this.color);
  }

  hide(): void { this.el.classList.add('hidden'); }
}
