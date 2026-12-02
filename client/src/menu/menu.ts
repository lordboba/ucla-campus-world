// Esc menu: Resume, Class Rush join/leave, map & directory, scoreboard, settings
// (mouse sensitivity + the graphics quality panel of perf/), controls help and a link
// to the credits page (public/credits.html).
//
// Pointer-lock UX: the browser itself releases the lock on Esc and does NOT
// deliver that key press to the page, so the menu opens whenever the lock is
// lost while gameplay input was active; without a lock (never clicked, touch,
// headless) the Esc key toggles it. The menu never traps the player: Esc, the
// Resume button and a click on the backdrop all close it.

import { isTyping } from '../player/input.ts';
import { h } from '../ui/dom.ts';
import { keyHint } from '../ui/touchControls.ts';
import { KEEP_MENU_OPEN_ATTR, activityButtonHost } from '../ui/hudButtons.ts';
import type { GameplayHost } from '../game/host.ts';
import { SENSITIVITY_RANGE, type SettingsStore } from './settings.ts';
import { SOCIAL_PRESETS_ENABLED } from '../../../shared/social.ts';

export type MenuTab = 'game' | 'settings' | 'controls';

/** Standalone page: data sources, licences and what the game is. */
export const CREDITS_URL = 'credits.html';

export interface MenuActions {
  rushJoined(): boolean;
  toggleRush(): void;
  openMap(): void;
  openScoreboard(): void;
  clearWaypoint(): void;
  onRushChange(fn: () => void): () => void;
}

