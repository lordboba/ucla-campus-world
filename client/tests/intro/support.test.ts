import { describe, expect, it } from 'vitest';
import { INTRO_STEPS, InputDeviceTracker, promptFor, type Glyph, type InputDevice, type IntroStepId } from '../../src/intro/glyphs.ts';
import { horizontalFov, spawnShot, yawTowards } from '../../src/intro/spawnShot.ts';
import { INTRO_KEY, IntroStore, MemoryStore, readJson, type KeyValueStore } from '../../src/intro/storage.ts';
import { TIP_TEXT, Tips, TIPS_KEY } from '../../src/intro/tips.ts';

describe('glyph mapping', () => {
  const labels = (g: Glyph[]): string[] => g.flatMap((x) => (x.kind === 'key' || x.kind === 'tap' ? [x.label] : x.kind === 'mouse' ? ['mouse-' + x.part] : x.kind === 'sep' ? [] : [x.kind]));
  it('every step has a short, complete prompt for both devices using only that device\'s controls; swing changes while attached', () => {
    for (const step of INTRO_STEPS) for (const device of ['keyboard', 'touch'] as InputDevice[]) {
      const p = promptFor(step, device);
      expect(p.title.length).toBeGreaterThan(2); expect(p.hint.length).toBeGreaterThan(2); expect(p.aria.length).toBeGreaterThan(10);
      expect(p.glyphs.length).toBeGreaterThan(0);
      const allowed = device === 'keyboard' ? ['key', 'mouse', 'sep'] : ['stick', 'drag', 'tap', 'sep'];
      for (const g of p.glyphs) expect(allowed).toContain(g.kind);
      expect(p.title.length).toBeLessThanOrEqual(18);              // fits the chip at 390 px
      expect(p.hint.length).toBeLessThanOrEqual(38);
    }
    for (const device of ['keyboard', 'touch'] as InputDevice[]) {
      const a = promptFor('swing', device), b = promptFor('swing', device, 'attached');
      expect(b.title).not.toBe(a.title);
      expect(b.aria.toLowerCase()).toContain('release');
      expect(labels(b.glyphs)).toEqual(labels(a.glyphs));
    }
  });
  it('glyphs match the real keyboard/mouse bindings and the on-screen touch buttons', () => {
    const table: [IntroStepId, string[], string[]][] = [
      ['look', ['mouse-move'], ['drag']],
      ['walk', ['W', 'A', 'S', 'D'], ['stick']],
      ['sprint', ['Shift', 'W'], ['Run', 'stick']],
      ['jump', ['Space'], ['Jump']],
      ['swing', ['Q', 'mouse-right'], ['Swing']],
      ['map', ['M'], ['Map']],
    ];
    for (const [step, keyboard, touch] of table) {
      expect(labels(promptFor(step, 'keyboard').glyphs)).toEqual(keyboard);
      expect(labels(promptFor(step, 'touch').glyphs)).toEqual(touch);
    }
  });
});

describe('last-used input device', () => {
  it('follows the device in use, ignores the ghost mouse events after a touch, and unsubscribes cleanly', () => {
    const t = new InputDeviceTracker('keyboard'), seen: string[] = [];
    const off = t.onChange((d) => seen.push(d));
    expect(t.note('mouse', 0)).toBe('keyboard');
    expect(t.note('touch', 1000)).toBe('touch');
    expect(t.note('mouse', 1300)).toBe('touch');                 // synthesized compatibility click
    expect(t.note('touch', 5000)).toBe('touch');
    expect(t.note('mouse', 7000)).toBe('keyboard');              // a real mouse, well after the last touch
    expect(t.note('pen', 8000)).toBe('touch');
    expect(t.note('key', 8001)).toBe('keyboard');                // a key press is never a ghost
    expect(seen).toEqual(['touch', 'keyboard', 'touch', 'keyboard']);
    off(); t.note('touch', 9000);
    expect(t.device).toBe('touch'); expect(seen.length).toBe(4);
  });
});

describe('intro persistence', () => {
  it('first visit: unseen; after finishing or skipping: seen; replay/reset forgets', () => {
    const kv = new MemoryStore(), s = new IntroStore(kv);
    expect(s.seen).toBe(false);
    s.markSeen('skipped', undefined, 123);
    expect(s.seen).toBe(true);
    expect(new IntroStore(kv).get()).toEqual({ seen: true, reason: 'skipped', at: 123 });   // survives a "reload"
    expect(JSON.parse(kv.getItem(INTRO_KEY) as string).seen).toBe(true);
    s.markSeen('suggestion', 'royce-race', 5);
    expect(new IntroStore(kv).get().choice).toBe('royce-race');
    s.reset();
    expect(new IntroStore(kv).seen).toBe(false);
  });
  it('survives corrupt or unavailable storage', () => {
    const kv = new MemoryStore();
    for (const raw of ['{not json', '"a string"', '{"seen":"yes"}']) { kv.setItem(INTRO_KEY, raw); expect(new IntroStore(kv).seen).toBe(false); }
    const broken: KeyValueStore = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('denied'); } };
    const s = new IntroStore(broken);
    expect(s.seen).toBe(false);
    expect(() => { s.markSeen('explore'); s.reset(); }).not.toThrow();
    expect(readJson(broken, 'k', { a: 1 })).toEqual({ a: 1 });
  });
});

