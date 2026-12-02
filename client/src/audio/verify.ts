// Offline verification (browser only): renders every recipe through the REAL engine graph
// (buses -> compressor -> soft-clip limiter) into an OfflineAudioContext and measures it.
// Nobody can listen in CI, so the harness + Playwright assert these numbers instead.

import { AudioEngine } from './engine.ts';
import { analyse, type SignalStats } from './analysis.ts';
import { LOOP_NAMES, ONE_SHOT_NAMES, RECIPES, recipeDuration, type LoopName, type OneShotName, type SoundName } from './recipes.ts';

export interface Expectation { centroid: [number, number]; duration: [number, number] }

const LOOP_RENDER_SECONDS = 4;
/**
 * One-shots start this long after t = 0. Chromium's DynamicsCompressorNode starts fully closed and
 * opens over ~0.25 s after the context is created (measured: a burst at 4 ms renders at 21%, at 50 ms
 * at 55%, from 0.3 s on at 100% of its steady level). Measuring earlier than that under-reports every
 * short sound, so the verifier waits for the compressor to settle, as it is during play.
 */
export const VERIFY_LEAD = 0.4;
const LEAD = VERIFY_LEAD;

/** Spectral-centroid ranges (Hz) that encode the design intent: thuds low, sparkles high. */
const CENTROID: Partial<Record<SoundName, [number, number]>> = {
  'step.grass': [300, 1600], 'step.concrete': [300, 2600], 'step.brick': [400, 3000], 'step.wood': [80, 1200],
  'step.tunnel': [200, 2400], 'step.wet': [1800, 5000],
  'move.jump': [200, 2500], 'move.landSoft': [40, 400], 'move.landHard': [40, 700], 'move.roll': [150, 1500],
  'grapple.fire': [2000, 9000], 'grapple.attach': [50, 700], 'grapple.creak': [300, 2000], 'grapple.release': [400, 3000],
  'grapple.boost': [1500, 8000], 'grapple.combo': [450, 1400],
  'ui.tick': [1500, 2400], 'ui.open': [350, 1500], 'ui.close': [350, 900], 'ui.confirm': [600, 2000], 'ui.error': [150, 900],
  'ui.stamp': [50, 1200], 'ui.fact': [700, 3500], 'quest.start': [400, 1600], 'quest.objective': [600, 2500],
  'quest.complete': [400, 2200], 'ui.countdown': [800, 1000], 'ui.countdownGo': [1200, 1800],
  'medal.bronze': [300, 2500], 'medal.silver': [300, 3000], 'medal.gold': [300, 3500],
  'world.thunder': [20, 400], 'world.cheer': [600, 3000], 'world.busDoor': [1500, 9000], 'world.busApproach': [40, 600],
  'sport.batCrack': [500, 3500], 'sport.crowdOoh': [200, 900], 'sport.bbBounce': [60, 900], 'sport.bbSwish': [1800, 6000],
  'sport.bbRim': [500, 3500], 'sport.kick': [40, 700], 'sport.doink': [200, 1500],
  'grain.birdA': [2800, 5000], 'grain.birdB': [1800, 3000], 'grain.birdC': [4300, 5700], 'grain.drip': [900, 2200],
  'grain.relay': [1200, 4500], 'grain.teletype': [600, 3000], 'grain.dish': [2000, 8000], 'grain.patter': [3500, 7000],
  'grain.roofTap': [150, 1500], 'grain.crow': [500, 3000], 'grain.parrots': [1200, 4500], 'grain.helicopter': [20, 400],
  'world.powellBells': [300, 2500],
  'loop.windRush': [200, 2500], 'amb.birds': [1800, 5500], 'amb.crickets': [3600, 5000], 'amb.traffic': [30, 500],
  'amb.wind': [80, 900], 'amb.rain': [800, 9000], 'amb.rainRoof': [150, 1500], 'amb.fountain': [700, 4500],
  'amb.fountainInverted': [60, 1800], 'amb.sprinkler': [5000, 13000], 'amb.busIdle': [30, 300], 'amb.lampHum': [100, 300],
  'amb.crowd': [200, 1500], 'room.classroom': [30, 600], 'room.corridor': [30, 300], 'room.dorm': [30, 300],
  'room.dining': [200, 1500], 'room.lab3420': [300, 3000], 'room.tunnel': [30, 1500], 'room.bus': [25, 250],
};

export function expectationFor(name: SoundName): Expectation {
  const r = RECIPES[name];
  const d = r.loop ? LOOP_RENDER_SECONDS : recipeDuration(r);
  // one-shots: audible for at least 30% of the nominal envelope (exponential tails drop under -60 dBFS
  // early), at most nominal + reverb tail + compressor latency. Loops must sound to the end.
  const tail = r.reverb ? (r.reverb.space === 'tunnel' ? 3 : 1) : 0.05;
  return {
    centroid: CENTROID[name] ?? [20, 16000],
    duration: r.loop ? [LOOP_RENDER_SECONDS - 0.2, LOOP_RENDER_SECONDS + 0.01] : [Math.max(0.008, d * 0.3), d + tail + 0.05],
  };
}

export interface VerifyRow extends SignalStats { name: SoundName; kind: 'one-shot' | 'loop'; nominal: number; expect: Expectation; problems: string[]; ok: boolean }

type OfflineCtor = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;

