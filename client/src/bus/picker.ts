// Bus destination picker: opened with E at a bus stop. Lists every other stop of the zone grouped by
// route line (bus/network.ts), the other zones, and — with an active waypoint — the stop closest to it,
// pinned on top. Keyboard (type to search, ↑/↓, Enter, Esc), mouse and touch friendly. It releases the
// pointer lock and blocks gameplay input while open; it never keeps the mouse captured.

import type { BusStop, Zone, ZoneId } from '../../../shared/types.ts';
import type { Waypoint } from '../core/events.ts';
import { formatDistance, groupStops, nearestStopTo, reachableStops, routeOperator, stopDistance, zoneDestinations, type ZoneDestination } from './network.ts';

/** A stop (of the current zone, or of `zone` when listed under another zone) or a whole zone. */
export type PickerChoice = { kind: 'stop'; stop: BusStop; zone: ZoneId } | { kind: 'zone'; zone: ZoneId };

export interface PickerContext {
  zone: Zone;
  origin: BusStop;
  waypoint: Waypoint | null;
  /** Zones this build has (ZoneDestination filter). */
  zones: readonly ZoneId[];
  /** Another zone whose stops are listed too (riding back to campus from the Rose Bowl: choose the UCLA stop). */
  remote?: { zone: Zone; label: string } | null;
}

