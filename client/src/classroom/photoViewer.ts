// Full-screen photo & room-info viewer (DOM overlay). Opened with P, by using a
// photo panel (E) or by clicking the room chip; closed with Esc / P / the button.

import { keyHint } from '../ui/touchControls.ts';
import type { RoomInfo } from './roomScene.ts';
import type { RoomLayout } from './layout.ts';

type Child = Node | string | null | false;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const c of children) if (c) e.append(c);
  return e;
}

export class PhotoViewer {
  readonly el: HTMLElement;
  open = false;
  index = 0;
  private info: RoomInfo | null = null;
  private img: HTMLImageElement | null = null;
  private counter: HTMLElement | null = null;

  constructor(parent: HTMLElement, private onToggle: (open: boolean) => void) {
    this.el = el('div', 'int-modal hidden');
    this.el.dataset.testid = 'photo-viewer';
    this.el.addEventListener('click', (e) => { if (e.target === this.el) this.close(); });
    parent.append(this.el);
  }

  show(info: RoomInfo, layout: RoomLayout, index = 0): void {
    this.info = info; this.index = Math.max(0, Math.min(index, info.photos.length - 1));
    const c = info.classroom;
    const close = el('button', 'int-close', keyHint('Close', 'Esc'));
    close.addEventListener('click', () => this.close());
    const stage = el('div', 'int-photo-stage');
    if (info.photos.length) {
      this.img = el('img');
      this.img.alt = `Photo of ${info.title}`;
      stage.append(this.img);
      this.counter = el('span');
      if (info.photos.length > 1) {
        const prev = el('button', '', '‹ Prev'), next = el('button', '', 'Next ›');
        prev.addEventListener('click', () => this.step(-1)); next.addEventListener('click', () => this.step(1));
        stage.append(el('div', 'int-photo-nav', prev, this.counter, next));
      } else stage.append(el('div', 'int-photo-nav', this.counter));
      this.setImage();
    } else {
      this.img = null; this.counter = null;
      stage.append(el('div', 'int-photo-none', c
        ? 'No photo published for this room. UCLA publishes photos only for general assignment classrooms.'
        // generic door keys contain '#'; any other key without a Classroom is a dedicated room (e.g. Boelter 3420)
        : info.key.includes('#') ? 'Generic room. The building has no published classroom data for it.' : 'A room built for this game, so there is no photo.'));
    }
    const side = el('div', 'int-photo-info');
    if (c) {
      side.append(el('div', '', layout.capacityKnown ? `Capacity: ${c.capacity} seats` : `Capacity: not published (${layout.capacity} seats shown)`));
      side.append(el('div', '', `Type: ${c.type ?? 'not published'}`));
      side.append(el('div', '', c.generalAssignment ? 'General assignment classroom' : 'Departmental room (Schedule of Classes)'));
      side.append(el('h3', '', 'EQUIPMENT & FEATURES'));
      if (c.features.length) { const ul = el('ul'); for (const f of c.features) ul.append(el('li', '', f)); side.append(ul); }
      else side.append(el('div', '', 'No equipment list published.'));
      if (c.sourceUrl) side.append(el('h3', '', 'SOURCE'), el('div', '', c.sourceUrl));
    }
    for (const n of info.notes) side.append(el('div', 'int-note', n));
    if (info.sources?.length) side.append(el('h3', '', 'PHOTOGRAPHS & REFERENCES'));
    for (const source of info.sources ?? []) {
      if (!source.url.startsWith('https://')) continue;
      const link = el('a', 'int-card-src', source.title);
      link.href = source.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
      side.append(el('div', '', link));
    }
    if (layout.kind !== 'landmark') side.append(el('div', 'int-note', 'Room data and photos © UC Regents (registrar.ucla.edu, dts.ucla.edu). The 3D room is a procedural approximation scaled to the capacity.'));
    const showPhotoStage = info.photos.length > 0 || !info.sources?.length;
    const panel = el('div', 'int-panel', close, el('h2', '', info.title), el('div', 'int-sub', info.subtitle), el('div', 'int-photo', showPhotoStage && stage, side));
    this.el.replaceChildren(panel);
    this.el.classList.remove('hidden');
    if (!this.open) { this.open = true; this.onToggle(true); }
  }

  private setImage(): void {
    if (!this.info || !this.img) return;
    this.img.src = this.info.photos[this.index];
    if (this.counter) this.counter.textContent = `Photo ${this.index + 1} of ${this.info.photos.length}`;
  }

  step(d: number): void {
    if (!this.info?.photos.length) return;
    const n = this.info.photos.length;
    this.index = (this.index + d + n) % n;
    this.setImage();
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.el.classList.add('hidden');
    this.el.replaceChildren(); // drops the <img> so the decoded bitmap can be freed
    this.img = null; this.info = null;
    this.onToggle(false);
  }
}
