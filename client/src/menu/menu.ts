// Esc menu: Resume, Class Rush join/leave, map & directory, scoreboard, settings
// (mouse sensitivity + the graphics quality panel of perf/), controls help and the
// data / licence notes.
//
// Pointer-lock UX: the browser itself releases the lock on Esc and does NOT
// deliver that key press to the page, so the menu opens whenever the lock is
// lost while gameplay input was active; without a lock (never clicked, touch,
// headless) the Esc key toggles it. The menu never traps the player: Esc, the
// Resume button and a click on the backdrop all close it.

import { isTyping } from '../player/input.ts';
import { h } from '../ui/dom.ts';
import { renderCredits } from './credits.ts';
import type { GameplayHost } from '../game/host.ts';
import { SENSITIVITY_RANGE, type SettingsStore } from './settings.ts';

export type MenuTab = 'game' | 'settings' | 'controls' | 'about' | 'credits';

export interface MenuActions {
  rushJoined(): boolean;
  toggleRush(): void;
  openMap(): void;
  openScoreboard(): void;
  clearWaypoint(): void;
  onRushChange(fn: () => void): () => void;
}

const CONTROLS: ReadonlyArray<readonly [string, string]> = [
  ['W A S D / arrows', 'Move'],
  ['Mouse', 'Look around (click the view to capture the mouse)'],
  ['Mouse wheel', 'Zoom the camera'],
  ['Shift', 'Sprint'],
  ['Space', 'Jump (hold for a higher jump) — on a line: let go with a hop'],
  ['Q or right mouse (hold)', 'Swing, outdoors: hold to throw a line to the marked anchor and swing, release to launch; chain swings for a combo'],
  ['E', 'Interact: doors, elevators, stairs, bus stops'],
  ['M', 'Map and directory of all buildings and classrooms'],
  ['B', 'Bruin Almanac: fun facts you found and the Campus Explorer stamp book'],
  ['Tab (hold)', 'Scoreboard'],
  ['R', 'Join / leave Class Rush'],
  ['T (hold)', 'Emote wheel: move the mouse, release to play'],
  ['V (hold)', 'Quick chat wheel · X pings the spot you look at'],
  ['P', 'Photo mode (inside a classroom with photos: the photo viewer)'],
  ['F', 'Floor selector (inside a building)'],
  ['Enter', 'Chat'],
  ['F3', 'FPS counter'],
  ['Esc', 'This menu — also frees the mouse'],
  ['Touch', 'Left stick moves, drag the view to look, buttons: Run · Jump · Map · Use · Menu — and SWING (hold to grapple, release to launch)'],
];

export class Menu {
  readonly el: HTMLElement;
  readonly button: HTMLButtonElement;
  private isOpen = false;
  private tab: MenuTab = 'game';
  private pages = new Map<MenuTab, HTMLElement>();
  private tabButtons = new Map<MenuTab, HTMLButtonElement>();
  private rushBtn: HTMLButtonElement;
  private rushNote = h('p', { class: 'gp-menu-note' });
  private status = h('div', { class: 'gp-menu-status', id: 'menu-status' });
  private clearBtn: HTMLButtonElement;
  private wasLocked = false;
  private offs: Array<() => void> = [];

