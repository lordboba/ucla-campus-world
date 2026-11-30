import { describe, expect, it } from 'vitest';
import { WIND_FULL_SPEED, WIND_MIN_SPEED, windCutoff, windGain, windHiss } from '../../src/audio/wind.ts';
import { stepGain, stepInterval } from '../../src/audio/footsteps.ts';
import { SOFT_CLIP_CEILING, SOFT_CLIP_KNEE, fillImpulse, fillNoise, softClip, softClipCurve } from '../../src/audio/synth.ts';
import { analyse, fft, spectralCentroid } from '../../src/audio/analysis.ts';
import { clamp01, makeRng, midiHz, semis, smoothstep } from '../../src/audio/util.ts';

describe('wind curves', () => {
  it('gain is 0 at walking pace, 1 at full speed and monotonic in between', () => {
    expect(windGain(0)).toBe(0);
    expect(windGain(WIND_MIN_SPEED)).toBe(0);
    expect(windGain(WIND_FULL_SPEED)).toBe(1);
    expect(windGain(500)).toBe(1);
    let prev = -1;
    for (let v = 0; v <= 60; v += 0.25) {
      const g = windGain(v);
      expect(g).toBeGreaterThanOrEqual(prev);
      if (v > WIND_MIN_SPEED && v < WIND_FULL_SPEED) expect(g).toBeGreaterThan(prev); // strictly rising
      expect(g).toBeGreaterThanOrEqual(0); expect(g).toBeLessThanOrEqual(1);
      prev = g;
    }
  });
  it('a sprint is barely audible, a swing is loud', () => {
    expect(windGain(8)).toBeLessThan(0.12);
    expect(windGain(25)).toBeGreaterThan(0.4);
  });
  it('pitch rises with speed inside 280 Hz .. 2.1 kHz', () => {
    expect(windCutoff(0)).toBeCloseTo(280, 6);
    expect(windCutoff(WIND_FULL_SPEED)).toBeCloseTo(2100, 6);
    let prev = 0;
    for (let v = 0; v <= 60; v += 0.5) { const c = windCutoff(v); expect(c).toBeGreaterThanOrEqual(prev); prev = c; }
    expect(windHiss(0)).toBe(0);
    expect(windHiss(WIND_FULL_SPEED)).toBe(2);
    expect(windHiss(20)).toBeLessThan(windHiss(30));
  });
  it('is symmetric and survives garbage', () => {
    expect(windGain(-20)).toBe(windGain(20));
    expect(windGain(NaN)).toBe(0);
    expect(windCutoff(Infinity)).toBeCloseTo(280, 6); // non-finite speed = standing still
  });
});

describe('footstep cadence', () => {
  it('no steps when standing; faster pace = shorter interval, within human limits', () => {
    expect(stepInterval(0)).toBe(Infinity);
    expect(stepInterval(0.2)).toBe(Infinity);
    expect(stepInterval(NaN)).toBe(Infinity);
    expect(stepInterval(1.4)).toBeGreaterThan(0.45);  // stroll ~2 steps/s
    expect(stepInterval(1.4)).toBeLessThan(0.6);
    expect(stepInterval(6)).toBeLessThan(0.32);       // run
    let prev = Infinity;
    for (let v = 0.3; v < 30; v += 0.1) {
      const i = stepInterval(v);
      expect(i).toBeLessThanOrEqual(prev);
      expect(i).toBeGreaterThanOrEqual(0.22); expect(i).toBeLessThanOrEqual(0.75);
      prev = i;
    }
    expect(stepInterval(-6)).toBe(stepInterval(6));
  });
  it('gain grows with pace and is bounded', () => {
    expect(stepGain(0)).toBeCloseTo(0.35, 9);
    expect(stepGain(4)).toBeGreaterThan(stepGain(1.4));
    expect(stepGain(100)).toBe(1);
  });
});

describe('limiter curve', () => {
  it('is the identity below the knee and never reaches full scale', () => {
    expect(softClip(0.3)).toBe(0.3);
    expect(softClip(-SOFT_CLIP_KNEE)).toBe(-SOFT_CLIP_KNEE);
    expect(SOFT_CLIP_CEILING).toBeLessThan(0.95);
    for (const x of [0.71, 0.9, 1, 1.5, 100, Infinity]) {
      const y = softClip(x === Infinity ? 1e30 : x);
      expect(y).toBeLessThanOrEqual(SOFT_CLIP_CEILING + 1e-12);
      expect(y).toBeGreaterThan(SOFT_CLIP_KNEE);
      expect(softClip(-x === -Infinity ? -1e30 : -x)).toBeCloseTo(-y, 12);
    }
    expect(softClip(NaN)).toBe(0);
  });
  it('is monotonic and continuous across the knee', () => {
    const c = softClipCurve(1025);
    expect(c.length).toBe(1025);
    expect(c[512]).toBe(0);
    let max = 0;
    for (let i = 1; i < c.length; i++) {
      expect(c[i]).toBeGreaterThanOrEqual(c[i - 1]);
      expect(c[i] - c[i - 1]).toBeLessThan(2.01 / 1024); // slope <= 1: no jumps
      max = Math.max(max, Math.abs(c[i]));
    }
    expect(max).toBeLessThan(1);
    expect(max).toBeCloseTo(SOFT_CLIP_CEILING, 5);
  });
});

