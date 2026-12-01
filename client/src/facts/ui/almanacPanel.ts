// The Bruin Almanac panel (DOM). Tabs: Facts / Stamps / Landmarks, search, overall completion, credits,
// backup (export / import). Renders the pure view-models of almanacView.ts; re-renders only while open.

import type { Almanac } from '../almanac.ts';
import {
  buildFactsView, buildLandmarkView, buildStampPage, tileLabel,
  type FactGrouping, type FactRow, type LandmarkRow, type StampTile,
} from '../almanacView.ts';
import type { StampCatalog } from '../catalog.ts';
import type { FactIndex } from '../factIndex.ts';
import { paintStamp, stampArt } from '../stampArt.ts';
import { FACT_CATEGORY_COLOR, stampKey, type LandmarkDef, type StampCategory } from '../types.ts';
import { button, el, progressBar, sourceLink } from './dom.ts';
import { injectFactsStyles } from './styles.ts';

export const CREDITS_LINE = 'Facts independently verified against their sources; campus legends are labelled as legends';

export type AlmanacTab = 'facts' | 'stamps' | 'landmarks';

export interface AlmanacPanelOptions {
  almanac: Almanac;
  index: FactIndex;
  catalog: StampCatalog;
  landmarks: readonly LandmarkDef[];
  /** Called when the panel opens / closes — wire to game.blockInput('almanac', open). */
  onOpenChange?: (open: boolean) => void;
  /** Stamp tiles per page (default 48; the classroom category has over a thousand entries). */
  pageSize?: number;
}

const PAGE = 48;

export class AlmanacPanel {
  readonly root: HTMLDivElement;
  private o: AlmanacPanelOptions;
  private tab: AlmanacTab = 'facts';
  private grouping: FactGrouping = 'place';
  private category: StampCategory = 'fact';
  private limit: number;
  private query = '';
  private open = false;
  private dirty = false;
  private raf = 0;
  private readonly body: HTMLDivElement;
  private readonly tabsEl: HTMLDivElement;
  private readonly tools: HTMLDivElement;
  private readonly search: HTMLInputElement;
  private readonly seg: HTMLDivElement;
  private readonly pctEl: HTMLDivElement;
  private readonly overallTxt: HTMLDivElement;
  private readonly overallBar: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly hudButtons = new Set<HTMLButtonElement>();
  private readonly stampCache = new Map<string, HTMLCanvasElement>();
  private unsub: () => void;
  private keyTarget: { removeEventListener: Window['removeEventListener'] } | null = null;
  private readonly onKey = (e: KeyboardEvent): void => this.handleKey(e);

  /** @param parent overlay container (game.ui.root). */
  constructor(parent: HTMLElement, opts: AlmanacPanelOptions) {
    injectFactsStyles(parent.ownerDocument);
    this.o = opts;
    this.limit = opts.pageSize ?? PAGE;

    this.root = el('div', 'fx-root fx-alm fx-hidden');
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Bruin Almanac');
    this.root.addEventListener('pointerdown', (e) => { if (e.target === this.root) this.setOpen(false); });

    const title = el('div', '', el('h2', 'fx-alm-title', 'Bruin ', el('span', '', 'Almanac')), el('div', 'fx-alm-sub', 'Fun facts & the Campus Explorer stamp book'));
    this.pctEl = el('div', 'fx-alm-pct');
    this.overallTxt = el('div', 'fx-alm-overall-txt');
    this.overallBar = el('div', 'fx-alm-overall-bar');
    const overall = el('div', 'fx-alm-overall', el('div', '', this.overallTxt, this.overallBar), this.pctEl);
    const close = button('fx-alm-close', '×', () => this.setOpen(false));
    close.setAttribute('aria-label', 'Close the Almanac');
    const head = el('div', 'fx-alm-head', title, overall, close);

    this.tabsEl = el('div', 'fx-tabs');
    this.tabsEl.setAttribute('role', 'tablist');

    this.search = el('input', 'fx-search');
    this.search.type = 'search';
    this.search.placeholder = 'Search';
    this.search.setAttribute('aria-label', 'Search the Almanac');
    this.search.autocomplete = 'off';
    this.search.addEventListener('input', () => { this.query = this.search.value; this.limit = this.o.pageSize ?? PAGE; this.renderBody(); });
    this.seg = el('div', 'fx-seg');
    this.tools = el('div', 'fx-tools', this.search, this.seg);

    this.body = el('div', 'fx-body');
    const foot = el('div', 'fx-foot', el('div', 'fx-credits', `${CREDITS_LINE}.`),
      button('', 'Export', () => this.showBackup('export')), button('', 'Import', () => this.showBackup('import')));

    this.card = el('div', 'fx-alm-card', head, this.tabsEl, this.tools, this.body, foot);
    this.card.style.position = 'relative';
    this.root.append(this.card);
    parent.append(this.root);

    this.unsub = opts.almanac.onChange(() => this.invalidate());
  }