describe('tips', () => {
  it('never more than one tip per 45 seconds (even if the clock goes backwards); a held-back tip is not used up', () => {
    const t = new Tips(new MemoryStore());
    expect(t.offer('quest-board', { nowS: 100 })).toEqual({ id: 'quest-board', text: TIP_TEXT['quest-board'] });
    expect(t.offer('fact-plaque', { nowS: 50 })).toBeNull();
    expect(t.offer('fact-plaque', { nowS: 144.9 })).toBeNull();
    expect(t.cooldown(144.9)).toBeCloseTo(0.1, 5);
    expect(t.hasSeen('fact-plaque')).toBe(false);
    expect(t.offer('fact-plaque', { nowS: 145 })?.id).toBe('fact-plaque');
    expect(t.offer('indoors', { nowS: 150 })).toBeNull();
    expect(new Tips(new MemoryStore(), 10).minGapS).toBe(10);
    // brute force: whatever is offered, shown tips are always >= 45 s apart
    const u = new Tips(new MemoryStore()), shown: number[] = [];
    for (let s = 0; s < 600; s += 0.25) for (const id of ['quest-board', 'indoors', `custom-${Math.floor(s)}`]) if (u.offer(id, { nowS: s }, 'text')) shown.push(s);
    expect(shown.length).toBe(14);
    for (let i = 1; i < shown.length; i++) expect(shown[i] - shown[i - 1]).toBeGreaterThanOrEqual(45);
  });
  it('each tip shows once ever (persisted)', () => {
    const kv = new MemoryStore(), t = new Tips(kv);
    expect(t.offer('rain', { nowS: 0 })?.text).toBe('Real LA weather: it is raining in Westwood right now.');
    expect(t.offer('rain', { nowS: 1000 })).toBeNull();
    const again = new Tips(kv);                                   // next session
    expect(again.hasSeen('rain')).toBe(true);
    expect(again.offer('rain', { nowS: 5 })).toBeNull();
    expect(again.offer('indoors', { nowS: 5 })?.id).toBe('indoors');   // the rate limit is per session
    again.reset();
    expect(new Tips(kv).offer('rain', { nowS: 0 })?.id).toBe('rain');
    expect(JSON.parse(kv.getItem(TIPS_KEY) as string).seen.rain).toBe(true);
  });
  it('stays quiet during a quest, while the intro is busy and when disabled (persisted), without burning the tip', () => {
    const kv = new MemoryStore(), t = new Tips(kv);
    expect(t.offer('quest-board', { nowS: 0, inQuest: true })).toBeNull();
    expect(t.offer('quest-board', { nowS: 1, busy: true })).toBeNull();
    t.setEnabled(false);
    expect(t.offer('quest-board', { nowS: 2 })).toBeNull();
    expect(new Tips(kv).enabled).toBe(false);
    expect(t.hasSeen('quest-board')).toBe(false);
    expect(t.cooldown(2)).toBe(0);
    t.setEnabled(true);
    expect(t.offer('quest-board', { nowS: 2 })?.id).toBe('quest-board');
  });
  it('custom tips need text; garbage clocks and prototype-named ids show nothing and do not break the limiter', () => {
    const t = new Tips(new MemoryStore());
    expect(t.offer('rain', { nowS: NaN })).toBeNull();
    expect(t.offer('__proto__', { nowS: 1 }, 'x')).toBeNull();
    expect(t.offer('unknown-id', { nowS: 1 })).toBeNull();          // no text => nothing to show, nothing burnt
    expect(t.offer('first-bus', { nowS: 1 }, 'Buses run on a real loop.')).toEqual({ id: 'first-bus', text: 'Buses run on a real loop.' });
    expect(t.offer('constructor', { nowS: 1000 }, 'custom')).not.toBeNull();   // an odd but legal custom id works once
    expect(t.offer('constructor', { nowS: 2000 }, 'custom')).toBeNull();
  });
  it('corrupt persisted records fall back to defaults', () => {
    for (const raw of ['null', '[]', '"x"', '{"enabled":"nope","seen":7}', '{"seen":null}', '{', '{"seen":{"rain":true}}']) {
      const store = new MemoryStore(); store.setItem(TIPS_KEY, raw);
      const tips = new Tips(store);
      expect(tips.enabled).toBe(true);
      const got = tips.offer('rain', { nowS: 10 });
      if (raw.includes('"rain":true')) expect(got).toBeNull(); else expect(got).not.toBeNull();
    }
  });
});

