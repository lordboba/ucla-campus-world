import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS, RateLimiter, isTeleport, parseC2S, sanitizeColor, sanitizeName, utf8Exceeds, utf8Length, validateParsed } from '../src/validation.ts';

test('sanitizeName: trims, strips control chars, bounds to 20, falls back', () => {
  assert.equal(sanitizeName('  Joe\u0000 \n Bruin  '), 'Joe Bruin');
  assert.equal(sanitizeName('x'.repeat(50)).length, 20);
  assert.equal(sanitizeName(''), 'Bruin');
  assert.equal(sanitizeName('\u0007​\n'), 'Bruin');
  assert.equal(sanitizeName(42), 'Bruin');
  assert.equal(sanitizeName('Zoë 🐻'), 'Zoë 🐻');
  assert.equal(Array.from(sanitizeName('🐻'.repeat(30))).length, 20);
});

test('sanitizeColor: only #rrggbb', () => {
  assert.equal(sanitizeColor('#2774AE'), '#2774ae');
  for (const bad of ['red', '#fff', '#12345g', '2774ae', '#2774ae00', null, 7, '#2774ae;x']) assert.equal(sanitizeColor(bad), null);
});

const state = (o: object = {}) => JSON.stringify({ t: 'state', zone: 'ucla', interior: null, room: null, p: [1, 2, 3], yaw: 0.5, anim: 'walk', ...o });

test('parseC2S: accepts every valid message type', () => {
  assert.deepEqual(parseC2S('{"t":"join","name":" Ann ","color":"#ABCDEF"}'), { ok: true, msg: { t: 'join', name: 'Ann', color: '#abcdef' } });
  assert.deepEqual(parseC2S('{"t":"join","name":"Ann","color":"blue"}'), { ok: true, msg: { t: 'join', name: 'Ann', color: '' } });
  assert.deepEqual(parseC2S(state({ interior: 'way/1', room: 'BOELTER-3400' })), {
    ok: true,
    msg: { t: 'state', zone: 'ucla', interior: 'way/1', room: 'BOELTER-3400', p: [1, 2, 3], yaw: 0.5, anim: 'walk' },
  });
  assert.deepEqual(parseC2S('{"t":"claim","classroomId":"MOORE-100"}'), { ok: true, msg: { t: 'claim', classroomId: 'MOORE-100' } });
  assert.deepEqual(parseC2S('{"t":"ping","ts":5}'), { ok: true, msg: { t: 'ping', ts: 5 } });
});

test('parseC2S: strips unknown fields from state', () => {
  const r = parseC2S(state({ id: 'p1', name: 'evil', extra: 1 }));
  assert.ok(r.ok);
  assert.deepEqual(Object.keys(r.msg).sort(), ['anim', 'interior', 'p', 'room', 't', 'yaw', 'zone']);
});

test('parseC2S: traversal anims and the grapple anchor (finite, near the player, outdoors only)', () => {
  for (const anim of ['fall', 'swing', 'wallrun', 'climb', 'roll']) assert.ok(parseC2S(state({ anim })).ok, anim);
  const ok = parseC2S(state({ anim: 'swing', g: [10, 30, -5] }));
  assert.ok(ok.ok && ok.msg.t === 'state');
  assert.deepEqual(ok.ok && ok.msg.t === 'state' ? ok.msg.g : null, [10, 30, -5]);
  // null / absent = no line; indoors the anchor is dropped, not an error
  const none = parseC2S(state({ g: null })), indoors = parseC2S(state({ interior: 'way/1', g: [1, 5, 3] }));
  assert.ok(none.ok && none.msg.t === 'state' && none.msg.g === undefined);
  assert.ok(indoors.ok && indoors.msg.t === 'state' && indoors.msg.g === undefined);
  for (const g of [[1, 2], [1, 2, 'x'], 'abc', [1, 2, 3, 4], [1, 500, 3], [200, 2, 3], [1, null, 3], {}]) assert.equal(parseC2S(state({ g })).ok, false, JSON.stringify(g));
  assert.equal(parseC2S('{"t":"state","zone":"ucla","interior":null,"room":null,"p":[1,2,3],"yaw":0,"anim":"swing","g":[1e999,0,0]}').ok, false);
});

