// Directory: searchable list of ALL buildings and ALL classrooms of the campus
// (data/campus.ts Campus.directory()). Picking an entry sets a waypoint via the
// onPick callback. The panel is mounted into the full map's side column, where it
// replaces the map's built-in "named buildings" list (hidden with CSS — see
// mountIntoMap), but it is a plain element and can live anywhere.

import { searchDirectory, type DirectoryEntry } from '../data/campus.ts';
import { h } from './dom.ts';
import { MagnifyingGlass, icon } from './kit.ts';

export type DirectoryFilter = 'all' | 'building' | 'classroom' | 'place';
/** Rows rendered at once; the list says so and asks to refine the search. */
const DIRECTORY_PAGE = 120;

export interface DirectoryCounts { buildings: number; namedBuildings: number; classrooms: number; places: number; }

export function directoryCounts(entries: readonly DirectoryEntry[]): DirectoryCounts {
  let buildings = 0, named = 0, classrooms = 0, places = 0;
  for (const e of entries) {
    if (e.kind === 'place') places++;
    else if (e.kind === 'classroom') classrooms++;
    else { buildings++; if (!/#\d+$/.test(e.title)) named++; }
  }
  return { buildings, namedBuildings: named, classrooms, places };
}

export class DirectoryPanel {
  readonly el: HTMLElement;
  readonly search = h('input', { type: 'text', id: 'dir-search', placeholder: 'Search', 'aria-label': 'Search buildings, classrooms and places', autocomplete: 'off', spellcheck: 'false' });
  private list = h('div', { class: 'gp-dir-list', id: 'dir-list' });
  private count = h('div', { class: 'gp-dir-count', id: 'dir-count' });
  private tabs = new Map<DirectoryFilter, HTMLElement>();
  private tabCounts = new Map<DirectoryFilter, HTMLElement>();
  private seg: HTMLElement & { value?: string | null };
  /** Category chips of the Places tab (dining, libraries, sports, gardens & plazas, landmarks ...); '' = every place. */
  private chipRow = h('div', { class: 'gp-dir-chips', id: 'dir-chips' });
  private category = '';
  private filter: DirectoryFilter = 'all';
  private results: DirectoryEntry[] = [];
  private limit = DIRECTORY_PAGE;
  private selected: string | null = null;
  private counts: DirectoryCounts;
  private sortedFrom: DirectoryEntry[] | null = null;
  private sorted: DirectoryEntry[] = [];

  constructor(private entries: () => DirectoryEntry[], private onPick: (e: DirectoryEntry) => void, private onEscape: () => void = () => {}) {
    this.counts = directoryCounts(entries());
    // the filter is a ui-sdk segmented control: one tab stop, arrow keys, an indicator that slides to the choice
    this.seg = h('ui-segmented-control', { class: 'gp-dir-tabs kit-seg', 'default-value': 'all', 'aria-label': 'Filter' }, h('ui-segmented-control-indicator', {}));
    const labels: Array<[DirectoryFilter, string]> = [['all', 'All'], ['building', 'Buildings'], ['classroom', 'Rooms'], ['place', 'Places']];
    for (const [f, label] of labels) {
      const n = h('small', {});
      const b = h('ui-segmented-control-item', { class: 'gp-dir-tab', value: f, 'data-filter': f }, label, n);
      this.tabs.set(f, b); this.tabCounts.set(f, n); this.seg.append(b);
    }
    this.seg.addEventListener('valuechange', (e) => { const v = (e as CustomEvent<{ value: string | null }>).detail.value; if (v) this.setFilter(v as DirectoryFilter); });
    this.setCounts();
    this.el = h('div', { class: 'gp-dir', id: 'directory' }, h('label', { class: 'kit-search' }, icon(MagnifyingGlass, 15), this.search), this.seg, this.chipRow, this.list, this.count);
    this.chipRow.addEventListener('click', (e) => {
      const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-category]');
      if (chip) this.setCategory(chip.dataset.category ?? '');
    });
    this.search.addEventListener('input', () => { this.limit = DIRECTORY_PAGE; this.render(); });
    this.search.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { if (this.search.value) { this.search.value = ''; this.render(); } else this.onEscape(); }
      else if (e.key === 'Enter' && this.results[0]) this.pick(this.results[0]);
    });
    this.list.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('[data-id]');
      if (row?.dataset.more) { this.limit += DIRECTORY_PAGE * 2; this.render(); return; }
      const entry = row ? this.results.find((r) => r.id === row.dataset.id && r.kind === row.dataset.kind) : undefined;
      if (entry) this.pick(entry);
    });
    this.setFilter('all');
  }

  setFilter(f: DirectoryFilter): void {
    this.filter = f; this.limit = DIRECTORY_PAGE;
    for (const [k, b] of this.tabs) b.classList.toggle('sel', k === f);
    if (this.seg.value !== f) this.seg.value = f;
    this.renderChips();
    this.render();
  }

  /** Places tab: show one category only ('' = all places). */
  setCategory(category: string): void {
    this.category = category; this.limit = DIRECTORY_PAGE;
    this.renderChips();
    this.render();
  }

  private renderChips(): void {
    const tab = this.tabs.get('place');
    if (tab) tab.style.display = this.counts.places ? '' : 'none'; // no dead tab before a feature adds places
    if (this.filter !== 'place') { this.chipRow.replaceChildren(); this.chipRow.style.display = 'none'; return; }
    const n = new Map<string, number>();
    for (const e of this.entries()) if (e.kind === 'place' && e.category) n.set(e.category, (n.get(e.category) ?? 0) + 1);
    if (this.category && !n.has(this.category)) this.category = '';
    const chip = (c: string, label: string): HTMLElement => h('button', { type: 'button', class: `gp-dir-chip${c === this.category ? ' sel' : ''}`, 'data-category': c }, label);
    this.chipRow.replaceChildren(chip('', 'All'), ...[...n].map(([c, k]) => chip(c, `${c} ${k}`)));
    this.chipRow.style.display = '';
  }

  /** Entries were added to the directory after construction (feature modules): recount and redraw. */
  refresh(): void {
    this.counts = directoryCounts(this.entries());
    this.setCounts();
    this.renderChips();
    this.render();
  }

  private setCounts(): void {
    this.tabCounts.get('building')!.textContent = String(this.counts.buildings);
    this.tabCounts.get('classroom')!.textContent = String(this.counts.classrooms);
    this.tabCounts.get('place')!.textContent = String(this.counts.places);
  }

  /** Programmatic search (tests, "find" shortcuts). */
  query(text: string, filter: DirectoryFilter = this.filter): DirectoryEntry[] {
    this.search.value = text;
    this.setFilter(filter);
    return this.results;
  }

  pick(e: DirectoryEntry): void {
    this.selected = `${e.kind}:${e.id}`;
    for (const row of this.list.querySelectorAll<HTMLElement>('.gp-dir-item')) row.classList.toggle('sel', `${row.dataset.kind}:${row.dataset.id}` === this.selected);
    this.onPick(e);
  }

  render(): void {
    this.results = searchDirectory(this.sortedEntries(), this.search.value, this.filter);
    if (this.filter === 'place' && this.category) this.results = this.results.filter((e) => e.category === this.category);
    const shown = this.results.slice(0, this.limit);
    const rows: HTMLElement[] = shown.map((e) => h('button', {
      type: 'button', class: `gp-dir-item ${e.kind}${`${e.kind}:${e.id}` === this.selected ? ' sel' : ''}`, 'data-id': e.id, 'data-kind': e.kind,
    }, h('span', { class: 'gp-dir-badge' }, e.badge ?? (e.kind === 'classroom' ? 'Room' : e.kind === 'place' ? 'Place' : 'Bldg')), h('span', { class: 'gp-dir-title' }, e.title), e.sub ? h('small', {}, e.sub) : null));
    if (this.results.length > shown.length) {
      rows.push(h('button', { type: 'button', class: 'gp-dir-more', 'data-id': 'more', 'data-more': '1' }, `+${this.results.length - shown.length}`));
    }
    if (!rows.length) rows.push(h('div', { class: 'gp-dir-empty' }, 'No matches'));
    this.list.replaceChildren(...rows);
    this.list.scrollTop = 0;
    this.count.textContent = `${this.results.length} result${this.results.length === 1 ? '' : 's'}`;
  }

  /**
   * The directory in display order. searchDirectory() filters and then sorts; fed an already ordered list its
   * (stable) sort has nothing left to do, so the 2,500-entry locale sort runs once per directory, not per keystroke.
   */
  private sortedEntries(): DirectoryEntry[] {
    const src = this.entries();
    if (src !== this.sortedFrom || src.length !== this.sorted.length) { this.sortedFrom = src; this.sorted = searchDirectory(src, ''); }
    return this.sorted;
  }

  /**
   * Put the panel into the full map's side column (ui/fullmap.ts) in place of its own search list.
   * Done from outside so that fullmap.ts needs no change: the built-in search / list / count are hidden by
   * the `has-directory` class (gameplay.css) and this panel is inserted after the heading.
   */
  mountIntoMap(mapEl: HTMLElement): boolean {
    const side = mapEl.querySelector<HTMLElement>('.fullmap-side');
    if (!side) return false;
    side.classList.add('has-directory');
    const heading = side.querySelector('h2');
    if (heading) heading.after(this.el); else side.prepend(this.el);
    return true;
  }
}
