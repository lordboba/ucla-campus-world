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
import { ArrowUpRight, XCircle, Flag, PuzzlePiece, CommandLine, MapIcon, Bars3, Play, ArrowPath, Cog6Tooth, Trophy, XMark, icon, iconButton, withTip } from '../ui/kit.ts';
import { h } from '../ui/dom.ts';
import { isTouchDevice } from '../ui/touchControls.ts';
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
  ['Mouse', 'Look (click to capture)'],
  ['Mouse wheel', 'Zoom'],
  ['Shift', 'Sprint'],
  ['Space', 'Jump · hold higher'],
  ['Q or right mouse (hold)', 'Swing · release to launch'],
  ['E', 'Interact'],
  ['M', 'Map'],
  ['J', 'Quests'],
  ['B', 'Almanac'],
  ['Tab (hold)', 'Scores'],
  ['R', 'Class Rush'],
  ...(SOCIAL_PRESETS_ENABLED ? [
    ['8', 'Eight Clap'],
    ['T (hold)', 'Emotes'],
    ['V (hold)', 'Quick chat'],
    ['Arrows, Enter, Esc', 'Emote or chat wheel: aim, choose, close'],
    ['X', 'Ping'],
  ] as const : []),
  ['P', 'Photo mode'],
  ['F', 'Floors'],
  ['Esc', 'Menu'],
];
/** Touch screens have no keys: the on-screen buttons, and where everything else is. Always the last rows. */
const TOUCH_CONTROLS: ReadonlyArray<readonly [string, string]> = [
  ...(SOCIAL_PRESETS_ENABLED ? [['Touch: 8-Clap', 'Eight Clap']] as const : []),
  ['Touch', 'Stick moves · drag looks'],
  ['Touch: Activities', 'Quests, Almanac, Social, Photo'],
];
/** Marks the touch rows of #menu-controls (a feature inserts its own row before the first of them). */
export const TOUCH_ROW_ATTR = 'data-touch';

export class Menu {
  readonly el: HTMLElement;
  readonly button: HTMLButtonElement;
  /** What goes into the HUD: the Menu button inside its tooltip. */
  readonly buttonEl: HTMLElement;
  private isOpen = false;
  private tab: MenuTab = 'game';
  private pages = new Map<MenuTab, HTMLElement>();
  private tabButtons = new Map<MenuTab, HTMLButtonElement>();
  private tabsEl: HTMLElement & { value?: string | null };
  private rushBtn: HTMLButtonElement;
  private rushLabel = h('span', {});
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
    /** A square tile: icon, one word, the hotkey. */
    const tile = (id: string, node: Parameters<typeof icon>[0], label: HTMLElement | string, key: string, fn: () => void, cls = ''): HTMLButtonElement =>
      h('button', { type: 'button', id, class: `gp-tile ${cls}`.trim(), onclick: fn }, icon(node, 22), typeof label === 'string' ? h('span', {}, label) : label, key ? h('kbd', {}, key) : null);