test('parseC2S: rejects malformed input without throwing', () => {
  const bad = [
    '', 'not json', 'null', '[]', '42', '"str"', '{}', '{"t":"nope"}', '{"t":"join"}', '{"t":"join","name":5,"color":"#000000"}',
    state({ zone: 'mars' }), state({ p: [1, 2] }), state({ p: [1, 2, 'x'] }), state({ p: [1, null, 3] }), state({ p: 'abc' }),
    state({ p: [1e9, 0, 0] }), state({ yaw: 'a' }), state({ anim: 'fly' }), state({ interior: 5 }), state({ interior: '' }),
    state({ room: 'x'.repeat(65) }), state({ room: 'a\u0000b' }),
    '{"t":"state","zone":"ucla","interior":null,"room":null,"p":[1e999,0,0],"yaw":0,"anim":"idle"}',
    '{"t":"chat","text":"hi"}', '{"t":"claim"}', '{"t":"claim","classroomId":""}', '{"t":"ping"}', '{"t":"ping","ts":"1"}',
  ];
  for (const raw of bad) {
    const r = parseC2S(raw);
    assert.equal(r.ok, false, `should reject: ${raw.slice(0, 60)}`);
    assert.ok(!r.ok && r.error.length > 0);
  }
});

test('parseC2S: enforces the 4 KB message limit', () => {
  const r = parseC2S(JSON.stringify({ t: 'join', name: 'a'.repeat(LIMITS.maxMessageBytes), color: '' }));
  assert.deepEqual(r, { ok: false, error: 'message too large' });
});

test('utf8Length / utf8Exceeds: exact UTF-8 bytes, also for multi-byte text and lone surrogates', () => {
  const enc = new TextEncoder();
  const samples = ['', 'abc', 'Zoë', '€', '🐻', 'a🐻b', '\uD800', 'x\uDC00y', '\uD83D', '漢字'.repeat(50), 'é'.repeat(3000), '🐻'.repeat(1500)];
  for (const s of samples) {
    assert.equal(utf8Length(s), enc.encode(s).length, JSON.stringify(s.slice(0, 8)));
    const n = enc.encode(s).length;
    for (const limit of [0, 1, n - 1, n, n + 1, Math.floor(n / 2), s.length, s.length * 3, s.length * 3 - 1]) {
      if (limit < 0) continue;
      assert.equal(utf8Exceeds(s, limit), n > limit, `${JSON.stringify(s.slice(0, 8))} limit ${limit}`);
    }
  }
});

test('parseC2S: the 4 KB limit counts UTF-8 bytes (multi-byte names right at the limit)', () => {
  const max = LIMITS.maxMessageBytes;
  const frame = (pad: string) => `{"t":"join","name":"${pad}","color":""}`;
  const base = enc8(frame(''));
  // 3-byte characters: exactly at the limit passes, one byte over fails, although the UTF-16 length is far below it
  const k = Math.floor((max - base) / 3);
  const atLimit = frame('€'.repeat(k) + 'a'.repeat(max - base - 3 * k));
  assert.equal(enc8(atLimit), max);
  assert.equal(parseC2S(atLimit).ok, true);
  assert.deepEqual(parseC2S(frame('€'.repeat(k) + 'a'.repeat(max - base - 3 * k + 1))), { ok: false, error: 'message too large' });
  // 4-byte characters (surrogate pairs)
  const q = Math.floor((max - base) / 4);
  const emoji = frame('🐻'.repeat(q) + 'a'.repeat(max - base - 4 * q));
  assert.equal(enc8(emoji), max);
  assert.equal(parseC2S(emoji).ok, true);
  assert.deepEqual(parseC2S(frame('🐻'.repeat(q + 1))), { ok: false, error: 'message too large' });
});
function enc8(s: string): number { return new TextEncoder().encode(s).length; }

