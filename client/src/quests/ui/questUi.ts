// QuestUi: the DOM side of the quests. One small HUD button (key J) opens the QUEST BOARD; everything else
// appears only because the player asked for it: the tracker chip while something is running, the photo viewer,
// the lobby, the field-goal overlay, the results card and the wardrobe. Renders the pure view models from
// ../models.ts and ../lobbyModel.ts; all text goes through textContent.
import { getQuestDef, getReward } from '../../../../shared/quests.ts';
import type { ActivityId, QuestId } from '../../../../shared/quests.ts';
import { fmtClock, fmtPrecise, MEDAL_COLOR, MEDAL_LABEL, SLOT_LABEL } from '../format.ts';
import { lobbyView } from '../lobbyModel.ts';
import type { QuestManager, QuestManagerState, ToastOptions } from '../manager.ts';
import { buildBoard, trackerModel, wardrobeModel } from '../models.ts';
import type { BoardExtras, BoardFilter, CardAction, QuestCard, TrackerAction, TrackerItem } from '../models.ts';
import { photoUrl } from '../photoModel.ts';
import { h, icon, keepFocus, QUEST_ACCENT, setText, trapFocus } from './dom.ts';
import type { IconName } from './dom.ts';
import { KickOverlay } from './kickOverlay.ts';
import { ensureQuestStyles } from './styles.ts';
import { placeTracker, type LayoutRect } from './trackerLayout.ts';

export interface QuestUiOptions {
  /** Overlay container (game.ui.root). The UI adds ONE absolutely positioned child and never touches siblings. */
  root: HTMLElement;
  manager: QuestManager;
  /** A modal panel opened / closed: block gameplay input while true (game.blockInput('quests', open)). */
  onOpenChange?: (open: boolean) => void;
  /** Bind J (toggle board). Default true. Esc always closes the open panel. */
  bindKeys?: boolean;
  /** Prefix for photo paths from the data files (default '': relative to the page, like the game). */
  photoBase?: string;
  /** Live extras for the board (stamp-book progress for the Campus Explorer card). */
  extras?: () => BoardExtras;
  /** Opens the stamp book of the facts module; when given, the Campus Explorer card gets a button. */
  onOpenStampBook?: () => void;
  /** Opens the character look editor of the social feature; when given, the wardrobe gets a "Character look" button (one wardrobe: earned cosmetics here, colours / outfit there). */
  onOpenLook?: () => void;
  /** Touch layout (moves the undo toast above the touch controls). Default: coarse pointer media query. */
  touch?: boolean;
  /**
   * Cards of the board's "Activities" section (the minigames: app/features/minigames.ts feeds it from ACTIVITIES).
   * The board only renders them; a button closes the board and runs its callback. Empty / omitted = no section.
   */
  activities?: () => BoardActivityCard[];
  /**
   * The kicking contest is opened ("Take the kick" on the tracker, the tee in the world). Return true when the
   * integrator presents it itself (the Rose Bowl Field Goal minigame); otherwise the built-in overlay opens.
   */
  onOpenKick?: () => boolean;
  /**
   * What the tracker (pill / card) must keep clear of right now, measured by the integrator about four times a second
   * while a quest runs: see ./trackerLayout.ts. Omitted = the fixed CSS position (--qs-tracker-top / -left).
   */
  trackerLayout?: () => TrackerSurroundings | null;
  /**
   * The quest's guidance (guide bar / waypoint) can be dismissed by the player: while `hidden()` is true the tracker
   * offers "Show guide", which calls `show()`.
   */
  guide?: { hidden(): boolean; show(): void };
}

export interface TrackerSurroundings {
  /** Hide the tracker altogether (a full-screen map, a menu, a radial wheel is up). */
  hidden: boolean;
  left: number; startTop: number;
  columns?: readonly number[];
  obstacles: readonly LayoutRect[];
}

/** One card of the "Activities" section (plain data + callbacks; this module knows nothing about minigames). */
export interface BoardActivityCard {
  id: string; title: string; blurb: string;
  /** Short facts under the title ("1-2 min", "Pauley Pavilion", "Solo"). */
  meta: string[];
  rewards: { name: string; slot: string; hint: string; color: string | null; owned: boolean }[];
  bestText: string;
  note?: string;
  accent?: string;
  /** One or two letters for the tile. */
  glyph?: string;
  actions: { id: string; label: string; primary?: boolean; disabled?: boolean; run(): void }[];
}

type View = 'board' | 'wardrobe' | 'lobby' | 'photo' | 'kick';
const REFRESH_MS = 250;
const LOBBY_POLL_MS = 4000;
/** The (non-modal) results card leaves by itself after this long unless the pointer or the focus is on it. */
const RESULT_LINGER_MS = 30_000;