const CSS = `
#bus-picker{position:fixed;inset:0;z-index:45;display:flex;align-items:center;justify-content:center;background:rgba(5,10,18,.45);font:500 14px system-ui,"Segoe UI",sans-serif;color:#eef3f8}
#bus-picker.hidden{display:none}
#bus-picker .bp-card{width:min(560px,calc(100vw - 32px));max-height:min(640px,calc(100vh - 32px));display:flex;flex-direction:column;background:rgba(16,28,44,.97);border-radius:12px;border-top:4px solid #ffd100;box-shadow:0 10px 40px rgba(0,0,0,.45);overflow:hidden}
#bus-picker header{display:flex;align-items:flex-start;gap:8px;padding:12px 14px 6px}
#bus-picker .bp-title{flex:1;font:700 17px system-ui,sans-serif;line-height:1.25}
#bus-picker .bp-title small{display:block;font:500 12px system-ui,sans-serif;color:#a9bed3;margin-top:2px}
#bus-picker .bp-x{background:none;border:0;color:#fff;font-size:24px;line-height:1;min-width:40px;min-height:40px;cursor:pointer;border-radius:8px}
#bus-picker .bp-x:hover,#bus-picker .bp-x:focus-visible{background:rgba(255,255,255,.12)}
#bus-picker input{margin:4px 14px 8px;padding:10px 12px;border-radius:8px;border:1px solid #3c5878;background:#0b1622;color:#fff;font:500 15px system-ui,sans-serif;outline:none}
#bus-picker input:focus{border-color:#ffd100}
#bus-picker .bp-list{flex:1;overflow-y:auto;padding:0 8px 8px;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
#bus-picker h4{margin:10px 6px 4px;font:700 12px system-ui,sans-serif;letter-spacing:.04em;text-transform:uppercase;color:#ffd100;display:flex;gap:8px;align-items:baseline}
#bus-picker h4 span{color:#8fa6bd;font-weight:500;text-transform:none;letter-spacing:0}
#bus-picker .bp-row{display:flex;width:100%;align-items:center;gap:10px;text-align:left;padding:9px 10px;min-height:44px;margin:2px 0;border:0;border-radius:8px;background:rgba(255,255,255,.05);color:inherit;font:inherit;cursor:pointer}
#bus-picker .bp-row:hover{background:rgba(255,255,255,.12)}
#bus-picker .bp-row.active{background:#2774ae;outline:2px solid #ffd100;outline-offset:-2px}
#bus-picker .bp-row.pin{background:rgba(255,209,0,.16)}
#bus-picker .bp-row.pin.active{background:#2774ae}
#bus-picker .bp-name{flex:1;min-width:0}
#bus-picker .bp-name small{display:block;color:#a9bed3;font-size:12px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#bus-picker .bp-row.active .bp-name small{color:#e3eef8}
#bus-picker .bp-dist{font:600 13px system-ui,sans-serif;color:#cfe0ef;white-space:nowrap}
#bus-picker .bp-empty{padding:16px;color:#a9bed3;text-align:center}
#bus-picker footer{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 14px 12px;border-top:1px solid rgba(255,255,255,.08);color:#a9bed3;font-size:12px}
#bus-picker footer .bp-keys{flex:1;min-width:160px}
#bus-picker footer button{background:#24415f;color:#fff;border:0;border-radius:8px;padding:8px 12px;min-height:36px;font:600 13px system-ui,sans-serif;cursor:pointer}
#bus-picker footer button:hover,#bus-picker footer button:focus-visible{background:#2f5b85}
@media (max-width:520px){#bus-picker .bp-card{max-height:calc(100vh - 16px);width:calc(100vw - 16px)}#bus-picker footer .bp-keys{display:none}}
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Short route summary: "U1 · U2 · Big Blue Bus 17 …". */
export function routeSummary(routes: readonly string[], max = 4): string {
  if (!routes.length) return '';
  const short = routes.map((r) => (routeOperator(r) === 'Bruin Bus' ? r.replace(/^Bruin Bus\s+/, '') : r));
  return short.length > max ? `${short.slice(0, max).join(' · ')} +${short.length - max}` : short.join(' · ');
}

export class BusPicker {
  readonly el: HTMLElement;
  private search: HTMLInputElement;
  private list: HTMLElement;
  private title: HTMLElement;
  private rows: { btn: HTMLButtonElement; choice: PickerChoice }[] = [];
  private active = 0;
  private ctx: PickerContext | null = null;
  private isOpen = false;
  /**
   * A pointer went down inside the picker since it opened. Touch: the tap on "Use" that opens the picker is
   * followed by a click hit-tested where the finger was — on whatever row now lies there. Rows / buttons only
   * accept a click that started inside the picker (or a keyboard click, detail 0).
   */
  private armed = false;

  /** onPick: a destination was chosen; onClose: closed without a choice; onMap: "Pick on map"; onIntent: the highlighted row changed (null: nothing listed). */
  constructor(root: HTMLElement, private cb: { onPick(c: PickerChoice): void; onClose(): void; onMap?(): void; onIntent?(c: PickerChoice | null): void }) {
    if (!document.getElementById('bus-picker-style')) { const st = el('style'); st.id = 'bus-picker-style'; st.textContent = CSS; document.head.append(st); }
    this.el = el('div', 'hidden'); this.el.id = 'bus-picker';
    this.el.setAttribute('role', 'dialog'); this.el.setAttribute('aria-label', 'Choose a bus destination');
    const card = el('div', 'bp-card');
    const header = el('header');
    this.title = el('div', 'bp-title');
    const x = el('button', 'bp-x', '×'); x.type = 'button'; x.id = 'bus-picker-close'; x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', (e) => { if (this.accepts(e)) this.close(); });
    header.append(this.title, x);
    this.search = el('input'); this.search.type = 'search'; this.search.id = 'bus-search'; this.search.autocomplete = 'off';
    this.search.placeholder = 'Search stops or lines (U1, Ackerman, Rose Bowl…)';
    this.search.setAttribute('aria-label', 'Search bus stops');
    this.list = el('div', 'bp-list'); this.list.id = 'bus-list'; this.list.setAttribute('role', 'listbox');
    const footer = el('footer');
    footer.append(el('span', 'bp-keys', 'Type to search · ↑↓ choose · Enter ride · Esc close · any key skips the ride'));
    if (cb.onMap) { const m = el('button', '', 'Pick on map'); m.type = 'button'; m.id = 'bus-picker-map'; m.addEventListener('click', (e) => { if (this.accepts(e)) cb.onMap!(); }); footer.append(m); }
    card.append(header, this.search, this.list, footer);
    this.el.append(card);
    root.append(this.el);

    this.search.addEventListener('input', () => { this.active = 0; this.render(); });
    // keys never reach the game while the picker is open (gameplay input is also blocked by the caller)
    this.el.addEventListener('keydown', (e) => this.onKey(e));
    this.el.addEventListener('keyup', (e) => e.stopPropagation());
    // a click on the dim backdrop closes
    this.el.addEventListener('pointerdown', (e) => { this.armed = true; if (e.target === this.el) this.close(); });
    // Esc / M / arrows while focus is outside the picker (e.g. touch, focus lost)
    window.addEventListener('keydown', (e) => { if (this.isOpen && !this.el.contains(e.target as Node)) this.onKey(e); }, true);
  }

  get open(): boolean { return this.isOpen; }

  show(ctx: PickerContext): void {
    this.ctx = ctx;
    this.isOpen = true;
    this.armed = false;
    this.search.value = '';
    this.active = 0;
    this.el.classList.remove('hidden');
    const routes = routeSummary(ctx.origin.routes, 6);
    this.title.replaceChildren(document.createTextNode(`Bus from ${ctx.origin.name}`), el('small', '', routes ? `Lines here: ${routes}` : `${ctx.zone.name} · where to?`));
    this.render();
    // phones: do not pop the on-screen keyboard; desktop: type straight away
    if (!matchMedia('(pointer: coarse)').matches) this.search.focus({ preventScroll: true });
  }

  hide(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.el.classList.add('hidden');
    this.search.blur();
  }

  close(): void { if (!this.isOpen) return; this.hide(); this.cb.onClose(); }

  /** Rows currently listed (tests / __game). */
  choices(): PickerChoice[] { return this.rows.map((r) => r.choice); }

  private onKey(e: KeyboardEvent): void {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); this.close(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!this.rows.length) return;
      this.setActive((this.active + (e.key === 'ArrowDown' ? 1 : -1) + this.rows.length) % this.rows.length);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const r = this.rows[this.active] ?? this.rows[0];
      if (r) this.pick(r.choice);
      return;
    }
    if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); this.setActive(Math.max(0, Math.min(this.rows.length - 1, this.active + (e.key === 'PageDown' ? 8 : -8)))); return; }
    // printable key while focus is elsewhere: type into the search box
    if (document.activeElement !== this.search && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) this.search.focus();
  }

  /** See `armed`. */
  private accepts(e: MouseEvent): boolean { return this.armed || e.detail === 0; }

  private pick(c: PickerChoice): void { this.hide(); this.cb.onPick(c); }

  private setActive(i: number): void {
    this.rows[this.active]?.btn.classList.remove('active');
    this.rows[this.active]?.btn.setAttribute('aria-selected', 'false');
    this.active = i;
    const b = this.rows[i]?.btn;
    if (b) { b.classList.add('active'); b.setAttribute('aria-selected', 'true'); b.scrollIntoView({ block: 'nearest' }); }
    this.cb.onIntent?.(this.rows[i]?.choice ?? null);
  }

  private row(choice: PickerChoice, name: string, sub: string, dist: string, cls = ''): HTMLButtonElement {
    const b = el('button', `bp-row ${cls}`.trim()); b.type = 'button'; b.setAttribute('role', 'option');
    if (choice.kind === 'stop') b.dataset.stop = choice.stop.id; else b.dataset.zone = choice.zone;
    const n = el('span', 'bp-name', name);
    if (sub) n.append(el('small', '', sub));
    b.append(n, el('span', 'bp-dist', dist));
    const index = this.rows.length;
    b.addEventListener('click', (e) => { if (this.accepts(e)) this.pick(choice); });
    b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') this.setActive(index); });
    this.rows.push({ btn: b, choice });
    return b;
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const q = this.search.value;
    this.rows = [];
    const out: HTMLElement[] = [];
    const head = (title: string, note = ''): HTMLElement => { const h = el('h4', '', title); if (note) h.append(el('span', '', note)); return h; };

    // pinned: the stop nearest the active waypoint (same zone), or the waypoint's zone
    const wp = ctx.waypoint;
    if (wp && wp.zone === ctx.zone.id) {
      const best = nearestStopTo(reachableStops(ctx.zone), [wp.x, wp.z]);
      if (best && best.stop.id !== ctx.origin.id && (!q || `${best.stop.name} waypoint ${wp.label}`.toLowerCase().includes(q.toLowerCase().trim()))) {
        out.push(head('Closest to your waypoint', wp.label));
        out.push(this.row({ kind: 'stop', stop: best.stop, zone: ctx.zone.id }, best.stop.name, `${formatDistance(best.dist)} from “${wp.label}” · ${routeSummary(best.stop.routes) || 'stop'}`, formatDistance(stopDistance(ctx.origin.pos, best.stop.pos)), 'pin'));
      } else if (best && best.stop.id === ctx.origin.id && !q) {
        out.push(head('Closest to your waypoint', wp.label), el('div', 'bp-empty', 'You are already at the stop closest to your waypoint — walk from here.'));
      }
    }
    const zones: ZoneDestination[] = zoneDestinations(ctx.zone.id, ctx.zones, q);
    if (wp && wp.zone !== ctx.zone.id) zones.sort((a, b) => (a.zone === wp.zone ? -1 : b.zone === wp.zone ? 1 : 0));
    if (zones.length) {
      out.push(head('Other destinations'));
      for (const z of zones) out.push(this.row({ kind: 'zone', zone: z.zone }, z.label, wp && wp.zone === z.zone ? `${z.note} · your waypoint is here` : z.note, 'Ride', wp && wp.zone === z.zone ? 'pin' : ''));
    }
    const listGroups = (zone: Zone, origin: BusStop | null, prefix: string): void => {
      for (const g of groupStops(reachableStops(zone), origin, q)) {
        out.push(head(prefix + g.title, `${g.entries.length} stop${g.entries.length === 1 ? '' : 's'}`));
        for (const e of g.entries) {
          const others = e.stop.routes.filter((r) => r !== g.id);
          out.push(this.row({ kind: 'stop', stop: e.stop, zone: zone.id }, e.stop.name, others.length ? `also ${routeSummary(others, 3)}` : '', origin ? formatDistance(e.dist) : 'Ride'));
        }
      }
    };
    listGroups(ctx.zone, ctx.origin, '');
    if (ctx.remote) listGroups(ctx.remote.zone, null, `${ctx.remote.label} · `);
    if (!this.rows.length) out.push(el('div', 'bp-empty', q ? `No stop or line matches “${q}”.` : 'No other stops here.'));
    this.list.replaceChildren(...out);
    this.list.scrollTop = 0;
    this.setActive(Math.min(this.active, Math.max(0, this.rows.length - 1)));
  }
}
