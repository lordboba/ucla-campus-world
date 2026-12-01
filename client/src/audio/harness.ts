// Standalone dev harness for the audio module (client/harness/audio.html). Not part of the game bundle.
// A soundboard for every recipe, sliders for the AmbienceDirector state, the settings widget, and
// the OfflineAudioContext verification that Playwright runs (window.__audioVerify()).

import '../ui/styles.css';
import '../ui/gameplay.css';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import {
  BEDS, LOOP_NAMES, ONE_SHOT_NAMES, SURFACES, createAudio, createAudioSettings, landingFor, stepInterval, windCutoff, windGain,
  type AmbienceState, type IndoorKind, type LoopHandle, type LoopName, type OneShotName, type Surface,
} from './index.ts';
import { verifyAll, verifyLimiter, type VerifyRow } from './verify.ts';

const q = new URLSearchParams(location.search);
const preset = (['phone', 'laptop', 'desktop'].includes(q.get('preset') ?? '') ? q.get('preset') : 'laptop') as QualityPreset;
const kit = createAudio({ preset });
const { engine, director, footsteps, wind } = kit;
engine.installUnlock();

const app = document.getElementById('app')!;
const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const cols = h('div', 'cols'); app.append(cols);
const left = h('div'), right = h('div'); cols.append(left, right);
const card = (parent: HTMLElement, title: string): HTMLElement => { const c = h('div', 'card'); c.append(h('h2', '', title)); parent.append(c); return c; };

// ---- one-shots --------------------------------------------------------------------------------
let combo = 0;
const landTmp = { name: 'move.landSoft' as OneShotName | LoopName, gain: 1 };
function fire(name: OneShotName): void {
  engine.unlock();
  if (name === 'grapple.combo') { engine.play(name, { note: combo }); combo = (combo + 1) % 11; return; }
  engine.play(name);
}
{
  const c = card(left, 'One-shots (every recipe)');
  const groups = new Map<string, OneShotName[]>();
  for (const n of ONE_SHOT_NAMES) { const g = n.split('.')[0]; if (!groups.has(g)) groups.set(g, []); groups.get(g)!.push(n); }
  for (const [g, names] of groups) {
    const row = h('div', 'grp'); row.append(h('span', '', g));
    for (const n of names) {
      const b = h('button', 'ab', n.split('.')[1] + (n === 'grapple.combo' ? ' (ladder)' : ''));
      b.dataset.sound = n;
      b.addEventListener('click', () => fire(n));
      row.append(b);
    }
    c.append(row);
  }
  const row = h('div', 'grp'); row.append(h('span', '', 'land by v'));
  for (const v of [2, 5, 8, 14, 22]) {
    const b = h('button', 'ab', `${v} m/s`);
    b.addEventListener('click', () => { engine.unlock(); const l = landingFor(v, landTmp); engine.play(l.name as OneShotName, { gain: l.gain }); });
    row.append(b);
  }
  c.append(row);
}

// ---- loops ------------------------------------------------------------------------------------
{
  const c = card(left, 'Loops / beds (toggle; the director below drives the same beds automatically)');
  const row = h('div', 'grp');
  const live = new Map<LoopName, LoopHandle>();
  for (const n of LOOP_NAMES) {
    const b = h('button', 'ab', n);
    b.dataset.loop = n;
    b.addEventListener('click', () => {
      engine.unlock();
      const cur = live.get(n);
      if (cur) { cur.stop(0.4); live.delete(n); b.classList.remove('on'); return; }
      const hd = engine.startLoop(n, { gain: 1, fade: 0.3 });
      if (hd) { live.set(n, hd); b.classList.add('on'); }
    });
    row.append(b);
  }
  c.append(row);
}