  /** Swap data after (re)loading files, e.g. when facts.json arrives later than the rest. */
  setData(data: Partial<Pick<AlmanacPanelOptions, 'index' | 'catalog' | 'landmarks'>>): void {
    this.o = { ...this.o, ...data };
    this.invalidate();
  }

  get isOpen(): boolean { return this.open; }

  setOpen(open: boolean, tab?: AlmanacTab): void {
    if (tab) this.tab = tab;
    if (open === this.open) { if (open && tab) this.render(); return; }
    this.open = open;
    this.root.classList.toggle('fx-hidden', !open);
    if (open) this.render();
    else { this.body.replaceChildren(); this.root.querySelector('.fx-backup')?.remove(); this.query = ''; this.search.value = ''; }
    this.o.onOpenChange?.(open);
  }
  toggle(): void { this.setOpen(!this.open); }

  /**
   * Keyboard shortcuts: B toggles, Escape closes. Ignored while typing in a text field (other than closing
   * with Escape) and with Ctrl / Meta / Alt held. Call once; dispose() unbinds.
   */
  bindKeys(target: Window = window): void {
    if (this.keyTarget) return;
    target.addEventListener('keydown', this.onKey);
    this.keyTarget = target;
  }

  private handleKey(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Escape') { if (this.open) { e.preventDefault(); this.setOpen(false); } return; }
    if (e.code !== 'KeyB' || e.repeat) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    e.preventDefault();
    this.toggle();
  }

  /** A button for the HUD row (".hud-buttons"): "Almanac 12%". Kept up to date automatically. */
  createHudButton(): HTMLButtonElement {
    injectFactsStyles();
    const b = button('fx-hud-btn', 'Almanac (B)', () => this.toggle());
    b.title = 'Bruin Almanac (B)';
    b.append(el('b'));
    this.hudButtons.add(b);
    this.updateHud();
    return b;
  }

  private updateHud(): void {
    if (!this.hudButtons.size) return;
    // facts found out of the facts there are: a number that moves (the stamp-book percent sat at 0% for hours)
    const pct = `${this.o.index.facts.reduce((n, f) => n + (this.o.almanac.hasFact(f.id) ? 1 : 0), 0)}/${this.o.index.facts.length}`;
    for (const b of this.hudButtons) { const n = b.querySelector('b'); if (n && n.textContent !== pct) n.textContent = pct; }
  }

  private invalidate(): void {
    if (this.dirty) return;
    this.dirty = true;
    const run = (): void => {
      this.raf = 0;
      this.dirty = false;
      this.updateHud();
      if (this.open) this.render(true);
    };
    if (typeof requestAnimationFrame === 'function') this.raf = requestAnimationFrame(run); else run();
  }

  // ---------- rendering ----------

  private render(keepScroll = false): void {
    const { almanac, catalog, index, landmarks } = this.o;
    const prog = almanac.progress(catalog);
    const lmHave = landmarks.reduce((n, l) => n + (almanac.hasStamp('landmark', l.id) ? 1 : 0), 0);
    const factsHave = index.facts.reduce((n, f) => n + (almanac.hasFact(f.id) ? 1 : 0), 0);
    // Headline: the two collections a player can make visible progress in. The stamp book (every building and
    // classroom of the campus) keeps its count on its own tab instead of leading with "6 of 1,766 · 0%".
    this.pctEl.replaceChildren(String(factsHave), el('small', '', ` fact${factsHave === 1 ? '' : 's'}`));
    this.overallTxt.textContent = `Facts ${factsHave}/${index.facts.length} · Landmarks ${lmHave}/${landmarks.length}`;
    this.overallBar.replaceChildren(progressBar(index.facts.length ? factsHave / index.facts.length : 0));

    const tabs: Array<[AlmanacTab, string, string]> = [
      ['facts', 'Facts', `${factsHave}/${index.facts.length}`],
      ['stamps', 'Stamps', `${prog.have}/${prog.total}`],
      ['landmarks', 'Landmarks', `${lmHave}/${landmarks.length}`],
    ];
    this.tabsEl.replaceChildren(...tabs.map(([id, label, count]) => {
      const b = button(`fx-tab${this.tab === id ? ' fx-sel' : ''}`, label, () => {
        if (this.tab === id) return;
        this.tab = id; this.limit = this.o.pageSize ?? PAGE; this.render();
      });
      b.append(el('small', '', count));
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(this.tab === id));
      b.dataset.tab = id;
      return b;
    }));

