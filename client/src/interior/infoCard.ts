import { keyHint } from '../ui/touchControls.ts';
// Info card: a small modal used by the interior features for plaques (dorm plaque, Boelter 3420, the tunnel
// notice, off-campus places). Plain DOM, text only (textContent — never innerHTML), closes with Esc / click.

export interface InfoCardFact { title: string; text: string; sourceUrl?: string; }

export interface InfoCardModel {
  title: string;
  subtitle?: string;
  /** Label/value rows ("Housing type" / "Classic Residence Hall"). Empty values are skipped. */
  rows?: Array<[string, string | undefined]>;
  /** Paragraphs. */
  body?: string[];
  /** Verified facts (facts.json) with their source link. */
  facts?: InfoCardFact[];
  /** Small print at the bottom (procedural / imagined-layout disclaimers). */
  note?: string;
  sourceUrl?: string;
  /** Extra buttons next to Close. */
  actions?: Array<{ label: string; run(): void }>;
}

export class InfoCard {
  readonly el: HTMLElement;
  open = false;
  /** Model currently shown (tests read it through the features' test hooks). */
  current: InfoCardModel | null = null;

  constructor(parent: HTMLElement, private onToggle: (open: boolean) => void) {
    this.el = document.createElement('div');
    this.el.className = 'int-modal hidden';
    this.el.dataset.testid = 'info-card';
    this.el.addEventListener('click', (e) => { if (e.target === this.el) this.close(); });
    parent.append(this.el);
    window.addEventListener('keydown', this.onKey, true);
  }

  private onKey = (e: KeyboardEvent): void => {
    if (this.open && e.code === 'Escape') { e.stopPropagation(); this.close(); }
  };

  show(m: InfoCardModel): void {
    const panel = document.createElement('div');
    panel.className = 'int-panel int-card';
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
      const x = document.createElement(tag); if (cls) x.className = cls; if (text !== undefined) x.textContent = text; return x;
    };
    const link = (url: string, text: string): HTMLElement => {
      const a = el('a', 'int-card-src', text);
      if (/^https:\/\//.test(url)) { a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; }
      return a;
    };
    const close = el('button', 'int-close', keyHint('Close', 'Esc'));
    close.addEventListener('click', () => this.close());
    panel.append(close, el('h2', '', m.title));
    if (m.subtitle) panel.append(el('div', 'int-sub', m.subtitle));
    const rows = (m.rows ?? []).filter((r): r is [string, string] => !!r[1]);
    if (rows.length) {
      const dl = el('dl', 'int-card-rows');
      for (const [k, v] of rows) dl.append(el('dt', '', k), el('dd', '', v));
      panel.append(dl);
    }
    for (const p of m.body ?? []) panel.append(el('p', 'int-card-p', p));
    for (const f of m.facts ?? []) {
      const box = el('div', 'int-card-fact');
      box.append(el('b', '', f.title), el('p', '', f.text));
      if (f.sourceUrl) box.append(link(f.sourceUrl, `Source: ${hostOf(f.sourceUrl)}`));
      panel.append(box);
    }
    if (m.sourceUrl) panel.append(link(m.sourceUrl, `Source: ${hostOf(m.sourceUrl)}`));
    if (m.note) panel.append(el('div', 'int-note', m.note));
    if (m.actions?.length) {
      const bar = el('div', 'int-card-actions');
      for (const a of m.actions) { const b = el('button', '', a.label); b.addEventListener('click', () => { this.close(); a.run(); }); bar.append(b); }
      panel.append(bar);
    }
    this.el.replaceChildren(panel);
    this.el.classList.remove('hidden');
    this.current = m;
    if (!this.open) { this.open = true; this.onToggle(true); }
  }

  close(): void {
    if (!this.open) return;
    this.open = false; this.current = null;
    this.el.classList.add('hidden');
    this.el.replaceChildren();
    this.onToggle(false);
  }

  dispose(): void {
    this.close();
    window.removeEventListener('keydown', this.onKey, true);
    this.el.remove();
  }
}

function hostOf(url: string): string {
  try { return new URL(url).host.replace(/^www\./, ''); } catch { return url; }
}
