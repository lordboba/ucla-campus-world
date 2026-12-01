// "Instant bus travel" (default off): persisted in localStorage, shown on the menu's Settings page
// (mounted next to the graphics panel by main.ts → BusTravel.mountSettings).

export const INSTANT_KEY = 'ucw.bus.instant';

export function loadInstantSetting(storage: Pick<Storage, 'getItem'> | null = safeStorage()): boolean {
  try { return storage?.getItem(INSTANT_KEY) === '1'; } catch { return false; }
}

export function saveInstantSetting(on: boolean, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try { storage?.setItem(INSTANT_KEY, on ? '1' : '0'); } catch { /* private mode / quota */ }
}

function safeStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

/** A settings row (same markup as menu/menu.ts rows) inserted before `anchor`. Idempotent. */
export function mountInstantSetting(anchor: HTMLElement | null, get: () => boolean, set: (on: boolean) => void): HTMLInputElement | null {
  if (!anchor?.parentElement) return null;
  const existing = document.getElementById('set-bus-instant') as HTMLInputElement | null;
  if (existing) return existing;
  const row = document.createElement('div');
  row.className = 'gp-set-row';
  const label = document.createElement('label');
  label.htmlFor = 'set-bus-instant'; label.textContent = 'Instant bus travel';
  const ctl = document.createElement('div');
  ctl.className = 'gp-set-ctl';
  const box = document.createElement('input');
  box.type = 'checkbox'; box.id = 'set-bus-instant'; box.checked = get();
  box.style.cssText = 'width:20px;height:20px;accent-color:#ffd100';
  box.addEventListener('change', () => set(box.checked));
  box.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); });
  const out = document.createElement('output');
  out.textContent = box.checked ? 'On' : 'Off';
  box.addEventListener('change', () => { out.textContent = box.checked ? 'On' : 'Off'; });
  ctl.append(box, out);
  const hint = document.createElement('small');
  hint.textContent = 'Skip the bus animation: pick a stop and you are there.';
  row.append(label, ctl, hint);
  anchor.parentElement.insertBefore(row, anchor);
  return box;
}