    this.search.placeholder = this.tab === 'facts' ? 'Search facts and places' : this.tab === 'stamps' ? 'Search stamps' : 'Search landmarks';
    if (this.tab === 'facts') {
      this.seg.classList.remove('fx-hidden');
      this.seg.replaceChildren(...(['place', 'category'] as const).map((g) =>
        button(this.grouping === g ? 'fx-sel' : '', g === 'place' ? 'By place' : 'By category', () => { this.grouping = g; this.render(); })));
    } else this.seg.classList.add('fx-hidden');
    this.renderBody(keepScroll);
  }

  private renderBody(keepScroll = false): void {
    const top = keepScroll ? this.body.scrollTop : 0;
    if (this.tab === 'facts') this.renderFacts();
    else if (this.tab === 'stamps') this.renderStamps();
    else this.renderLandmarks();
    this.body.scrollTop = top;
  }

  private renderFacts(): void {
    const groups = buildFactsView(this.o.index, this.o.almanac, { groupBy: this.grouping, query: this.query });
    if (!groups.length) {
      this.body.replaceChildren(el('div', 'fx-empty', this.o.index.facts.length ? 'Nothing matches that search.' : 'No facts are loaded yet.'));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const g of groups) {
      const count = el('span', `fx-group-count${g.have === g.total ? ' fx-done' : ''}`, `${g.have}/${g.total}`);
      const sec = el('section', 'fx-group', el('div', 'fx-group-head', el('span', 'fx-group-title', g.title), el('span', 'fx-group-sub', g.subtitle), count));
      for (const r of g.rows) sec.append(this.factRow(r, this.grouping === 'category'));
      frag.append(sec);
    }
    this.body.replaceChildren(frag);
  }

  private factRow(r: FactRow, showPlace: boolean): HTMLElement {
    if (!r.known) {
      const teaser = showPlace && r.placeName ? `${r.teaser} · ${r.placeName}` : r.teaser;
      return el('div', 'fx-fact fx-unknown', el('span', 'fx-q', '???'), el('span', 'fx-teaser', teaser));
    }
    const top = el('div', 'fx-fact-top', el('h4', 'fx-fact-title', r.title));
    if (r.category && !(r.legend && r.category === 'legend')) {
      const chip = el('span', 'fx-chip', r.categoryLabel);
      const c = FACT_CATEGORY_COLOR[r.category];
      chip.style.background = c[0]; chip.style.color = c[1];
      top.append(chip);
    }
    if (r.legend) top.append(el('span', 'fx-legend', 'Campus legend'));
    const meta = el('div', 'fx-fact-meta');
    if (showPlace && r.placeName) meta.append(el('span', '', r.placeName));
    if (r.link) meta.append(sourceLink(r.link));
    return el('article', 'fx-fact', top, el('p', 'fx-fact-text', r.text), meta);
  }

  private stampCanvas(key: string, category: StampCategory, name: string, px: number): HTMLCanvasElement {
    const id = `${key}@${px}`;
    let c = this.stampCache.get(id);
    if (!c) {
      c = document.createElement('canvas');
      c.width = px; c.height = px;
      const ctx = c.getContext('2d');
      if (ctx) paintStamp(ctx, stampArt({ key, category, name }), px);
      if (this.stampCache.size > 400) this.stampCache.clear();
      this.stampCache.set(id, c);
    }
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', `Stamp: ${name}`);
    return c;
  }

  private tile(t: StampTile): HTMLElement {
    const name = tileLabel(t);
    const art = t.have ? this.stampCanvas(t.def.key, t.def.category, t.def.name, 152) : el('div', 'fx-lock', '?');
    const tile = el('div', `fx-tile${t.have ? '' : ' fx-locked'}`, art, el('div', 'fx-tile-name', name));
    tile.title = t.have && t.at ? `${name} — collected ${new Date(t.at).toLocaleDateString()}` : name;
    return tile;
  }

  private renderStamps(): void {
    const { almanac, catalog } = this.o;
    const prog = almanac.progress(catalog);
    if (!prog.categories.length) { this.body.replaceChildren(el('div', 'fx-empty', 'No stamp data is loaded yet.')); return; }
    if (!prog.categories.some((c) => c.category === this.category)) this.category = prog.categories[0].category;
    const cats = el('div', 'fx-cats');
    for (const c of prog.categories) {
      const b = button(`fx-cat${c.category === this.category ? ' fx-sel' : ''}`, '', () => {
        this.category = c.category; this.limit = this.o.pageSize ?? PAGE; this.renderBody();
      });
      b.dataset.category = c.category;
      b.append(el('div', 'fx-cat-row', el('span', '', c.label), el('span', '', `${c.have}/${c.total}`)), progressBar(c.ratio));
      cats.append(b);
    }
    const page = buildStampPage(catalog, almanac, this.category, { query: this.query, limit: this.limit });
    const grid = el('div', 'fx-grid');
    if (!page.tiles.length) grid.append(el('div', 'fx-grid-head', 'Nothing matches that search.'));
    for (const t of page.tiles) grid.append(this.tile(t));
    if (page.matched > page.tiles.length) {
      grid.append(button('fx-more', `Show more (${(page.matched - page.tiles.length).toLocaleString('en-US')} left)`, () => {
        this.limit += (this.o.pageSize ?? PAGE) * 2;
        const top = this.body.scrollTop;
        this.renderStamps();
        this.body.scrollTop = top;
      }));
    }
    this.body.replaceChildren(el('div', 'fx-stamps', cats, grid));
    cats.querySelector('.fx-sel')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  private landmark(r: LandmarkRow): HTMLElement {
    const art = r.visited
      ? this.stampCanvas(stampKey('landmark', r.def.id), 'landmark', r.def.name, 124)
      : el('div', 'fx-lock', '?');
    const meta = el('div', 'fx-lm-meta', el('span', r.visited ? 'fx-yes' : 'fx-no', r.visited ? '✓ Visited' : 'Not visited yet'));
    if (r.factsTotal) meta.append(el('span', r.factsHave === r.factsTotal ? 'fx-yes' : '', `Facts ${r.factsHave}/${r.factsTotal}`));
    const txt = el('div', 'fx-lm-txt', el('div', 'fx-lm-name', r.def.name), el('div', 'fx-lm-blurb', r.line), meta);
    return el('div', 'fx-lm', art, txt);
  }

  private renderLandmarks(): void {
    const rows = buildLandmarkView(this.o.landmarks, this.o.almanac, this.o.index, this.query);
    if (!rows.length) {
      this.body.replaceChildren(el('div', 'fx-empty', this.o.landmarks.length ? 'Nothing matches that search.' : 'No landmarks are listed yet.'));
      return;
    }
    const list = el('div', 'fx-lms');
    for (const r of rows) list.append(this.landmark(r));
    this.body.replaceChildren(list);
  }

  // ---------- backup ----------

  private showBackup(mode: 'export' | 'import'): void {
    this.card.querySelector('.fx-backup')?.remove();
    const area = el('textarea');
    area.spellcheck = false;
    const status = el('span');
    const closeBox = (): void => { box.remove(); };
    const row = el('div', 'fx-backup-row', status);
    let intro: string;
    if (mode === 'export') {
      intro = 'Copy this text somewhere safe. Importing it on another device merges it with whatever is collected there.';
      area.value = this.o.almanac.exportJSON();
      area.readOnly = true;
      row.append(button('fx-primary', 'Copy', () => {
        area.select();
        const done = (): void => { status.textContent = 'Copied.'; };
        if (navigator.clipboard?.writeText) navigator.clipboard.writeText(area.value).then(done, () => { status.textContent = 'Select the text and copy it manually.'; });
        else status.textContent = 'Select the text and copy it manually.';
      }));
    } else {
      intro = 'Paste an exported Almanac here. It is merged with your collection — nothing you have is removed.';
      area.placeholder = '{"v":2,"facts":{…},"stamps":{…}}';
      row.append(button('fx-primary', 'Merge', () => {
        const n = this.o.almanac.importJSON(area.value.trim(), 'merge');
        status.textContent = n < 0 ? 'That is not a valid Almanac export.' : n === 0 ? 'Nothing new in there.' : `Added ${n} entr${n === 1 ? 'y' : 'ies'}.`;
      }));
    }
    row.append(button('', 'Close', closeBox));
    const box = el('div', 'fx-backup', el('div', 'fx-backup-card', el('h3', '', mode === 'export' ? 'Export your Almanac' : 'Import an Almanac'), el('p', '', intro), area, row));
    box.addEventListener('pointerdown', (e) => { if (e.target === box) closeBox(); });
    this.card.append(box);
    if (mode === 'export') area.select();
  }

  dispose(): void {
    this.unsub();
    if (this.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.raf);
    this.keyTarget?.removeEventListener('keydown', this.onKey as EventListener);
    this.keyTarget = null;
    for (const b of this.hudButtons) b.remove();
    this.hudButtons.clear();
    this.stampCache.clear();
    this.root.remove();
  }
}
