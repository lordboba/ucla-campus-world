// Tiny debug overlay (plain DOM) showing the perf report. Hidden by default; toggled with a key (F3) or
// shown from the start with the URL flag `?perf=1`. Refreshes 4x per second while visible, costs nothing hidden.

import { formatPerfReport, type PerfReport } from './frameStats.ts';

export interface PerfOverlayOptions {
  parent?: HTMLElement;
  /** KeyboardEvent.code that toggles the overlay; null = no key. Default 'F3'. */
  toggleKey?: string | null;
  visible?: boolean;
  /** Refresh interval in ms. Default 250. */
  intervalMs?: number;
}

export interface PerfOverlay {
  readonly element: HTMLElement;
  readonly visible: boolean;
  toggle(on?: boolean): void;
  /** Call every frame (cheap): re-renders the text when the refresh interval elapsed. */
  update(nowMs: number): void;
  dispose(): void;
}

/** `?perf=1` (or `?perf`) asks for the overlay. Pure. */
export function overlayRequested(search: string | URLSearchParams): boolean {
  const q = typeof search === 'string' ? new URLSearchParams(search) : search;
  const v = q.get('perf');
  return v !== null && v !== '0' && v !== 'false' && v !== 'off';
}

export function createPerfOverlay(getReport: () => PerfReport, opts: PerfOverlayOptions = {}): PerfOverlay {
  const el = document.createElement('pre');
  el.className = 'ucw-perf-overlay';
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = 'position:fixed;left:8px;top:8px;margin:0;padding:6px 9px;z-index:9999;pointer-events:none;' +
    'font:11px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#d8f5e3;background:rgba(8,14,22,.78);' +
    'border:1px solid rgba(120,200,160,.35);border-radius:6px;white-space:pre;min-width:228px;display:none';
  (opts.parent ?? document.body).appendChild(el);
  const interval = opts.intervalMs ?? 250;
  const key = opts.toggleKey === undefined ? 'F3' : opts.toggleKey;
  let visible = false;
  let last = -Infinity;

  const refresh = (): void => { el.textContent = formatPerfReport(getReport()); };
  const toggle = (on?: boolean): void => {
    visible = on ?? !visible;
    el.style.display = visible ? 'block' : 'none';
    if (visible) { last = -Infinity; refresh(); }
  };
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.code !== key || ev.repeat) return;
    const t = ev.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    ev.preventDefault();
    toggle();
  };
  if (key) window.addEventListener('keydown', onKey);
  if (opts.visible) toggle(true);

  return {
    element: el,
    get visible() { return visible; },
    toggle,
    update(nowMs) {
      if (!visible || nowMs - last < interval) return;
      last = nowMs;
      refresh();
    },
    dispose() {
      if (key) window.removeEventListener('keydown', onKey);
      el.remove();
    },
  };
}
