import { describe, expect, it } from 'vitest';
import {
  DEFAULT_APPEARANCE, EMOTE_IDS, HAT_IDS, QUICK_CHAT_IDS, SOCIAL_LIMITS, SocialRoom, TokenBucket,
  decodeAppearance, encodeAppearance, isC2SSocialType, normalizeHex, parseC2SSocial, sanitizeSocialText,
} from '../../../shared/social.ts';

describe('parseC2SSocial', () => {
  it('accepts every emote id and a cancel, dropping unknown fields', () => {
    for (const id of EMOTE_IDS) expect(parseC2SSocial({ t: 'social:emote', id, ts: 1000.4, extra: 1 })).toEqual({ t: 'social:emote', id, ts: 1000 });
    expect(parseC2SSocial({ t: 'social:emote', id: null, ts: 5 })).toEqual({ t: 'social:emote', id: null, ts: 5 });
  });
  it('rejects bad emotes', () => {
    expect(parseC2SSocial({ t: 'social:emote', id: 'floss', ts: 1 })).toBeNull();
    expect(parseC2SSocial({ t: 'social:emote', id: 'wave' })).toBeNull();
    expect(parseC2SSocial({ t: 'social:emote', id: 'wave', ts: NaN })).toBeNull();
    expect(parseC2SSocial({ t: 'social:emote', id: 'wave', ts: -1 })).toBeNull();
    expect(parseC2SSocial({ t: 'social:emote', id: 'wave', ts: '12' })).toBeNull();
    expect(parseC2SSocial({ t: 'social:emote', id: 3, ts: 1 })).toBeNull();
  });
  it('validates pings: phrase, position bounds, argument rules', () => {
    for (const phrase of QUICK_CHAT_IDS) expect(parseC2SSocial({ t: 'social:ping', phrase })).toEqual({ t: 'social:ping', phrase });
    expect(parseC2SSocial({ t: 'social:ping', p: [1.234567, 2, -3.999] })).toEqual({ t: 'social:ping', p: [1.23, 2, -4] });
    expect(parseC2SSocial({ t: 'social:ping' })).toBeNull();
    expect(parseC2SSocial({ t: 'social:ping', phrase: 'hello' })).toBeNull();
    expect(parseC2SSocial({ t: 'social:ping', p: [0, 0] })).toBeNull();
    expect(parseC2SSocial({ t: 'social:ping', p: [SOCIAL_LIMITS.coordMax + 1, 0, 0] })).toBeNull();
    expect(parseC2SSocial({ t: 'social:ping', p: [0, SOCIAL_LIMITS.heightMax + 1, 0] })).toBeNull();
    expect(parseC2SSocial({ t: 'social:ping', p: [0, Infinity, 0] })).toBeNull();
    expect(parseC2SSocial({ t: 'social:ping', p: ['1', 0, 0] })).toBeNull();
    // arg only with the two phrases that take a place
    expect(parseC2SSocial({ t: 'social:ping', phrase: 'gg', arg: 'x' })).toBeNull();
    expect(parseC2SSocial({ t: 'social:ping', arg: 'x', p: [0, 0, 0] })).toBeNull();
    expect(parseC2SSocial({ t: 'social:ping', phrase: 'meet-at', arg: '  Royce <b>Hall</b>\n ' })).toEqual({ t: 'social:ping', phrase: 'meet-at', arg: 'Royce bHall/b' });
    expect(parseC2SSocial({ t: 'social:ping', phrase: 'meet-at', arg: 'x'.repeat(SOCIAL_LIMITS.argMaxLen * 4 + 1) })).toBeNull();
    const long = parseC2SSocial({ t: 'social:ping', phrase: 'race-you', arg: 'y'.repeat(100) });
    expect(long && long.t === 'social:ping' && [...(long.arg ?? '')].length).toBe(SOCIAL_LIMITS.argMaxLen);
  });
  it('validates sit', () => {
    expect(parseC2SSocial({ t: 'social:sit', seat: null })).toEqual({ t: 'social:sit', seat: null });
    expect(parseC2SSocial({ t: 'social:sit', seat: 'ucla#-#node/12:l' })).toEqual({ t: 'social:sit', seat: 'ucla#-#node/12:l' });
    expect(parseC2SSocial({ t: 'social:sit', seat: '' })).toBeNull();
    expect(parseC2SSocial({ t: 'social:sit', seat: 'a b' })).toBeNull();
    expect(parseC2SSocial({ t: 'social:sit', seat: '<x>' })).toBeNull();
    expect(parseC2SSocial({ t: 'social:sit', seat: 'x'.repeat(SOCIAL_LIMITS.seatIdMaxLen + 1) })).toBeNull();
    expect(parseC2SSocial({ t: 'social:sit' })).toBeNull();
  });
  it('validates and canonicalises appearance', () => {
    const a = encodeAppearance(DEFAULT_APPEARANCE);
    expect(parseC2SSocial({ t: 'social:appearance', a })).toEqual({ t: 'social:appearance', a });
    expect(parseC2SSocial({ t: 'social:appearance', a: 'junk' })).toBeNull();
    expect(parseC2SSocial({ t: 'social:appearance', a: 5 })).toBeNull();
  });
  it('rejects non-objects and other protocols', () => {
    for (const v of [null, undefined, 3, 'social:emote', [], { t: 'chat', text: 'x' }, { t: 'social:nope' }]) expect(parseC2SSocial(v)).toBeNull();
    expect(isC2SSocialType('social:emote')).toBe(true);
    expect(isC2SSocialType('chat')).toBe(false);
    expect(isC2SSocialType(4)).toBe(false);
  });
});