describe('noise and impulse generators', () => {
  it('noise is deterministic, finite, normalised and darker by colour', () => {
    const sr = 16000;
    const cents: Record<string, number> = {};
    for (const color of ['white', 'pink', 'brown'] as const) {
      const a = new Float32Array(sr), b = new Float32Array(sr);
      fillNoise(color, a, makeRng(5)); fillNoise(color, b, makeRng(5));
      expect(Array.from(a.subarray(0, 64))).toEqual(Array.from(b.subarray(0, 64)));
      const st = analyse(a, sr);
      expect(st.bad).toBe(0);
      expect(st.peak).toBeCloseTo(0.95, 5);
      expect(st.rms).toBeGreaterThan(0.1);
      cents[color] = st.centroid;
      let mean = 0; for (const v of a) mean += v;
      expect(Math.abs(mean / a.length), `${color} DC`).toBeLessThan(0.12);
    }
    expect(cents.white).toBeGreaterThan(3000);
    expect(cents.pink).toBeLessThan(cents.white * 0.7);
    expect(cents.brown).toBeLessThan(cents.pink * 0.5);
  });
  it('noise loops without a seam (the wrap-around step is no bigger than a normal step)', () => {
    const a = new Float32Array(20000);
    fillNoise('brown', a, makeRng(9));
    let maxStep = 0;
    for (let i = 1; i < a.length; i++) maxStep = Math.max(maxStep, Math.abs(a[i] - a[i - 1]));
    expect(Math.abs(a[0] - a[a.length - 1])).toBeLessThanOrEqual(maxStep * 1.5);
  });
  it('impulse has a pre-delay, decays by ~60 dB and ends at zero', () => {
    const sr = 8000, x = new Float32Array(sr * 2);
    fillImpulse(x, sr, 2, 0.02, [0.05], makeRng(3));
    for (let i = 0; i < 0.02 * sr - 1; i++) expect(x[i]).toBe(0);
    const rms = (from: number, to: number): number => { let s = 0; for (let i = from; i < to; i++) s += x[i] * x[i]; return Math.sqrt(s / (to - from)); };
    const early = rms(200, 1000), late = rms(sr * 2 - 1600, sr * 2 - 800);
    expect(early).toBeGreaterThan(0.05);
    expect(late).toBeLessThan(early * 0.01);
    expect(Math.abs(x[x.length - 1])).toBe(0);
    expect(analyse(x, sr).bad).toBe(0);
    expect(Math.abs(x[Math.floor(0.05 * sr)])).toBeGreaterThan(0.3); // the early echo
  });
});

describe('analysis', () => {
  const sine = (f: number, sr: number, n: number, amp = 0.5): Float32Array => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / sr));
  it('fft finds a pure tone', () => {
    const n = 256, re = sine(1000, 8000, n, 1), im = new Float32Array(n);
    fft(re, im);
    let best = 0;
    for (let k = 1; k < n / 2; k++) if (Math.hypot(re[k], im[k]) > Math.hypot(re[best], im[best])) best = k;
    expect(best).toBe(32); // 1000 Hz / (8000 / 256)
  });
  it('centroid of a sine is its frequency; a mix sits between', () => {
    const sr = 44100;
    expect(spectralCentroid(sine(200, sr, sr), sr)).toBeGreaterThan(150);
    expect(spectralCentroid(sine(200, sr, sr), sr)).toBeLessThan(260);
    expect(Math.abs(spectralCentroid(sine(3000, sr, sr), sr) - 3000)).toBeLessThan(40);
    const mix = sine(200, sr, sr); const hi = sine(4000, sr, sr);
    for (let i = 0; i < mix.length; i++) mix[i] += hi[i];
    const c = spectralCentroid(mix, sr);
    expect(c).toBeGreaterThan(1500); expect(c).toBeLessThan(2700);
    expect(spectralCentroid(new Float32Array(100), sr)).toBe(0); // shorter than a frame, silent
  });
  it('analyse reports peak, rms, duration and bad samples', () => {
    const sr = 8000, x = new Float32Array(sr);
    x.set(sine(440, sr, 2000, 0.5), 1000);
    const st = analyse(x, sr);
    expect(st.peak).toBeCloseTo(0.5, 2);
    expect(st.rms).toBeCloseTo(0.5 / Math.SQRT2 * Math.sqrt(2000 / 8000), 2);
    expect(st.duration).toBeCloseTo(3000 / sr, 2);
    expect(st.bad).toBe(0);
    x[10] = NaN; x[11] = Infinity;
    const bad = analyse(x, sr);
    expect(bad.bad).toBe(2);
    expect(Number.isFinite(bad.centroid)).toBe(true);
    expect(analyse(new Float32Array(0), sr)).toMatchObject({ peak: 0, rms: 0, duration: 0, bad: 0 });
  });
});

describe('util', () => {
  it('rng is deterministic, uniform-ish and in [0, 1)', () => {
    const a = makeRng(123), b = makeRng(123);
    let sum = 0;
    for (let i = 0; i < 5000; i++) { const v = a(); expect(v).toBe(b()); expect(v >= 0 && v < 1).toBe(true); sum += v; }
    expect(sum / 5000).toBeGreaterThan(0.47); expect(sum / 5000).toBeLessThan(0.53);
    expect(makeRng(0)()).toBe(makeRng(0)()); // seed 0 is remapped, still deterministic
  });
  it('notes and clamps', () => {
    expect(midiHz(69)).toBe(440);
    expect(midiHz(81)).toBeCloseTo(880, 9);
    expect(semis(12)).toBeCloseTo(2, 12);
    expect(clamp01(NaN)).toBe(0); expect(clamp01(2)).toBe(1); expect(clamp01(-1)).toBe(0);
    expect(smoothstep(0, 10, 5)).toBe(0.5);
    expect(smoothstep(10, 0, 2.5)).toBeGreaterThan(0.5); // falling edge
    expect(smoothstep(3, 3, 4)).toBe(1);
  });
});
