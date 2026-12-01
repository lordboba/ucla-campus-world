// FIRST-MINUTE EXPERIENCE - a ~30 second, skippable, "learn by doing" intro for first-time players,
// a "What next?" card that suggests (never forces) three fun things, a spawn framing helper and
// rate-limited one-time tips. Self-contained: no game-core imports, everything through callbacks.
//
// PUBLIC API
//   const intro = new IntroExperience({ root: game.ui.root, hooks: { ... } });
//   intro.maybeStart()            // first visit only (persisted in localStorage 'ucw.intro.v1'); returns true if it started
//   intro.replay()                // menu: "Replay intro" (always starts)
//   intro.feed(event)             // game events: looked / moved / sprinted / jumped / grappleAttached / swingReleased / mapOpened / interacted
//   intro.update(dt)              // once per frame (cheap; also drives time-outs)
//   intro.skip()                  // same as the Skip button / the skip key (Backspace by default, option skipKey)
//   intro.setAnchorHint({x,y,z})  // easy grapple anchor near spawn for the swing step (beacon hook fires with it)
//   intro.noteInput(kind, tMs)    // optional: feed raw input kinds yourself instead of bindInput: true
//   intro.active / intro.director / intro.tips / intro.dispose()
//   spawnShot(spawn, landmarks, { aspect }) -> { yaw, pitch, inView }   // initial camera framing
//   new Tips(store?).offer('quest-board' | 'fact-plaque' | 'indoors' | 'rain', { nowS, inQuest, busy }) -> TipMessage | null
//   showTip(root, tip)            // toast for a TipMessage (or route it to your own toast)
//
// INTEGRATION (after the core is finished; nothing in core needs editing)
//   1. On 'game:started': const shot = spawnShot(zone.spawn, [bear, royce, pauley], { aspect: camera.aspect });
//      game.player.camYaw = shot.yaw; game.player.camPitch = shot.pitch;   then   intro.maybeStart().
//   2. game.addSystem((dt) => {
//        intro.feed({ type: 'looked', radians: |d camYaw| + |d camPitch| });          // per frame deltas, skip zeros
//        intro.feed({ type: 'moved', metres: horizontal distance walked this frame });  // only while grounded
//        if (running && moving) intro.feed({ type: 'sprinted', seconds: dt });
//        intro.update(dt);
//      });
//      jump -> { type: 'jumped' }; traversal attach/release -> 'grappleAttached' / 'swingReleased';
//      bus.on('ui:map', e => e.open && intro.feed({ type: 'mapOpened' })); bus.on('interact', () => intro.feed({ type: 'interacted' })).
//   3. hooks: sfx('ui-confirm' | 'ui-open' | 'ui-skip') -> your audio; beacon(pos | null) -> show/hide a world beacon at the
//      suggested anchor; pulseMapButton(on) -> toggle a CSS pulse on the HUD/touch Map button;
//      onSuggestion(id) -> 'royce-race' (start the time-trial ghost race / waypoint to Royce), 'bear-plaque' (waypoint to
//      the Bruin Bear plaque), 'rose-bowl-bus' (waypoint to the nearest bus stop); onDone(reason) -> e.g. release pointer lock state.
//      When the card opens the integrator should exit pointer lock (hook onCard) so the buttons are clickable; number keys
//      1-3 and Esc work without it.
//   4. Tips: on first proximity / first rain call tips.offer(id, { nowS: performance.now()/1000, inQuest: questActive || rushActive,
//      busy: intro.active }) and pass a non-null result to showTip(game.ui.root, tip). Settings: tips.setEnabled(bool).
//   5. Keys the module listens for on window (never while typing in an input): the skip key (Backspace by default, option
//      `skipKey`, null = none) while a step chip is up - needed because pointer lock captures the mouse, so the Skip button
//      cannot be clicked mid-play; 1-3 and Esc while the "What next?" card is open. Nothing else is bound.
//   6. Robustness: feed()/update() ignore NaN / negative amounts and steps; hooks may call skip()/replay() re-entrantly;
//      spawnShot() falls back to 16:9 for a NaN / zero aspect (canvas not laid out yet) and never returns NaN.
//   Nothing is ever locked: the game keeps full control while the chip is up.

import { IntroDirector, type DirectorOptions, type DoneReason, type IntroEvent, type IntroSignal } from './director.ts';
import { InputDeviceTracker, promptFor, type InputDevice, type RawInput } from './glyphs.ts';
import { defaultStore, IntroStore, type KeyValueStore } from './storage.ts';
import { Tips } from './tips.ts';
import { IntroChip, prefersReducedMotion, WhatNextCard, type IntroSuggestion } from './view.ts';