describe('appearance wire form', () => {
  it('round-trips and stays within the size limit', () => {
    const a = { ...DEFAULT_APPEARANCE, body: '#ffffff', secondary: '#000000', tone: 9, hair: 9, top: 'stripe-tee' as const, bottom: 'joggers' as const,
      pack: 'roll-top' as const, hat: HAT_IDS[HAT_IDS.length - 1], glasses: 'shades' as const };
    const s = encodeAppearance(a);
    expect(s.length).toBeLessThanOrEqual(SOCIAL_LIMITS.appearanceMaxLen);
    expect(decodeAppearance(s)).toEqual(a);
    expect(encodeAppearance(DEFAULT_APPEARANCE)).toBe('1.2774ae.ffd100.0.0.0.0.0.0.0');
  });
  it('rejects wrong versions, out-of-range indices and malformed strings', () => {
    expect(decodeAppearance('2.2774ae.ffd100.0.0.0.0.0.0.0')).toBeNull();
    expect(decodeAppearance('1.2774ae.ffd100.10.0.0.0.0.0.0')).toBeNull();
    expect(decodeAppearance('1.2774ae.ffd100.0.0.99.0.0.0.0')).toBeNull();
    expect(decodeAppearance('1.2774ae.ffd100.0.0.0.0.0.99.0')).toBeNull();
    expect(decodeAppearance('1.2774AE.ffd100.0.0.0.0.0.0.0')).toBeNull();
    expect(decodeAppearance('1.2774ae.ffd10.0.0.0.0.0.0.0')).toBeNull();
    expect(decodeAppearance('1.2774ae.ffd100.0.0.0.0.0.0')).toBeNull();
    expect(decodeAppearance('1.2774ae.ffd100.-1.0.0.0.0.0.0')).toBeNull();
    expect(decodeAppearance('1.2774ae.ffd100.0.0.0.0.0.0.0.0')).toBeNull();
    expect(decodeAppearance('1.2774ae.ffd100.1e1.0.0.0.0.0.0')).toBeNull();
    expect(decodeAppearance('x'.repeat(500))).toBeNull();
    expect(decodeAppearance('')).toBeNull();
    expect(decodeAppearance(null)).toBeNull();
  });
  it('normalises hex colours', () => {
    expect(normalizeHex('#ABC')).toBe('#aabbcc');
    expect(normalizeHex('2774AE')).toBe('#2774ae');
    expect(normalizeHex('red')).toBeNull();
    expect(normalizeHex(12)).toBeNull();
  });
});