/** Rows of the Controls page: every gameplay key once. Features add their own row before the touch rows (TOUCH_ROW_ATTR). */
const CONTROLS: ReadonlyArray<readonly [string, string]> = [
  ['W A S D / arrows', 'Move'],
  ['Mouse', 'Look around (click the view to capture the mouse)'],
  ['Mouse wheel', 'Zoom the camera'],
  ['Shift', 'Sprint'],
  ['Space', 'Jump (hold for a higher jump). On a line: let go with a hop'],
  ['Q or right mouse (hold)', 'Swing, outdoors: hold to throw a line to the marked anchor and swing, release to launch; chain swings for a combo'],
  ['E', 'Interact: doors, elevators, stairs, bus stops, plaques, quest boards'],
  ['M', 'Map and directory of all buildings and classrooms'],
  ['J', 'Quest board: optional quests. Start one, drop it whenever you like'],
  ['B', 'Bruin Almanac: fun facts you found and the Campus Explorer stamp book'],
  ['Tab (hold)', 'Scoreboard'],
  ['R', 'Join / leave Class Rush'],
  ...(SOCIAL_PRESETS_ENABLED ? [
    ['8', 'Perform the UCLA Eight Clap'],
    ['T (hold)', 'Emote wheel: move the mouse, release to play'],
    ['V (hold)', 'Quick chat wheel (preset phrases): move the mouse, release to say one'],
    ['X', 'Ping the spot you look at'],
  ] as const : []),
  ['P', 'Photo mode (inside a classroom with photos: the photo viewer)'],
  ['F', 'Floor selector (inside a building)'],
  ['Esc', 'This menu (also frees the mouse)'],
];
/** Touch screens have no keys: the on-screen buttons, and where everything else is. Always the last rows. */
const TOUCH_CONTROLS: ReadonlyArray<readonly [string, string]> = [
  ...(SOCIAL_PRESETS_ENABLED ? [['Touch: 8-Clap', 'Tap 8-Clap to perform the UCLA cheer']] as const : []),
  ['Touch', 'Left stick moves, drag the view to look. Buttons: Run · Jump · Map · Use (interact, or tap the prompt) · SWING (hold to grapple, release to launch)'],
  ['Touch: Activities', `Opens this menu at Activities: Quests, Almanac, ${SOCIAL_PRESETS_ENABLED ? 'Emotes, Social (quick chat, ping)' : 'Social'}, Photo mode: the same things the keys above do`],
];
/** Marks the touch rows of #menu-controls (a feature inserts its own row before the first of them). */
export const TOUCH_ROW_ATTR = 'data-touch';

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
  private activities = h('div', { class: 'gp-menu-section hidden', id: 'menu-activities-section' });
  private body = h('div', { class: 'gp-menu-body' });
  private wasLocked = false;
  /**
   * Things Esc closes BEFORE it opens the menu (a fact card on screen ...): each returns true when it closed something.
   * Features push theirs; the menu opens only when none did (a second Esc then opens it).
   */
  readonly escapeGuards: Array<() => boolean> = [];
  private escapeTaken(): boolean { let taken = false; for (const g of this.escapeGuards) { try { if (g()) taken = true; } catch { /* a feature's guard must not break Esc */ } } return taken; }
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
        btn('menu-map', keyHint('Map & directory', 'M'), () => { this.setOpen(false); actions.openMap(); }),
        btn('menu-scores', keyHint('Scoreboard', 'Tab'), () => { this.setOpen(false); actions.openScoreboard(); }),
        this.clearBtn),
      this.activities,
      this.status);
    // Feature entries (Almanac, Quest Board, Emote, Social, Chatter ...: ui/hudButtons.ts). A click closes the menu
    // first, so the panel a button opens is not underneath it; switches (keepMenuOpen) leave it open.
    const entries = activityButtonHost();
    this.activities.append(h('h3', {}, 'Activities'), entries);
    entries.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement | null)?.closest?.('button');
      if (b && !b.hasAttribute(KEEP_MENU_OPEN_ATTR)) this.setOpen(false);
    }, true);
    // Features register their buttons late (after their data has loaded, some seconds after Play): the section fills
    // and shows itself while the menu is open instead of staying empty until the menu is reopened.
    if (typeof MutationObserver === 'function') {
      const live = new MutationObserver(() => this.syncActivities());
      live.observe(entries, { childList: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'], subtree: true });
      this.offs.push(() => live.disconnect());
    }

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
      h('div', { class: 'gp-menu-row' }, btn('set-reset', 'Reset to defaults', () => settings.reset())),
      // Graphics: the perf feature (app/features/perf.ts) mounts the quality panel here — presets + per-feature
      // switches incl. draw distance. Graphics only: time of day and weather always follow the real world.
      h('div', { class: 'gp-set-graphics', id: 'set-graphics' }));

    // ---- controls page ----
    const controls = h('div', { class: 'gp-menu-page' },
      h('div', { class: 'gp-keys', id: 'menu-controls' },
        ...CONTROLS.flatMap(([k, what]) => [h('kbd', {}, k), h('span', {}, what)]),
        ...TOUCH_CONTROLS.flatMap(([k, what]) => [h('kbd', { [TOUCH_ROW_ATTR]: '' }, k), h('span', { [TOUCH_ROW_ATTR]: '' }, what)])));

    const tabs: Array<[MenuTab, string, HTMLElement]> = [['game', 'Game', game], ['settings', 'Settings', settingsPage], ['controls', 'Controls', controls]];
    const tabRow = h('div', { class: 'gp-menu-tabs', role: 'tablist' });
    const body = this.body;
    for (const [id, label, page] of tabs) {
      const b = h('button', { type: 'button', class: 'gp-menu-tab', 'data-tab': id, role: 'tab', onclick: () => this.showTab(id) }, label);
      this.tabButtons.set(id, b); this.pages.set(id, page);
      tabRow.append(b); body.append(page);
    }
    const card = h('div', { class: 'gp-menu-card', role: 'dialog', 'aria-label': 'Game menu' },
      h('h2', {}, 'UCLA ', h('span', {}, 'Campus World'), h('button', { type: 'button', class: 'gp-menu-x', id: 'menu-close', 'aria-label': 'Close menu', onclick: () => this.setOpen(false, true) }, '×')),
      tabRow, body,
      h('a', { class: 'gp-menu-credits', id: 'menu-credits', href: CREDITS_URL, target: '_blank', rel: 'noopener' }, 'Credits'));
    this.el = h('div', { class: 'gp-menu hidden', id: 'menu' }, card);
    this.el.addEventListener('pointerdown', (e) => { if (e.target === this.el) this.setOpen(false, true); });
    this.button = h('button', { type: 'button', id: 'menu-toggle', class: 'gp-menu-toggle', title: 'Menu (Esc)', onclick: () => this.setOpen(!this.isOpen) }, 'Menu');
    this.showTab('game');

    // ---- keys / pointer lock ----
    const onKey = (e: KeyboardEvent): void => {
      if (e.code !== 'Escape' || !host.state.started) return;
      if (this.isOpen) { this.setOpen(false); return; }
      if (isTyping(e.target)) return;
      if (host.input.enabled && !this.escapeTaken()) this.setOpen(true); // another overlay (map, photo viewer…) handles its own Esc
    };
    window.addEventListener('keydown', onKey, true);
    const onLock = (): void => {
      const locked = document.pointerLockElement === host.canvas;
      if (!locked && this.wasLocked && host.state.started && host.input.enabled && !this.isOpen && !this.escapeTaken()) this.setOpen(true);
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

  /** Open on the Game page with the Activities section in view (the touch HUD's Activities button). */
  openActivities(): void {
    this.setOpen(true);
    if (!this.isOpen) return;
    this.showTab('game');
    if (!this.activities.classList.contains('hidden')) this.body.scrollTop = Math.max(0, this.activities.offsetTop - this.body.offsetTop);
  }

  /** The Activities section is shown while it has at least one entry a feature has not hidden. */
  private syncActivities(): void {
    const any = Array.from(activityButtonHost().children).some((c) => !(c as HTMLElement).hidden && (c as HTMLElement).style.display !== 'none' && !c.classList.contains('hidden'));
    this.activities.classList.toggle('hidden', !any);
  }

  showTab(tab: MenuTab): void {
    this.tab = tab;
    this.body.scrollTop = 0; // every page starts at its top (the pages share one scroll box)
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
      : 'Optional race: everybody runs to the same classroom and the first one in wins. You are free-roaming until you join.';
    this.clearBtn.classList.toggle('hidden', !s.waypoint || !!s.waypoint.rush);
    this.syncActivities();
    const others = Math.max(0, s.players.size - 1);
    this.status.textContent = s.netStatus === 'online' ? `Online · ${others + 1} player${others ? 's' : ''} on campus`
      : s.netStatus === 'connecting' ? 'Connecting to the campus server…' : 'Offline, single player (Class Rush runs as a solo time trial)';
  }
}
