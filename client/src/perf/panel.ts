// Player-facing graphics settings widget (plain DOM, self-contained styles). Graphics quality only:
// there are intentionally no time-of-day or weather controls here (both follow the real world).

import { createPanelModel, type FeatureKey, type PanelItem, type PanelModel, type QualitySettings } from './settings.ts';

export interface QualityPanel {
  readonly element: HTMLElement;
  readonly model: PanelModel;
  /** Show settings changed elsewhere (e.g. automatic downgrade) without firing onChange. */
  setSettings(settings: QualitySettings): void;
  dispose(): void;
}

const STYLE_ID = 'ucw-quality-panel-style';
const CSS = `
.ucw-q{box-sizing:border-box;width:330px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow:auto;padding:12px 14px 14px;border-radius:10px;
 background:rgba(14,20,30,.92);color:#e8edf4;font:13px/1.35 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;border:1px solid rgba(255,255,255,.12);box-shadow:0 8px 28px rgba(0,0,0,.4)}
.ucw-q *{box-sizing:border-box}
.ucw-q h2{margin:0 0 8px;font-size:15px;font-weight:650;display:flex;align-items:center;justify-content:space-between}
.ucw-q-badge{font-size:11px;font-weight:500;padding:1px 7px;border-radius:9px;background:rgba(255,196,84,.18);color:#ffd27a}
.ucw-q-presets{display:flex;gap:4px;margin-bottom:10px}
.ucw-q-presets button{flex:1;padding:7px 4px;border-radius:7px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.05);color:inherit;font:inherit;font-size:12px;cursor:pointer}
.ucw-q-presets button[aria-pressed="true"]{background:#2d6cdf;border-color:#5a90f0;color:#fff}
.ucw-q h3{margin:10px 0 4px;font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#8fa3bd}
.ucw-q-row{display:grid;grid-template-columns:1fr auto;align-items:center;gap:8px;min-height:28px}
.ucw-q-row.off{opacity:.42}
.ucw-q-row label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ucw-q-ctl{display:flex;align-items:center;gap:6px}
.ucw-q-ctl input[type=range]{width:84px;accent-color:#5a90f0}
.ucw-q-ctl input[type=checkbox]{width:18px;height:18px;accent-color:#5a90f0}
.ucw-q-ctl select{background:#1c2636;color:inherit;border:1px solid rgba(255,255,255,.18);border-radius:6px;padding:3px 5px;font:inherit;font-size:12px}
.ucw-q-val{min-width:54px;text-align:right;font-variant-numeric:tabular-nums;color:#b9c7da;font-size:12px}
.ucw-q details{margin-top:10px}
.ucw-q summary{cursor:pointer;color:#8fa3bd;font-size:12px}
.ucw-q-reset{margin-top:12px;width:100%;padding:7px;border-radius:7px;border:1px solid rgba(255,255,255,.16);background:transparent;color:inherit;font:inherit;cursor:pointer}
`;

let uid = 0;

/**
 * Build the graphics settings widget. `onChange(settings, key)` fires after every change with the complete
 * new settings (key = changed feature, or 'preset' for a preset switch / reset). The caller appends
 * `panel.element` wherever it wants (pause menu, start screen) and persists with `saveSettings()`.
 */