export { IntroDirector, DEFAULT_TIMEOUTS, type IntroEvent, type IntroSignal, type IntroPhase, type DoneReason, type DirectorOptions } from './director.ts';
export { INTRO_STEPS, promptFor, InputDeviceTracker, type IntroStepId, type InputDevice, type Glyph, type StepPrompt, type RawInput } from './glyphs.ts';
export { IntroStore, MemoryStore, defaultStore, type KeyValueStore } from './storage.ts';
export { Tips, TIP_TEXT, type TipId, type TipContext, type TipMessage } from './tips.ts';
export { spawnShot, yawTowards, horizontalFov, type SpawnLandmark, type SpawnShot, type SpawnShotOptions } from './spawnShot.ts';
export { showTip, renderGlyph, IntroChip, WhatNextCard, prefersReducedMotion, type IntroSuggestion } from './view.ts';

export interface IntroHooks {
  /** 'ui-confirm' on every success, 'ui-open' when the card opens, 'ui-skip' on skip. */
  sfx?(id: 'ui-confirm' | 'ui-open' | 'ui-skip'): void;
  /** Show (pos) / hide (null) the world beacon on the suggested easy grapple anchor. */
  beacon?(pos: { x: number; y: number; z: number } | null): void;
  /** Start / stop the gentle pulse on the map button. */
  pulseMapButton?(on: boolean): void;
  /** The "What next?" card opened (exit pointer lock so it can be clicked). */
  onCard?(): void;
  /** A suggestion was picked: set the waypoint / start the activity. */
  onSuggestion?(id: string): void;
  onDone?(reason: DoneReason): void;
}

export const DEFAULT_SUGGESTIONS: readonly IntroSuggestion[] = [
  { id: 'royce-race', icon: 'race', title: 'Swing to Royce Hall', blurb: 'A time trial up Bruin Walk against a ghost. Beat it if you can.' },
  { id: 'bear-plaque', icon: 'almanac', title: 'Read the Bruin Bear plaque', blurb: 'It is a few steps from where you started. Your first stamp begins your Almanac.' },
  { id: 'rose-bowl-bus', icon: 'bus', title: 'Ride to the Rose Bowl', blurb: 'Hop on the bus at the nearest stop and see the stadium.' },
];

export interface IntroOptions {
  /** Where the widgets go (game.ui.root). */
  root: HTMLElement;
  hooks?: IntroHooks;
  store?: KeyValueStore;
  suggestions?: readonly IntroSuggestion[];
  director?: DirectorOptions;
  /** Starting device; default from `(pointer: coarse)`. */
  device?: InputDevice;
  /** Listen on window for key / pointer events to detect the last-used device (default true). */
  bindInput?: boolean;
  /** Override prefers-reduced-motion (settings toggle). */
  reducedMotion?: boolean;
  /**
   * KeyboardEvent.code that skips the intro while a step chip is up (default 'Backspace'; null = none). Needed because
   * the mouse is captured by pointer lock while playing, so the Skip button cannot be clicked without pressing Esc first.
   */
  skipKey?: string | null;
}

export class IntroExperience {
  readonly director: IntroDirector;
  readonly tips: Tips;
  readonly device: InputDeviceTracker;
  private readonly store: IntroStore;
  private readonly chip: IntroChip; private readonly card: WhatNextCard;
  private readonly hooks: IntroHooks;
  private readonly suggestions: readonly IntroSuggestion[];
  private readonly unbind: (() => void)[] = [];
  private anchor: { x: number; y: number; z: number } | null = null;
  private beaconOn = false; private pulseOn = false;
  private lastProgress = -1;

