// Standalone dev harness for the first-minute intro (client/harness/intro.html). Not part of the game bundle.
// Fake game events come from the panel buttons; URL params jump straight to a state for screenshots.

import { h } from '../ui/dom.ts';
import { INTRO_STEPS, IntroExperience, MemoryStore, showTip, spawnShot, TIP_TEXT, type IntroEvent, type IntroStepId, type TipId } from './index.ts';

const q = new URLSearchParams(location.search);
const ui = document.getElementById('ui') as HTMLDivElement;
const rows = document.getElementById('harness-rows') as HTMLDivElement, logEl = document.getElementById('harness-log') as HTMLDivElement;
if (q.has('clean')) document.body.classList.add('clean');
const device = q.get('device') === 'touch' ? 'touch' : 'keyboard';
const log = (s: string): void => { logEl.textContent = `${s}\n${logEl.textContent ?? ''}`.slice(0, 1200); };

// stand-in touch controls (same markup/classes as ui/touchControls.ts) so overlap can be judged on phones
if (device === 'touch') {
  ui.classList.add('touch-ui');
  ui.append(h('div', { class: 'touch' }, h('div', { class: 'touch-stick' }, h('div', { class: 'touch-knob' })),
    h('div', { class: 'touch-buttons' }, h('button', { type: 'button' }, 'Run'), h('button', { type: 'button' }, 'Jump'), h('button', { type: 'button', id: 'fake-touch-map' }, 'Map'), h('button', { type: 'button' }, 'Use'))));
}

// localStorage by default (persistence can be tried by reloading); ?fresh=1 uses a throw-away store
const store = q.get('fresh') === '0' ? undefined : new MemoryStore();
const intro = new IntroExperience({
  root: ui, store, device, bindInput: !q.has('step') && !q.has('device'), reducedMotion: q.has('reduced') ? true : undefined,
  hooks: {
    sfx: (id) => log(`sfx ${id}`),
    beacon: (pos) => log(pos ? `beacon ON at ${pos.x}, ${pos.y}, ${pos.z}` : 'beacon off'),
    pulseMapButton: (on) => { document.getElementById('fake-map')?.classList.toggle('map-pulse', on); document.getElementById('fake-touch-map')?.classList.toggle('map-pulse', on); log(`map pulse ${on}`); },
    onCard: () => log('card opened (integrator: exit pointer lock)'),
    onSuggestion: (id) => log(`SUGGESTION ${id} (integrator: set waypoint / start activity)`),
    onDone: (reason) => log(`done: ${reason} · seen=${intro.seen}`),
  },
});
intro.setAnchorHint({ x: -70, y: 14, z: -6 });

const shot = spawnShot([-94.2, -0.3], [
  { name: 'Bruin Bear', x: -93.4, z: 6.5, height: 2, weight: 3 }, { name: 'Pauley Pavilion', x: -256, z: 68.5, height: 25, weight: 1.5 },
  { name: 'Royce Hall', x: 165.1, z: -204.8, height: 40, weight: 2 }], { aspect: innerWidth / innerHeight });
log(`spawnShot: yaw ${(shot.yaw * 180 / Math.PI).toFixed(0)} deg, pitch ${shot.pitch.toFixed(2)}, in view: ${shot.inView.join(' + ')}`);

const row = (label: string, buttons: [string, () => void][]): void => {
  const r = h('div', { class: 'row' }, h('span', { class: 'lbl' }, label));
  for (const [text, fn] of buttons) { const b = h('button', { type: 'button' }, text); b.addEventListener('click', fn); r.append(b); }
  rows.append(r);
};
const ev = (e: IntroEvent) => (): void => { intro.feed(e); };
row('flow', [['first visit (maybeStart)', () => log(`maybeStart -> ${intro.maybeStart()}`)], ['replay', () => intro.replay()], ['skip', () => intro.skip()]]);
row('fake game events', [['look 0.5 rad', ev({ type: 'looked', radians: 0.5 })], ['move 1.5 m', ev({ type: 'moved', metres: 1.5 })], ['sprint 0.5 s', ev({ type: 'sprinted', seconds: 0.5 })],
  ['jump', ev({ type: 'jumped' })], ['grapple attach', ev({ type: 'grappleAttached' })], ['swing release', ev({ type: 'swingReleased' })], ['map opened', ev({ type: 'mapOpened' })], ['interacted', ev({ type: 'interacted' })]]);
row('device', [['keyboard', () => intro.noteInput('key', performance.now())], ['touch', () => intro.noteInput('touch', performance.now())]]);
row('tips (45 s rate limit)', (Object.keys(TIP_TEXT) as TipId[]).map((id) => [id, () => {
  const tip = intro.tips.offer(id, { nowS: performance.now() / 1000, busy: intro.active });
  if (tip) showTip(ui, tip); else log(`tip ${id} held back (seen / busy / cooldown ${intro.tips.cooldown(performance.now() / 1000).toFixed(0)} s)`);
}] as [string, () => void]).concat([['reset tips', () => intro.tips.reset()]]));
document.getElementById('fake-map')?.addEventListener('click', () => intro.feed({ type: 'mapOpened' }));

// ---- jump to a state for screenshots
const want = q.get('step');
const DO: Record<IntroStepId, IntroEvent[]> = {
  look: [{ type: 'looked', radians: 9 }], walk: [{ type: 'moved', metres: 99 }], sprint: [{ type: 'sprinted', seconds: 9 }], jump: [{ type: 'jumped' }],
  swing: [{ type: 'grappleAttached' }, { type: 'swingReleased' }], map: [{ type: 'mapOpened' }],
};
if (want) {
  intro.replay();
  const target = want === 'card' ? INTRO_STEPS.length : INTRO_STEPS.indexOf(want as IntroStepId);
  for (let i = 0; i < target; i++) { for (const e of DO[INTRO_STEPS[i]]) intro.feed(e); intro.update(2); }
  if (want === 'swing' && q.get('sub') === 'attached') intro.feed({ type: 'grappleAttached' });
  if (q.has('half')) intro.feed(want === 'walk' ? { type: 'moved', metres: 2.2 } : { type: 'looked', radians: 0.6 });
  // drop the bursts of the steps that were fast-forwarded (in the real flow they have faded by now)
  document.querySelectorAll('.ucw-intro-burst').forEach((b) => b.remove());
  intro.update(0);
  if (q.has('celebrate') && target < INTRO_STEPS.length) for (const e of DO[INTRO_STEPS[target]]) intro.feed(e);
} else if (q.has('auto')) intro.maybeStart();
const tipId = q.get('tip') as TipId | null;
if (tipId) { const t = intro.tips.offer(tipId, { nowS: 1000 }); if (t) showTip(ui, t, 600000); }

// frozen for screenshots (?step=...), live otherwise
let last = performance.now();
const tick = (): void => {
  const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (!want) intro.update(dt);
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
(window as unknown as { __intro: unknown }).__intro = { intro, shot };
