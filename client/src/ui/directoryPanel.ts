// Directory: searchable list of ALL buildings and ALL classrooms of the campus
// (data/campus.ts Campus.directory()). Picking an entry sets a waypoint via the
// onPick callback. The panel is mounted into the full map's side column, where it
// replaces the map's built-in "named buildings" list (hidden with CSS — see
// mountIntoMap), but it is a plain element and can live anywhere.

import { searchDirectory, type DirectoryEntry } from '../data/campus.ts';
import { h } from './dom.ts';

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
  readonly search = h('input', { type: 'text', id: 'dir-search', placeholder: 'Search buildings & classrooms…', autocomplete: 'off', spellcheck: 'false' });
  private list = h('div', { class: 'gp-dir-list', id: 'dir-list' });
  private count = h('div', { class: 'gp-dir-count', id: 'dir-count' });
  private tabs = new Map<DirectoryFilter, HTMLButtonElement>();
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
    const tabRow = h('div', { class: 'gp-dir-tabs' });
    const labels: Array<[DirectoryFilter, string]> = [['all', 'All'], ['building', `Buildings ${this.counts.buildings}`], ['classroom', `Classrooms ${this.counts.classrooms}`], ['place', `Places ${this.counts.places}`]];
    for (const [f, label] of labels) {
      const b = h('button', { type: 'button', class: 'gp-dir-tab', 'data-filter': f, onclick: () => this.setFilter(f) }, label);
      this.tabs.set(f, b); tabRow.append(b);
    }
    this.el = h('div', { class: 'gp-dir', id: 'directory' }, this.search, tabRow, this.chipRow, this.list, this.count);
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
    this.tabs.get('building')!.textContent = `Buildings ${this.counts.buildings}`;
    this.tabs.get('classroom')!.textContent = `Classrooms ${this.counts.classrooms}`;
    this.tabs.get('place')!.textContent = `Places ${this.counts.places}`;
    this.renderChips();
    this.render();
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
      rows.push(h('button', { type: 'button', class: 'gp-dir-more', 'data-id': 'more', 'data-more': '1' }, `Show more (${this.results.length - shown.length} hidden). Or type to narrow the list.`));
    }
    if (!rows.length) rows.push(h('div', { class: 'gp-dir-empty' }, 'Nothing matches. Try a building name, a registrar code (e.g. BOELTER) or a room number.'));
    this.list.replaceChildren(...rows);
    this.list.scrollTop = 0;
    const c = this.counts;
    this.count.textContent = `${this.results.length} match${this.results.length === 1 ? '' : 'es'} · ${c.buildings} buildings (${c.namedBuildings} named)${c.places ? `, ${c.classrooms} classrooms and ${c.places} places` : ` and ${c.classrooms} classrooms`} in the directory`;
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