  constructor(o: IntroOptions) {
    const kv = o.store ?? defaultStore();
    this.store = new IntroStore(kv); this.tips = new Tips(kv);
    this.hooks = o.hooks ?? {}; this.suggestions = o.suggestions ?? DEFAULT_SUGGESTIONS;
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    this.device = new InputDeviceTracker(o.device ?? (coarse ? 'touch' : 'keyboard'));
    this.director = new IntroDirector(o.director);
    const reduced = o.reducedMotion ?? prefersReducedMotion();
    const skipKey = o.skipKey === undefined ? 'Backspace' : o.skipKey;
    this.chip = new IntroChip(o.root, { onSkip: () => this.skip() }, reduced, skipKey ? SKIP_KEY_LABEL[skipKey] ?? skipKey.replace(/^Key|^Digit/, '') : null, skipKey ? skipKey.replace(/^Key|^Digit/, '') : null);
    if (skipKey && typeof window !== 'undefined') {
      const onSkipKey = (e: KeyboardEvent): void => {
        if (e.code !== skipKey || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
        const ph = this.director.phase;
        if (ph !== 'step' && ph !== 'celebrate') return;                 // the card has its own keys (1-3, Esc)
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;   // typing in a text field
        e.preventDefault(); this.skip();
      };
      window.addEventListener('keydown', onSkipKey);
      this.unbind.push(() => window.removeEventListener('keydown', onSkipKey));
    }
    this.card = new WhatNextCard(o.root, { onChoose: (id) => this.director.choose(id), onExplore: () => this.director.closeCard() }, reduced);
    this.unbind.push(this.director.onSignal((s) => this.onSignal(s)));
    this.unbind.push(this.device.onChange(() => this.refreshPrompt(false)));
    if (o.bindInput !== false && typeof window !== 'undefined') {
      const key = (): void => { this.device.note('key', performance.now()); };
      const ptr = (e: PointerEvent): void => { this.device.note(e.pointerType === 'touch' ? 'touch' : e.pointerType === 'pen' ? 'pen' : 'mouse', performance.now()); };
      window.addEventListener('keydown', key, true); window.addEventListener('pointerdown', ptr, true);
      this.unbind.push(() => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', ptr, true); });
    }
  }

  get active(): boolean { return this.director.active; }
  /** True once the intro was finished or skipped on this device. */
  get seen(): boolean { return this.store.seen; }

  /** Start for first-time players only. */
  maybeStart(): boolean { if (this.store.seen || this.director.active) return false; this.director.start(); return true; }
  /** Menu: replay from the top (also for returning players). */
  replay(): void { this.card.hide(); this.director.start(); }
  skip(): void { this.director.skip(); }
  feed(ev: IntroEvent): void { this.director.feed(ev); }
  noteInput(kind: RawInput, tMs: number): void { this.device.note(kind, tMs); }
  setReducedMotion(on: boolean): void { this.chip.setReducedMotion(on); this.card.root.classList.toggle('ucw-reduced', on); }

  /** Easy grapple anchor near spawn; the beacon hook fires while the swing step is up. */
  setAnchorHint(pos: { x: number; y: number; z: number } | null): void {
    this.anchor = pos;
    if (this.director.phase === 'step' && this.director.step === 'swing') this.setBeacon(true);
  }

  update(dt: number): void {
    if (!this.director.active) return;
    this.director.update(dt);
    if (this.director.phase === 'step') {
      const p = this.director.progress;
      if (p !== this.lastProgress) { this.lastProgress = p; this.chip.setProgress(p); }
    }
  }

  dispose(): void {
    for (const u of this.unbind) u();
    this.setBeacon(false); this.setPulse(false);
    this.chip.dispose(); this.card.dispose();
  }

  // ------------------------------------------------------------ internals

  private refreshPrompt(announce: boolean): void {
    const d = this.director;
    if (d.phase !== 'step' || !d.step) return;
    this.chip.show(promptFor(d.step, this.device.device, d.step === 'swing' && d.attached ? 'attached' : undefined), d.index, this.device.device, announce);
    this.chip.setProgress(d.progress);
  }
  private setBeacon(on: boolean): void {
    const want = on && !!this.anchor;
    if (want) { this.beaconOn = true; this.hooks.beacon?.(this.anchor); }
    else if (this.beaconOn) { this.beaconOn = false; this.hooks.beacon?.(null); }
  }
  private setPulse(on: boolean): void { if (on !== this.pulseOn) { this.pulseOn = on; this.hooks.pulseMapButton?.(on); } }

  private onSignal(s: IntroSignal): void {
    switch (s.type) {
      case 'step':
        this.lastProgress = -1;
        this.refreshPrompt(true);
        this.setBeacon(s.step === 'swing'); this.setPulse(s.step === 'map');
        break;
      case 'sub': this.refreshPrompt(true); break;
      case 'complete':
        if (s.step === 'swing') this.setBeacon(false);
        if (s.step === 'map') this.setPulse(false);
        if (s.how === 'success') { this.chip.celebrate(PRAISE[s.step] ?? 'Nice!'); this.hooks.sfx?.('ui-confirm'); }
        break;
      case 'card':
        this.chip.hide(); this.setBeacon(false); this.setPulse(false);
        this.card.show(this.suggestions, this.device.device);
        this.hooks.sfx?.('ui-open'); this.hooks.onCard?.();
        break;
      case 'done':
        this.chip.hide(); this.card.hide(); this.setBeacon(false); this.setPulse(false);
        this.store.markSeen(s.reason, s.choice);
        if (s.reason === 'skipped') this.hooks.sfx?.('ui-skip');
        if (s.reason === 'suggestion' && s.choice) { this.hooks.sfx?.('ui-confirm'); this.hooks.onSuggestion?.(s.choice); }
        this.hooks.onDone?.(s.reason);
        break;
    }
  }
}

const SKIP_KEY_LABEL: Record<string, string> = { Backspace: '\u232b', Escape: 'Esc', Enter: '\u21b5', Tab: 'Tab' };
const PRAISE: Record<string, string> = { look: 'There you go!', walk: 'Nice!', sprint: 'Quick!', jump: 'Hop!', swing: 'What a swing!', map: 'Got it!' };
