// Settings widget for the menu: master / sfx / ambience / UI sliders + mute. Plain DOM, uses the
// existing .gp-set-row / .gp-set-ctl classes of client/src/ui/gameplay.css (accent = --gold).

import { type AudioEngine, type AudioSettings, type VolumeChannel } from './engine.ts';

export interface AudioSettingsWidget {
  /** Mount this element in the menu's settings panel. */
  el: HTMLElement;
  /** Re-read the engine's values (they also update live through engine.onChange). */
  refresh(): void;
  dispose(): void;
}

const ROWS: ReadonlyArray<readonly [VolumeChannel, string, string]> = [
  ['master', 'Master volume', 'Everything'],
  ['sfx', 'Effects', 'Footsteps, wind rush, grapple, minigames'],
  ['ambience', 'Ambience', 'Birds, rain, fountains, room tone, crowds'],
  ['ui', 'Interface', 'Clicks, stamps, quest and medal stingers'],
];

export function createAudioSettings(engine: AudioEngine): AudioSettingsWidget {
  const el = document.createElement('div');
  el.className = 'audio-settings';
  el.style.cssText = 'display:flex;flex-direction:column;gap:10px;';
  const sliders = new Map<VolumeChannel, { input: HTMLInputElement; out: HTMLOutputElement }>();
  let lastTick = 0;

  for (const [ch, label, hint] of ROWS) {
    const row = document.createElement('div');
    row.className = 'gp-set-row';
    const id = `audio-set-${ch}`;
    const lab = document.createElement('label');
    lab.htmlFor = id; lab.textContent = label;
    const ctl = document.createElement('div');
    ctl.className = 'gp-set-ctl';
    const input = document.createElement('input');
    input.type = 'range'; input.id = id; input.min = '0'; input.max = '100'; input.step = '1';
    input.setAttribute('aria-label', label);
    const out = document.createElement('output');
    out.htmlFor.add(id);
    ctl.append(input, out);
    const small = document.createElement('small');
    small.textContent = hint;
    row.append(lab, ctl, small);
    el.append(row);
    sliders.set(ch, { input, out });
    input.addEventListener('input', () => {
      engine.unlock(); // dragging a slider is a user gesture
      engine.setVolume(ch, Number(input.value) / 100);
      const t = Date.now();
      if (t - lastTick > 90) { lastTick = t; engine.play(ch === 'ui' || ch === 'master' ? 'ui.tick' : ch === 'sfx' ? 'step.concrete' : 'grain.birdA'); }
    });
  }

  const muteRow = document.createElement('div');
  muteRow.className = 'gp-set-row';
  const muteLab = document.createElement('label');
  muteLab.htmlFor = 'audio-set-mute'; muteLab.textContent = 'Mute all sound';
  const muteCtl = document.createElement('div');
  muteCtl.className = 'gp-set-ctl';
  const mute = document.createElement('input');
  mute.type = 'checkbox'; mute.id = 'audio-set-mute';
  mute.style.cssText = 'width:22px;height:22px;accent-color:var(--gold,#ffd100);';
  muteCtl.append(mute);
  muteRow.append(muteLab, muteCtl);
  el.append(muteRow);
  mute.addEventListener('change', () => { engine.unlock(); engine.setMuted(mute.checked); if (!mute.checked) engine.play('ui.confirm'); });

  if (!engine.available) {
    const note = document.createElement('small');
    note.textContent = 'Sound is not supported in this browser.';
    note.style.opacity = '0.7';
    el.append(note);
  }

  const show = (s: Readonly<AudioSettings>): void => {
    for (const [ch, { input, out }] of sliders) {
      const v = String(Math.round(s[ch] * 100));
      if (input.value !== v) input.value = v;
      out.textContent = `${v}%`;
      input.disabled = !engine.available;
    }
    mute.checked = s.muted;
    mute.disabled = !engine.available;
    el.classList.toggle('audio-muted', s.muted);
  };
  const off = engine.onChange(show);
  show(engine.getSettings());

  return { el, refresh: () => show(engine.getSettings()), dispose: () => { off(); el.remove(); } };
}