// ---- director state ---------------------------------------------------------------------------
const state: AmbienceState = {
  zone: 'ucla', indoor: null, timeOfDay: 35, weather: { condition: 'clear', precipMmH: 0, windSpeedMs: 3 },
  nearWater: 80, waterKind: 'basin', speed: 0, heightAboveGround: 0, crowd: 0, edgeDistance: 300,
};
let directorOn = false;
let walking = false;
let surface: Surface = 'concrete';
const bedRows: Array<{ row: HTMLElement; bar: HTMLElement; val: HTMLElement }> = [];
{
  const c = card(right, 'AmbienceDirector state');
  const slider = (label: string, min: number, max: number, step: number, value: number, unit: string, set: (v: number) => void): void => {
    const row = h('div', 'row');
    const input = h('input'); input.type = 'range'; input.min = String(min); input.max = String(max); input.step = String(step); input.value = String(value);
    input.dataset.k = label;
    const out = h('output', '', `${value}${unit}`);
    input.addEventListener('input', () => { const v = Number(input.value); out.textContent = `${v}${unit}`; set(v); });
    row.append(h('label', '', label), input, out); c.append(row);
  };
  const select = (label: string, options: readonly string[], value: string, set: (v: string) => void): void => {
    const row = h('div', 'row');
    const s = h('select'); s.dataset.k = label;
    for (const o of options) { const op = h('option', '', o); op.value = o; s.append(op); }
    s.value = value;
    s.addEventListener('change', () => set(s.value));
    row.append(h('label', '', label), s, h('span')); c.append(row);
  };
  const tog = h('button', 'ab', 'Director: off'); tog.id = 'director-toggle';
  tog.addEventListener('click', () => {
    engine.unlock(); directorOn = !directorOn;
    tog.textContent = `Director: ${directorOn ? 'on' : 'off'}`; tog.classList.toggle('on', directorOn);
    if (!directorOn) director.stop(0.4);
  });
  const g = h('div', 'grp'); g.append(tog); c.append(g);
  slider('sun elevation', -30, 70, 1, state.timeOfDay, '°', (v) => { state.timeOfDay = v; });
  select('condition', ['clear', 'partly-cloudy', 'cloudy', 'overcast', 'fog', 'drizzle', 'rain', 'thunderstorm'], 'clear', (v) => { state.weather.condition = v; });
  slider('rain', 0, 20, 0.5, 0, ' mm/h', (v) => { state.weather.precipMmH = v; });
  slider('wind', 0, 20, 0.5, 3, ' m/s', (v) => { state.weather.windSpeedMs = v; });
  select('indoor', ['outdoors', 'classroom', 'corridor', 'dorm', 'dining', 'lab3420', 'tunnel', 'bus'], 'outdoors', (v) => { state.indoor = v === 'outdoors' ? null : (v as IndoorKind); });
  slider('player speed', 0, 50, 0.5, 0, ' m/s', (v) => { state.speed = v; });
  slider('height', 0, 80, 1, 0, ' m', (v) => { state.heightAboveGround = v; });
  slider('near water', 0, 80, 1, 80, ' m', (v) => { state.nearWater = v; });
  select('water kind', ['basin', 'inverted'], 'basin', (v) => { state.waterKind = v as 'basin' | 'inverted'; });
  slider('crowd', 0, 1, 0.05, 0, '', (v) => { state.crowd = v; });
  slider('edge distance', 0, 300, 5, 300, ' m', (v) => { state.edgeDistance = v; });

  const b = card(right, 'Bed levels (director targets)');
  for (const name of BEDS) {
    const row = h('div', 'bed'); const bar = h('i'); const wrap = h('div'); wrap.append(bar); const val = h('span', '', '0');
    row.append(h('b', '', name), wrap, val); b.append(row); bedRows.push({ row, bar, val });
  }

  const f = card(right, 'Footsteps + wind rush (use "player speed")');
  const fg = h('div', 'grp');
  const walk = h('button', 'ab', 'Auto-walk: off'); walk.id = 'walk-toggle';
  walk.addEventListener('click', () => { engine.unlock(); walking = !walking; walk.textContent = `Auto-walk: ${walking ? 'on' : 'off'}`; walk.classList.toggle('on', walking); });
  fg.append(walk);
  for (const s of SURFACES) {
    const sb = h('button', 'ab', s);
    sb.addEventListener('click', () => { engine.unlock(); surface = s; footsteps.step(s, 1); });
    fg.append(sb);
  }
  f.append(fg);
  const wetRow = h('div', 'row'); const wet = h('input'); wet.type = 'range'; wet.min = '0'; wet.max = '1'; wet.step = '0.05'; wet.value = '0';
  const wetOut = h('output', '', '0');
  wet.addEventListener('input', () => { footsteps.wetness = Number(wet.value); wetOut.textContent = wet.value; });
  wetRow.append(h('label', '', 'wetness'), wet, wetOut); f.append(wetRow);
  const info = h('div', '', ''); info.id = 'wind-info'; info.style.opacity = '0.8'; f.append(info);

  const s = card(right, 'createAudioSettings(engine) — the menu widget');
  s.append(createAudioSettings(engine).el);
}

// ---- verification -----------------------------------------------------------------------------
const vcard = card(left, 'Offline verification (OfflineAudioContext render of every recipe through the limiter)');
const vbtn = h('button', 'ab', 'Run verification'); vbtn.id = 'verify-run';
const vsum = h('div', '', 'not run yet'); vsum.id = 'verify-summary';
const vtable = h('table');
vcard.append(vbtn, vsum, vtable);
let verifying: Promise<{ rows: VerifyRow[]; limiter: { peak: number; bad: number; voices: number } }> | null = null;
function runVerify(): Promise<{ rows: VerifyRow[]; limiter: { peak: number; bad: number; voices: number } }> {
  if (verifying) return verifying;
  vtable.innerHTML = '<tr><th>sound</th><th>peak</th><th>rms</th><th>dur s</th><th>nominal</th><th>centroid Hz</th><th>expected Hz</th><th>result</th></tr>';
  vsum.textContent = 'rendering ...';
  verifying = (async () => {
    const rows = await verifyAll((r) => {
      const tr = h('tr', r.ok ? 'good' : 'bad');
      const cells = [r.name, r.peak.toFixed(3), r.rms.toFixed(4), r.duration.toFixed(2), r.nominal.toFixed(2), r.centroid.toFixed(0), `${r.expect.centroid[0]}–${r.expect.centroid[1]}`, r.ok ? 'ok' : r.problems.join('; ')];
      for (const t of cells) tr.append(h('td', '', t));
      vtable.append(tr);
    });
    const limiter = await verifyLimiter();
    const bad = rows.filter((r) => !r.ok).length;
    vsum.textContent = `${rows.length - bad}/${rows.length} sounds pass · limiter stress: ${limiter.voices} loud voices + 3 beds -> peak ${limiter.peak.toFixed(3)} (${limiter.peak < 1 && limiter.bad === 0 ? 'no clipping' : 'CLIPS'})`;
    vsum.style.color = bad === 0 && limiter.peak < 1 ? '#8fe38f' : '#ffb3a1';
    verifying = null;
    return { rows, limiter };
  })();
  return verifying;
}
vbtn.addEventListener('click', () => { void runVerify(); });

