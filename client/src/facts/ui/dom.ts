// Tiny DOM helpers. Text always goes through textContent / text nodes — never innerHTML.

import type { SafeLink } from '../sanitize.ts';

type Child = Node | string | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const c of children) if (c) e.append(c);
  return e;
}

export function button(cls: string, label: string, onClick: (e: MouseEvent) => void): HTMLButtonElement {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** External link that opens in a new tab and shows only the hostname. `link` is already sanitised (http/https). */
export function sourceLink(link: SafeLink, cls = 'fx-src', prefix = 'Source: '): HTMLAnchorElement {
  const a = el('a', cls, `${prefix}${link.host} ↗`);
  a.href = link.href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.title = link.href;
  return a;
}

export function progressBar(ratio: number, cls = 'fx-bar'): HTMLDivElement {
  const fill = el('i');
  fill.style.width = `${Math.round(Math.max(0, Math.min(1, ratio)) * 1000) / 10}%`;
  const bar = el('div', cls, fill);
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
  return bar;
}
