import { describe, expect, it } from 'vitest';
import {
  FEATURES, QUALITY_PRESETS, STORAGE_KEY_OVERRIDES, STORAGE_KEY_PRESET, applyOverrideMap, applyOverrides, coerceFeatureValue, createPanelModel,
  detectPreset, diffFromPreset, getFeature, loadSavedOverrides, loadSavedPreset, lowerPreset, parseOverrides, pixelRatioBounds, presetSettings,
  resolvePreset, resolveQuality, savePreset, saveSettings, setFeature, type QualitySettings, type StorageLike,
} from '../../src/perf/settings.ts';

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; }, removeItem: (k) => { delete data[k]; } };
}
const throwingStorage: StorageLike = {
  getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); },
};

const DESKTOP_NAV = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130', maxTouchPoints: 0, deviceMemory: 8, hardwareConcurrency: 16, coarsePointer: false };
const DESKTOP_CAPS = { maxTextureSize: 16384, rendererString: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0)', isWebGL2: true };

describe('presets', () => {
  it('has three presets with the right frame budgets and layering', () => {
    expect(QUALITY_PRESETS).toEqual(['phone', 'laptop', 'desktop']);
    const p = presetSettings('phone'), l = presetSettings('laptop'), d = presetSettings('desktop');
    expect(p.frameBudgetMs).toBeCloseTo(33.33, 1);
    expect(l.frameBudgetMs).toBeCloseTo(16.67, 1);
    expect(d.frameBudgetMs).toBeCloseTo(16.67, 1);
    // phone: no post chain, renderer tone mapping only
    expect(p.post).toBe(false); expect(p.toneMapping).toBe(true); expect(p.shadows).toBe(0);
    // laptop: tone mapping + AA + cheap bloom, AO off by default
    expect(l.post).toBe(true); expect(l.aa).not.toBe('none'); expect(l.bloom).toBe(true); expect(l.ao).toBe(false); expect(l.shadows).toBe(1);
    // desktop: everything
    expect(d.post && d.ao && d.bloom && d.toneMapping).toBe(true); expect(d.aa).toBe('smaa'); expect(d.shadows).toBe(2);
    // monotonic budgets
    for (const k of ['pixelRatioMax', 'drawDistance', 'treeImpostorDistance', 'propDensity', 'rainParticles', 'maxDynamicLights'] as const) {
      expect(p[k]).toBeLessThan(l[k]); expect(l[k]).toBeLessThan(d[k]);
    }
    expect(p.terrainLodBias).toBeGreaterThan(l.terrainLodBias);
    for (const s of [p, l, d]) {
      expect(s.pixelRatioMin).toBeLessThanOrEqual(s.pixelRatioMax);
      expect(s.buildingLodDistances[0]).toBeLessThan(s.buildingLodDistances[1]);
      expect(s.buildingLodDistances[1]).toBeLessThan(s.buildingLodDistances[2]);
      expect(s.fogStart).toBeLessThan(s.drawDistance);
      expect(s.bloomStrength).toBeLessThanOrEqual(0.35); // "low strength"
    }
  });

  it('returns independent copies', () => {
    const a = presetSettings('laptop');
    a.buildingLodDistances[0] = 1; a.bloom = false;
    const b = presetSettings('laptop');
    expect(b.buildingLodDistances[0]).not.toBe(1);
    expect(b.bloom).toBe(true);
  });

  it('lowerPreset walks down and stops', () => {
    expect(lowerPreset('desktop')).toBe('laptop');
    expect(lowerPreset('laptop')).toBe('phone');
    expect(lowerPreset('phone')).toBeNull();
  });

  it('every feature has a unique key and URL parameter, and preset values are valid for it', () => {
    expect(new Set(FEATURES.map((f) => f.key)).size).toBe(FEATURES.length);
    expect(new Set(FEATURES.map((f) => f.param)).size).toBe(FEATURES.length);
    const reserved = ['q', 'res', 'perf'];
    for (const f of FEATURES) expect(reserved).not.toContain(f.param);
    for (const p of QUALITY_PRESETS) {
      const s = presetSettings(p);
      for (const f of FEATURES) expect(coerceFeatureValue(f, getFeature(s, f.key)), `${p}.${f.key}`).toBe(getFeature(s, f.key));
    }
  });

  it('has no time-of-day or weather controls', () => {
    for (const f of FEATURES) expect(`${f.key} ${f.label} ${f.param}`).not.toMatch(/time|hour|clock|weather|sun\b|cloud|season/i);
  });
});

