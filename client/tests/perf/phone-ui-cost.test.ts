// Phone UI cost: the HUD location line is rewritten only when it changes, the minimap does not read the layout
// every update, and the phone preset drops the backdrop blur (ui/styles.css keyed on html[data-quality]).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { markPreset } from '../../src/app/features/perf.ts';
import { Hud } from '../../src/ui/hud.ts';

const src = (p: string): string => readFileSync(fileURLToPath(new URL(`../../src/${p}`, import.meta.url)), 'utf8');

describe('HUD location line', () => {
  it('has one key per visible text, so an unchanged line is not rewritten', () => {
    expect(Hud.infoKey('UCLA', 'Royce Hall')).toBe(Hud.infoKey('UCLA', 'Royce Hall'));
    expect(Hud.infoKey('UCLA', null)).toBe(Hud.infoKey('UCLA', undefined));
    expect(Hud.infoKey('UCLA', null)).toBe(Hud.infoKey('UCLA', ''));
    expect(Hud.infoKey('UCLA', 'Royce Hall')).not.toBe(Hud.infoKey('UCLA', 'Powell Library'));
    expect(Hud.infoKey('UCLA', 'Royce Hall')).not.toBe(Hud.infoKey('Rose Bowl', 'Royce Hall'));
    expect(Hud.infoKey('UCLA', null)).not.toBe(Hud.infoKey('UCLA', 'UCLA'));
  });
  it('is only written behind the key check', () => {
    const update = src('ui/hud.ts').split('update(dt: number)')[1];
    expect(update.indexOf('if (key === this.infoNow) return;')).toBeGreaterThan(0);
    expect(update.indexOf('if (key === this.infoNow) return;')).toBeLessThan(update.indexOf('this.zoneEl.replaceChildren'));
  });
});

describe('minimap', () => {
  it('reads its CSS size from a ResizeObserver, not the layout on every update', () => {
    const m = src('ui/minimap.ts');
    const update = m.split('  update(dt: number)')[1];
    expect(update).not.toMatch(/clientWidth|clientHeight|getBoundingClientRect|offsetWidth/);
    expect(m).toContain('new ResizeObserver(');
  });
});

describe('phone preset: no backdrop blur', () => {
  it('marks the page root with the preset, writing only on change', () => {
    let writes = 0;
    const data: Record<string, string | undefined> = {};
    const root = { dataset: new Proxy(data, { set: (t, k, v) => { writes++; t[k as string] = v as string; return true; } }) };
    markPreset(root, 'phone');
    markPreset(root, 'phone');
    expect(data.quality).toBe('phone');
    expect(writes).toBe(1);
    markPreset(root, 'laptop');
    expect(data.quality).toBe('laptop');
    expect(writes).toBe(2);
  });
  it('has a phone-only rule that removes every backdrop filter (laptop and desktop keep theirs)', () => {
    const css = src('ui/styles.css');
    expect(css).toMatch(/:root\[data-quality='phone'\] \*:not\(\.so-photo-dof\) \{ backdrop-filter: none !important; -webkit-backdrop-filter: none !important; \}/);
    expect(css).toMatch(/:root\[data-quality='phone'\] \{[^}]*--glass-blur: none;/);
    // the blur itself is still the default everywhere else
    expect(src('ui/kit.css')).toContain('--glass-blur: blur(10px);');
    // only phone is ever keyed: no laptop / desktop rule changes the look
    expect(css).not.toMatch(/data-quality='(laptop|desktop)'/);
  });
});