describe('sanitizeSocialText', () => {
  it('strips control characters, markup brackets and bidi overrides, collapses whitespace, truncates', () => {
    expect(sanitizeSocialText('  hi\n\tthere  ', 50)).toBe('hi there');
    expect(sanitizeSocialText('<img src=x onerror=1>', 50)).toBe('img src=x onerror=1');
    expect(sanitizeSocialText('a‮b\u0000c', 50)).toBe('a b c');
    expect(sanitizeSocialText('abcdefghij', 5)).toBe('abcd…');
    expect([...sanitizeSocialText('😀'.repeat(20), 8)].length).toBe(8);
    expect(sanitizeSocialText(42, 10)).toBe('');
  });
});

describe('TokenBucket', () => {
  it('allows a burst then one per refill interval', () => {
    const b = new TokenBucket(3, 1000);
    expect([b.take(0), b.take(1), b.take(2), b.take(3)]).toEqual([true, true, true, false]);
    expect(b.waitMs(3)).toBeGreaterThan(900);
    expect(b.take(900)).toBe(false);
    expect(b.take(1100)).toBe(true);
    expect(b.take(1200)).toBe(false);
    expect(b.take(60_000)).toBe(true);
    expect(b.waitMs(60_000)).toBe(0);
  });
});

describe('SocialRoom (server reducer)', () => {
  const emote = (id: string | null, ts: number) => parseC2SSocial({ t: 'social:emote', id, ts })!;
  it('relays emotes, rate limits them and clamps skewed timestamps', () => {
    const room = new SocialRoom();
    let out = room.handle('a', 'Al', 'ucla', emote('wave', 10_000), 10_050);
    expect(out.broadcast).toEqual([{ t: 'social:emote', from: 'a', id: 'wave', ts: 10_000 }]);
    out = room.handle('a', 'Al', 'ucla', emote('bow', 10_100), 10_100);
    expect(out.broadcast).toEqual([]);
    expect(out.reply).toEqual([{ t: 'social:denied', what: 'emote', reason: 'rate' }]);
    out = room.handle('a', 'Al', 'ucla', emote('bow', 99_000), 20_000);
    expect(out.broadcast[0]).toMatchObject({ id: 'bow', ts: 20_000 });
    // cancel is never rate limited
    expect(room.handle('a', 'Al', 'ucla', emote(null, 0), 20_001).broadcast).toEqual([{ t: 'social:emote', from: 'a', id: null, ts: 20_001 }]);
  });
  it('remembers looping emotes, seats and appearance for late joiners', () => {
    const room = new SocialRoom();
    room.handle('a', 'Al', 'ucla', emote('dance-bounce', 1000), 1000);
    room.handle('a', 'Al', 'ucla', parseC2SSocial({ t: 'social:appearance', a: '1.ff0000.00ff00.1.2.1.0.1.2.1' })!, 1000);
    room.handle('b', 'Bo', 'ucla', parseC2SSocial({ t: 'social:sit', seat: 's1' })!, 1000);
    room.handle('c', 'Cy', 'ucla', emote('wave', 1000), 1000);
    const snap = room.snapshotFor('b');
    expect(snap).toEqual({ t: 'social:state', players: [{ id: 'a', a: '1.ff0000.00ff00.1.2.1.0.1.2.1', emote: { id: 'dance-bounce', ts: 1000 } }] });
    expect(room.snapshotFor().t === 'social:state' && room.snapshotFor()).toMatchObject({ players: [{ id: 'a' }, { id: 'b', seat: 's1' }] });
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
    expect(room.seatOwner('s2')).toBeNull();
    expect(room.leave('zz')).toEqual([]);
  });
  it('rate limits pings with a token bucket and stamps zone, name and server time', () => {
    const room = new SocialRoom();
    const ping = parseC2SSocial({ t: 'social:ping', phrase: 'over-here', p: [1, 2, 3] })!;
    const results = [0, 10, 20, 30].map((t) => room.handle('a', 'Al', 'rosebowl', ping, t));
    expect(results.map((r) => r.broadcast.length)).toEqual([1, 1, 1, 0]);
    expect(results[0].broadcast[0]).toEqual({ t: 'social:ping', from: 'a', name: 'Al', zone: 'rosebowl', phrase: 'over-here', p: [1, 2, 3], ts: 0 });
    expect(results[3].reply).toEqual([{ t: 'social:denied', what: 'ping', reason: 'rate' }]);
    expect(room.handle('a', 'Al', 'rosebowl', ping, 30 + SOCIAL_LIMITS.pingRefillMs).broadcast).toHaveLength(1);
  });
});
