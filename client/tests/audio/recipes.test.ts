import { describe, expect, it } from 'vitest';
import {
  COMBO_MAX_STEP, LOOP_NAMES, ONE_SHOT_NAMES, RECIPES, SOUND_NAMES, comboFrequency, comboSemitones,
  envelopeValue, isSoundName, landingFor, layerDuration, recipeDuration, variation, type Recipe, type SoundName,
} from '../../src/audio/recipes.ts';
import { AUDIO_EVENT_NAMES, EVENT_SOUNDS } from '../../src/audio/events.ts';
import { SURFACES, SURFACE_SOUND } from '../../src/audio/footsteps.ts';
import { BEDS } from '../../src/audio/director.ts';
import { makeRng } from '../../src/audio/util.ts';

describe('recipe tables (data contract)', () => {
  it('every recipe is well-formed, cheap and safe for WebAudio automation', () => {
    for (const name of SOUND_NAMES) {
      const r: Recipe = RECIPES[name];
      expect(['sfx', 'ambience', 'ui'], name).toContain(r.bus);
      expect(r.layers.length, name).toBeGreaterThan(0);
      expect(r.layers.length, `${name} layer budget`).toBeLessThanOrEqual(26);
      for (const l of r.layers) {
        expect(l.g > 0 && Number.isFinite(l.g), `${name} gain`).toBe(true);
        if (!['white', 'pink', 'brown'].includes(l.src)) expect(l.f! > 15 && l.f! < 16000, `${name} freq`).toBe(true);
        if (l.fEnd !== undefined) expect(l.fEnd > 0, `${name} fEnd`).toBe(true); // exponential ramps need > 0
        if (l.filter) { expect(l.filter.f > 0).toBe(true); if (l.filter.fEnd !== undefined) expect(l.filter.fEnd > 0).toBe(true); }
        if (l.env) { expect(l.env.a > 0, `${name} attack > 0 (no clicks)`).toBe(true); expect(l.env.r > 0).toBe(true); }
        for (const m of l.am ?? []) expect(m.depth > 0 && m.depth <= 1 && m.rate > 0, `${name} am`).toBe(true);
      }
      if (r.reverb) expect(r.reverb.send > 0 && r.reverb.send <= 1).toBe(true);
    }
    expect(isSoundName('nope')).toBe(false);
    expect(isSoundName('toString')).toBe(false); // prototype keys are not sounds
  });

  it('one-shots end, loops do not; loop grains are non-stealing one-shots', () => {
    expect(SOUND_NAMES.length).toBe(ONE_SHOT_NAMES.length + LOOP_NAMES.length);
    for (const name of ONE_SHOT_NAMES) {
      const r: Recipe = RECIPES[name];
      expect(r.loop, name).toBeFalsy();
      const d = recipeDuration(r);
      expect(d, name).toBeGreaterThan(0.01);
      expect(d, name).toBeLessThan(5);
      expect(r.grains, name).toBeUndefined();
    }
    for (const name of LOOP_NAMES) {
      const r: Recipe = RECIPES[name];
      expect(r.loop, name).toBe(true);
      expect(recipeDuration(r), name).toBe(Infinity);
      for (const l of r.layers) expect(l.env, `${name}: loop layers are continuous`).toBeUndefined();
      for (const g of r.grains ?? []) {
        expect(ONE_SHOT_NAMES as string[], `${name} grain ${g.sound}`).toContain(g.sound);
        expect(RECIPES[g.sound as SoundName].priority, `${g.sound} must never steal`).toBe(0);
        expect(g.rate).toBeGreaterThan(0);
      }
    }
    expect(layerDuration({ src: 'sine', f: 100, g: 1, at: 0.5, env: { a: 0.1, h: 0.2, r: 0.3 } })).toBeCloseTo(1.1, 9);
    expect(layerDuration({ src: 'sine', f: 100, g: 1 })).toBe(Infinity);
  });

  it('event, surface and bed lookup tables only reference real sounds of the right kind', () => {
    for (const e of AUDIO_EVENT_NAMES) expect(ONE_SHOT_NAMES as string[], e).toContain(EVENT_SOUNDS[e]);
    for (const s of SURFACES) expect(ONE_SHOT_NAMES as string[]).toContain(SURFACE_SOUND[s]);
    for (const b of BEDS) expect(LOOP_NAMES as string[]).toContain(b);
  });
});