  constructor(private host: GameplayHost, settings: SettingsStore, private actions: MenuActions) {
    const btn = (id: string, label: string, fn: () => void, cls = ''): HTMLButtonElement => h('button', { type: 'button', id, class: `gp-btn ${cls}`.trim(), onclick: fn }, label);

    // ---- game page ----
    this.rushBtn = btn('menu-rush', '', () => { actions.toggleRush(); this.setOpen(false, true); }, 'accent');
    this.clearBtn = btn('menu-clear-wp', 'Clear waypoint', () => { actions.clearWaypoint(); this.refresh(); });
    const game = h('div', { class: 'gp-menu-page' },
      btn('menu-resume', 'Resume', () => this.setOpen(false, true), 'primary'),
      h('div', { class: 'gp-menu-section' }, h('h3', {}, 'Class Rush'), this.rushNote, this.rushBtn),
      h('div', { class: 'gp-menu-row' },
        btn('menu-map', 'Map & directory (M)', () => { this.setOpen(false); actions.openMap(); }),
        btn('menu-scores', 'Scoreboard (Tab)', () => { this.setOpen(false); actions.openScoreboard(); }),
        this.clearBtn),
      this.status);

    // ---- settings page ----
    const s = settings.get();
    const slider = (id: string, range: { min: number; max: number; step: number }, value: number, fmt: (v: number) => string, onInput: (v: number) => void): HTMLElement => {
      const out = h('output', { for: id }, fmt(value));
      const input = h('input', { type: 'range', id, min: range.min, max: range.max, step: range.step });
      input.value = String(value);
      input.addEventListener('input', () => { const v = parseFloat(input.value); out.textContent = fmt(v); onInput(v); });
      input.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); });
      this.offs.push(settings.onChange((next) => {
        const v = next.sensitivity;
        if (parseFloat(input.value) !== v) { input.value = String(v); out.textContent = fmt(v); }
      }));
      return h('div', { class: 'gp-set-ctl' }, input, out);
    };
    const setRow = (label: string, forId: string, ctl: HTMLElement, hint: string): HTMLElement =>
      h('div', { class: 'gp-set-row' }, h('label', { for: forId }, label), ctl, h('small', {}, hint));
    const settingsPage = h('div', { class: 'gp-menu-page' },
      setRow('Mouse sensitivity', 'set-sens', slider('set-sens', SENSITIVITY_RANGE, s.sensitivity, (v) => `${v.toFixed(2)}×`, (v) => settings.set({ sensitivity: v })), 'Also scales touch look.'),
      h('div', { class: 'gp-menu-row' },
        btn('set-reset', 'Reset to defaults', () => settings.reset()),
        btn('set-fps', 'Toggle FPS counter (F3)', () => host.ui.hud?.toggleFps())),
      // Graphics: the perf feature (app/features/perf.ts) mounts the quality panel here — presets + per-feature
      // switches incl. draw distance. Graphics only: time of day and weather always follow the real world.
      h('div', { class: 'gp-set-graphics', id: 'set-graphics' }));

    // ---- controls page ----
    const controls = h('div', { class: 'gp-menu-page' },
      h('div', { class: 'gp-keys', id: 'menu-controls' }, ...CONTROLS.flatMap(([k, what]) => [h('kbd', {}, k), h('span', {}, what)])));

    // ---- about page ----
    const about = h('div', { class: 'gp-menu-page gp-about' },
      h('p', {}, 'UCLA Campus World maps every building of the UCLA campus and every classroom published by the registrar, plus the Rose Bowl (take a bus from any campus stop).'),
      h('p', {}, h('b', {}, 'Interiors are procedural approximations. '), 'Real floor plans are not public, so lobbies, corridors and room positions are generated from each building\'s footprint, number of levels and classroom list. Room numbers, capacities, equipment and photos are real.'),
      h('p', {}, 'Map data © OpenStreetMap contributors (ODbL). Classroom data and photos are taken from public UCLA pages (registrar.ucla.edu, dts.ucla.edu) and remain © The Regents of the University of California; they are not covered by this project\'s licence. Not affiliated with or endorsed by UCLA.'),
      h('p', {}, h('b', {}, 'Class Rush: '), 'an optional race — everybody who joined runs to the same classroom; first one in wins 100 points, later arrivals 25. Offline it runs as a solo time trial.'));

    // Credits: data sources and licences (menu/credits.ts)
    const tabs: Array<[MenuTab, string, HTMLElement]> = [['game', 'Game', game], ['settings', 'Settings', settingsPage], ['controls', 'Controls', controls], ['about', 'About', about], ['credits', 'Credits', renderCredits()]];
    const tabRow = h('div', { class: 'gp-menu-tabs', role: 'tablist' });
    const body = h('div', { class: 'gp-menu-body' });
    for (const [id, label, page] of tabs) {
      const b = h('button', { type: 'button', class: 'gp-menu-tab', 'data-tab': id, role: 'tab', onclick: () => this.showTab(id) }, label);
      this.tabButtons.set(id, b); this.pages.set(id, page);
      tabRow.append(b); body.append(page);
    }
    const card = h('div', { class: 'gp-menu-card', role: 'dialog', 'aria-label': 'Game menu' },
      h('h2', {}, 'UCLA ', h('span', {}, 'Campus World'), h('button', { type: 'button', class: 'gp-menu-x', id: 'menu-close', 'aria-label': 'Close menu', onclick: () => this.setOpen(false, true) }, '×')),
      tabRow, body);
    this.el = h('div', { class: 'gp-menu hidden', id: 'menu' }, card);
    this.el.addEventListener('pointerdown', (e) => { if (e.target === this.el) this.setOpen(false, true); });
    this.button = h('button', { type: 'button', id: 'menu-toggle', class: 'gp-menu-toggle', title: 'Menu (Esc)', onclick: () => this.setOpen(!this.isOpen) }, 'Menu');
    this.showTab('game');

    // ---- keys / pointer lock ----
    const onKey = (e: KeyboardEvent): void => {
      if (e.code !== 'Escape' || !host.state.started) return;
      if (this.isOpen) { this.setOpen(false); return; }
      if (isTyping(e.target)) return;
      if (host.input.enabled) this.setOpen(true); // another overlay (map, chat, photo viewer…) handles its own Esc
    };
    window.addEventListener('keydown', onKey, true);
    const onLock = (): void => {
      const locked = document.pointerLockElement === host.canvas;
      if (!locked && this.wasLocked && host.state.started && host.input.enabled && !this.isOpen) this.setOpen(true);
      this.wasLocked = locked;
    };
    document.addEventListener('pointerlockchange', onLock);
    this.offs.push(() => window.removeEventListener('keydown', onKey, true), () => document.removeEventListener('pointerlockchange', onLock));
    this.offs.push(actions.onRushChange(() => this.refresh()));
    this.offs.push(host.bus.on('waypoint:changed', () => this.refresh()));
  }

  dispose(): void { this.setOpen(false); for (const off of this.offs) off(); this.el.remove(); this.button.remove(); }

  get open(): boolean { return this.isOpen; }

  /** `relock`: re-capture the mouse (only honoured by the browser inside a click handler). */
  setOpen(open: boolean, relock = false): void {
    if (open === this.isOpen) return;
    if (open && !this.host.state.started) return;
    this.isOpen = open;
    this.el.classList.toggle('hidden', !open);
    this.host.blockInput('menu', open);
    if (open) { this.wasLocked = false; this.host.input.releaseLock(); this.showTab('game'); this.refresh(); }
    else if (relock && !matchMedia('(pointer: coarse)').matches) this.host.input.requestLock();
  }

  showTab(tab: MenuTab): void {
    this.tab = tab;
    for (const [id, page] of this.pages) page.classList.toggle('hidden', id !== tab);
    for (const [id, b] of this.tabButtons) { b.classList.toggle('sel', id === tab); b.setAttribute('aria-selected', String(id === tab)); }
  }

  get currentTab(): MenuTab { return this.tab; }

  private refresh(): void {
    const joined = this.actions.rushJoined(), s = this.host.state;
    this.rushBtn.textContent = joined ? 'Leave Class Rush' : 'Join Class Rush';
    this.rushBtn.classList.toggle('accent', !joined);
    this.rushNote.textContent = joined
      ? 'You are racing. The banner shows the target classroom; a waypoint guides you to its door.'
      : 'Optional race: everybody runs to the same classroom — first one in wins. You are free-roaming until you join.';
    this.clearBtn.classList.toggle('hidden', !s.waypoint || !!s.waypoint.rush);
    const others = Math.max(0, s.players.size - 1);
    this.status.textContent = s.netStatus === 'online' ? `Online · ${others + 1} player${others ? 's' : ''} on campus`
      : s.netStatus === 'connecting' ? 'Connecting to the campus server…' : 'Offline — single player (Class Rush runs as a solo time trial)';
  }
}
