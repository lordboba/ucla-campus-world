import { describe, expect, it } from 'vitest';
import {
  COMBO_BASE_HZ, COMBO_MAX_STEP, LOOP_NAMES, ONE_SHOT_NAMES, RECIPES, SOUND_NAMES, comboFrequency, comboSemitones,
  envelopeValue, isSoundName, landingFor, layerDuration, recipeDuration, variation, type Recipe, type SoundName,
} from '../../src/audio/recipes.ts';
import { AUDIO_EVENT_NAMES, EVENT_SOUNDS } from '../../src/audio/events.ts';
import { SURFACES, SURFACE_SOUND } from '../../src/audio/footsteps.ts';
import { BEDS } from '../../src/audio/director.ts';
import { expectationFor } from '../../src/audio/verify.ts';
import { makeRng } from '../../src/audio/util.ts';

describe('recipe tables', () => {
  it('has every sound the brief asks for', () => {
    const need: SoundName[] = [
      'step.grass', 'step.concrete', 'step.brick', 'step.wood', 'step.tunnel', 'step.wet',
      'move.jump', 'move.landSoft', 'move.landHard', 'move.roll', 'loop.windRush',
      'grapple.fire', 'grapple.attach', 'grapple.creak', 'grapple.release', 'grapple.boost', 'grapple.combo',
      'ui.tick', 'ui.open', 'ui.close', 'ui.confirm', 'ui.error', 'ui.stamp', 'ui.fact',
      'quest.start', 'quest.objective', 'quest.complete', 'ui.countdown', 'ui.countdownGo',
      'medal.bronze', 'medal.silver', 'medal.gold',
      'amb.fountain', 'amb.fountainInverted', 'amb.sprinkler', 'amb.busIdle', 'world.busApproach', 'world.busDoor',
      'amb.lampHum', 'amb.birds', 'amb.crickets', 'amb.traffic', 'amb.rain', 'amb.rainRoof', 'world.thunder',
      'amb.crowd', 'world.cheer', 'sport.batCrack', 'sport.crowdOoh', 'sport.bbBounce', 'sport.bbSwish', 'sport.bbRim',
      'sport.kick', 'sport.doink',
      'room.classroom', 'room.corridor', 'room.dorm', 'room.dining', 'room.lab3420', 'room.tunnel', 'room.bus',
    ];
    for (const n of need) expect(isSoundName(n), n).toBe(true);
    expect(SOUND_NAMES.length).toBe(ONE_SHOT_NAMES.length + LOOP_NAMES.length);
    expect(isSoundName('nope')).toBe(false);
    expect(isSoundName('toString')).toBe(false);
  });

  it('every recipe is well-formed and cheap', () => {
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
  });

  it('one-shots end, loops do not', () => {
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
  });

  it('durations match the design intent', () => {
    expect(recipeDuration(RECIPES['ui.tick'])).toBeLessThan(0.05);
    expect(recipeDuration(RECIPES['grapple.fire'])).toBeLessThan(0.15);
    expect(recipeDuration(RECIPES['world.thunder'])).toBeGreaterThan(3);
    expect(recipeDuration(RECIPES['medal.gold'])).toBeGreaterThan(recipeDuration(RECIPES['medal.silver']));
    expect(recipeDuration(RECIPES['medal.silver'])).toBeGreaterThan(recipeDuration(RECIPES['medal.bronze']));
    expect(recipeDuration(RECIPES['move.landHard'])).toBeGreaterThan(recipeDuration(RECIPES['move.landSoft']));
    expect(layerDuration({ src: 'sine', f: 100, g: 1, at: 0.5, env: { a: 0.1, h: 0.2, r: 0.3 } })).toBeCloseTo(1.1, 9);
    expect(layerDuration({ src: 'sine', f: 100, g: 1 })).toBe(Infinity);
  });

  it('tunnel footsteps echo, the others are dry', () => {
    expect(RECIPES['step.tunnel'].reverb?.space).toBe('tunnel');
    expect(RECIPES['step.grass'].reverb).toBeUndefined();
    expect(RECIPES['grain.drip'].reverb?.space).toBe('tunnel');
  });

  it('lookup tables only reference real sounds, and every sound has a verification range', () => {
    for (const e of AUDIO_EVENT_NAMES) expect(ONE_SHOT_NAMES as string[], e).toContain(EVENT_SOUNDS[e]);
    for (const s of SURFACES) expect(ONE_SHOT_NAMES as string[]).toContain(SURFACE_SOUND[s]);
    for (const b of BEDS) expect(LOOP_NAMES as string[]).toContain(b);
    for (const n of SOUND_NAMES) {
      const e = expectationFor(n);
      expect(e.centroid[1], `${n} has an explicit centroid range`).toBeLessThan(16000);
      expect(e.centroid[0]).toBeLessThan(e.centroid[1]);
      expect(e.duration[0]).toBeLessThan(e.duration[1]);
    }
  });
});