/** Render one sound (default settings, volumes at 1) and return its mono mix. */
export async function renderSound(name: SoundName, sampleRate = 44100, opts?: { gain?: number; note?: number }): Promise<Float32Array> {
  const g = globalThis as unknown as { OfflineAudioContext?: OfflineCtor; webkitOfflineAudioContext?: OfflineCtor };
  const Ctor = g.OfflineAudioContext ?? g.webkitOfflineAudioContext;
  if (!Ctor) throw new Error('OfflineAudioContext is not available');
  const r = RECIPES[name];
  const seconds = r.loop ? LOOP_RENDER_SECONDS : LEAD + recipeDuration(r) + (r.reverb ? (r.reverb.space === 'tunnel' ? 3 : 1.1) : 0.15);
  const ctx = new Ctor(2, Math.ceil(seconds * sampleRate), sampleRate);
  const engine = new AudioEngine({ context: ctx, preset: 'desktop', storage: null, seed: 12345, voices: 512 });
  for (const ch of ['master', 'sfx', 'ambience', 'ui'] as const) engine.setVolume(ch, 1);
  if (r.loop) {
    engine.startLoop(name as LoopName, { gain: opts?.gain ?? 1, fade: 0 });
    engine.scheduleAhead(seconds);
  } else {
    engine.play(name as OneShotName, { ...opts, delay: LEAD });
  }
  const buf = await ctx.startRendering();
  const l = buf.getChannelData(0), rr = buf.getChannelData(1);
  const skip = r.loop ? 0 : Math.floor(LEAD * sampleRate);
  const mono = new Float32Array(l.length - skip);
  for (let i = skip; i < l.length; i++) mono[i - skip] = (l[i] + rr[i]) * 0.5;
  // stereo peaks matter for clipping: keep the larger channel's extreme in the mono signal's stats
  let peak = 0;
  for (let i = 0; i < l.length; i++) { const a = Math.max(Math.abs(l[i]), Math.abs(rr[i])); if (a > peak) peak = a; }
  (mono as Float32Array & { stereoPeak?: number }).stereoPeak = peak;
  engine.dispose();
  return mono;
}

export async function verifySound(name: SoundName, sampleRate = 44100): Promise<VerifyRow> {
  const r = RECIPES[name];
  const x = await renderSound(name, sampleRate);
  const st = analyse(x, sampleRate);
  st.peak = Math.max(st.peak, (x as Float32Array & { stereoPeak?: number }).stereoPeak ?? 0);
  const expect = expectationFor(name);
  const problems: string[] = [];
  if (st.bad > 0) problems.push(`${st.bad} NaN samples`);
  if (!(st.rms > 1e-4) || !(st.peak > (r.loop ? 0.002 : 0.01))) problems.push('silent');
  if (!(st.peak < 1)) problems.push(`clips (peak ${st.peak.toFixed(3)})`);
  if (st.duration < expect.duration[0] || st.duration > expect.duration[1]) problems.push(`duration ${st.duration.toFixed(2)} outside ${expect.duration[0].toFixed(2)}..${expect.duration[1].toFixed(2)}`);
  if (st.centroid < expect.centroid[0] || st.centroid > expect.centroid[1]) problems.push(`centroid ${st.centroid.toFixed(0)} outside ${expect.centroid[0]}..${expect.centroid[1]}`);
  return { name, kind: r.loop ? 'loop' : 'one-shot', nominal: r.loop ? LOOP_RENDER_SECONDS : recipeDuration(r), expect, problems, ok: problems.length === 0, ...st };
}

/** Verify every recipe. `onRow` lets the harness fill its table progressively. */
export async function verifyAll(onRow?: (row: VerifyRow) => void): Promise<VerifyRow[]> {
  const rows: VerifyRow[] = [];
  for (const name of [...ONE_SHOT_NAMES, ...LOOP_NAMES] as SoundName[]) {
    const row = await verifySound(name);
    rows.push(row);
    onRow?.(row);
  }
  return rows;
}

/** Stress test for the limiter: many loud sounds at once must still stay below full scale. */
export async function verifyLimiter(sampleRate = 44100): Promise<{ peak: number; bad: number; voices: number }> {
  const g = globalThis as unknown as { OfflineAudioContext?: OfflineCtor };
  if (!g.OfflineAudioContext) throw new Error('OfflineAudioContext is not available');
  const ctx = new g.OfflineAudioContext(2, sampleRate * 3, sampleRate);
  const engine = new AudioEngine({ context: ctx, preset: 'desktop', storage: null, seed: 7, voices: 64 });
  for (const ch of ['master', 'sfx', 'ambience', 'ui'] as const) engine.setVolume(ch, 1);
  const loud: OneShotName[] = ['move.landHard', 'grapple.attach', 'ui.stamp', 'world.thunder', 'sport.kick', 'sport.batCrack', 'medal.gold', 'quest.complete'];
  let voices = 0;
  for (let k = 0; k < 4; k++) for (const n of loud) if (engine.play(n, { gain: 1.5, delay: k * 0.05 }) >= 0) voices++;
  engine.startLoop('amb.rain', { fade: 0 }); engine.startLoop('amb.fountainInverted', { fade: 0 }); engine.startLoop('loop.windRush', { fade: 0 });
  const buf = await ctx.startRendering();
  let peak = 0, bad = 0;
  for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (!Number.isFinite(a)) bad++; else if (a > peak) peak = a; } }
  engine.dispose();
  return { peak, bad, voices };
}