describe('spawn framing', () => {
  const SPAWN: [number, number] = [-94.2, -0.3];
  const BEAR = { name: 'Bruin Bear', x: -93.4, z: 6.5, height: 2, weight: 3 };
  const PAULEY = { name: 'Pauley Pavilion', x: -256, z: 68.5, height: 25, weight: 1.5 };
  const ROYCE = { name: 'Royce Hall', x: 165.1, z: -204.8, height: 40, weight: 2 };
  const fwd = (yaw: number): [number, number] => [-Math.sin(yaw), -Math.cos(yaw)];

  it('uses the game yaw convention (0 north, +90 deg west)', () => {
    expect(yawTowards(0, 0, 0, -10)).toBeCloseTo(0, 6);
    expect(yawTowards(0, 0, -10, 0)).toBeCloseTo(Math.PI / 2, 6);
    expect(yawTowards(0, 0, 10, 0)).toBeCloseTo(-Math.PI / 2, 6);
    expect(Math.abs(yawTowards(0, 0, 0, 10))).toBeCloseTo(Math.PI, 6);
    expect((horizontalFov(60, 16 / 9) * 180) / Math.PI).toBeCloseTo(91.5, 0);
  });
  it('landscape frames the Bruin Bear plus a second landmark; portrait is too narrow, so the bear alone is framed off-centre', () => {
    const shot = spawnShot(SPAWN, [BEAR, PAULEY, ROYCE], { aspect: 16 / 9 });
    expect(shot.inView[0]).toBe('Bruin Bear');
    expect(shot.inView).toContain('Pauley Pavilion');               // Royce is behind the bear's back from the spawn point
    const [fx, fz] = fwd(shot.yaw);
    expect(fx * (BEAR.x - SPAWN[0]) + fz * (BEAR.z - SPAWN[1])).toBeGreaterThan(0);     // the bear is in front
    expect(fx * (PAULEY.x - SPAWN[0]) + fz * (PAULEY.z - SPAWN[1])).toBeGreaterThan(0);
    expect(shot.pitch).toBeGreaterThan(0.04); expect(shot.pitch).toBeLessThanOrEqual(0.3);
    const portrait = spawnShot(SPAWN, [BEAR, PAULEY, ROYCE], { aspect: 390 / 844 });
    expect(portrait.inView).toEqual(['Bruin Bear']);
    expect(Math.abs(portrait.yaw - yawTowards(SPAWN[0], SPAWN[1], BEAR.x, BEAR.z))).toBeGreaterThan(0.02);
  });
  it('prefers the heavier companion when both fit, and never loses the primary', () => {
    const a = { name: 'A', x: 0, z: -20, weight: 3 }, left = { name: 'L', x: -30, z: -60, weight: 1 }, right = { name: 'R', x: 30, z: -60, weight: 2 };
    const shot = spawnShot([0, 0], [a, left, right], { aspect: 16 / 9 });
    expect(shot.inView).toContain('A'); expect(shot.inView).toContain('R');
    expect(shot.yaw).toBeLessThan(0);                                // leaning east, towards R
    for (const aspect of [0.46, 0.75, 1, 1.78, 2.4]) expect(spawnShot(SPAWN, [BEAR, PAULEY, ROYCE], { aspect }).inView[0]).toBe('Bruin Bear');
  });
  it('degenerate input: no landmarks, one landmark, landmarks on the spawn, NaN aspect, zero camDist, huge coordinates', () => {
    expect(spawnShot([0, 0], [])).toEqual({ yaw: 0, pitch: 0.2, inView: [] });
    const only = spawnShot([0, 0], [{ name: 'X', x: 10, z: 0 }]);
    expect(only.inView).toEqual(['X']);
    expect(only.yaw).toBeCloseTo(-Math.PI / 2, 1);
    const cases = [
      spawnShot([0, 0], [{ name: 'a', x: 0, z: 0 }]),
      spawnShot([0, 0], [{ name: 'a', x: 0, z: 0 }, { name: 'b', x: 0, z: 0, height: 1e9 }]),
      spawnShot([5, 5], [{ name: 'a', x: 5, z: -5 }, { name: 'b', x: -500, z: 5 }], { aspect: 4, camDist: 0 }),
      spawnShot([1e6, -1e6], [{ name: 'a', x: 1e6 + 3, z: -1e6 }, { name: 'b', x: 0, z: 0 }]),
      spawnShot([0, 0], [{ name: 'a', x: 0, z: -10 }], { aspect: NaN }),
    ];
    for (const s of cases) {
      expect(Number.isFinite(s.yaw)).toBe(true); expect(Math.abs(s.yaw)).toBeLessThanOrEqual(Math.PI + 1e-9);
      expect(s.pitch).toBeGreaterThanOrEqual(0.05); expect(s.pitch).toBeLessThanOrEqual(0.31);
      expect(s.inView).toContain('a');
    }
  });
});
