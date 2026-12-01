import { describe, expect, it } from 'vitest';
import {
  DEFAULT_APPEARANCE, EMOTE_IDS, HAT_IDS, QUICK_CHAT_IDS, SOCIAL_LIMITS, SocialRoom, TokenBucket,
  decodeAppearance, encodeAppearance, isC2SSocialType, normalizeHex, parseC2SSocial, sanitizeSocialText, type C2SSocial,
} from '../../../shared/social.ts';

const wellFormed = (s: string): boolean => (s as unknown as { isWellFormed?: () => boolean }).isWellFormed?.() ?? true;

describe('parseC2SSocial', () => {
  it('accepts valid frames as clean, canonical, JSON-idempotent copies', () => {
    for (const id of EMOTE_IDS) expect(parseC2SSocial({ t: 'social:emote', id, ts: 1000.4, extra: 1 })).toEqual({ t: 'social:emote', id, ts: 1000 });
    for (const phrase of QUICK_CHAT_IDS) expect(parseC2SSocial({ t: 'social:ping', phrase })).toEqual({ t: 'social:ping', phrase });
    const a = encodeAppearance(DEFAULT_APPEARANCE);
    const cases: [unknown, unknown][] = [
      [{ t: 'social:emote', id: null, ts: 5 }, { t: 'social:emote', id: null, ts: 5 }],
      [{ t: 'social:ping', p: [1.234567, 2, -3.999] }, { t: 'social:ping', p: [1.23, 2, -4] }],
      [{ t: 'social:ping', phrase: 'meet-at', arg: 'b:relation/6287582' }, { t: 'social:ping', phrase: 'meet-at', arg: 'b:relation/6287582' }],   // a place reference
      // anything that is not a place reference is dropped and the phrase kept: no text from a sender reaches other players
      [{ t: 'social:ping', phrase: 'meet-at', arg: 'the bleachers lol' }, { t: 'social:ping', phrase: 'meet-at' }],
      [{ t: 'social:ping', phrase: 'race-you', arg: 'b:' + 'y'.repeat(100) }, { t: 'social:ping', phrase: 'race-you' }],
      [{ t: 'social:ping', phrase: 'meet-at', arg: { toString: () => 'l:x' } }, { t: 'social:ping', phrase: 'meet-at' }],
      [{ t: 'social:ping', phrase: 'gg', arg: 'l:bruin-bear' }, { t: 'social:ping', phrase: 'gg' }],
      [{ t: 'social:ping', phrase: 'gg', space: 'way/1' }, { t: 'social:ping', phrase: 'gg' }],             // space is only kept with a position
      [{ t: 'social:ping', phrase: 'over-here', p: [1, 2, 3], space: 'way/42', junk: {} }, { t: 'social:ping', phrase: 'over-here', p: [1, 2, 3], space: 'way/42' }],
      [{ t: 'social:sit', seat: null }, { t: 'social:sit', seat: null }],
      [{ t: 'social:sit', seat: 'ucla#-#node/12:l' }, { t: 'social:sit', seat: 'ucla#-#node/12:l' }],
      [{ t: 'social:appearance', a, x: 1 }, { t: 'social:appearance', a }],
    ];
    for (const [input, out] of cases) {
      const parsed = parseC2SSocial(input);
      expect(parsed, JSON.stringify(input)).toEqual(out);
      expect(parseC2SSocial(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    }
    expect([isC2SSocialType('social:emote'), isC2SSocialType('chat'), isC2SSocialType(4)]).toEqual([true, false, false]);
  });

  it('rejects hostile and malformed frames (one case per guard)', () => {
    const junk: unknown[] = [undefined, null, 3, 'social:emote', [], { t: 'chat', text: 'x' }, { t: 'social:nope' }, { t: 'social:state', players: [] },
      { t: 'social:emote', id: 'wave' }, { t: 'social:emote', id: 'floss', ts: 1 }, { t: 'social:emote', id: 3, ts: 1 }, { t: 'social:emote', id: '__proto__', ts: 5 },
      { t: 'social:emote', id: 'wave', ts: NaN }, { t: 'social:emote', id: 'wave', ts: -1 }, { t: 'social:emote', id: 'wave', ts: '12' },
      { t: 'social:ping' }, { t: 'social:ping', phrase: 'hello' }, { t: 'social:ping', phrase: 'constructor' }, { t: 'social:ping', p: [0, 0] },
      { t: 'social:ping', p: [SOCIAL_LIMITS.coordMax + 1, 0, 0] }, { t: 'social:ping', p: [0, SOCIAL_LIMITS.heightMax + 1, 0] }, { t: 'social:ping', p: [0, Infinity, 0] },
      { t: 'social:ping', p: ['1', 0, 0] }, { t: 'social:ping', p: { 0: 1, 1: 2, 2: 3, length: 3 } },
      { t: 'social:ping', arg: 'l:bruin-bear' },
      { t: 'social:ping', p: [0, 0, 0], space: 'a b' }, { t: 'social:ping', p: [0, 0, 0], space: 7 }, { t: 'social:ping', p: [0, 0, 0], space: 'x'.repeat(81) },
      { t: 'social:sit' }, { t: 'social:sit', seat: '' }, { t: 'social:sit', seat: 5 }, { t: 'social:sit', seat: 'a b' }, { t: 'social:sit', seat: '<x>' },
      { t: 'social:sit', seat: 'x'.repeat(SOCIAL_LIMITS.seatIdMaxLen + 1) },
      { t: 'social:appearance' }, { t: 'social:appearance', a: 'junk' }, { t: 'social:appearance', a: 5 }];
    for (const j of junk) expect(parseC2SSocial(j), JSON.stringify(j)).toBeNull();
  });
});

describe('appearance wire form', () => {
  it('round-trips within the size limit and rejects wrong versions, out-of-range indices and malformed strings', () => {
    const a = { ...DEFAULT_APPEARANCE, body: '#ffffff', secondary: '#000000', tone: 9, hair: 9, top: 'stripe-tee' as const, bottom: 'joggers' as const,
      pack: 'roll-top' as const, hat: HAT_IDS[HAT_IDS.length - 1], glasses: 'shades' as const };
    expect(encodeAppearance(a).length).toBeLessThanOrEqual(SOCIAL_LIMITS.appearanceMaxLen);
    expect(decodeAppearance(encodeAppearance(a))).toEqual(a);
    expect(encodeAppearance(DEFAULT_APPEARANCE)).toBe('1.2774ae.ffd100.0.0.0.0.0.0.0');
    for (const bad of ['2.2774ae.ffd100.0.0.0.0.0.0.0', '1.2774ae.ffd100.10.0.0.0.0.0.0', '1.2774ae.ffd100.0.0.99.0.0.0.0', '1.2774ae.ffd100.0.0.0.0.0.99.0',
      '1.2774AE.ffd100.0.0.0.0.0.0.0', '1.2774ae.ffd10.0.0.0.0.0.0.0', '1.2774ae.ffd100.0.0.0.0.0.0', '1.2774ae.ffd100.0.0.0.0.0.0.0.0',
      '1.2774ae.ffd100.-1.0.0.0.0.0.0', '1.2774ae.ffd100.1e1.0.0.0.0.0.0', 'x'.repeat(500), '', null]) expect(decodeAppearance(bad), String(bad)).toBeNull();
    expect([normalizeHex('#ABC'), normalizeHex('2774AE'), normalizeHex('red'), normalizeHex(12)]).toEqual(['#aabbcc', '#2774ae', null, null]);
  });
});

describe('sanitizeSocialText', () => {
  it('strips control characters, markup brackets and bidi overrides, collapses whitespace, truncates', () => {
    expect(sanitizeSocialText('  hi\n\tthere  ', 50)).toBe('hi there');
    expect(sanitizeSocialText('<img src=x onerror=1>', 50)).toBe('img src=x onerror=1');
    expect(sanitizeSocialText('a‮b\u0000c', 50)).toBe('a b c');
    expect(sanitizeSocialText('abcdefghij', 5)).toBe('abcd…');
    expect(sanitizeSocialText(42, 10)).toBe('');
    expect(sanitizeSocialText({ length: 3 }, 10)).toBe('');
  });
  it('never emits brackets or control characters and never splits a surrogate pair at any length', () => {
    const nasty = '<<a<b>>‮\u0007😀😀😀😀😀😀\r\n\t<script>';
    for (let max = 0; max <= 12; max++) {
      const s = sanitizeSocialText(nasty, max);
      expect([...s].length).toBeLessThanOrEqual(Math.max(1, max));
      expect(/[<>\u0000-\u001f‮]/.test(s)).toBe(false);
      expect(wellFormed(s)).toBe(true);
    }
  });
});

describe('TokenBucket', () => {
  it('allows a burst then one per refill interval', () => {
    const b = new TokenBucket(3, 1000);
    expect([b.take(0), b.take(1), b.take(2), b.take(3)]).toEqual([true, true, true, false]);
    expect(b.waitMs(3)).toBeGreaterThan(900);
    expect([b.take(900), b.take(1100), b.take(1200), b.take(60_000)]).toEqual([false, true, false, true]);
    expect(b.waitMs(60_000)).toBe(0);
    // a long quiet spell does not save up more than one burst
    expect([b.take(9e6), b.take(9e6), b.take(9e6), b.take(9e6)]).toEqual([true, true, true, false]);
  });
  it('survives a broken or backwards clock without opening up', () => {
    const b = new TokenBucket(2, 1000);
    expect([b.take(NaN), b.take(Infinity)]).toEqual([false, false]);
    expect([b.take(5000), b.take(5000), b.take(5000)]).toEqual([true, true, false]);
    expect(b.take(100)).toBe(false);                 // clock went backwards: no refill
    expect(b.take(1100)).toBe(true);                 // one refill interval after the last accepted reading
    expect(b.take(1101)).toBe(false);
  });
});

describe('SocialRoom (server reducer)', () => {
  const emote = (id: string | null, ts: number) => parseC2SSocial({ t: 'social:emote', id, ts })!;
  it('relays emotes, rate limits them, clamps skewed timestamps; one cancel per start', () => {
    const room = new SocialRoom();
    expect(room.handle('a', 'Al', 'ucla', emote(null, 0), 9_000).broadcast).toHaveLength(0);         // nothing running: not broadcast
    let out = room.handle('a', 'Al', 'ucla', emote('wave', 10_000), 10_050);
    expect(out.broadcast).toEqual([{ t: 'social:emote', from: 'a', id: 'wave', ts: 10_000 }]);
    out = room.handle('a', 'Al', 'ucla', emote('bow', 10_100), 10_100);
    expect(out.broadcast).toEqual([]);
    expect(out.reply).toEqual([{ t: 'social:denied', what: 'emote', reason: 'rate' }]);
    out = room.handle('a', 'Al', 'ucla', emote('bow', 99_000), 20_000);
    expect(out.broadcast[0]).toMatchObject({ id: 'bow', ts: 20_000 });
    // cancel is never rate limited, but only one gets through per start
    expect(room.handle('a', 'Al', 'ucla', emote(null, 0), 20_001).broadcast).toEqual([{ t: 'social:emote', from: 'a', id: null, ts: 20_001 }]);
    expect(room.handle('a', 'Al', 'ucla', emote(null, 0), 20_002).broadcast).toHaveLength(0);
  });
  it('remembers looping emotes, seats and appearance for late joiners', () => {
    const room = new SocialRoom();
    room.handle('a', 'Al', 'ucla', emote('dance-bounce', 1000), 1000);
    room.handle('a', 'Al', 'ucla', parseC2SSocial({ t: 'social:appearance', a: '1.ff0000.00ff00.1.2.1.0.1.2.1' })!, 1000);
    room.handle('b', 'Bo', 'ucla', parseC2SSocial({ t: 'social:sit', seat: 's1' })!, 1000);
    room.handle('c', 'Cy', 'ucla', emote('wave', 1000), 1000);
    expect(room.snapshotFor('b')).toEqual({ t: 'social:state', players: [{ id: 'a', a: '1.ff0000.00ff00.1.2.1.0.1.2.1', emote: { id: 'dance-bounce', ts: 1000 } }] });
    expect(room.snapshotFor()).toMatchObject({ players: [{ id: 'a' }, { id: 'b', seat: 's1' }] });
  });
  it('seats are first come first served and freed on stand / leave / moving seat', () => {
    const room = new SocialRoom();
    const sit = (seat: string | null) => parseC2SSocial({ t: 'social:sit', seat })!;
    expect(room.handle('a', 'Al', 'ucla', sit('s1'), 0).broadcast).toEqual([{ t: 'social:sit', from: 'a', seat: 's1' }]);
    expect(room.handle('b', 'Bo', 'ucla', sit('s1'), 0).reply).toEqual([{ t: 'social:denied', what: 'sit', reason: 'taken' }]);
    expect(room.seatOwner('s1')).toBe('a');
    room.handle('a', 'Al', 'ucla', sit('s2'), 1000);
    expect(room.seatOwner('s1')).toBeNull();
    expect(room.seatOwner('s2')).toBe('a');
    expect(room.handle('b', 'Bo', 'ucla', sit('s1'), 1000).broadcast).toHaveLength(1);
    expect(room.handle('b', 'Bo', 'ucla', sit(null), 1001).broadcast).toEqual([{ t: 'social:sit', from: 'b', seat: null }]);
    expect(room.handle('b', 'Bo', 'ucla', sit(null), 1002).broadcast).toEqual([]);
    expect(room.leave('a')).toEqual([{ t: 'social:sit', from: 'a', seat: null }]);
    expect(room.leave('a')).toEqual([]);
    expect(room.seatOwner('s2')).toBeNull();
    expect(room.leave('zz')).toEqual([]);
  });
  it('rate limits pings, stamps zone, name and server time, relays the interior only with a position', () => {
    const room = new SocialRoom();
    const ping = parseC2SSocial({ t: 'social:ping', phrase: 'over-here', p: [1, 2, 3] })!;
    const results = [0, 10, 20, 30].map((t) => room.handle('a', 'Al', 'rosebowl', ping, t));
    expect(results.map((r) => r.broadcast.length)).toEqual([1, 1, 1, 0]);
    expect(results[0].broadcast[0]).toEqual({ t: 'social:ping', from: 'a', name: 'Al', zone: 'rosebowl', phrase: 'over-here', p: [1, 2, 3], ts: 0 });
    expect(results[3].reply).toEqual([{ t: 'social:denied', what: 'ping', reason: 'rate' }]);
    expect(room.handle('a', 'Al', 'rosebowl', ping, 30 + SOCIAL_LIMITS.pingRefillMs).broadcast).toHaveLength(1);
    const inside = new SocialRoom();
    expect(inside.handle('a', 'A', 'ucla', parseC2SSocial({ t: 'social:ping', phrase: 'over-here', p: [1, 2, 3], space: 'way/42' })!, 5).broadcast[0]).toMatchObject({ space: 'way/42', p: [1, 2, 3] });
    expect(inside.handle('a', 'A', 'ucla', { t: 'social:ping', phrase: 'gg' }, 6).broadcast[0]).not.toHaveProperty('space');
  });
  it('flooding every frame type yields a bounded number of broadcasts', () => {
    const room = new SocialRoom();
    let out = 0;
    for (let ms = 0; ms < 10_000; ms += 5) {
      const now = 1e6 + ms;
      for (const m of [{ t: 'social:emote', id: 'wave', ts: now }, { t: 'social:emote', id: null, ts: now }, { t: 'social:ping', phrase: 'gg' }, { t: 'social:appearance', a: encodeAppearance(DEFAULT_APPEARANCE) },
        { t: 'social:sit', seat: `s${ms % 7}` }, { t: 'social:sit', seat: null }] as C2SSocial[]) out += room.handle('a', 'A', 'ucla', m, now).broadcast.length;
    }
    // 10 s: <= 29 emote starts + as many cancels, 3 + 4 pings, 20 appearances, 40 sits + 40 stands
    expect(out).toBeLessThanOrEqual(29 * 2 + 7 + 20 + 80 + 4);
    expect(out).toBeGreaterThan(50);
  });
});