describe('envelopeValue', () => {
  const env = { a: 0.01, h: 0.05, r: 0.2 };
  it('attack is linear, hold is flat, release is exponential to -60 dB', () => {
    expect(envelopeValue(env, 0.8, -1)).toBe(0);
    expect(envelopeValue(env, 0.8, 0)).toBe(0);
    expect(envelopeValue(env, 0.8, 0.005)).toBeCloseTo(0.4, 9);
    expect(envelopeValue(env, 0.8, 0.01)).toBeCloseTo(0.8, 9);
    expect(envelopeValue(env, 0.8, 0.04)).toBeCloseTo(0.8, 9);
    expect(envelopeValue(env, 0.8, 0.06 + 0.1)).toBeCloseTo(0.8 * Math.sqrt(0.001), 9); // half-way = -30 dB
    expect(envelopeValue(env, 0.8, 0.2599)).toBeLessThan(0.8 * 0.0011);
    expect(envelopeValue(env, 0.8, 0.26)).toBe(0);
    expect(envelopeValue(env, 0.8, NaN)).toBe(0);
  });
  it('never exceeds the peak and decays monotonically after the hold', () => {
    let prev = Infinity;
    for (let t = 0.06; t < 0.3; t += 0.002) {
      const v = envelopeValue(env, 0.8, t);
      expect(v).toBeLessThanOrEqual(0.8);
      expect(v).toBeLessThanOrEqual(prev);
      prev = v;
    }
  });
  it('linear release', () => {
    expect(envelopeValue({ a: 0.01, r: 0.1, lin: true }, 1, 0.06)).toBeCloseTo(0.5, 9);
  });
});

describe('variation', () => {
  it('is deterministic for a seed and stays inside the recipe range', () => {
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
  });
  it('recipes without vary are played exactly but still consume two draws (stable sequences)', () => {
    const rng = makeRng(1), ref = makeRng(1);
    const v = variation(RECIPES['ui.tick'], rng, { pitch: 0, gain: 0 });
    expect(v).toEqual({ pitch: 1, gain: 1 });
    ref(); ref();
    expect(rng()).toBe(ref());
  });
});

describe('combo ladder', () => {
  it('rises through the major pentatonic scale, octave by octave', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(comboSemitones)).toEqual([0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24]);
    for (let n = 1; n <= COMBO_MAX_STEP; n++) expect(comboFrequency(n)).toBeGreaterThan(comboFrequency(n - 1));
  });
  it('starts on C5 and clamps two octaves up', () => {
    expect(COMBO_BASE_HZ).toBeCloseTo(523.25, 1);
    expect(comboFrequency(0)).toBeCloseTo(523.25, 1);
    expect(comboFrequency(5)).toBeCloseTo(1046.5, 1);
    expect(comboFrequency(99)).toBeCloseTo(2093, 0);
    expect(comboSemitones(-3)).toBe(0);
    expect(comboSemitones(NaN)).toBe(0);
    expect(comboSemitones(2.9)).toBe(4);
  });
});

describe('landingFor', () => {
  it('soft below 7 m/s, hard above, louder with speed', () => {
    const o = { name: 'move.landSoft' as SoundName, gain: 0 };
    expect(landingFor(2, o).name).toBe('move.landSoft');
    const g2 = o.gain;
    expect(landingFor(6, o).gain).toBeGreaterThan(g2);
    expect(landingFor(7, o).name).toBe('move.landHard');
    const g7 = o.gain;
    expect(landingFor(20, o).gain).toBeGreaterThan(g7);
    expect(landingFor(-12, o).name).toBe('move.landHard'); // sign-agnostic
    expect(landingFor(1000, o).gain).toBeLessThanOrEqual(1.2);
    expect(landingFor(NaN, o).name).toBe('move.landSoft');
  });
});