// ---- scope + frame loop -----------------------------------------------------------------------
const canvas = document.getElementById('scope') as HTMLCanvasElement;
const g2 = canvas.getContext('2d')!;
const statusEl = document.getElementById('status')!;
const windInfo = document.getElementById('wind-info')!;
let analyser: AnalyserNode | null = null;
let wave: Uint8Array<ArrayBuffer> | null = null, spec: Uint8Array<ArrayBuffer> | null = null;
let peakHold = 0;
let last = performance.now();
let uiAcc = 0;

function frame(t: number): void {
  const dt = Math.min(0.1, (t - last) / 1000); last = t;
  engine.setListener(0, 1.7, 0, 0, 0, -1);
  engine.update(dt);
  wind.setSpeed(state.speed);
  if (directorOn) director.update(state, dt);
  if (walking) footsteps.update(dt, Math.min(state.speed, 11), true, surface);

  if (!analyser && engine.output && engine.context) {
    analyser = engine.context.createAnalyser();
    analyser.fftSize = 1024;
    engine.output.connect(analyser);
    wave = new Uint8Array(analyser.fftSize); spec = new Uint8Array(analyser.frequencyBinCount);
  }
  const W = canvas.width, H = canvas.height;
  g2.fillStyle = '#091320'; g2.fillRect(0, 0, W, H);
  if (analyser && wave && spec) {
    analyser.getByteFrequencyData(spec);
    g2.fillStyle = 'rgba(39,116,174,0.75)';
    const bins = 256, bw = (W - 70) / bins;
    for (let i = 0; i < bins; i++) { const v = spec[i] / 255; g2.fillRect(i * bw, H - v * H, Math.max(1, bw - 1), v * H); }
    analyser.getByteTimeDomainData(wave);
    g2.strokeStyle = '#ffd100'; g2.lineWidth = 1.5; g2.beginPath();
    let pk = 0;
    for (let i = 0; i < wave.length; i++) {
      const v = (wave[i] - 128) / 128; if (Math.abs(v) > pk) pk = Math.abs(v);
      const x = (i / (wave.length - 1)) * (W - 70), y = H / 2 - v * (H / 2 - 4);
      if (i === 0) g2.moveTo(x, y); else g2.lineTo(x, y);
    }
    g2.stroke();
    peakHold = Math.max(pk, peakHold - dt * 0.6);
    g2.fillStyle = '#16283c'; g2.fillRect(W - 50, 8, 30, H - 16);
    g2.fillStyle = peakHold > 0.93 ? '#ff7a5c' : '#8fe38f'; g2.fillRect(W - 50, 8 + (1 - peakHold) * (H - 16), 30, peakHold * (H - 16));
    g2.fillStyle = '#f3f6fa'; g2.font = '11px system-ui'; g2.fillText('peak', W - 48, H - 2);
  } else {
    g2.fillStyle = '#7f93a8'; g2.font = '14px system-ui'; g2.fillText(engine.available ? 'audio locked — click any button' : 'WebAudio is not available in this browser', 16, H / 2);
  }

  uiAcc += dt;
  if (uiAcc > 0.2) {
    uiAcc = 0;
    statusEl.textContent = `preset ${preset} · context ${engine.context ? engine.context.state : 'none'} · voices ${engine.activeVoices}/${engine.voiceCap} · loops ${engine.activeLoops}/${engine.budget.loops} · master ${Math.round(engine.getVolume('master') * 100)}%${engine.muted ? ' (muted)' : ''}`;
    for (let i = 0; i < BEDS.length; i++) {
      const v = directorOn ? director.targets[i] : 0;
      bedRows[i].bar.style.width = `${Math.round(v * 100)}%`;
      bedRows[i].val.textContent = v.toFixed(2);
      bedRows[i].row.classList.toggle('playing', directorOn && director.playing(BEDS[i]));
    }
    const iv = stepInterval(state.speed);
    windInfo.textContent = `wind rush gain ${windGain(state.speed).toFixed(2)} · cutoff ${windCutoff(state.speed).toFixed(0)} Hz · step every ${iv === Infinity ? '—' : iv.toFixed(2) + ' s'}`;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

Object.assign(window, { __audio: kit, __audioVerify: runVerify, __audioState: state });
if (q.get('verify') === '1') void runVerify();