test('validateParsed: same result as parseC2S for an already parsed frame', () => {
  const frames = [
    '{"t":"join","name":" Ann ","color":"#ABCDEF"}', state(), state({ anim: 'fly' }), '{"t":"claim","classroomId":"MOORE-100"}',
    '{"t":"ping","ts":5}', '{"t":"ping"}', '{"t":"nope"}', '[1,2]', '7', 'null', '"x"',
  ];
  for (const f of frames) assert.deepEqual(validateParsed(JSON.parse(f)), parseC2S(f), f);
});

test('isTeleport: 60 m/s limit, exempt on zone/interior change', () => {
  const at = (x: number, o: object = {}) => ({ zone: 'ucla' as const, interior: null as string | null, p: [x, 0, 0] as [number, number, number], ...o });
  assert.equal(isTeleport(at(0), at(5), 100), false);        // 50 m/s
  assert.equal(isTeleport(at(0), at(11), 100), false);       // within the 5 m slack
  assert.equal(isTeleport(at(0), at(12), 100), true);
  assert.equal(isTeleport(at(0), at(500), 100), true);
  assert.equal(isTeleport(at(0), at(500), 10_000), false);   // slow enough over 10 s
  assert.equal(isTeleport(at(0), at(500, { zone: 'rosebowl' }), 100), false);
  assert.equal(isTeleport(at(0), at(500, { interior: 'way/1' }), 100), false);
  assert.equal(isTeleport(at(0, { interior: 'way/1' }), at(500), 100), false);
});

test('RateLimiter: 5 per 5 s sliding window', () => {
  const rl = new RateLimiter(5, 5000);
  for (let i = 0; i < 5; i++) assert.equal(rl.allow(1000 + i), true);
  assert.equal(rl.allow(1010), false);
  assert.equal(rl.allow(5999), false);
  assert.equal(rl.allow(6000), true);   // first hit (t=1000) expired
  assert.equal(rl.allow(6000), false);
  assert.equal(rl.allow(6004), true);   // the remaining four expire by 6004 ...
  assert.equal(rl.allow(20_000), true);
});

test('state: equipped cosmetics are an optional short list of reward-id shaped strings', () => {
  const base = { t: 'state', zone: 'ucla', interior: null, room: null, p: [0, 0, 0], yaw: 0, anim: 'idle' };
  const ok = parseC2S(JSON.stringify({ ...base, cos: ['title-punctual', 'trail-honey-paws'] }));
  assert.ok(ok.ok && ok.msg.t === 'state');
  assert.deepEqual(ok.msg.cos, ['title-punctual', 'trail-honey-paws']);
  const none = parseC2S(JSON.stringify({ ...base, cos: [] }));
  assert.ok(none.ok && none.msg.t === 'state' && none.msg.cos === undefined);
  for (const bad of [['<b>'], 'title', [1], ['a', 'b', 'c', 'd', 'e', 'f'], ['x'.repeat(41)]]) {
    assert.equal(parseC2S(JSON.stringify({ ...base, cos: bad })).ok, false, JSON.stringify(bad));
  }
});

test('state: live status cosmetics (Banana Man, HYPER underglow) ride on top of the 5 quest slots, each at most once', () => {
  const base = { t: 'state', zone: 'ucla', interior: null, room: null, p: [0, 0, 0], yaw: 0, anim: 'idle' };
  const five = ['a', 'b', 'c', 'd', 'e'];
  const full = [...five, 'banana-gold', 'hyper-glow'];
  const ok = parseC2S(JSON.stringify({ ...base, cos: full }));
  assert.ok(ok.ok && ok.msg.t === 'state');
  assert.deepEqual(ok.msg.cos, full);
  assert.equal(parseC2S(JSON.stringify({ ...base, cos: [...five, 'banana-suit', 'banana-gold', 'hyper-glow'] })).ok, true);
  for (const bad of [[...five, 'f', 'hyper-glow'], ['hyper-glow', 'hyper-glow'], [...five, 'hyper-glow', 'hyper-glow']]) {
    assert.equal(parseC2S(JSON.stringify({ ...base, cos: bad })).ok, false, JSON.stringify(bad));
  }
});
