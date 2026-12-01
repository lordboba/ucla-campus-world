import { describe, expect, it } from 'vitest';
import {
  FEATURES, QUALITY_PRESETS, STORAGE_KEY_OVERRIDES, STORAGE_KEY_PRESET, applyOverrideMap, applyOverrides, coerceFeatureValue, createPanelModel,
  detectPreset, diffFromPreset, getFeature, loadSavedOverrides, loadSavedPreset, parseOverrides, pixelRatioBounds, presetSettings,
  resolvePreset, resolveQuality, savePreset, saveSettings, setFeature, type NavigatorLike, type QualityPreset, type QualitySettings,
  type RendererCapsLike, type StorageLike,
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

describe('settings invariants', () => {
  it('feature table: unique keys / URL params, and every preset value is valid for its feature', () => {
    expect(new Set(FEATURES.map((f) => f.key)).size).toBe(FEATURES.length);
    expect(new Set(FEATURES.map((f) => f.param)).size).toBe(FEATURES.length);
    for (const f of FEATURES) expect(['q', 'res', 'perf']).not.toContain(f.param);
    for (const p of QUALITY_PRESETS) {
      const s = presetSettings(p);
      for (const f of FEATURES) expect(coerceFeatureValue(f, getFeature(s, f.key)), `${p}.${f.key}`).toBe(getFeature(s, f.key));
    }
  });

  it('every feature survives every hostile value, and conflicting URL values, without leaving its domain', () => {
    const hostile: unknown[] = [NaN, Infinity, -Infinity, -1, 1e9, '', 'abc', '1e400', '0x10', null, undefined, {}, [5], true, '__proto__'];
    const all: QualitySettings[] = [applyOverrides(presetSettings('desktop'), '?blod0=900&blod1=100&blod2=100&draw=300&fog=2000')];
    for (const p of QUALITY_PRESETS) for (const f of FEATURES) for (const v of hostile) all.push(setFeature(presetSettings(p), f.key, v));
    const violations = (s: QualitySettings): string[] => Object.entries({
      pixelRatio: s.pixelRatioMin > 0 && s.pixelRatioMin <= s.pixelRatioMax,
      fog: s.fogStart <= s.drawDistance,
      lod: s.buildingLodDistances[0] <= s.buildingLodDistances[1] && s.buildingLodDistances[1] <= s.buildingLodDistances[2],
      options: [0, 2, 4].includes(s.msaa) && [0, 1, 2].includes(s.shadows) && [512, 1024, 2048, 4096].includes(s.shadowMapSize)
        && ['none', 'fxaa', 'smaa'].includes(s.aa) && ['low', 'medium', 'high'].includes(s.remotePlayerDetail),
      booleans: (['post', 'ao', 'bloom', 'toneMapping', 'interiorWindows', 'dynamicResolution'] as const).every((k) => typeof s[k] === 'boolean'),
      finite: (['frameBudgetMs', 'bloomStrength', 'drawDistance', 'rainParticles', 'maxDynamicLights', 'propDensity', 'terrainLodBias', 'treeImpostorDistance'] as const).every((k) => Number.isFinite(s[k])),
      integers: Number.isInteger(s.rainParticles) && Number.isInteger(s.maxDynamicLights) && Number.isInteger(s.terrainLodBias),
    }).filter(([, ok]) => !ok).map(([k]) => k);
    for (const s of all) expect(violations(s), JSON.stringify(s)).toEqual([]);
  });

  it('presets are independent copies and applyOverrides never mutates its input', () => {
    const a = presetSettings('laptop');
    a.buildingLodDistances[0] = 1; a.bloom = false;
    const b = presetSettings('laptop');
    expect(b.buildingLodDistances[0]).not.toBe(1);
    expect(b.bloom).toBe(true);
    const frozen = JSON.stringify(b);
    applyOverrides(b, '?shadows=0&shadows=2&post=&bloom&q=&res=abc&res=-1&draw=%%%&blod0=5000');
    expect(JSON.stringify(b)).toBe(frozen);
  });
});

describe('detectPreset', () => {
  it('picks desktop only with positive evidence everywhere and falls to phone on any weak-device signal', () => {
    const cases: [string, NavigatorLike, RendererCapsLike, QualityPreset][] = [
      ['desktop', DESKTOP_NAV, DESKTOP_CAPS, 'desktop'],
      ['no deviceMemory (Safari / Firefox)', { ...DESKTOP_NAV, deviceMemory: undefined }, DESKTOP_CAPS, 'desktop'],
      ['touch laptop with a fine pointer', { ...DESKTOP_NAV, maxTouchPoints: 10, coarsePointer: false }, DESKTOP_CAPS, 'desktop'],
      ['4 cores', { ...DESKTOP_NAV, hardwareConcurrency: 4 }, DESKTOP_CAPS, 'laptop'],
      ['4 GB', { ...DESKTOP_NAV, deviceMemory: 4 }, DESKTOP_CAPS, 'laptop'],
      ['8k textures', DESKTOP_NAV, { ...DESKTOP_CAPS, maxTextureSize: 8192 }, 'laptop'],
      ['integrated GPU', DESKTOP_NAV, { ...DESKTOP_CAPS, rendererString: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)' }, 'laptop'],
      ['unknown GPU', DESKTOP_NAV, { ...DESKTOP_CAPS, rendererString: '' }, 'laptop'],
      ['no information', {}, {}, 'laptop'],
      ['garbage values (never desktop without evidence)', { userAgent: undefined, maxTouchPoints: NaN, deviceMemory: NaN, hardwareConcurrency: NaN }, { maxTextureSize: NaN, rendererString: undefined, isWebGL2: undefined }, 'laptop'],
      ['iPhone', { ...DESKTOP_NAV, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1' }, DESKTOP_CAPS, 'phone'],
      ['Android', { ...DESKTOP_NAV, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36' }, DESKTOP_CAPS, 'phone'],
      ['iPad', { ...DESKTOP_NAV, userAgent: 'Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15' }, DESKTOP_CAPS, 'phone'],
      ['userAgentData.mobile', { ...DESKTOP_NAV, userAgentData: { mobile: true } }, DESKTOP_CAPS, 'phone'],
      ['iPadOS pretending to be a Mac', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605', maxTouchPoints: 5, hardwareConcurrency: 8 }, DESKTOP_CAPS, 'phone'],
      ['coarse pointer', { ...DESKTOP_NAV, coarsePointer: true, maxTouchPoints: 5 }, DESKTOP_CAPS, 'phone'],
      ['2 GB', { ...DESKTOP_NAV, deviceMemory: 2 }, DESKTOP_CAPS, 'phone'],
      ['2 cores', { ...DESKTOP_NAV, hardwareConcurrency: 2 }, DESKTOP_CAPS, 'phone'],
      ['4k textures', DESKTOP_NAV, { ...DESKTOP_CAPS, maxTextureSize: 4096 }, 'phone'],
      ['WebGL1', DESKTOP_NAV, { ...DESKTOP_CAPS, isWebGL2: false }, 'phone'],
    ];
    for (const [name, nav, caps, want] of cases) expect(detectPreset(nav, caps).preset, name).toBe(want);
    expect(detectPreset().preset).toBe('laptop');
    expect(detectPreset({}, {}).reasons.length).toBeGreaterThan(0);
    for (const gpu of ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)', 'llvmpipe (LLVM 15.0.7, 256 bits)', 'Microsoft Basic Render Driver']) {
      const d = detectPreset({ ...DESKTOP_NAV, hardwareConcurrency: 64 }, { ...DESKTOP_CAPS, rendererString: gpu });
      expect(d.preset).toBe('phone');
      expect(d.reasons.join(' ')).toMatch(/software renderer/);
    }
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

  it('round-trips the user choice and tweaks (stored as the diff from the preset); URL overrides still win', () => {
    expect(diffFromPreset(presetSettings('desktop'))).toEqual({});
    expect(diffFromPreset(applyOverrides(presetSettings('desktop'), '?shadows=1&blod1=700'))).toEqual({ shadows: 1, buildingLod1: 700 });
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
    expect(resolveQuality({ search: '?q=desktop', storage }).settings).toEqual(presetSettings('desktop'));
    // saving untouched presets clears the tweak record; savePreset(null) forgets the choice
    saveSettings(storage, presetSettings('phone'));
    expect(storage.data[STORAGE_KEY_OVERRIDES]).toBeUndefined();
    savePreset(storage, null);
    expect(loadSavedPreset(storage)).toBeNull();
  });

  it('sanitises saved overrides (untrusted JSON): clamps, drops unknown keys, cannot pollute prototypes', () => {
    const storage = memoryStorage({ [STORAGE_KEY_PRESET]: 'laptop', [STORAGE_KEY_OVERRIDES]: JSON.stringify({ shadows: 99, drawDistance: 1e9, bogus: 1, preset: 'desktop', aa: 'smaa', rainParticles: 'lots' }) });
    const s = resolveQuality({ storage }).settings;
    expect(s.preset).toBe('laptop');
    expect(s.shadows).toBe(1);            // invalid option ignored
    expect(s.drawDistance).toBe(3000);    // clamped
    expect(s.aa).toBe('smaa');
    expect(s.rainParticles).toBe(presetSettings('laptop').rainParticles);
    expect((s as unknown as Record<string, unknown>).bogus).toBeUndefined();
    const evil = JSON.parse('{"__proto__":{"polluted":1},"constructor":"x","preset":"desktop","buildingLodDistances":"oops","shadows":2}');
    const e = applyOverrideMap(presetSettings('phone'), evil);
    expect(e.preset).toBe('phone');
    expect(e.shadows).toBe(2);
    expect(Array.isArray(e.buildingLodDistances)).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    for (const junk of [null, 5, 'x', [1, 2], undefined]) expect(applyOverrideMap(presetSettings('phone'), junk)).toEqual(presetSettings('phone'));
  });
});

describe('applyOverrides (URL)', () => {
  const base = presetSettings('desktop');

  it('switches individual features', () => {
    const s = applyOverrides(base, '?shadows=0&post=0&windows=off&rain=2000&players=low&lights=3&props=0.5&trees=60&lod=2&shadowmap=1024&tone=0');
    expect(s).toMatchObject({ shadows: 0, post: false, interiorWindows: false, rainParticles: 2000, remotePlayerDetail: 'low', maxDynamicLights: 3, propDensity: 0.5, treeImpostorDistance: 60, terrainLodBias: 2, shadowMapSize: 1024, toneMapping: false });
    expect(s.ao).toBe(true); // untouched
    expect(applyOverrides(presetSettings('phone'), '?post=1&bloom=true&aa=fxaa&ao=on&msaa=2&shadows=2')).toMatchObject({ post: true, bloom: true, aa: 'fxaa', ao: true, msaa: 2, shadows: 2 });
  });

  it('ignores garbage and clamps numbers', () => {
    const s = applyOverrides(base, '?shadows=banana&draw=-5&rain=1e99&msaa=3&players=godlike&props=NaN&bloom=maybe&unknown=1');
    expect(s).toMatchObject({ shadows: 2, drawDistance: 200, rainParticles: 20000, msaa: 4, remotePlayerDetail: 'high', propDensity: 1, bloom: true });
    expect(applyOverrides(base, '')).toEqual(base);
    const far = applyOverrides(presetSettings('laptop'), '?blod0=5000');
    expect(far.buildingLodDistances[0]).toBe(1000);
    expect(far.buildingLodDistances[2]).toBeGreaterThanOrEqual(1000);
  });

  it('res= fixes the pixel ratio and disables dynamic resolution; legacy aa=0 also turns off MSAA', () => {
    const s = applyOverrides(base, '?res=0.5');
    expect([s.pixelRatioMin, s.pixelRatioMax, s.dynamicResolution]).toEqual([0.5, 0.5, false]);
    expect(applyOverrides(base, '?res=9').pixelRatioMax).toBe(3);
    expect(applyOverrides(base, '?res=abc')).toEqual(base);
    const r = applyOverrides(base, '?resmin=1&resmax=1.25&dynres=1');
    expect([r.pixelRatioMin, r.pixelRatioMax]).toEqual([1, 1.25]);
    // max below the preset minimum drags the minimum down
    expect(applyOverrides(base, '?resmax=0.5').pixelRatioMin).toBe(0.5);
    const a = applyOverrides(base, '?aa=0');
    expect([a.aa, a.msaa]).toEqual(['none', 0]);
    expect(applyOverrides(base, '?aa=0&msaa=4').msaa).toBe(4);
    expect(parseOverrides('?aa=fxaa')).toEqual({ aa: 'fxaa' });
  });
});

describe('pixelRatioBounds', () => {
  it('caps the preset maximum by devicePixelRatio but honours a fixed ratio; sane for odd ratios', () => {
    expect(pixelRatioBounds(presetSettings('desktop'), 1)).toEqual({ min: 0.75, max: 1 });
    expect(pixelRatioBounds(presetSettings('desktop'), 3)).toEqual({ min: 0.75, max: 2 });
    expect(pixelRatioBounds(presetSettings('phone'), 3)).toEqual({ min: 0.5, max: 1.25 });
    expect(pixelRatioBounds(applyOverrides(presetSettings('laptop'), '?res=2'), 1)).toEqual({ min: 2, max: 2 });
    expect(pixelRatioBounds(applyOverrides(presetSettings('laptop'), '?dynres=0'), 2)).toEqual({ min: 1.5, max: 1.5 });
    expect(pixelRatioBounds(presetSettings('laptop'), NaN)).toEqual({ min: 0.6, max: 1 });
    expect(pixelRatioBounds(presetSettings('laptop'), 0.5).max).toBe(1); // zoomed-out browser: never below 1 as maximum
    const d = presetSettings('desktop');
    for (const dpr of [0, -2, Infinity, 1.25, 8]) {
      const b = pixelRatioBounds(d, dpr);
      expect(b.min).toBeGreaterThan(0);
      expect(b.min).toBeLessThanOrEqual(b.max);
      expect(b.max).toBeLessThanOrEqual(d.pixelRatioMax);
      expect(b.max).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('panel model', () => {
  it('sets features from DOM values and fires onChange with new settings only on a real change', () => {
    const events: { s: QualitySettings; key: string }[] = [];
    const initial = presetSettings('laptop');
    const model = createPanelModel(initial, (s, key) => events.push({ s, key }));
    expect(model.items.length).toBe(FEATURES.length);
    const item = (k: string) => model.items.find((i) => i.key === k)!;

    expect(model.isCustom()).toBe(false);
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