it('envelopeValue: linear attack, flat hold, exponential (or linear) release to -60 dB, monotonic decay', () => {
  const env = { a: 0.01, h: 0.05, r: 0.2 };
  expect(envelopeValue(env, 0.8, -1)).toBe(0);
  expect(envelopeValue(env, 0.8, 0)).toBe(0);
  expect(envelopeValue(env, 0.8, 0.005)).toBeCloseTo(0.4, 9);
  expect(envelopeValue(env, 0.8, 0.01)).toBeCloseTo(0.8, 9);
  expect(envelopeValue(env, 0.8, 0.04)).toBeCloseTo(0.8, 9);
  expect(envelopeValue(env, 0.8, 0.06 + 0.1)).toBeCloseTo(0.8 * Math.sqrt(0.001), 9); // half-way = -30 dB
  expect(envelopeValue(env, 0.8, 0.2599)).toBeLessThan(0.8 * 0.0011);
  expect(envelopeValue(env, 0.8, 0.26)).toBe(0);
  let prev = Infinity;
  for (let t = 0.06; t < 0.3; t += 0.002) {
    const v = envelopeValue(env, 0.8, t);
    expect(v).toBeLessThanOrEqual(prev);
    prev = v;
  }
  expect(envelopeValue({ a: 0.01, r: 0.1, lin: true }, 1, 0.06)).toBeCloseTo(0.5, 9);
});

it('variation is deterministic, inside the recipe range, and always consumes two draws', () => {
  const r = RECIPES['step.grass'];
  const a = makeRng(42), b = makeRng(42), c = makeRng(43);
  const va = { pitch: 1, gain: 1 }, vb = { pitch: 1, gain: 1 }, vc = { pitch: 1, gain: 1 };
  let differs = false;
  for (let i = 0; i < 200; i++) {
    variation(r, a, va); variation(r, b, vb); variation(r, c, vc);
    expect(va).toEqual(vb);
    if (va.pitch !== vc.pitch) differs = true;
    expect(va.pitch).toBeGreaterThanOrEqual(Math.pow(2, -2.5 / 12) - 1e-9);
    expect(va.pitch).toBeLessThanOrEqual(Math.pow(2, 2.5 / 12) + 1e-9);
    expect(va.gain).toBeGreaterThanOrEqual(0.75 - 1e-9);
    expect(va.gain).toBeLessThanOrEqual(1.25 + 1e-9);
  }
  expect(differs).toBe(true);
  // recipes without vary are played exactly but keep the rng sequence stable
  const rng = makeRng(1), ref = makeRng(1);
  expect(variation(RECIPES['ui.tick'], rng, { pitch: 0, gain: 0 })).toEqual({ pitch: 1, gain: 1 });
  ref(); ref();
  expect(rng()).toBe(ref());
});

it('combo ladder rises through the major pentatonic from C5 and clamps two octaves up', () => {
  expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(comboSemitones)).toEqual([0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24]);
  for (let n = 1; n <= COMBO_MAX_STEP; n++) expect(comboFrequency(n)).toBeGreaterThan(comboFrequency(n - 1));
  expect(comboFrequency(0)).toBeCloseTo(523.25, 1);
  expect(comboFrequency(99)).toBeCloseTo(2093, 0);
  expect(comboSemitones(-3)).toBe(0);
  expect(comboSemitones(2.9)).toBe(4);
});

it('landingFor: soft below 7 m/s, hard above, louder with speed, sign-agnostic and capped', () => {
  const o = { name: 'move.landSoft' as SoundName, gain: 0 };
  expect(landingFor(2, o).name).toBe('move.landSoft');
  const g2 = o.gain;
  expect(landingFor(6, o).gain).toBeGreaterThan(g2);
  expect(landingFor(7, o).name).toBe('move.landHard');
  const g7 = o.gain;
  expect(landingFor(20, o).gain).toBeGreaterThan(g7);
  expect(landingFor(-12, o).name).toBe('move.landHard');
  expect(landingFor(1000, o).gain).toBeLessThanOrEqual(1.2);
  expect(landingFor(NaN, o).name).toBe('move.landSoft');
});