    // ---- game page ----
    this.rushBtn = tile('menu-rush', Flag, this.rushLabel, 'R', () => { actions.toggleRush(); this.setOpen(false, true); }, 'accent');
    this.clearBtn = tile('menu-clear-wp', XCircle, 'Clear', '', () => { actions.clearWaypoint(); this.refresh(); });
    const resume = h('button', { type: 'button', id: 'menu-resume', class: 'gp-btn primary', onclick: () => this.setOpen(false, true) }, icon(Play, 20), h('span', {}, 'Resume'));
    const game = h('ui-tabs-panel', { class: 'gp-menu-page' },
      resume,
      h('div', { class: 'gp-tiles' },
        this.rushBtn,
        tile('menu-map', MapIcon, 'Map', 'M', () => { this.setOpen(false); actions.openMap(); }),
        tile('menu-scores', Trophy, 'Scores', 'Tab', () => { this.setOpen(false); actions.openScoreboard(); }),
        this.clearBtn),
      this.activities,
      this.status);
    // Feature entries (Almanac, Quest Board, Emote, Social, Chatter ...: ui/hudButtons.ts). A click closes the menu
    // first, so the panel a button opens is not underneath it; switches (keepMenuOpen) leave it open.
    const entries = activityButtonHost();
    this.activities.append(entries);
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
    const slider = (id: string, label: string, range: { min: number; max: number; step: number }, value: number, fmt: (v: number) => string, onInput: (v: number) => void): HTMLElement => {
      // ui-sdk slider: drag or arrow keys; the thumb's hidden range input keeps the id for labels and tests
      const out = h('output', { for: id }, fmt(value));
      const el = h('ui-slider', { id, class: 'kit-slider', min: range.min, max: range.max, step: range.step, 'default-value': value },
        h('ui-slider-control', {}, h('ui-slider-track', {}, h('ui-slider-indicator', {}), h('ui-slider-thumb', { 'aria-label': label }))));
      const sl = el as HTMLElement & { value: number };
      el.addEventListener('valuechange', (e) => { const v = Number((e as CustomEvent<{ value: number }>).detail.value); out.textContent = fmt(v); onInput(v); });
      el.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); });
      this.offs.push(settings.onChange((next) => {
        const v = next.sensitivity;
        if (sl.value !== v) { sl.value = v; out.textContent = fmt(v); }
      }));
      return h('div', { class: 'gp-set-ctl' }, el, out);
    };
    const setRow = (label: string, forId: string, ctl: HTMLElement): HTMLElement =>
      h('div', { class: 'gp-set-row' }, h('label', { for: forId }, label), ctl);
    const reset = iconButton({ id: 'set-reset', node: ArrowPath, label: 'Reset to defaults', side: 'left', onClick: () => settings.reset() });
    const settingsPage = h('ui-tabs-panel', { class: 'gp-menu-page' },
      h('div', { class: 'gp-set-head' },
        setRow('Look speed', 'set-sens', slider('set-sens', 'Look speed', SENSITIVITY_RANGE, s.sensitivity, (v) => `${v.toFixed(2)}×`, (v) => settings.set({ sensitivity: v }))),
        reset.el),
      // Graphics: the perf feature (app/features/perf.ts) mounts the quality panel here — presets + per-feature
      // switches incl. draw distance. Graphics only: time of day and weather always follow the real world.
      h('div', { class: 'gp-set-graphics', id: 'set-graphics' }));

    // ---- controls page ----
    const controls = h('ui-tabs-panel', { class: 'gp-menu-page' },
      h('div', { class: 'gp-keys', id: 'menu-controls' },
        ...CONTROLS.flatMap(([k, what]) => [h('kbd', {}, k), h('span', {}, what)]),
        ...TOUCH_CONTROLS.flatMap(([k, what]) => [h('kbd', { [TOUCH_ROW_ATTR]: '' }, k), h('span', { [TOUCH_ROW_ATTR]: '' }, what)])));

    const tabs: Array<[MenuTab, string, Parameters<typeof icon>[0], HTMLElement]> = [['game', 'Game', PuzzlePiece, game], ['settings', 'Settings', Cog6Tooth, settingsPage], ['controls', 'Controls', CommandLine, controls]];
    // ui-sdk tabs: arrow keys move between the tabs; each page is a tab panel (and keeps .gp-menu-page / .hidden)
    const tabRow = h('ui-tabs-list', { class: 'gp-menu-tabs', 'aria-label': 'Menu' });
    const body = this.body;
    for (const [id, label, node, page] of tabs) {
      const b = h('button', { type: 'button', class: 'gp-menu-tab', 'data-tab': id }, icon(node, 17), label);
      this.tabButtons.set(id, b); this.pages.set(id, page);
      tabRow.append(h('ui-tabs-tab', { value: id }, b));
      page.setAttribute('value', id);
      body.append(page);
    }
    const close = iconButton({ id: 'menu-close', cls: 'gp-menu-x ghost danger', node: XMark, label: isTouchDevice() ? 'Close' : 'Close · Esc', side: 'left', onClick: () => this.setOpen(false, true) });
    this.tabsEl = h('ui-tabs', { class: 'gp-menu-tabset kit-tabs', 'default-value': 'game' }, h('div', { class: 'gp-menu-head' }, tabRow, close.el), body);
    this.tabsEl.addEventListener('valuechange', (e) => { const v = (e as CustomEvent<{ value: string | null }>).detail.value; if (v) this.showTab(v as MenuTab); });
    const card = h('div', { class: 'gp-menu-card', role: 'dialog', 'aria-label': 'Game menu' },
      this.tabsEl,
      h('a', { class: 'gp-menu-credits', id: 'menu-credits', href: CREDITS_URL, target: '_blank', rel: 'noopener' }, 'Credits', icon(ArrowUpRight, 12)));
    this.el = h('div', { class: 'gp-menu hidden', id: 'menu' }, card);
    this.el.addEventListener('pointerdown', (e) => { if (e.target === this.el) this.setOpen(false, true); });
    this.button = h('button', { type: 'button', id: 'menu-toggle', class: 'gp-menu-toggle kit-ibtn', onclick: () => this.setOpen(!this.isOpen) }, icon(Bars3, 20));
    this.buttonEl = withTip(this.button, isTouchDevice() ? 'Menu' : 'Menu · Esc', 'right');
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

  dispose(): void { this.setOpen(false); for (const off of this.offs) off(); this.el.remove(); this.buttonEl.remove(); }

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
    if (this.tabsEl.value !== tab) this.tabsEl.value = tab;
    for (const [id, b] of this.tabButtons) { b.classList.toggle('sel', id === tab); b.setAttribute('aria-selected', String(id === tab)); }
  }

  get currentTab(): MenuTab { return this.tab; }

  private refresh(): void {
    const joined = this.actions.rushJoined(), s = this.host.state;
    this.rushLabel.textContent = joined ? 'Leave' : 'Race';
    this.rushBtn.setAttribute('aria-label', joined ? 'Leave Class Rush' : 'Join Class Rush');
    this.rushBtn.classList.toggle('accent', !joined);
    this.clearBtn.classList.toggle('hidden', !s.waypoint || !!s.waypoint.rush);
    this.syncActivities();
    const others = Math.max(0, s.players.size - 1);
    this.status.dataset.net = s.netStatus;
    this.status.textContent = s.netStatus === 'online' ? `${others + 1} online` : s.netStatus === 'connecting' ? 'Connecting…' : 'Offline · solo';
  }
}