const photoCache = new Map<string, Promise<HTMLImageElement | null>>();
function loadPhoto(url: string): Promise<HTMLImageElement | null> {
  let p = photoCache.get(url);
  if (!p) {
    p = new Promise((resolve) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
    photoCache.set(url, p);
  }
  return p;
}
/** Draws the image "cover" style. The photo is painted on a canvas so its file name (which names the room) is never one long-press away. */
function paintCover(canvas: HTMLCanvasElement, img: HTMLImageElement, maxW: number): void {
  const ratio = canvas.clientHeight > 0 && canvas.clientWidth > 0 ? canvas.clientWidth / canvas.clientHeight : 1.5;
  const w = Math.min(maxW, img.naturalWidth || maxW), hh = Math.round(w / ratio);
  canvas.width = w; canvas.height = hh;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const s = Math.max(w / img.naturalWidth, hh / img.naturalHeight);
  const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
  ctx.drawImage(img, (w - dw) / 2, (hh - dh) / 2, dw, dh);
}

export class QuestUi {
  readonly el: HTMLElement;
  private readonly manager: QuestManager;
  private readonly opts: QuestUiOptions;
  private readonly trackerEl: HTMLElement;
  private readonly toastsEl: HTMLElement;
  private readonly resultEl: HTMLElement;
  private readonly live: HTMLElement;
  private hudButtons: { btn: HTMLButtonElement; dot: HTMLElement }[] = [];
  private layer: HTMLElement | null = null;
  private panel: HTMLElement | null = null;
  private releaseTrap: (() => void) | null = null;
  private view: View | null = null;
  private filter: BoardFilter = 'all';
  private lobbyActivity: ActivityId = 'bear-tag';
  private kick: KickOverlay | null = null;
  private trackerKey = '';
  /** Small screens start with the one-line pill until the player expands it. */
  private readonly compactDefault: boolean;
  private trackerTouched = false;
  private trackRefs: { time: HTMLElement; detail: HTMLElement; bar: HTMLElement; obj: HTMLElement }[] = [];
  private resultKey = '';
  private resultTimer = 0;
  private timer = 0;
  private lastLobbyPoll = 0;
  private lobbyTimerEl: HTMLElement | null = null;
  private photoTimerEls: { el: HTMLElement; index: number }[] = [];
  private hintBtn: HTMLButtonElement | null = null;
  private readonly unsubscribe: () => void;
  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (e.key === 'j' || e.key === 'J') { e.preventDefault(); this.toggleBoard(); }
  };

  constructor(opts: QuestUiOptions) {
    this.opts = opts;
    this.manager = opts.manager;
    ensureQuestStyles(opts.root.ownerDocument);
    const touch = opts.touch ?? (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
    this.compactDefault = typeof matchMedia === 'function' && matchMedia('(max-width: 700px), (max-height: 460px)').matches; // phones, upright and landscape
    this.trackerEl = h('div', { class: 'qs-tracker qs-hidden', role: 'region', 'aria-label': 'Active quests' });
    this.toastsEl = h('div', { class: 'qs-toasts' });
    this.resultEl = h('div', { class: 'qs-result-layer' });
    this.live = h('div', { class: 'qs-sr', role: 'status', 'aria-live': 'polite' });
    this.el = h('div', { class: `qs-root${touch ? ' qs-touch' : ''}` }, this.trackerEl, this.resultEl, this.toastsEl, this.live);
    opts.root.append(this.el);
    if (opts.bindKeys !== false) window.addEventListener('keydown', this.onKey);
    this.unsubscribe = this.manager.subscribe(() => { this.sync(); });
    this.sync();
  }

  // ------------------------------------------------------------ public API
  /** A small button in the look of the game's .hud-buttons; append it there. Shows a dot while a quest runs. */
  createHudButton(): HTMLButtonElement {
    const dot = h('span', { class: 'qs-dot qs-hidden' });
    const btn = h('button', {
      class: 'qs-hud-btn', type: 'button', title: 'Quest board (J)', 'aria-label': 'Quest board', 'aria-haspopup': 'dialog',
      onclick: () => { this.toggleBoard(); },
    }, dot, 'Quests', h('kbd', { text: '(J)' }));
    this.hudButtons.push({ btn, dot });
    this.syncHudButtons(this.manager.getState());
    return btn;
  }
  get isOpen(): boolean { return this.view !== null; }
  get openView(): View | null { return this.view; }
  openBoard(filter?: BoardFilter): void { if (filter) this.filter = filter; this.open('board'); }
  toggleBoard(): void { if (this.view === 'board') this.closeAll(); else this.openBoard(); }
  openWardrobe(): void { this.open('wardrobe'); }
  openLobby(activity?: ActivityId): void {
    const mine = this.manager.getState().lobby.lobby;
    this.lobbyActivity = mine?.activity ?? activity ?? this.lobbyActivity;
    this.open('lobby');
    this.manager.refreshLobbies();
    this.lastLobbyPoll = performance.now();
  }
  /** Photo Hunt viewer; does nothing unless a photo hunt is running. */
  openPhoto(): void { if (this.manager.photo()) this.open('photo'); }
  /** Field-goal overlay; does nothing unless the kicking contest is the current objective. */
  openKick(): void { if (!this.manager.kickSetup()) return; if (this.opts.onOpenKick?.() === true) { if (this.view !== null) this.close(); return; } this.open('kick'); }
  closeAll(): void { this.close(); }

  /**
   * A toast with an optional action button (the Undo of an abandon). Route QuestHost.toast here, or only the
   * toasts that carry `opts.action` if the game's own toast should show the rest.
   */
  toast(text: string, opts: ToastOptions = {}): void {
    const el = h('div', { class: `qs-toast${opts.tone === 'good' ? ' qs-good' : opts.tone === 'warn' ? ' qs-warn' : ''}`, role: 'status' }, h('span', { text }));
    let gone = false;
    const remove = (): void => { if (!gone) { gone = true; el.remove(); } };
    if (opts.action) {
      const a = opts.action;
      el.append(h('button', { class: 'qs-btn qs-small', type: 'button', text: a.label, onclick: () => { remove(); a.run(); } }));
    }
    this.toastsEl.append(el);
    while (this.toastsEl.childElementCount > 3) this.toastsEl.firstElementChild?.remove();
    window.setTimeout(remove, Math.max(1200, opts.ms ?? 3600));
  }

  dispose(): void {
    this.unsubscribe();
    window.removeEventListener('keydown', this.onKey);
    this.close();
    window.clearInterval(this.timer);
    window.clearTimeout(this.resultTimer);
    for (const b of this.hudButtons) b.btn.remove();
    this.el.remove();
  }

  // ------------------------------------------------------------ state sync
  /** Phase of the multiplayer round this player is in ('' = none / still in the lobby). */
  private roundPhase = '';
  private roundPhaseOf(s: QuestManagerState): string {
    if (!s.lobby.lobby) return '';
    const ph = s.lobby.lobby.activity === 'bear-tag' ? s.lobby.tag?.phase : s.lobby.hs?.phase;
    return ph === undefined || ph === 'lobby' || ph === 'ended' ? '' : ph;
  }
  /** The tracker of a multiplayer round says who you are ("IT", "safe", seeker ...) and carries the round clock. */
  private decorate(model: { items: TrackerItem[] } | null, s: QuestManagerState, now: number): void {
    const item = model?.items.find((i) => i.slot === 'activity');
    if (!item || !s.lobby.lobby || this.roundPhaseOf(s) === '') return;
    const v = lobbyView(s.lobby, s.playerId, (id) => this.manager.playerName(id), now, this.lobbyActivity);
    const me = v.rows.find((r) => r.isMe);
    if (me && me.tag !== '') { const role = me.tag.toUpperCase(); item.title = `${role} · ${item.title}`; item.detail = item.detail === '' ? `You are ${me.tag === 'it' ? '"it"' : me.tag}` : item.detail; }
    if (item.timerText === '' && v.timerText !== '') { item.timerText = v.timerText; item.timerLabel = v.timerLabel; }
  }

  private sync(panel = true): void {
    const s = this.manager.getState();
    // a round begins (countdown / hiding): the lobby or board that was open gets out of the way - the game is behind it
    const ph = this.roundPhaseOf(s);
    if (ph !== this.roundPhase) {
      const began = this.roundPhase === '' && ph !== '';
      this.roundPhase = ph;
      if (began && (this.view === 'lobby' || this.view === 'board')) { this.close(); this.toast('Round on! Role and clock are in the tracker.', { ms: 2600 }); }
    }
    this.syncHudButtons(s);
    this.renderTracker(s);
    this.renderResult(s);
    // views whose subject is gone close themselves
    if (this.view === 'photo' && !this.manager.photo()) this.close();
    else if (panel && this.view !== null && this.view !== 'kick') this.renderPanel(); // the kick overlay drives itself
    const needTimer = s.solo !== null || s.activity !== null || s.rush.instance !== null || this.view === 'lobby' || this.view === 'photo';
    if (needTimer && this.timer === 0) this.timer = window.setInterval(() => { this.refresh(); }, REFRESH_MS);
    else if (!needTimer && this.timer !== 0) { window.clearInterval(this.timer); this.timer = 0; }
  }

  private syncHudButtons(s: QuestManagerState): void {
    const busy = s.solo !== null || s.activity !== null || s.rush.instance !== null;
    for (const b of this.hudButtons) {
      b.dot.classList.toggle('qs-hidden', !busy);
      b.btn.setAttribute('aria-label', busy ? 'Quest board (a quest is running)' : 'Quest board');
    }
  }

  /** Cheap periodic refresh: clocks only, no DOM rebuilds. */
  private refresh(): void {
    const s = this.manager.getState();
    const now = this.manager.now();
    const model = trackerModel(s, now, this.manager.simNow());
    this.decorate(model, s, now);
    if (model && this.opts.guide && (this.opts.guide.hidden() === true) !== this.guideWasHidden) { this.guideWasHidden = !this.guideWasHidden; this.renderTracker(s); }
    if (model) model.items.forEach((item, i) => { const r = this.trackRefs[i]; if (r) this.fillTrack(r, item); });
    this.layoutTracker();
    if (this.view === 'lobby') {
      if (this.lobbyTimerEl) setText(this.lobbyTimerEl, lobbyView(s.lobby, s.playerId, (id) => this.manager.playerName(id), now, this.lobbyActivity).timerText);
      if (!s.lobby.lobby && performance.now() - this.lastLobbyPoll > LOBBY_POLL_MS) { this.lastLobbyPoll = performance.now(); this.manager.refreshLobbies(); }
    }
    if (this.view === 'photo') {
      const ladder = this.manager.photo(now);
      if (ladder) {
        for (const t of this.photoTimerEls) { const r = ladder.rungs[t.index]; if (r) setText(t.el, r.unlocked ? '' : `unlocks in ${fmtClock(r.unlocksInMs)}`); }
      }
    }
  }

  // ------------------------------------------------------------ modal shell
  private open(view: View): void {
    const wasOpen = this.view !== null;
    if (this.kick && view !== 'kick') { this.kick.dispose(); this.kick = null; }
    this.view = view;
    if (!this.layer) {
      this.panel = h('div', { class: 'qs-panel', role: 'dialog', 'aria-modal': 'true', tabindex: '-1' });
      this.layer = h('div', { class: 'qs-layer', onpointerdown: (e: PointerEvent) => { if (e.target === this.layer) this.close(); } }, this.panel);
      this.el.append(this.layer);
      // J closes the board again (the focus trap keeps gameplay keys from leaving the panel, so handle it here)
      this.panel.addEventListener('keydown', (e: KeyboardEvent) => {
        const t = e.target as HTMLElement | null;
        if ((e.key === 'j' || e.key === 'J') && this.view === 'board' && !e.ctrlKey && !e.metaKey && !e.altKey && t && t.tagName !== 'INPUT') {
          // stop it here: close() removes the focus trap that would have, and a window-level J binding (the game's)
          // would then see a closed board and open it again
          e.preventDefault(); e.stopPropagation(); this.close();
        }
      });
      this.releaseTrap = trapFocus(this.panel, () => { this.back(); });
    }
    this.panel!.replaceChildren();
    this.renderPanel();
    const first = this.panel!.querySelector<HTMLElement>('[data-autofocus]') ?? this.panel!;
    first.focus({ preventScroll: true });
    if (!wasOpen) this.opts.onOpenChange?.(true);
    this.sync(false);
  }

  /** Esc / back arrow: sub-views return to the board, the board closes. */
  private back(): void {
    if (this.view === 'wardrobe' || this.view === 'lobby') this.open('board');
    else this.close();
  }

  private close(): void {
    if (this.view === null) return;
    this.view = null;
    if (this.kick) { this.kick.dispose(); this.kick = null; }
    this.releaseTrap?.();
    this.releaseTrap = null;
    this.layer?.remove();
    this.layer = null;
    this.panel = null;
    this.lobbyTimerEl = null;
    this.photoTimerEls = [];
    this.hintBtn = null;
    this.opts.onOpenChange?.(false);
    this.sync();
  }

  private renderPanel(): void {
    const panel = this.panel;
    if (!panel || this.view === null) return;
    const s = this.manager.getState();
    keepFocus(panel, () => {
      switch (this.view) {
        case 'board': this.renderBoard(panel, s); break;
        case 'wardrobe': this.renderWardrobe(panel, s); break;
        case 'lobby': this.renderLobby(panel, s); break;
        case 'photo': this.renderPhoto(panel); break;
        case 'kick': this.renderKick(panel); break;
        default: break;
      }
    });
  }

  private header(title: string, opts: { accent?: string; back?: boolean; iconName?: IconName; extra?: Node[] } = {}): HTMLElement {
    const id = 'qs-title';
    this.panel?.setAttribute('aria-labelledby', id);
    const head = h('div', { class: 'qs-head' });
    if (opts.back === true) head.append(h('button', { class: 'qs-iconbtn', type: 'button', 'aria-label': 'Back to the quest board', 'data-fk': 'back', onclick: () => { this.back(); } }, icon('back')));
    else if (opts.iconName) { const tile = h('span', { class: 'qs-tile', style: `--qs-accent:${opts.accent ?? '#ffd100'}` }, icon(opts.iconName, 22)); head.append(tile); }
    head.append(h('h2', { id, text: title }));
    for (const n of opts.extra ?? []) head.append(n);
    head.append(h('button', { class: 'qs-iconbtn', type: 'button', 'aria-label': 'Close', 'data-fk': 'close', onclick: () => { this.close(); } }, icon('close')));
    return head;
  }

  // ------------------------------------------------------------ quest board
  private renderBoard(panel: HTMLElement, s: QuestManagerState): void {
    panel.className = 'qs-panel';
    const extras: BoardExtras = { ...(this.opts.extras?.() ?? {}), canOpenStampBook: this.opts.onOpenStampBook !== undefined };
    const cards = buildBoard(s, extras, this.filter);
    // a finished round is not "in progress": the lobby the player is still in shows its results / waits for the next one
    const mine = s.lobby.lobby;
    if (mine && (mine.phase === 'ended' || (mine.activity === 'bear-tag' ? s.lobby.tag?.phase : s.lobby.hs?.phase) === 'ended')) {
      for (const c of cards) if (c.id === mine.activity && c.note === 'Round in progress') { c.note = 'Round over — standings inside'; c.actionLabel = 'Open lobby'; }
    }
    const tab = (f: BoardFilter, label: string): HTMLElement => h('button', {
      class: 'qs-tab', type: 'button', 'aria-pressed': String(this.filter === f), 'data-fk': `tab-${f}`, text: label,
      onclick: () => { this.filter = f; this.renderPanel(); },
    });
    const owned = s.rewards.length;
    const head = this.header('Quest Board', {
      iconName: 'board',
      extra: [
        h('div', { class: 'qs-tabs', role: 'group', 'aria-label': 'Filter quests' }, tab('all', 'All'), tab('solo', 'Solo'), tab('multiplayer', 'Multiplayer')),
        h('button', { class: 'qs-btn qs-small', type: 'button', 'data-fk': 'wardrobe', onclick: () => { this.open('wardrobe'); } }, `Wardrobe${owned > 0 ? ` (${owned})` : ''}`),
      ],
    });
    const banner = h('div', { class: 'qs-freeroam' }, h('span', {}, h('b', { text: 'Free roam is the default. ' }), 'Everything here is optional. Drop any quest whenever you like: no penalty, and nothing on campus is ever locked.'));
    const grid = h('div', { class: 'qs-grid' });
    cards.forEach((c, i) => grid.append(this.card(c, i === 0)));
    const body = h('div', { class: 'qs-body', 'data-scroll': 'board' }, banner, grid);
    // minigames: short opt-in activities at real places, listed under the quests (solo: hidden by the Multiplayer tab)
    const acts = this.filter === 'multiplayer' ? [] : this.opts.activities?.() ?? [];
    if (acts.length > 0) {
      const agrid = h('div', { class: 'qs-grid', 'data-section': 'activities' });
      for (const a of acts) agrid.append(this.activityCard(a));
      body.append(h('div', { class: 'qs-section-title', id: 'qs-activities' }, h('span', { text: 'Activities' }), h('b', { text: 'Minigames: 1 to 3 minutes, leave any time' })), agrid);
    }
    panel.replaceChildren(head, body);
  }

  private activityCard(c: BoardActivityCard): HTMLElement {
    const el = h('article', { class: 'qs-card', style: `--qs-accent:${c.accent ?? '#ffd100'}`, 'aria-label': c.title, 'data-activity': c.id });
    const meta = h('div', { class: 'qs-meta' });
    for (const m of c.meta) meta.append(h('span', { text: m }));
    el.append(h('div', { class: 'qs-card-top' },
      h('span', { class: 'qs-tile', 'aria-hidden': 'true', style: 'font-weight:800;font-size:15px', text: c.glyph ?? c.title.slice(0, 1) }),
      h('div', { style: 'min-width:0;flex:1' }, h('h3', { text: c.title }), meta),
      h('span', { class: 'qs-pill qs-solo', text: 'Activity' })));
    el.append(h('p', { class: 'qs-blurb', text: c.blurb }));
    const rewards = h('div', { class: 'qs-rewards', 'aria-label': 'Cosmetic rewards' });
    for (const r of c.rewards) {
      const sw = h('span', { class: 'qs-swatch' });
      if (r.color !== null) sw.style.background = r.color;
      rewards.append(h('div', { class: 'qs-reward', title: `${r.slot}: ${r.name} - ${r.hint}` }, sw,
        h('span', { class: 'qs-reward-text' }, h('span', { class: 'qs-reward-name', text: r.name }), h('span', { class: 'qs-reward-how', text: `  ${r.slot} · ${r.hint}` })),
        r.owned ? h('span', { class: 'qs-owned', title: 'Owned' }, icon('check', 16), h('span', { class: 'qs-sr', text: 'owned' })) : null));
    }
    el.append(rewards);
    if (c.note) el.append(h('div', { class: 'qs-note', text: c.note }));
    const foot = h('div', { class: 'qs-card-foot' }, h('span', { class: 'qs-best', text: c.bestText }));
    for (const a of c.actions) {
      foot.append(h('button', {
        class: `qs-btn${a.primary ? ' qs-primary' : ' qs-quiet qs-small'}`, type: 'button', text: a.label, disabled: a.disabled === true, 'data-fk': `act-${c.id}-${a.id}`,
        'aria-label': `${a.label}: ${c.title}`, onclick: () => { this.close(); a.run(); },
      }));
    }
    el.append(foot);
    return el;
  }

  private card(c: QuestCard, first: boolean): HTMLElement {
    const live = c.status === 'active' || c.status === 'in-lobby' || (c.id === 'class-rush' && c.status === 'on');
    const el = h('article', { class: `qs-card${live ? ' qs-live' : ''}${c.status === 'unavailable' || c.status === 'offline' ? ' qs-off' : ''}`, style: `--qs-accent:${QUEST_ACCENT[c.id]}`, 'aria-label': c.title });
    const pill = h('span', { class: `qs-pill ${c.tag === 'Solo' ? 'qs-solo' : c.tag === 'Multiplayer' ? 'qs-multi' : 'qs-always'}`, text: c.tag });
    el.append(h('div', { class: 'qs-card-top' },
      h('span', { class: 'qs-tile' }, icon(c.id, 22)),
      h('div', { style: 'min-width:0;flex:1' }, h('h3', { text: c.title }),
        h('div', { class: 'qs-meta' }, h('span', { text: c.timeText }), h('span', { text: c.whereText }), h('span', { text: c.playersText }))),
      pill));
    el.append(h('p', { class: 'qs-blurb', text: c.blurb }));
    const rewards = h('div', { class: 'qs-rewards', 'aria-label': 'Cosmetic rewards' });
    for (const r of c.rewards) {
      const sw = h('span', { class: 'qs-swatch' });
      if (r.color !== null) sw.style.background = r.color;
      rewards.append(h('div', { class: 'qs-reward', title: `${r.slot}: ${r.name} - ${r.hint}` }, sw,
        h('span', { class: 'qs-reward-text' }, h('span', { class: 'qs-reward-name', text: r.name }), h('span', { class: 'qs-reward-how', text: `  ${r.slot} · ${r.hint}` })),
        r.owned ? h('span', { class: 'qs-owned', title: 'Owned' }, icon('check', 16), h('span', { class: 'qs-sr', text: 'owned' })) : null));
    }
    el.append(rewards);
    if (c.note !== '') el.append(h('div', { class: 'qs-note', text: c.note }));
    const foot = h('div', { class: 'qs-card-foot' }, h('span', { class: 'qs-best', text: c.bestText }));
    if (c.secondary) {
      const sec = c.secondary;
      foot.append(h('button', { class: 'qs-btn qs-quiet qs-small', type: 'button', text: sec.label, 'data-fk': `card2-${c.id}`, onclick: () => { this.act(sec.action, c.id); } }));
    }
    if (c.action !== 'none') {
      const primary = c.action === 'start' || c.action === 'rush-on' || c.action === 'open-lobby';
      foot.append(h('button', {
        class: `qs-btn${primary ? ' qs-primary' : ''}`, type: 'button', text: c.actionLabel, disabled: c.disabled, 'data-fk': `card-${c.id}`,
        'aria-label': `${c.actionLabel}: ${c.title}`,   // never focused by default: Enter on a freshly opened board must not start a quest
        onclick: () => { this.act(c.action, c.id); },
      }));
    }
    el.append(foot);
    return el;
  }

  private act(action: CardAction, id: QuestId): void {
    switch (action) {
      case 'start': case 'restart': {
        const r = this.manager.start(id);
        if (!r.ok) { this.toast(r.reason, { tone: 'warn' }); return; }
        // the player just asked for it: show what the quest needs, otherwise get out of the way
        if (id === 'photo-hunt') this.open('photo'); else this.close();
        return;
      }
      case 'abandon': this.manager.abandon(); return;
      case 'open-lobby': this.openLobby(id === 'hide-seek' ? 'hide-seek' : 'bear-tag'); return;
      case 'rush-on': this.manager.setRushOptIn(true); return;
      case 'rush-off': this.manager.setRushOptIn(false); return;
      case 'stamp-book': this.close(); this.opts.onOpenStampBook?.(); return;
      default: return;
    }
  }

  // ------------------------------------------------------------ wardrobe
  private renderWardrobe(panel: HTMLElement, s: QuestManagerState): void {
    panel.className = 'qs-panel';
    const w = wardrobeModel(s);
    const body = h('div', { class: 'qs-body', 'data-scroll': 'wardrobe' });
    let first = true;
    for (const sec of w.sections) {
      body.append(h('div', { class: 'qs-section-title' }, h('span', { text: sec.label }), h('b', { text: `Wearing: ${sec.equippedName}` })));
      const grid = h('div', { class: 'qs-wgrid' });
      for (const it of sec.items) {
        const sw = h('span', { class: 'qs-swatch' });
        if (it.color !== null) sw.style.background = it.color;
        if (!it.owned) sw.append(icon('lock', 15));
        const btn = h('button', {
          class: 'qs-item', type: 'button', disabled: !it.owned, 'aria-pressed': String(it.equipped), 'data-fk': `item-${it.id}`,
          'data-autofocus': first && it.owned ? '' : undefined,
          'aria-label': `${it.name}, ${sec.label}${it.owned ? (it.equipped ? ', equipped. Activate to take off' : '. Activate to equip') : ', not earned yet'}. ${it.description}`,
          onclick: () => { if (it.equipped) this.manager.unequip(sec.slot); else this.manager.equip(it.id); },
        }, sw, h('span', { class: 'qs-item-text' },
          h('span', { class: 'qs-item-name' }, h('span', { text: it.name }), it.equipped ? h('span', { class: 'qs-item-on', text: 'On' }) : null),
          h('span', { class: 'qs-item-desc', text: it.description })));
        if (first && it.owned) first = false;
        grid.append(btn);
      }
      body.append(grid);
    }
    panel.replaceChildren(
      this.header('Wardrobe', { back: true }),
      h('div', { class: 'qs-sub', text: `${w.owned} of ${w.total} cosmetics earned. Titles, trails, line colours, accessories and stamp pages only: nothing here changes what you can do.` }),
      ...(this.opts.onOpenLook ? [h('div', { class: 'qs-sub' }, h('button', { class: 'qs-btn qs-small', type: 'button', 'data-fk': 'look', onclick: () => { this.close(); this.opts.onOpenLook?.(); } }, 'Character look: colours, outfit, hats…'))] : []),
      body,
    );
  }

  // ------------------------------------------------------------ lobby
  private renderLobby(panel: HTMLElement, s: QuestManagerState): void {
    panel.className = 'qs-panel qs-mid';
    const now = this.manager.now();
    const v = lobbyView(s.lobby, s.playerId, (id) => this.manager.playerName(id), now, this.lobbyActivity);
    const def = getQuestDef(v.activity ?? this.lobbyActivity);
    const body = h('div', { class: 'qs-body', 'data-scroll': 'lobby' });
    const foot = h('div', { class: 'qs-foot' });
    this.lobbyTimerEl = null;
    if (v.error !== null) body.append(h('div', { class: 'qs-error', role: 'alert', text: v.error }));
    const headRow = h('div', { class: 'qs-lobby-head' }, h('div', { class: 'qs-headline', text: v.headline }));
    if (v.timerText !== '') {
      this.lobbyTimerEl = h('b', { text: v.timerText });
      headRow.append(h('div', { class: 'qs-timer' }, this.lobbyTimerEl, h('small', { text: v.timerLabel })));
    }
    body.append(headRow);
    const row = (r: (typeof v.rows)[number]): HTMLElement => h('li', { class: `qs-row${r.isMe ? ' qs-me' : ''}` },
      h('span', { class: 'qs-avatar', 'aria-hidden': 'true', text: (r.name.trim()[0] ?? '?').toUpperCase() }),
      h('span', { class: 'qs-row-name', text: r.name }),
      r.isMe ? h('span', { class: 'qs-chip', text: 'you' }) : null,
      r.isHost ? h('span', { class: 'qs-chip qs-host', text: 'host' }) : null,
      r.tag !== '' ? h('span', { class: `qs-chip qs-${r.tone}`, text: r.tag }) : null,
      r.detail !== '' ? h('span', { class: 'qs-row-sub', text: r.detail }) : null);

    if (v.screen === 'browse') {
      body.append(h('div', { class: 'qs-section-title' }, h('span', { text: 'Open lobbies' })));
      if (v.open.length === 0) body.append(h('div', { class: 'qs-empty', text: s.online ? (this.el.classList.contains('qs-touch') ? 'No open lobbies right now. Create one, then ping or use Meet at… (Activities › Social) to call people over.' : 'No open lobbies right now. Create one, then ping (X) or use Meet at… (V) to call people over.') : 'Not connected to the game server. Solo quests still work.' }));
      else {
        const list = h('ul', { class: 'qs-list' });
        for (const l of v.open) {
          list.append(h('li', { class: 'qs-row' },
            h('span', { class: 'qs-avatar', 'aria-hidden': 'true', text: (l.hostName.trim()[0] ?? '?').toUpperCase() }),
            h('span', { class: 'qs-row-name', text: `${l.hostName}'s lobby` }),
            h('span', { class: 'qs-row-sub', text: `${l.note} · ${l.countText}` }),
            h('button', { class: 'qs-btn qs-small', type: 'button', text: 'Join', disabled: !l.joinable, 'data-fk': `join-${l.id}`, 'aria-label': `Join ${l.hostName}'s lobby`, onclick: () => { this.manager.joinLobby(l.id); } })));
        }
        body.append(list);
      }
      foot.append(
        h('span', { class: 'qs-grow', text: def.blurb }),
        h('button', { class: 'qs-btn', type: 'button', text: 'Refresh', 'data-fk': 'refresh', disabled: !s.online, onclick: () => { this.manager.refreshLobbies(); } }),
        h('button', { class: 'qs-btn qs-primary', type: 'button', text: 'Create lobby', 'data-fk': 'create', 'data-autofocus': '', disabled: !s.online, onclick: () => { this.manager.createLobby(this.lobbyActivity); } }),
      );
    } else if (v.screen === 'result') {
      body.append(h('div', { class: 'qs-section-title' }, h('span', { text: 'Final standings' })));
      const list = h('ol', { class: 'qs-list' });
      for (const r of v.ranking) {
        list.append(h('li', { class: `qs-row${r.isMe ? ' qs-me' : ''}` },
          h('span', { class: `qs-rank${r.outcome === 'win' ? ' qs-win' : ''}`, text: String(r.place) }),
          h('span', { class: 'qs-row-name', text: r.name }),
          r.isMe ? h('span', { class: 'qs-chip', text: 'you' }) : null,
          h('span', { class: `qs-chip${r.outcome === 'win' ? ' qs-host' : r.outcome === 'cancelled' ? ' qs-dim' : ''}`, text: r.outcome }),
          h('span', { class: 'qs-row-sub', text: `${r.points} pts` })));
      }
      body.append(list);
      foot.append(h('span', { class: 'qs-grow', text: v.startNote }));
      if (s.lobby.lobby) foot.append(h('button', { class: 'qs-btn', type: 'button', text: 'Leave lobby', 'data-fk': 'leave', onclick: () => { this.manager.leaveLobby(); } }));
      else foot.append(h('button', { class: 'qs-btn', type: 'button', text: 'Done', 'data-fk': 'done', 'data-autofocus': '', onclick: () => { this.manager.dismissResult(); } }));
      if (v.canPlayAgain) foot.append(h('button', { class: 'qs-btn qs-primary', type: 'button', text: 'Play again', 'data-fk': 'again', 'data-autofocus': '', onclick: () => { this.manager.playAgain(); } }));
    } else {
      body.append(h('div', { class: 'qs-section-title' }, h('span', { text: 'Players' }), h('b', { text: v.countText })));
      const list = h('ul', { class: 'qs-list' });
      for (const r of v.rows) list.append(row(r));
      body.append(list);
      if (v.feed.length > 0) {
        const feed = h('ul', { class: 'qs-feed', 'aria-label': 'Recent events' });
        for (const line of v.feed) feed.append(h('li', { text: line }));
        body.append(feed);
      }
      foot.append(h('span', { class: 'qs-grow', text: v.screen === 'waiting' ? v.startNote : 'Leaving is always allowed and never penalised.' }));
      foot.append(h('button', { class: 'qs-btn', type: 'button', text: v.screen === 'waiting' ? 'Leave lobby' : 'Leave round', 'data-fk': 'leave', onclick: () => { this.manager.leaveLobby(); } }));
      // aria-disabled (not disabled) while waiting for players: the host keeps keyboard focus on Start
      if (v.screen === 'waiting' && v.isHost) foot.append(h('button', { class: 'qs-btn qs-primary', type: 'button', text: 'Start round', 'data-fk': 'start', 'data-autofocus': '', 'aria-disabled': String(!v.canStart), onclick: () => { if (v.canStart) this.manager.startLobby(); } }));
      if (v.screen === 'playing') foot.append(h('button', { class: 'qs-btn qs-primary', type: 'button', text: 'Back to the game', 'data-fk': 'resume', 'data-autofocus': '', onclick: () => { this.close(); } }));
    }
    panel.replaceChildren(this.header(v.title, { back: true }), body, foot);
  }

  // ------------------------------------------------------------ photo hunt
  private renderPhoto(panel: HTMLElement): void {
    panel.className = 'qs-panel qs-mid';
    const ladder = this.manager.photo();
    if (!ladder) return;
    const canvas = h('canvas', { role: 'img', 'aria-label': 'An unlabeled photo of a classroom somewhere on campus' });
    const msg = h('div', { class: 'qs-photo-msg', text: 'Loading the photo...' });
    const frame = h('div', { class: 'qs-photo' }, canvas, msg);
    const url = photoUrl(ladder.photo, this.opts.photoBase ?? '');
    if (url === null) setText(msg, 'This photo could not be shown.');
    else void loadPhoto(url).then((img) => {
      if (!canvas.isConnected) return;
      if (!img) { setText(msg, 'The photo did not load. The hints still work.'); return; }
      msg.remove();
      paintCover(canvas, img, 1200);
    });
    this.photoTimerEls = [];
    const rungs = h('ol', { class: 'qs-rungs', 'aria-label': 'Hints' });
    ladder.rungs.forEach((r, i) => {
      const when = h('span', { text: r.unlocked ? '' : `unlocks in ${fmtClock(r.unlocksInMs)}` });
      if (!r.unlocked) this.photoTimerEls.push({ el: when, index: i });
      rungs.append(h('li', { class: `qs-rung${r.unlocked ? ' qs-open' : ''}` },
        h('div', { class: 'qs-rung-top' }, h('span', { text: `Hint ${i + 1}` }), h('span', { text: r.title }), when),
        h('div', { class: 'qs-rung-text', text: r.unlocked ? r.text ?? '' : 'Locked. Wait for it, ask for it, or never look.' })));
    });
    this.hintBtn = h('button', {
      class: 'qs-btn', type: 'button', 'data-fk': 'hint', disabled: ladder.next === null,
      text: ladder.next === null ? 'All hints are out' : `Hint now: ${ladder.next.title.toLowerCase()}`,
      onclick: () => { this.manager.requestHint(); },
    });
    const worth = h('p', { class: 'qs-worth' }, 'Worth ', h('b', { text: `${ladder.worth} points` }),
      ladder.masteryStillPossible ? ' right now. Find it before any hint unlocks for the Viewfinder Visor.' : ' right now.');
    const side = h('div', {}, rungs, worth);
    panel.replaceChildren(
      this.header('Photo Hunt', { iconName: 'photo-hunt', accent: QUEST_ACCENT['photo-hunt'] }),
      h('div', { class: 'qs-sub', text: 'Where on campus was this taken? Find the room and walk in. The photo stays in your tracker.' }),
      h('div', { class: 'qs-body', 'data-scroll': 'photo' }, h('div', { class: 'qs-photo-cols' }, frame, side)),
      h('div', { class: 'qs-foot' },
        h('button', { class: 'qs-btn qs-quiet', type: 'button', text: 'Abandon', 'data-fk': 'abandon', onclick: () => { this.manager.abandon(); } }),
        h('span', { class: 'qs-grow' }),
        this.hintBtn,
        h('button', { class: 'qs-btn qs-primary', type: 'button', text: 'Go look', 'data-fk': 'go', 'data-autofocus': '', onclick: () => { this.close(); } })),
    );
  }

  // ------------------------------------------------------------ field goals
  private renderKick(panel: HTMLElement): void {
    if (this.kick) return; // the overlay owns its DOM; manager updates must not rebuild it mid-flight
    panel.className = 'qs-panel qs-mid';
    this.kick = new KickOverlay(this.manager, () => { this.close(); });
    panel.replaceChildren(
      this.header('Halftime Field Goals', { iconName: 'game-day', accent: QUEST_ACCENT['game-day'] }),
      h('div', { class: 'qs-body' }, this.kick.el),
    );
    this.kick.focus();
  }

  // ------------------------------------------------------------ tracker chip
  private renderTracker(s: QuestManagerState): void {
    const model = trackerModel(s, this.manager.now(), this.manager.simNow());
    this.decorate(model, s, this.manager.now());
    if (model && !this.trackerTouched && !s.trackerMinimized) model.minimized = this.compactDefault;
    if (!model) {
      if (this.trackerKey !== '') { this.trackerKey = ''; this.trackRefs = []; this.trackerEl.replaceChildren(); this.trackerEl.classList.add('qs-hidden'); this.setTrackerBottom(null); }
      return;
    }
    const ladder = this.manager.photo();
    const guideHidden = this.opts.guide?.hidden() === true;
    const key = JSON.stringify([model.minimized, model.items.map((i) => [i.slot, i.questId, i.title, i.stepText, i.actions]), ladder?.photo ?? '', s.solo?.index ?? -1, guideHidden]);
    if (key !== this.trackerKey) {
      this.trackerKey = key;
      this.trackRefs = [];
      this.trackerEl.classList.remove('qs-hidden');
      this.trackerEl.classList.toggle('qs-all-min', model.minimized);
      const active = document.activeElement instanceof HTMLElement && this.trackerEl.contains(document.activeElement) ? document.activeElement.getAttribute('data-fk') : null;
      this.trackerEl.replaceChildren(...model.items.map((item) => this.track(item, model.minimized, ladder?.photo ?? null)));
      if (active !== null) this.trackerEl.querySelector<HTMLElement>(`[data-fk="${active}"]`)?.focus({ preventScroll: true });
    }
    model.items.forEach((item, i) => { const r = this.trackRefs[i]; if (r) this.fillTrack(r, item); });
    this.layoutTracker();
  }

  /** Put the tracker in the first spot that covers nothing (trackerLayout.ts), or take it away while a panel is up. */
  private layoutKey = '';
  private guideWasHidden = false;
  private trackerBottom: number | null = null;
  private setTrackerBottom(v: number | null): void {
    if (v === this.trackerBottom) return;
    this.trackerBottom = v;
    if (v === null) this.opts.root.style.removeProperty('--qs-tracker-bottom'); else this.opts.root.style.setProperty('--qs-tracker-bottom', `${Math.round(v)}px`);
  }
  private layoutTracker(): void {
    const env = this.trackerKey === '' ? null : this.opts.trackerLayout?.() ?? null;
    if (!env) return;
    const el = this.trackerEl;
    el.classList.toggle('qs-away', env.hidden);
    if (env.hidden) { this.setTrackerBottom(null); return; }
    const w = el.offsetWidth, h = el.scrollHeight;
    if (w === 0) return;
    const p = placeTracker({ vw: window.innerWidth, vh: window.innerHeight, width: w, height: h, left: env.left, startTop: env.startTop, columns: env.columns, obstacles: env.obstacles });
    // the pill's lower edge, for layers that stack under it on phones (--qs-tracker-bottom: the fact card banner)
    this.setTrackerBottom(el.classList.contains('qs-all-min') && p.left === env.left ? p.top + Math.min(h, p.maxHeight ?? h) : null);
    const key = `${p.left}|${p.top}|${p.maxHeight ?? ''}`;
    if (key === this.layoutKey) return;
    this.layoutKey = key;
    el.style.left = `${p.left}px`; el.style.top = `${p.top}px`;
    el.style.maxHeight = p.maxHeight === null ? '' : `${p.maxHeight}px`;
  }

  private track(item: TrackerItem, minimized: boolean, photo: string | null): HTMLElement {
    const time = h('span', { class: 'qs-track-time' });
    const detail = h('div', { class: 'qs-track-detail' });
    const obj = h('div', { class: 'qs-track-obj' });
    const bar = h('i');
    this.trackRefs.push({ time, detail, bar, obj });
    const el = h('section', { class: `qs-track${minimized ? ' qs-min' : ''}`, style: `--qs-accent:${QUEST_ACCENT[item.questId]}`, 'aria-label': `${item.title}: ${item.objective}` });
    const top = h('div', { class: 'qs-track-top' }, h('span', { class: 'qs-ico' }, icon(item.questId, 17)), h('span', { class: 'qs-track-title', text: item.title }));
    if (item.stepText !== '') top.append(h('span', { class: 'qs-track-step', text: item.stepText }));
    top.append(time);
    if (minimized) {
      const expand = h('button', { class: 'qs-track-x', type: 'button', 'aria-label': `Show ${item.title} details`, 'data-fk': `tmin-${item.slot}`, onclick: (e: Event) => { e.stopPropagation(); this.minimise(false); } }, icon('board', 15));
      top.append(expand);
      el.addEventListener('click', () => { this.minimise(false); });
    } else {
      top.append(h('button', { class: 'qs-track-x', type: 'button', 'aria-label': 'Minimise the tracker (the quest keeps running)', title: 'Minimise', 'data-fk': `tmin-${item.slot}`, onclick: () => { this.minimise(true); } }, icon('close', 14)));
    }
    el.append(top, obj, detail);
    if (item.actions.includes('photo') && photo !== null) {
      const canvas = h('canvas', { 'aria-hidden': 'true' });
      el.append(h('button', { class: 'qs-thumb', type: 'button', 'aria-label': 'Open the photo and hints', 'data-fk': 'thumb', onclick: () => { this.openPhoto(); } }, canvas, h('span', { text: 'Photo + hints' })));
      const url = photoUrl(photo, this.opts.photoBase ?? '');
      if (url !== null) void loadPhoto(url).then((img) => { if (img && canvas.isConnected) paintCover(canvas, img, 480); });
    }
    el.append(h('div', { class: 'qs-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': 'Quest progress' }, bar));
    const actions = h('div', { class: 'qs-track-actions' });
    const add = (a: TrackerAction, label: string, cls: string, run: () => void): void => {
      actions.append(h('button', { class: `qs-btn qs-small ${cls}`, type: 'button', text: label, 'data-fk': `t-${item.slot}-${a}`, onclick: run }));
    };
    if (item.slot === 'solo' && this.opts.guide?.hidden() === true) {
      actions.append(h('button', { class: 'qs-btn qs-small', type: 'button', text: 'Show guide', 'data-fk': `t-${item.slot}-guide`, onclick: () => { this.opts.guide?.show(); this.renderTracker(this.manager.getState()); } }));
    }
    for (const a of item.actions) {
      if (a === 'kick') add(a, 'Take the kick', 'qs-primary', () => { this.openKick(); });
      else if (a === 'photo' && photo === null) add(a, 'Photo + hints', '', () => { this.openPhoto(); });
      else if (a === 'skip') add(a, 'Skip (optional)', '', () => { this.manager.skipOptional(); });
      else if (a === 'lobby') add(a, 'Lobby', '', () => { this.openLobby(); });
      else if (a === 'leave-lobby') add(a, 'Leave', 'qs-quiet', () => { this.manager.leaveLobby(); });
      else if (a === 'rush-off') add(a, 'Opt out', 'qs-quiet', () => { this.manager.setRushOptIn(false); });
      else if (a === 'abandon') add(a, 'Abandon', 'qs-quiet', () => { this.manager.abandon(); });
    }
    el.append(actions);
    return el;
  }

  private minimise(min: boolean): void {
    this.trackerTouched = true;
    if (this.manager.getState().trackerMinimized === min) this.renderTracker(this.manager.getState());
    else this.manager.setTrackerMinimized(min);
  }

  private fillTrack(r: { time: HTMLElement; detail: HTMLElement; bar: HTMLElement; obj: HTMLElement }, item: TrackerItem): void {
    setText(r.obj, item.objective);
    setText(r.detail, item.detail);
    r.detail.classList.toggle('qs-hidden', item.detail === '');
    if (r.time.firstChild === null || r.time.firstChild.nodeValue !== item.timerText) {
      r.time.replaceChildren(item.timerText, item.timerLabel !== '' ? h('small', { text: item.timerLabel }) : '');
    }
    const cls = `qs-track-time${item.timerTone === 'warn' ? ' qs-warn' : item.timerTone === 'late' ? ' qs-late' : ''}`;
    if (r.time.className !== cls) r.time.className = cls;
    const t = `scaleX(${item.progress.toFixed(3)})`;
    if (r.bar.style.transform !== t) { r.bar.style.transform = t; r.bar.parentElement?.setAttribute('aria-valuenow', String(Math.round(item.progress * 100))); }
  }

  // ------------------------------------------------------------ results card
  private renderResult(s: QuestManagerState): void {
    const r = s.lastResult;
    const show = r !== null && this.view !== 'kick';
    const key = show ? `${r.questId}:${r.at}:${JSON.stringify(s.equipped)}` : '';
    if (key === this.resultKey) return;
    const fresh = this.resultKey.split(':').slice(0, 2).join(':') !== key.split(':').slice(0, 2).join(':');
    this.resultKey = key;
    if (!show) { window.clearTimeout(this.resultTimer); this.resultTimer = 0; this.resultEl.replaceChildren(); return; }
    if (fresh) {
      // free roam never nags: an ignored card goes away on its own (the rewards are already in the wardrobe)
      window.clearTimeout(this.resultTimer);
      const linger = (): void => {
        const cardEl = this.resultEl.firstElementChild;
        if (cardEl && (cardEl.matches(':hover') || cardEl.contains(document.activeElement))) this.resultTimer = window.setTimeout(linger, 5000);
        else { this.resultTimer = 0; this.manager.dismissResult(); }
      };
      this.resultTimer = window.setTimeout(linger, RESULT_LINGER_MS);
    }
    const def = getQuestDef(r.questId);
    const card = h('div', { class: 'qs-result', role: 'group', 'aria-label': `${def.title} complete` });
    if (!fresh) card.style.animation = 'none';
    card.append(h('button', { class: 'qs-iconbtn', type: 'button', 'aria-label': 'Close results', onclick: () => { this.manager.dismissResult(); } }, icon('close', 16)));
    card.append(h('div', { class: 'qs-result-kicker', text: r.slot === 'activity' ? 'Round complete' : 'Quest complete' }), h('h3', { text: def.title }));
    const stats = h('div', { class: 'qs-stats' });
    if (r.slot === 'solo') stats.append(h('div', { class: 'qs-stat' }, h('b', { text: fmtPrecise(r.ms) }), h('small', { text: r.newBest ? 'new best!' : 'time' })));
    stats.append(h('div', { class: 'qs-stat' }, h('b', { text: String(r.score) }), h('small', { text: 'points' })));
    card.append(stats);
    if (r.medal !== undefined) {
      const dot = h('i');
      dot.style.background = MEDAL_COLOR[r.medal];
      card.append(h('div', { class: 'qs-medal' }, dot, MEDAL_LABEL[r.medal]));
    }
    if (r.newBest && r.previousBestMs !== undefined) card.append(h('div', { class: 'qs-track-detail', text: `Previous best ${fmtPrecise(r.previousBestMs)}` }));
    const rewards = h('div', { class: 'qs-rewards' });
    const foot = h('div', { class: 'qs-result-foot' });
    for (const g of r.rewards) {
      const rw = getReward(g.reward.id) ?? g.reward;
      const sw = h('span', { class: 'qs-swatch' });
      if (rw.color !== undefined && /^#[0-9a-f]{3,6}$/i.test(rw.color)) sw.style.background = rw.color;
      rewards.append(h('div', { class: 'qs-reward' }, sw,
        h('span', { style: 'min-width:0;flex:1' }, h('span', { class: 'qs-reward-name', style: 'display:block', text: rw.name }), h('span', { class: 'qs-reward-how', style: 'display:block', text: `${SLOT_LABEL[rw.slot]} · ${rw.description}` })),
        g.fresh ? h('span', { class: 'qs-new', text: 'NEW' }) : h('span', { class: 'qs-owned' }, icon('check', 16))));
      if (g.fresh && rw.slot !== 'stamp-page' && s.equipped[rw.slot] !== rw.id && foot.childElementCount < 2) {
        foot.append(h('button', { class: 'qs-btn qs-small', type: 'button', text: `Wear ${rw.name}`, onclick: () => { this.manager.equip(rw.id); } }));
      }
    }
    if (r.rewards.length > 0) card.append(rewards);
    if (def.masteryHint !== undefined && !r.mastery && r.slot === 'solo') card.append(h('div', { class: 'qs-track-detail', style: 'margin-top:8px', text: `Bonus cosmetic next time: ${def.masteryHint}` }));
    if (r.slot === 'solo') foot.append(h('button', { class: 'qs-btn qs-small', type: 'button', text: 'Play again', onclick: () => { const st = this.manager.start(r.questId); if (st.ok && r.questId === 'photo-hunt') this.open('photo'); } }));
    foot.append(h('button', { class: 'qs-btn qs-small qs-primary', type: 'button', text: 'Back to free roam', onclick: () => { this.manager.dismissResult(); } }));
    card.append(foot);
    card.addEventListener('keydown', (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); this.manager.dismissResult(); } });
    this.resultEl.replaceChildren(card);
    if (fresh) setText(this.live, `${def.title} complete. ${r.rewards.filter((x) => x.fresh).map((x) => `New cosmetic: ${x.reward.name}.`).join(' ')}`);
  }
}
