// Chat box: Enter opens the input, Enter sends, Esc cancels. Lines fade out
// after a while and reappear while typing. Also shows join/leave system lines.

import { isTyping } from '../player/input.ts';
import { h } from './dom.ts';
import type { UiHost } from './host.ts';

const MAX_LINES = 40;
const FADE_MS = 12000;

export class Chat {
  readonly el: HTMLElement;
  private log = h('div', { class: 'chat-log', id: 'chat-log' });
  private input = h('input', { type: 'text', class: 'hidden', id: 'chat-input', maxlength: 200, placeholder: 'Say something…  (Enter to send, Esc to cancel)', autocomplete: 'off' });
  private offlineShown = false;
  private hint = h('div', { class: 'chat-hint', id: 'chat-hint' }, 'Press Enter (or tap here) to chat');

  constructor(private host: UiHost) {
    this.el = h('div', { class: 'chat hidden', id: 'chat' }, this.log, this.input, this.hint);
    const bus = host.bus;
    bus.on('net:chat', ({ id, name, text }) => this.add(name, text, host.state.players.get(id)?.color));
    bus.on('net:joined', ({ player }) => { if (player.id !== host.state.playerId) this.system(`${player.name} joined`); });
    bus.on('net:left', ({ name }) => { if (name) this.system(`${name} left`); });
    bus.on('net:status', ({ status }) => {
      if (status === 'online') { this.offlineShown = false; this.system('Connected to the campus server'); }
      else if (status === 'offline' && host.state.started && !this.offlineShown) {
        this.offlineShown = true; // retries flip the status repeatedly; say it once
        this.system('Offline — playing single player (retrying in the background)');
      }
    });

    window.addEventListener('keydown', (e) => {
      if (!host.state.started || e.code !== 'Enter' || isTyping(e.target)) return;
      e.preventDefault(); this.open();
    });
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { this.submit(); } else if (e.key === 'Escape') { this.close(); }
    });
    this.input.addEventListener('blur', () => this.close());
    this.hint.addEventListener('click', () => { if (host.state.started) this.open(); });
  }

  show(): void { this.el.classList.remove('hidden'); }
  get typing(): boolean { return !this.input.classList.contains('hidden'); }

  open(): void {
    this.input.classList.remove('hidden'); this.hint.classList.add('hidden'); this.el.classList.add('typing');
    this.host.blockInput('chat', true);
    document.exitPointerLock?.();
    this.input.focus();
  }

  close(): void {
    if (!this.typing) return;
    this.input.value = '';
    this.input.classList.add('hidden'); this.hint.classList.remove('hidden'); this.el.classList.remove('typing');
    this.host.blockInput('chat', false);
    this.input.blur();
  }

  private submit(): void {
    const text = this.input.value.trim().slice(0, 200);
    if (text) {
      if (this.host.state.netStatus === 'online') this.host.bus.emit('chat:send', { text });
      else this.add(`${this.host.state.name} (offline)`, text, this.host.state.color);
    }
    this.close();
  }

  system(text: string): void { this.addLine(h('div', { class: 'chat-line sys' }, text)); }

  add(name: string, text: string, color?: string): void {
    const who = h('span', { class: 'who' }, `${name}:`);
    if (color) who.style.color = color;
    this.addLine(h('div', { class: 'chat-line' }, who, text));
  }

  private addLine(line: HTMLElement): void {
    this.log.append(line);
    while (this.log.childElementCount > MAX_LINES) this.log.firstElementChild!.remove();
    setTimeout(() => line.classList.add('old'), FADE_MS);
  }
}