export function createQualityPanel(settings: QualitySettings, onChange: (settings: QualitySettings, key: FeatureKey | 'preset') => void): QualityPanel {
  if (!document.getElementById(STYLE_ID)) {
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const refreshers: (() => void)[] = [];
  const refresh = (): void => { for (const r of refreshers) r(); };
  const model = createPanelModel(settings, (s, key) => { refresh(); onChange(s, key); });

  const root = document.createElement('section');
  root.className = 'ucw-q';
  root.setAttribute('aria-label', 'Graphics settings');
  const stop = (ev: Event): void => ev.stopPropagation(); // keep game key bindings from seeing panel input
  root.addEventListener('keydown', stop);
  root.addEventListener('pointerdown', stop);

  const title = document.createElement('h2');
  title.append('Graphics');
  const badge = document.createElement('span');
  badge.className = 'ucw-q-badge';
  badge.textContent = 'Custom';
  title.appendChild(badge);
  root.appendChild(title);
  refreshers.push(() => { badge.style.display = model.isCustom() ? '' : 'none'; });

  const presets = document.createElement('div');
  presets.className = 'ucw-q-presets';
  presets.setAttribute('role', 'group');
  presets.setAttribute('aria-label', 'Quality preset');
  for (const p of model.presets) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = p.label;
    b.dataset.preset = p.value;
    b.addEventListener('click', () => model.setPreset(p.value));
    refreshers.push(() => b.setAttribute('aria-pressed', String(model.settings.preset === p.value)));
    presets.appendChild(b);
  }
  root.appendChild(presets);

  const advanced = document.createElement('details');
  const sum = document.createElement('summary');
  sum.textContent = 'Advanced';
  advanced.appendChild(sum);

  const addRows = (parent: HTMLElement, items: readonly PanelItem[]): void => {
    let group = '';
    for (const item of items) {
      if (item.group !== group) {
        group = item.group;
        const h = document.createElement('h3');
        h.textContent = group;
        parent.appendChild(h);
      }
      parent.appendChild(buildRow(item, refreshers));
    }
  };
  addRows(root, model.items.filter((i) => !i.advanced));
  addRows(advanced, model.items.filter((i) => i.advanced));
  root.appendChild(advanced);

  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'ucw-q-reset';
  reset.textContent = 'Reset to preset defaults';
  reset.addEventListener('click', () => model.reset());
  root.appendChild(reset);

  refresh();
  return {
    element: root,
    model,
    setSettings(s) { model.load(s); refresh(); },
    dispose() { root.remove(); refreshers.length = 0; },
  };
}

function buildRow(item: PanelItem, refreshers: (() => void)[]): HTMLElement {
  const f = item.feature;
  const row = document.createElement('div');
  row.className = 'ucw-q-row';
  row.dataset.key = item.key;
  const id = `ucw-q-${item.key}-${uid++}`;
  const label = document.createElement('label');
  label.htmlFor = id;
  label.textContent = item.label;
  const ctl = document.createElement('div');
  ctl.className = 'ucw-q-ctl';
  let input: HTMLInputElement | HTMLSelectElement;
  if (f.kind === 'toggle') {
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.addEventListener('change', () => item.set(cb.checked));
    refreshers.push(() => { cb.checked = item.get() === true; });
    input = cb;
    ctl.appendChild(cb);
  } else if (f.kind === 'select') {
    const sel = document.createElement('select');
    for (const o of f.options) {
      const opt = document.createElement('option');
      opt.value = String(o.value);
      opt.textContent = o.label;
      sel.appendChild(opt);
    }
    sel.addEventListener('change', () => item.set(sel.value));
    refreshers.push(() => { sel.value = String(item.get()); });
    input = sel;
    ctl.appendChild(sel);
  } else {
    const range = document.createElement('input');
    range.type = 'range';
    range.min = String(f.min); range.max = String(f.max); range.step = String(f.step);
    const val = document.createElement('span');
    val.className = 'ucw-q-val';
    range.addEventListener('input', () => { val.textContent = `${range.value}${f.unit === 'x' ? 'x' : f.unit ? ' ' + f.unit : ''}`; });
    range.addEventListener('change', () => { item.set(range.value); });
    refreshers.push(() => { range.value = String(item.get()); val.textContent = item.format(); });
    input = range;
    ctl.append(range, val);
  }
  input.id = id;
  refreshers.push(() => { const on = item.enabled(); input.disabled = !on; row.classList.toggle('off', !on); });
  row.append(label, ctl);
  return row;
}
