// Control glyphs for the intro prompts (pure data: the DOM rendering lives in view.ts).
// The prompt for a step depends on the input device the player used last.

export type InputDevice = 'keyboard' | 'touch';
export const INTRO_STEPS = ['look', 'walk', 'sprint', 'jump', 'swing', 'map'] as const;
export type IntroStepId = (typeof INTRO_STEPS)[number];

export type Glyph =
  | { kind: 'key'; label: string; wide?: boolean }
  | { kind: 'mouse'; part: 'move' | 'left' | 'right' }
  | { kind: 'stick' }                       // on-screen joystick (bottom left)
  | { kind: 'drag' }                        // drag a finger across the view
  | { kind: 'tap'; label: string }          // round on-screen button
  | { kind: 'sep'; text: '+' | 'or' | 'then' };

export interface StepPrompt {
  title: string;
  hint: string;
  glyphs: Glyph[];
  /** Full sentence for screen readers (glyphs are decorative). */
  aria: string;
}

const key = (label: string, wide = false): Glyph => ({ kind: 'key', label, wide });
const sep = (text: '+' | 'or' | 'then'): Glyph => ({ kind: 'sep', text });
const tap = (label: string): Glyph => ({ kind: 'tap', label });

/** `sub` = 'attached' while the grapple line is attached during the swing step. */
export function promptFor(step: IntroStepId, device: InputDevice, sub?: 'attached'): StepPrompt {
  const touch = device === 'touch';
  switch (step) {
    case 'look': return touch
      ? { title: 'Look around', hint: 'Drag anywhere on the view', glyphs: [{ kind: 'drag' }], aria: 'Look around: drag a finger across the view.' }
      : { title: 'Look around', hint: 'Click the view, then move the mouse', glyphs: [{ kind: 'mouse', part: 'move' }], aria: 'Look around: click the view, then move the mouse.' };
    case 'walk': return touch
      ? { title: 'Take a walk', hint: 'Push the stick, bottom left', glyphs: [{ kind: 'stick' }], aria: 'Walk: push the on-screen stick at the bottom left.' }
      : { title: 'Take a walk', hint: 'Arrow keys work too', glyphs: [key('W'), key('A'), key('S'), key('D')], aria: 'Walk with the W, A, S and D keys or the arrow keys.' };
    case 'sprint': return touch
      ? { title: 'Pick up the pace', hint: 'Tap Run, then keep moving', glyphs: [tap('Run'), sep('+'), { kind: 'stick' }], aria: 'Sprint: tap the Run button, then keep moving with the stick.' }
      : { title: 'Pick up the pace', hint: 'Hold Shift while moving', glyphs: [key('Shift', true), sep('+'), key('W')], aria: 'Sprint: hold Shift while moving.' };
    case 'jump': return touch
      ? { title: 'Jump', hint: 'Tap Jump', glyphs: [tap('Jump')], aria: 'Jump: tap the Jump button.' }
      : { title: 'Jump', hint: 'Press Space', glyphs: [key('Space', true)], aria: 'Jump: press the Space bar.' };
    case 'swing':
      if (sub === 'attached') return touch
        ? { title: 'Now let go!', hint: 'Release Swing to launch', glyphs: [tap('Swing')], aria: 'You are swinging: release the Swing button to launch.' }
        : { title: 'Now let go!', hint: 'Release to launch', glyphs: [key('Q'), sep('or'), { kind: 'mouse', part: 'right' }], aria: 'You are swinging: release Q or the right mouse button to launch.' };
      return touch
        ? { title: 'Swing once', hint: 'Face the beacon, hold Swing', glyphs: [tap('Swing')], aria: 'Swing: face the glowing beacon and hold the Swing button, then release.' }
        : { title: 'Swing once', hint: 'Face the beacon and hold', glyphs: [key('Q'), sep('or'), { kind: 'mouse', part: 'right' }], aria: 'Swing: face the glowing beacon and hold Q or the right mouse button, then release.' };
    case 'map': return touch
      ? { title: 'Open the map', hint: 'Tap Map', glyphs: [tap('Map')], aria: 'Open the campus map: tap the Map button.' }
      : { title: 'Open the map', hint: 'Every building and classroom is on it', glyphs: [key('M')], aria: 'Open the campus map: press M.' };
  }
}

// ---------------------------------------------------------------- last-used input device

export type RawInput = 'key' | 'mouse' | 'touch' | 'pen';

/**
 * Tracks which device the player used last. Browsers fire compatibility mouse events right after
 * a touch, so mouse input within `ghostMs` of a touch does not flip the device back.
 */
export class InputDeviceTracker {
  device: InputDevice;
  private lastTouchMs = -Infinity;
  private readonly listeners = new Set<(d: InputDevice) => void>();
  constructor(initial: InputDevice = 'keyboard', private readonly ghostMs = 900) { this.device = initial; }

  note(kind: RawInput, tMs: number): InputDevice {
    let next = this.device;
    if (kind === 'touch' || kind === 'pen') { this.lastTouchMs = tMs; next = 'touch'; }
    else if (kind === 'key') next = 'keyboard';
    else if (tMs - this.lastTouchMs > this.ghostMs) next = 'keyboard';
    if (next !== this.device) { this.device = next; for (const l of this.listeners) l(next); }
    return this.device;
  }
  onChange(fn: (d: InputDevice) => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
}