describe('detectPreset', () => {
  it('picks desktop only with positive evidence everywhere', () => {
    expect(detectPreset(DESKTOP_NAV, DESKTOP_CAPS).preset).toBe('desktop');
    expect(detectPreset({ ...DESKTOP_NAV, hardwareConcurrency: 4 }, DESKTOP_CAPS).preset).toBe('laptop');
    expect(detectPreset({ ...DESKTOP_NAV, deviceMemory: 4 }, DESKTOP_CAPS).preset).toBe('laptop');
    expect(detectPreset(DESKTOP_NAV, { ...DESKTOP_CAPS, maxTextureSize: 8192 }).preset).toBe('laptop');
    expect(detectPreset(DESKTOP_NAV, { ...DESKTOP_CAPS, rendererString: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)' }).preset).toBe('laptop');
    expect(detectPreset(DESKTOP_NAV, { ...DESKTOP_CAPS, rendererString: '' }).preset).toBe('laptop');
    // Safari / Firefox do not expose deviceMemory: that alone does not block desktop
    expect(detectPreset({ ...DESKTOP_NAV, deviceMemory: undefined }, DESKTOP_CAPS).preset).toBe('desktop');
  });

  it('falls to phone on any weak-device signal', () => {
    const phoneUAs = [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36',
      'Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15',
    ];
    for (const ua of phoneUAs) expect(detectPreset({ ...DESKTOP_NAV, userAgent: ua }, DESKTOP_CAPS).preset).toBe('phone');
    expect(detectPreset({ ...DESKTOP_NAV, userAgentData: { mobile: true } }, DESKTOP_CAPS).preset).toBe('phone');
    // iPadOS pretending to be a Mac
    expect(detectPreset({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605', maxTouchPoints: 5, hardwareConcurrency: 8 }, DESKTOP_CAPS).preset).toBe('phone');
    expect(detectPreset({ ...DESKTOP_NAV, coarsePointer: true, maxTouchPoints: 5 }, DESKTOP_CAPS).preset).toBe('phone');
    expect(detectPreset({ ...DESKTOP_NAV, deviceMemory: 2 }, DESKTOP_CAPS).preset).toBe('phone');
    expect(detectPreset({ ...DESKTOP_NAV, hardwareConcurrency: 2 }, DESKTOP_CAPS).preset).toBe('phone');
    expect(detectPreset(DESKTOP_NAV, { ...DESKTOP_CAPS, maxTextureSize: 4096 }).preset).toBe('phone');
    expect(detectPreset(DESKTOP_NAV, { ...DESKTOP_CAPS, isWebGL2: false }).preset).toBe('phone');
    for (const gpu of ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)', 'llvmpipe (LLVM 15.0.7, 256 bits)', 'Microsoft Basic Render Driver']) {
      const d = detectPreset(DESKTOP_NAV, { ...DESKTOP_CAPS, rendererString: gpu });
      expect(d.preset).toBe('phone');
      expect(d.reasons.join(' ')).toMatch(/software renderer/);
    }
  });

  it('a touch-screen laptop with a fine pointer is not a phone; no information at all is a laptop', () => {
    expect(detectPreset({ ...DESKTOP_NAV, maxTouchPoints: 10, coarsePointer: false }, DESKTOP_CAPS).preset).toBe('desktop');
    expect(detectPreset().preset).toBe('laptop');
    expect(detectPreset({}, {}).reasons.length).toBeGreaterThan(0);
  });
});

describe('resolvePreset / persistence', () => {
  it('URL beats saved beats heuristic', () => {
    const storage = memoryStorage({ [STORAGE_KEY_PRESET]: 'phone' });
    expect(resolvePreset({ search: '?q=desktop', storage, nav: DESKTOP_NAV, caps: DESKTOP_CAPS })).toMatchObject({ preset: 'desktop', source: 'url' });
    expect(resolvePreset({ search: '?q=LAPTOP', storage })).toMatchObject({ preset: 'laptop', source: 'url' });
    expect(resolvePreset({ search: '', storage, nav: DESKTOP_NAV, caps: DESKTOP_CAPS })).toMatchObject({ preset: 'phone', source: 'saved' });
    expect(resolvePreset({ search: '?q=ultra', storage: memoryStorage(), nav: DESKTOP_NAV, caps: DESKTOP_CAPS })).toMatchObject({ preset: 'desktop', source: 'auto' });
  });

  it('survives missing, throwing and corrupted storage', () => {
    expect(loadSavedPreset(null)).toBeNull();
    expect(loadSavedPreset(throwingStorage)).toBeNull();
    expect(savePreset(throwingStorage, 'phone')).toBe(false);
    expect(savePreset(null, 'phone')).toBe(false);
    expect(saveSettings(throwingStorage, presetSettings('phone'))).toBe(false);
    expect(loadSavedOverrides(throwingStorage)).toEqual({});
    expect(loadSavedPreset(memoryStorage({ [STORAGE_KEY_PRESET]: 'potato' }))).toBeNull();
    expect(loadSavedOverrides(memoryStorage({ [STORAGE_KEY_OVERRIDES]: '{not json' }))).toEqual({});
    expect(loadSavedOverrides(memoryStorage({ [STORAGE_KEY_OVERRIDES]: '[1,2]' }))).toEqual({});
    expect(resolveQuality({ storage: throwingStorage, nav: DESKTOP_NAV, caps: DESKTOP_CAPS }).preset).toBe('desktop');
  });

  it('round-trips the user choice and tweaks; URL overrides still win', () => {
    const storage = memoryStorage();
    let s = presetSettings('laptop');
    s = setFeature(s, 'bloom', false);
    s = setFeature(s, 'drawDistance', 800);
    expect(saveSettings(storage, s)).toBe(true);
    expect(JSON.parse(storage.data[STORAGE_KEY_OVERRIDES])).toEqual({ bloom: false, drawDistance: 800 });
    const r = resolveQuality({ search: '', storage, nav: DESKTOP_NAV, caps: DESKTOP_CAPS });
    expect(r.source).toBe('saved');
    expect(r.settings).toEqual(s);
    const r2 = resolveQuality({ search: '?bloom=1', storage });
    expect(r2.settings.bloom).toBe(true);
    expect(r2.settings.drawDistance).toBe(800);
    // tweaks are relative to the saved preset: a different preset from the URL starts clean
    const r3 = resolveQuality({ search: '?q=desktop', storage });
    expect(r3.settings).toEqual(presetSettings('desktop'));
    // saving untouched presets clears the tweak record; savePreset(null) forgets the choice
    saveSettings(storage, presetSettings('phone'));
    expect(storage.data[STORAGE_KEY_OVERRIDES]).toBeUndefined();
    savePreset(storage, null);
    expect(loadSavedPreset(storage)).toBeNull();
  });

  it('sanitises saved overrides (untrusted JSON)', () => {
    const storage = memoryStorage({ [STORAGE_KEY_PRESET]: 'laptop', [STORAGE_KEY_OVERRIDES]: JSON.stringify({ shadows: 99, drawDistance: 1e9, bogus: 1, preset: 'desktop', aa: 'smaa', rainParticles: 'lots' }) });
    const s = resolveQuality({ storage }).settings;
    expect(s.preset).toBe('laptop');
    expect(s.shadows).toBe(1);            // invalid option ignored
    expect(s.drawDistance).toBe(3000);    // clamped
    expect(s.aa).toBe('smaa');
    expect(s.rainParticles).toBe(presetSettings('laptop').rainParticles);
    expect((s as unknown as Record<string, unknown>).bogus).toBeUndefined();
  });
});

describe('applyOverrides (URL)', () => {
  const base = presetSettings('desktop');

  it('switches individual features', () => {
    const s = applyOverrides(base, '?shadows=0&post=0&windows=off&rain=2000&players=low&lights=3&props=0.5&trees=60&lod=2&shadowmap=1024&tone=0');
    expect(s).toMatchObject({ shadows: 0, post: false, interiorWindows: false, rainParticles: 2000, remotePlayerDetail: 'low', maxDynamicLights: 3, propDensity: 0.5, treeImpostorDistance: 60, terrainLodBias: 2, shadowMapSize: 1024, toneMapping: false });
    expect(s.ao).toBe(true); // untouched
    expect(base.shadows).toBe(2); // input not mutated
    expect(applyOverrides(presetSettings('phone'), '?post=1&bloom=true&aa=fxaa&ao=on&msaa=2&shadows=2')).toMatchObject({ post: true, bloom: true, aa: 'fxaa', ao: true, msaa: 2, shadows: 2 });
  });

  it('ignores garbage and clamps numbers', () => {
    const s = applyOverrides(base, '?shadows=banana&draw=-5&rain=1e99&msaa=3&players=godlike&props=NaN&bloom=maybe&unknown=1');
    expect(s.shadows).toBe(2);
    expect(s.drawDistance).toBe(200);
    expect(s.rainParticles).toBe(20000);
    expect(s.msaa).toBe(4);
    expect(s.remotePlayerDetail).toBe('high');
    expect(s.propDensity).toBe(1);
    expect(s.bloom).toBe(true);
    expect(applyOverrides(base, '')).toEqual(base);
  });

  it('res= fixes the pixel ratio and disables dynamic resolution (core/quality.ts semantics)', () => {
    const s = applyOverrides(base, '?res=0.5');
    expect(s.pixelRatioMin).toBe(0.5); expect(s.pixelRatioMax).toBe(0.5); expect(s.dynamicResolution).toBe(false);
    expect(applyOverrides(base, '?res=9').pixelRatioMax).toBe(3);
    expect(applyOverrides(base, '?res=abc')).toEqual(base);
    const r = applyOverrides(base, '?resmin=1&resmax=1.25&dynres=1');
    expect([r.pixelRatioMin, r.pixelRatioMax]).toEqual([1, 1.25]);
    // max below the preset minimum drags the minimum down
    expect(applyOverrides(base, '?resmax=0.5').pixelRatioMin).toBe(0.5);
  });

  it('legacy aa=0 turns off MSAA as well as post AA', () => {
    const s = applyOverrides(base, '?aa=0');
    expect(s.aa).toBe('none'); expect(s.msaa).toBe(0);
    expect(applyOverrides(base, '?aa=0&msaa=4').msaa).toBe(4);
    expect(parseOverrides('?aa=fxaa')).toEqual({ aa: 'fxaa' });
  });

  it('keeps cross-field invariants', () => {
    const s = applyOverrides(base, '?blod0=900&blod1=100&blod2=100&draw=300&fog=2000');
    expect(s.buildingLodDistances[0]).toBeLessThanOrEqual(s.buildingLodDistances[1]);
    expect(s.buildingLodDistances[1]).toBeLessThanOrEqual(s.buildingLodDistances[2]);
    expect(s.fogStart).toBeLessThanOrEqual(s.drawDistance);
    expect(applyOverrideMap(base, null)).toEqual(base);
    expect(applyOverrideMap(base, 'x')).toEqual(base);
  });

  it('diffFromPreset lists exactly the changed features', () => {
    expect(diffFromPreset(base)).toEqual({});
    expect(diffFromPreset(applyOverrides(base, '?shadows=1&blod1=700'))).toEqual({ shadows: 1, buildingLod1: 700 });
  });
});

describe('pixelRatioBounds', () => {
  it('caps the preset maximum by devicePixelRatio but honours a fixed ratio', () => {
    expect(pixelRatioBounds(presetSettings('desktop'), 1)).toEqual({ min: 0.75, max: 1 });
    expect(pixelRatioBounds(presetSettings('desktop'), 3)).toEqual({ min: 0.75, max: 2 });
    expect(pixelRatioBounds(presetSettings('phone'), 3)).toEqual({ min: 0.5, max: 1.25 });
    expect(pixelRatioBounds(applyOverrides(presetSettings('laptop'), '?res=2'), 1)).toEqual({ min: 2, max: 2 });
    expect(pixelRatioBounds(applyOverrides(presetSettings('laptop'), '?dynres=0'), 2)).toEqual({ min: 1.5, max: 1.5 });
    expect(pixelRatioBounds(presetSettings('laptop'), NaN)).toEqual({ min: 0.6, max: 1 });
    expect(pixelRatioBounds(presetSettings('laptop'), 0.5).max).toBe(1); // zoomed-out browser: never below 1 as maximum
  });
});

describe('panel model', () => {
  it('exposes labelled getters/setters for every feature and fires onChange with new settings', () => {
    const events: { s: QualitySettings; key: string }[] = [];
    const initial = presetSettings('laptop');
    const model = createPanelModel(initial, (s, key) => events.push({ s, key }));
    expect(model.items.length).toBe(FEATURES.length);
    expect(model.presets.map((p) => p.value)).toEqual(['phone', 'laptop', 'desktop']);
    for (const it of model.items) { expect(it.label.length).toBeGreaterThan(2); expect(typeof it.format()).toBe('string'); }
    const item = (k: string) => model.items.find((i) => i.key === k)!;

    expect(model.isCustom()).toBe(false);
    expect(item('bloom').get()).toBe(true);
    expect(item('bloom').set(false)).toBe(true);
    expect(item('bloom').set(false)).toBe(false); // no-op: no event
    expect(events.length).toBe(1);
    expect(events[0].key).toBe('bloom');
    expect(events[0].s.bloom).toBe(false);
    expect(events[0].s).toBe(model.settings);
    expect(initial.bloom).toBe(true); // caller's object untouched
    expect(model.isCustom()).toBe(true);

    expect(item('shadows').set('2')).toBe(true); // DOM gives strings
    expect(model.settings.shadows).toBe(2);
    expect(item('shadows').format()).toBe('Far + near');
    expect(item('shadows').set('7')).toBe(false);
    expect(item('pixelRatioMax').set('1.25')).toBe(true);
    expect(item('pixelRatioMax').format()).toBe('1.25x');
    expect(item('drawDistance').format()).toBe('1000 m');
    expect(item('buildingLod0').set(300)).toBe(true);
    expect(model.settings.buildingLodDistances[0]).toBe(300);
  });

  it('greys out dependent controls, switches presets and resets', () => {
    let last: QualitySettings | null = null;
    const model = createPanelModel(presetSettings('desktop'), (s) => { last = s; });
    const item = (k: string) => model.items.find((i) => i.key === k)!;
    expect(item('ao').enabled()).toBe(true);
    item('post').set(false);
    for (const k of ['ao', 'bloom', 'bloomStrength', 'aa']) expect(item(k).enabled()).toBe(false);
    expect(item('toneMapping').enabled()).toBe(true); // renderer tone mapping still applies
    item('shadows').set(0);
    expect(item('shadowMapSize').enabled()).toBe(false);
    item('dynamicResolution').set(false);
    expect(item('pixelRatioMin').enabled()).toBe(false);

    model.setPreset('phone');
    expect(last).toEqual(presetSettings('phone'));
    expect(model.isCustom()).toBe(false);
    item('rainParticles').set(0);
    model.reset();
    expect(model.settings).toEqual(presetSettings('phone'));

    const before = last;
    model.load(presetSettings('laptop')); // external change: no event
    expect(last).toBe(before);
    expect(model.settings.preset).toBe('laptop');
    expect(item('bloom').get()).toBe(true);
  });
});
