import { keyHint } from '../ui/touchControls.ts';
// Floor selector (elevator panel): a DOM overlay listing every storey of the plan.

/** What the picker lists (generic interiors and alternative interiors such as dorms both map onto this). */
export interface PickerPlan {
  title: string;
  entryFloor: number;
  /** Ascending. `note` is the small line under the label ("3 classrooms", "24 resident rooms"). */
  floors: Array<{ floor: number; label: string; note: string }>;
  footnote?: string;
}

export class FloorPicker {
  readonly el: HTMLElement;
  open = false;

  constructor(parent: HTMLElement, private onToggle: (open: boolean) => void) {
    this.el = document.createElement('div');
    this.el.className = 'int-modal hidden';
    this.el.dataset.testid = 'floor-picker';
    this.el.addEventListener('click', (e) => { if (e.target === this.el) this.close(); });
    parent.append(this.el);
  }

  show(plan: PickerPlan, current: number, target: number | null, pick: (floor: number) => void): void {
    const panel = document.createElement('div');
    panel.className = 'int-panel';
    const close = document.createElement('button');
    close.className = 'int-close'; close.textContent = keyHint('Close', 'Esc');
    close.addEventListener('click', () => this.close());
    const h = document.createElement('h2'); h.textContent = `${plan.title} — elevator`;
    const sub = document.createElement('div'); sub.className = 'int-sub';
    sub.textContent = target !== null && target !== current ? `Your waypoint is on ${plan.floors.find((f) => f.floor === target)?.label ?? `floor ${target}`}` : 'Choose a floor';
    const grid = document.createElement('div'); grid.className = 'int-floors';
    for (const f of [...plan.floors].reverse()) {
      const b = document.createElement('button');
      b.dataset.floor = String(f.floor);
      if (f.floor === current) b.classList.add('current');
      if (f.floor === target) b.classList.add('target');
      const t = document.createElement('span'); t.textContent = f.label + (f.floor === plan.entryFloor ? ' · lobby' : '');
      const s = document.createElement('small');
      s.textContent = `${f.note}${f.floor === current ? ' · you are here' : ''}${f.floor === target ? ' · waypoint' : ''}`;
      b.append(t, s);
      b.addEventListener('click', () => { this.close(); pick(f.floor); });
      grid.append(b);
    }
    const note = document.createElement('div'); note.className = 'int-note';
    note.textContent = plan.footnote ?? 'Floors and room positions are a procedural approximation — real floor plans are not public.';
    panel.append(close, h, sub, grid, note);
    this.el.replaceChildren(panel);
    this.el.classList.remove('hidden');
    if (!this.open) { this.open = true; this.onToggle(true); }
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.el.classList.add('hidden');
    this.el.replaceChildren();
    this.onToggle(false);
  }
}
