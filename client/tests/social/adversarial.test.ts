// Adversarial / edge-case tests added by the review pass: degenerate inputs, broken clocks, hostile frames,
// interior scoping of pings, client-side rate limiting, determinism.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  DEFAULT_APPEARANCE, EMOTE_IDS, SOCIAL_LIMITS, SocialRoom, TokenBucket, decodeAppearance, encodeAppearance, parseC2SSocial, sanitizeSocialText,
  type C2SSocial, type S2CSocial,
} from '../../../shared/social.ts';
import { loadAppearance, sanitizeAppearance } from '../../src/social/appearance.ts';
import { BUBBLE_LIMITS, BubbleModel, bubbleDistanceAlpha, wrapBubbleText } from '../../src/social/bubbles.ts';
import { EmotePlayback, emoteWeight, sampleEmote } from '../../src/social/emotes.ts';
import { Favourites, MeetUp, friendMarkers, labelledMarkers } from '../../src/social/friends.ts';
import { applyAppearance, outfitPoolSize, removeAppearance } from '../../src/social/outfit.ts';
import { PHOTO_LIMITS, emptyPhotoInput, photoCamFrom, stepPhotoCam, type PhotoCamState } from '../../src/social/photoCamera.ts';
import { PingModel, pingSpaceId } from '../../src/social/pings.ts';
import { createPose, poseIsFinite } from '../../src/social/pose.ts';
import { applyPose, createTestAvatarGroup, findRig } from '../../src/social/rig.ts';
import { SitController, seatsFromPois, selectSeat, type Seat } from '../../src/social/seats.ts';
import { SocialSystem, type SocialHost } from '../../src/social/system.ts';
import { wheelPick } from '../../src/social/wheel.ts';
import type { PlayerState } from '../../../shared/types.ts';

const wellFormed = (s: string): boolean => (s as unknown as { isWellFormed?: () => boolean }).isWellFormed?.() ?? true;
const camFinite = (s: PhotoCamState): boolean => [s.x, s.y, s.z, s.yaw, s.pitch, s.roll, s.fov].every(Number.isFinite);
const rigFinite = (g: THREE.Object3D): boolean => {
  let ok = true;
  g.traverse((o) => { if (![o.position.x, o.position.y, o.position.z, o.rotation.x, o.rotation.y, o.rotation.z].every(Number.isFinite)) ok = false; });
  return ok;
};

/** One client + the server reducer, with a controllable clock, interior and avatar set. */
function client(id = 'a', room = new SocialRoom()) {
  const st = { now: 1_000_000, interior: null as string | null, local: createTestAvatarGroup() as THREE.Object3D | null, sent: [] as C2SSocial[], echo: [] as S2CSocial[], remotes: new Map<string, THREE.Object3D>(), pos: [1, 0, 2] as [number, number, number] };
  const host: SocialHost = {
    send: (m) => {
      st.sent.push(m);
      const parsed = parseC2SSocial(JSON.parse(JSON.stringify(m)));
      expect(parsed, JSON.stringify(m)).not.toBeNull();
      const out = room.handle(id, id, 'ucla', parsed!, st.now);
      st.echo.push(...out.broadcast, ...out.reply);
      for (const f of [...out.broadcast, ...out.reply]) sys.handleServer(f);
    },
    serverNow: () => st.now, localId: () => id, localAvatar: () => st.local, remoteAvatar: (r) => st.remotes.get(r) ?? null,
    zone: () => 'ucla', interior: () => st.interior, position: () => st.pos,
  };
  const sys = new SocialSystem(host);
  const idle = { anim: 'idle', speed: 0, wantsToMove: false };
  return { sys, st, room, idle };
}

describe('protocol: hostile and degenerate frames', () => {
  it('never throws and never accepts garbage', () => {
    const junk: unknown[] = [undefined, null, 0, '', 'social:emote', [], [1, 2], { t: null }, { t: 'social:emote' }, { t: 'social:emote', id: 'wave' },
      { t: 'social:emote', id: 'wave', ts: NaN }, { t: 'social:emote', id: 'wave', ts: Infinity }, { t: 'social:emote', id: 'wave', ts: -1 }, { t: 'social:emote', id: 'wave', ts: '5' },
      { t: 'social:emote', id: ['wave'], ts: 5 }, { t: 'social:emote', id: 'toString', ts: 5 }, { t: 'social:emote', id: '__proto__', ts: 5 },
      { t: 'social:ping' }, { t: 'social:ping', p: [0, 0] }, { t: 'social:ping', p: [0, 0, 0, 0] }, { t: 'social:ping', p: ['0', 0, 0] }, { t: 'social:ping', p: [NaN, 0, 0] },
      { t: 'social:ping', p: [0, 1e9, 0] }, { t: 'social:ping', p: { 0: 1, 1: 2, 2: 3, length: 3 } }, { t: 'social:ping', phrase: 'constructor' },
      { t: 'social:ping', phrase: 'meet-at', arg: 'x'.repeat(10_000) }, { t: 'social:ping', phrase: 'meet-at', arg: { toString: () => 'x' } },
      { t: 'social:ping', p: [0, 0, 0], space: 'a b' }, { t: 'social:ping', p: [0, 0, 0], space: 7 }, { t: 'social:ping', p: [0, 0, 0], space: 'x'.repeat(81) },
      { t: 'social:appearance' }, { t: 'social:appearance', a: {} }, { t: 'social:appearance', a: '1.zzzzzz.ffd100.0.0.0.0.0.0.0' }, { t: 'social:appearance', a: '1.2774ae.ffd100.0.0.0.0.0.0.0.0' },
      { t: 'social:appearance', a: '1.2774ae.ffd100.-1.0.0.0.0.0.0' }, { t: 'social:appearance', a: '1.2774ae.ffd100.1e1.0.0.0.0.0.0' }, { t: 'social:appearance', a: '.'.repeat(64) },
      { t: 'social:sit' }, { t: 'social:sit', seat: '' }, { t: 'social:sit', seat: 5 }, { t: 'social:sit', seat: 'a|b' }, { t: 'social:sit', seat: 'x'.repeat(81) }, { t: 'social:sit', seat: '<x>' },
      { t: 'social:state', players: [] }, { t: 'social:denied' }, { t: 'chat', text: 'hi' }];
    for (const j of junk) expect(parseC2SSocial(j), JSON.stringify(j)).toBeNull();
  });

  it('the parsed frame is a clean copy that survives a JSON round trip unchanged (idempotent)', () => {
    const frames: unknown[] = [{ t: 'social:emote', id: 'bow', ts: 12.7, extra: 1 }, { t: 'social:ping', phrase: 'meet-at', arg: '  Royce\u0000 Hall ', p: [1.23456, 2, -3.999999], space: 'way/123', junk: {} },
      { t: 'social:appearance', a: encodeAppearance(DEFAULT_APPEARANCE), x: 1 }, { t: 'social:sit', seat: 'ucla#-#node/1:l' }, { t: 'social:sit', seat: null }];
    for (const f of frames) {
      const a = parseC2SSocial(f);
      expect(a).not.toBeNull();
      expect(parseC2SSocial(JSON.parse(JSON.stringify(a)))).toEqual(a);
      expect(Object.keys(a!)).not.toContain('extra');
    }
    expect(parseC2SSocial({ t: 'social:ping', phrase: 'gg', space: 'way/1' })).toEqual({ t: 'social:ping', phrase: 'gg' });   // space is only kept with a position
  });

  it('sanitised text never contains brackets or control characters and never splits a surrogate pair', () => {
    const nasty = '<<scr<script>ipt>>‮\u0007😀😀😀😀😀😀\r\n\t<';
    for (let max = 0; max <= 12; max++) {
      const s = sanitizeSocialText(nasty, max);
      expect([...s].length).toBeLessThanOrEqual(Math.max(1, max));
      expect(/[<>\u0000-\u001f‮]/.test(s)).toBe(false);
      expect(wellFormed(s)).toBe(true);
    }
    expect(sanitizeSocialText(null, 10)).toBe('');
    expect(sanitizeSocialText({ length: 3 }, 10)).toBe('');
  });

  it('decodeAppearance / sanitizeAppearance survive fuzzing and always produce in-range values', () => {
    let seed = 12345;
    const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const alphabet = '0123456789abcdef.-e+ #';
    for (let i = 0; i < 2000; i++) {
      let s = '';
      const n = Math.floor(rnd() * 70);
      for (let k = 0; k < n; k++) s += alphabet[Math.floor(rnd() * alphabet.length)];
      const a = decodeAppearance(s);
      if (a) expect(decodeAppearance(encodeAppearance(a))).toEqual(a);
    }
    const weird = [Object.create({ hat: 'cap' }), { tone: 1.5, hair: -0, top: {}, hat: 'acc-foam-paw', body: '#GGGGGG', secondary: 12 }, [], 'x', 42, null, { tone: Infinity, hair: NaN }];
    for (const w of weird) {
      const a = sanitizeAppearance(w, () => false);
      expect(decodeAppearance(encodeAppearance(a))).toEqual(a);
      expect(a.hat.startsWith('acc-')).toBe(false);
    }
    const throwing = { getItem: (): string => { throw new Error('denied'); }, setItem: (): void => { throw new Error('denied'); } };
    expect(loadAppearance(throwing)).toEqual(DEFAULT_APPEARANCE);
  });

  it('the token bucket survives a broken or backwards clock without opening up', () => {
    const b = new TokenBucket(2, 1000);
    expect(b.take(NaN)).toBe(false);
    expect(b.take(Infinity)).toBe(false);
    expect(b.take(5000)).toBe(true); expect(b.take(5000)).toBe(true); expect(b.take(5000)).toBe(false);
    expect(b.take(100)).toBe(false);                 // clock went backwards: no refill
    expect(b.take(NaN)).toBe(false);
    expect(b.take(1100)).toBe(true);                 // one refill interval after the last accepted reading
    expect(b.take(1101)).toBe(false);
    expect(b.waitMs(1101)).toBeGreaterThan(0);
  });
});

describe('server reducer: abuse and determinism', () => {
  it('a cancel with nothing running is not broadcast; only one cancel per start gets through', () => {
    const room = new SocialRoom();
    for (let i = 0; i < 50; i++) expect(room.handle('a', 'A', 'ucla', { t: 'social:emote', id: null, ts: 0 }, 1000 + i).broadcast).toHaveLength(0);
    expect(room.handle('a', 'A', 'ucla', { t: 'social:emote', id: 'wave', ts: 2000 }, 2000).broadcast).toHaveLength(1);
    expect(room.handle('a', 'A', 'ucla', { t: 'social:emote', id: null, ts: 2001 }, 2001).broadcast).toEqual([{ t: 'social:emote', from: 'a', id: null, ts: 2001 }]);
    expect(room.handle('a', 'A', 'ucla', { t: 'social:emote', id: null, ts: 2002 }, 2002).broadcast).toHaveLength(0);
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

  it('pings relay the interior space only together with a position', () => {
    const room = new SocialRoom();
    const m = parseC2SSocial({ t: 'social:ping', phrase: 'over-here', p: [1, 2, 3], space: 'way/42' })!;
    expect(room.handle('a', 'A', 'ucla', m, 5).broadcast[0]).toMatchObject({ t: 'social:ping', space: 'way/42', p: [1, 2, 3], zone: 'ucla' });
    expect(room.handle('a', 'A', 'ucla', { t: 'social:ping', phrase: 'gg' }, 6).broadcast[0]).not.toHaveProperty('space');
  });

  it('is deterministic: the same frame sequence produces the same output and snapshot', () => {
    const run = (): string => {
      const room = new SocialRoom(); const log: unknown[] = [];
      for (let i = 0; i < 300; i++) {
        const id = `p${i % 4}`, now = 1000 + i * 137;
        const m: C2SSocial = i % 5 === 0 ? { t: 'social:sit', seat: `seat${i % 3}` } : i % 5 === 1 ? { t: 'social:emote', id: EMOTE_IDS[i % EMOTE_IDS.length], ts: now + (i % 2 ? 9000 : 0) }
          : i % 5 === 2 ? { t: 'social:ping', phrase: 'gg' } : i % 5 === 3 ? { t: 'social:sit', seat: null } : { t: 'social:emote', id: null, ts: now };
        log.push(room.handle(id, id, 'ucla', m, now));
        if (i === 200) log.push(room.leave('p1'));
      }
      log.push(room.snapshotFor('p0'));
      return JSON.stringify(log);
    };
    expect(run()).toBe(run());
  });

  it('leave() of an unknown player and double leave are harmless; the seat is free afterwards', () => {
    const room = new SocialRoom();
    expect(room.leave('ghost')).toEqual([]);
    room.handle('a', 'A', 'ucla', { t: 'social:sit', seat: 's' }, 1000);
    expect(room.leave('a')).toEqual([{ t: 'social:sit', from: 'a', seat: null }]);
    expect(room.leave('a')).toEqual([]);
    expect(room.seatOwner('s')).toBeNull();
    expect(room.handle('b', 'B', 'ucla', { t: 'social:sit', seat: 's' }, 2000).broadcast).toHaveLength(1);
  });
});

describe('emotes: broken clocks and long sessions', () => {
  it('a NaN / negative time has zero weight and never writes a non-finite pose', () => {
    const p = createPose();
    for (const id of EMOTE_IDS) {
      expect(emoteWeight(id, NaN)).toBe(0);
      expect(emoteWeight(id, -1)).toBe(0);
      const pb = new EmotePlayback();
      pb.start(id, 1000);
      expect(pb.sample(NaN, p)).toBe(0);
      expect(poseIsFinite(p)).toBe(true);
      // looping emotes stay finite and bounded after a week
      expect(poseIsFinite(sampleEmote(id, 7 * 86400 + 0.123, p))).toBe(true);
      expect(Math.abs(p.bodyY)).toBeLessThan(1.2);
    }
  });

  it('the cheer bends the raised elbows as designed (regression: the assignment was swallowed by a comment)', () => {
    const p = sampleEmote('cheer', 0.5, createPose());
    expect(p.elbowL).toBeCloseTo(0.25, 6); expect(p.elbowR).toBeCloseTo(0.25, 6);
    expect(p.armLX).toBeGreaterThan(2.5); expect(p.armLZ).toBeLessThan(0); expect(p.armRZ).toBeGreaterThan(0);
  });

  it('clapping hands meet near the centre line instead of crossing far over (forward kinematics on the rig)', () => {
    const g = createTestAvatarGroup(), rig = findRig(g)!;
    applyPose(rig, sampleEmote('eight-clap', 0.4, createPose()), 1);   // first beat: hands together
    g.updateMatrixWorld(true);
    const hand = (side: 'armL' | 'armR'): THREE.Vector3 => rig[side].joint.localToWorld(new THREE.Vector3(0, -0.3, 0));
    const l = hand('armL'), r = hand('armR');
    expect(Math.abs(l.x - r.x)).toBeLessThan(0.16);         // together...
    expect(l.x).toBeLessThan(0.08); expect(r.x).toBeGreaterThan(-0.08);   // ...without swapping sides by more than a hand
    expect(l.y).toBeGreaterThan(1.0); expect(l.z).toBeLessThan(-0.1);     // in front of the chest
  });

  it('a start far in the past (finite emote) is ignored; far in the future is clamped to now', () => {
    const pb = new EmotePlayback(), p = createPose();
    pb.start('wave', 1e6, 1e6 - 60_000); expect(pb.active).toBe(false);
    pb.start('wave', 1e6, 1e12); expect(pb.startMs).toBe(1e6);
    pb.start('dance-bounce', 1e6, 0);                        // a looping emote that has been running "forever"
    expect(pb.sample(1e6 + 500, p)).toBeGreaterThan(0.9);
    expect(poseIsFinite(p)).toBe(true);
  });
});

describe('photo camera: degenerate steps', () => {
  const b = { anchor: [0, 1.5, 0] as const, groundAt: () => 0 };
  it('zero, negative, NaN and infinite dt never move or poison the camera', () => {
    for (const dt of [0, -1, NaN, -Infinity]) {
      const s = photoCamFrom([1, 2, 3], 0.5, 0.1);
      const before = { ...s };
      stepPhotoCam(s, { ...emptyPhotoInput(), forward: 1, right: 1, up: 1, roll: 1, zoom: 1, fast: true }, dt, b);
      expect(s).toEqual(before);
    }
    const s = photoCamFrom([1, 2, 3], 0.5, 0.1);
    stepPhotoCam(s, { ...emptyPhotoInput(), forward: 1, fast: true }, Infinity, b);
    expect(camFinite(s)).toBe(true);
    expect(Math.hypot(s.x - 1, s.y - 2, s.z - 3)).toBeLessThanOrEqual(PHOTO_LIMITS.fastSpeed * PHOTO_LIMITS.maxStep + 1e-9);
  });

  it('NaN inputs are ignored and a poisoned position snaps back to the anchor', () => {
    const s = photoCamFrom([1, 2, 3], 0.5, 0.1);
    stepPhotoCam(s, { forward: NaN, right: NaN, up: NaN, yawDelta: NaN, pitchDelta: NaN, roll: NaN, zoom: NaN, fast: false }, 0.016, b);
    expect(camFinite(s)).toBe(true);
    expect([s.x, s.y, s.z]).toEqual([1, 2, 3]);
    s.x = NaN;
    stepPhotoCam(s, emptyPhotoInput(), 0.016, b);
    expect([s.x, s.y, s.z]).toEqual([0, 1.5, 0]);
  });

  it('a random walk of 3 000 steps stays finite, on the leash, above ground and inside every limit; it is deterministic', () => {
    const run = (): PhotoCamState => {
      let seed = 99;
      const rnd = (): number => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296 * 2 - 1; };
      const s = photoCamFrom([0, 3, 0], 0, 0), inp = emptyPhotoInput();
      for (let i = 0; i < 3_000; i++) {
        inp.forward = rnd() * 3; inp.right = rnd() * 3; inp.up = rnd() * 3; inp.roll = rnd() * 2; inp.zoom = rnd() * 2; inp.yawDelta = rnd() * 10; inp.pitchDelta = rnd() * 10; inp.fast = rnd() > 0;
        stepPhotoCam(s, inp, Math.abs(rnd()) * 0.5, b);
        if (!camFinite(s)) throw new Error(`non-finite at step ${i}`);
        expect(Math.hypot(s.x, s.y - 1.5, s.z)).toBeLessThanOrEqual(PHOTO_LIMITS.maxDistance + 0.26);
        expect(s.y).toBeGreaterThanOrEqual(PHOTO_LIMITS.minClearance - 1e-9);
        expect(Math.abs(s.pitch)).toBeLessThanOrEqual(PHOTO_LIMITS.maxPitch); expect(Math.abs(s.roll)).toBeLessThanOrEqual(PHOTO_LIMITS.maxRoll + 1e-12);
        expect(s.fov).toBeGreaterThanOrEqual(PHOTO_LIMITS.minFov); expect(s.fov).toBeLessThanOrEqual(PHOTO_LIMITS.maxFov);
        expect(Math.abs(s.yaw)).toBeLessThanOrEqual(Math.PI + 1e-12);
      }
      return s;
    };
    expect(run()).toEqual(run());
  });
});

describe('bubbles and pings: degenerate inputs', () => {
  it('a NaN distance hides the bubble instead of producing a NaN opacity', () => {
    expect(bubbleDistanceAlpha(NaN)).toBe(0);
    expect(bubbleDistanceAlpha(Infinity, 'quick')).toBe(0);
    const m = new BubbleModel();
    m.add('a', 'hello', 0);
    expect(m.layout(500, () => ({ x: 10, y: 10, dist: NaN, visible: true }))).toHaveLength(0);
    expect(new BubbleModel().layout(0, () => null)).toHaveLength(0);
  });

  it('a flood of speakers stays capped, finite and stable between identical calls', () => {
    const m = new BubbleModel();
    for (let i = 0; i < 400; i++) m.add(`p${i % 80}`, `line ${i} ${'x'.repeat(i % 120)}`, i);
    const anchor = (o: string) => ({ x: Number(o.slice(1)) * 10, y: 300, dist: 5 + Number(o.slice(1)) * 0.2, visible: true });
    const a = m.layout(1000, anchor).map((p) => [p.bubble.id, p.x, p.y, p.alpha]);
    const b = m.layout(1000, anchor).map((p) => [p.bubble.id, p.x, p.y, p.alpha]);
    expect(a).toHaveLength(BUBBLE_LIMITS.maxVisible);
    expect(b).toEqual(a);
    expect(a.flat().every(Number.isFinite)).toBe(true);
    for (const bub of m.all()) { expect(bub.lines.length).toBeLessThanOrEqual(BUBBLE_LIMITS.maxLines); expect([...bub.text].length).toBeLessThanOrEqual(SOCIAL_LIMITS.bubbleMaxLen); }
    m.layout(1e9, anchor);
    expect(m.count).toBe(0);
  });

  it('wrapping handles empty text, one giant word, emoji and silly limits', () => {
    expect(wrapBubbleText('')).toEqual([]);
    expect(wrapBubbleText('     ')).toEqual([]);
    const giant = wrapBubbleText('x'.repeat(500));
    expect(giant).toHaveLength(3); expect(giant[2].endsWith('…')).toBe(true);
    for (const l of giant) expect([...l].length).toBeLessThanOrEqual(BUBBLE_LIMITS.lineChars);
    const emoji = wrapBubbleText('😀'.repeat(60));
    for (const l of emoji) { expect([...l].length).toBeLessThanOrEqual(BUBBLE_LIMITS.lineChars); expect(wellFormed(l)).toBe(true); }
    expect(wrapBubbleText('a b c', 1, 2)).toEqual(['a', '…']);
  });

  it('ping markers are scoped to the interior they were placed in', () => {
    const pm = new PingModel();
    const ping = (from: string, space?: string): Extract<S2CSocial, { t: 'social:ping' }> => ({ t: 'social:ping', from, name: from, zone: 'ucla', p: [1, 0, 2], ts: 0, ...(space ? { space } : {}) });
    expect(pm.receive(ping('in', 'way/42'), 0, 'ucla', '#fff', null)).toBeNull();          // viewer outdoors, ping indoors
    expect(pm.receive(ping('out'), 0, 'ucla', '#fff', 'way/42')).toBeNull();               // viewer indoors, ping outdoors
    expect(pm.receive(ping('other', 'way/7'), 0, 'ucla', '#fff', 'way/42')).toBeNull();
    expect(pm.receive(ping('in', 'way/42'), 0, 'ucla', '#fff', 'way/42')).toMatchObject({ space: 'way/42' });
    expect(pm.receive(ping('out'), 0, 'ucla', '#fff', null)).toMatchObject({ space: null });
    expect(pm.markers).toHaveLength(2);
    pm.update(1, 'ucla', null);                           // the viewer walked outside: the indoor beacon goes
    expect(pm.markers.map((m) => m.from)).toEqual(['out']);
    expect(pingSpaceId('bad id|x')).toBe('bad_id_x');
    expect(pingSpaceId(null)).toBeNull();
    // legacy call without a viewer interior keeps the old zone-only behaviour
    expect(new PingModel().receive(ping('in', 'way/42'), 0, 'ucla')).not.toBeNull();
  });

  it('garbage positions from the wire are dropped and the marker list stays capped', () => {
    const pm = new PingModel();
    const bad = [[NaN, 0, 0], [0, 0], 'x', [1, 2, Infinity]] as unknown as [number, number, number][];
    for (const p of bad) expect(pm.receive({ t: 'social:ping', from: 'x', name: 'x', zone: 'ucla', p, ts: 0 }, 0, 'ucla')).toBeNull();
    for (let i = 0; i < 40; i++) pm.receive({ t: 'social:ping', from: `p${i}`, name: '<b>n</b>'.repeat(20), zone: 'ucla', p: [i, 0, 0], ts: 0 }, i, 'ucla');
    expect(pm.markers).toHaveLength(PingModel.MAX_MARKERS);
    expect(pm.markers.every((m) => m.name.length <= 24 && !/[<>]/.test(m.name))).toBe(true);
    expect(pm.composeMarker(0, [NaN, 0, 0])).toBeNull();
    expect(pm.compose('over-here', 0, [0, Infinity, 0])).toEqual({ t: 'social:ping', phrase: 'over-here' });
  });
});

describe('seats, wheel, friends: degenerate inputs', () => {
  const seat = (id: string, x: number, z: number): Seat => ({ id, pos: [x, 0, z], facing: 0 });
  it('seat selection with no seats, NaN queries and zero reach', () => {
    expect(selectSeat([], { x: 0, z: 0 })).toBeNull();
    expect(selectSeat([seat('a', 0, 0)], { x: NaN, z: 0 })).toBeNull();
    expect(selectSeat([seat('a', 0, 0)], { x: 0, z: 0, yaw: NaN })?.id).toBe('a');
    expect(selectSeat([seat('a', 0.5, 0)], { x: 0, z: 0, reach: 0 })).toBeNull();
    expect(selectSeat([seat('a', 0, 0)], { x: 0, z: 0, reach: 0 })?.id).toBe('a');
    expect(seatsFromPois([], { zone: 'ucla' })).toEqual([]);
    const s = seatsFromPois([{ id: 'n/1', kind: 'bench', zone: 'ucla', pos: [5, 5] } as never], { zone: 'ucla', groundAt: () => NaN, placement: () => null });
    expect(s).toHaveLength(2); expect(s.every((x) => x.pos.every(Number.isFinite))).toBe(true);
  });

  it('the sit state machine cannot get stuck on NaN / negative / huge frame times', () => {
    const c = new SitController();
    c.request(seat('a', 0, 0));
    expect(c.update(NaN, false)).toBeNull(); expect(c.update(-5, false)).toBeNull();
    expect(Number.isFinite(c.blend)).toBe(true);
    expect(c.update(1e6, false)).toBe('seated');
    expect(c.update(1e6, true)).toBeNull();               // stands up...
    expect(c.phase).toBe('standing-up');
    expect(c.update(NaN, true)).toBeNull();
    expect(c.update(1e6, true)).toBe('stood');
    expect(c.blend).toBe(0);
    expect(c.request(seat('b', 0, 0))).toBe(true); expect(c.request(seat('c', 0, 0))).toBe(false);
  });

  it('wheel picking with zero items, NaN offsets and a single item', () => {
    expect(wheelPick(100, 0, 0)).toBe(-1);
    expect(wheelPick(NaN, NaN, 8)).toBe(-1);
    expect(wheelPick(0, -100, 1)).toBe(0); expect(wheelPick(0, 100, 1)).toBe(0);
    for (let a = 0; a < 360; a += 7) { const i = wheelPick(Math.sin(a) * 90, Math.cos(a) * 90, 11); expect(i).toBeGreaterThanOrEqual(0); expect(i).toBeLessThan(11); }
  });

  it('friend markers and meet-up with nobody, a clock that jumps backwards and a target that never existed', () => {
    const viewer = { zone: 'ucla' as const, interior: null, pos: [0, 0, 0] as const, playerId: 'me' };
    expect(friendMarkers([], viewer)).toEqual([]);
    expect(labelledMarkers([], 100, 5)).toEqual([]);
    const meet = new MeetUp();
    expect(meet.update(0, new Map(), viewer)).toEqual({ status: 'idle' });
    expect(meet.stop()).toEqual({ status: 'idle' });
    meet.start({ id: 'ghost', name: '' }, 10_000);
    expect(meet.targetName).toBe('Player');
    expect(meet.update(5_000, new Map(), viewer).status).toBe('following');     // clock went backwards: keep waiting
    expect(meet.update(10_000 + 14_999, new Map(), viewer).status).toBe('following');
    expect(meet.update(10_000 + 15_000, new Map(), viewer)).toMatchObject({ status: 'lost', waypoint: null });
    expect(meet.active).toBe(false);
    const p: PlayerState = { id: 'b', name: 'Bo', color: '#fff', zone: 'ucla', interior: null, room: null, p: [50, 0, 0], yaw: 0, anim: 'idle' };
    meet.start(p, 0);
    const first = meet.update(0, new Map([['b', p]]), viewer);
    expect(first.waypoint).toMatchObject({ x: 50, z: 0, zone: 'ucla' });
    expect(meet.update(-99_999, new Map([['b', { ...p, p: [80, 0, 0] }]]), viewer).waypoint).toBeUndefined();   // backwards clock: no burst of updates
    const store = new Map<string, string>([['ucw.social.favourites', '{"v":1,"names":[1,null,"  ","<b>",{"x":1},"Al"]}']]);
    const favs = new Favourites({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, v); } });
    expect(favs.list()).toEqual(['Al', 'b']);
  });
});

describe('SocialSystem: rate limits, hand-offs and robustness', () => {
  it('playEmote refuses what the server would drop, so local and remote never diverge', () => {
    const { sys, st } = client();
    expect(sys.playEmote('wave')).toBe(true);
    st.now += SOCIAL_LIMITS.emoteMinIntervalMs - 1;
    expect(sys.playEmote('bow')).toBe(false);
    expect(sys.emote.id).toBe('wave');
    st.now += 200;
    expect(sys.playEmote('bow')).toBe(true);
    expect(st.echo.filter((f) => f.t === 'social:denied')).toHaveLength(0);
    expect(st.sent.filter((m) => m.t === 'social:emote')).toHaveLength(2);
  });

  it('rapid appearance changes are coalesced: nothing is denied and the last look is what the server ends up with', () => {
    const { sys, st, room, idle } = client();
    const looks = ['#111111', '#222222', '#333333', '#444444'].map((body) => ({ ...DEFAULT_APPEARANCE, body }));
    for (const l of looks) { sys.setAppearance(l); st.now += 16; sys.update(0.016, idle); }
    expect(st.sent.filter((m) => m.t === 'social:appearance')).toHaveLength(1);
    for (let i = 0; i < 60; i++) { st.now += 16; sys.update(0.016, idle); }
    const sent = st.sent.filter((m) => m.t === 'social:appearance');
    expect(sent).toHaveLength(2);
    expect(st.echo.filter((f) => f.t === 'social:denied')).toHaveLength(0);
    const snap = room.snapshotFor() as Extract<S2CSocial, { t: 'social:state' }>;
    expect(snap.players[0].a).toBe(encodeAppearance(looks[3]));
    // announce() after a reconnect always goes out at once
    sys.announce();
    expect(st.sent.filter((m) => m.t === 'social:appearance')).toHaveLength(3);
  });

  it('taking a seat while the ground-sit loop runs cancels that emote for everyone', () => {
    const { sys, st, room, idle } = client();
    sys.playEmote('sit');
    st.now += 1000; sys.update(1, idle);
    expect((room.snapshotFor() as Extract<S2CSocial, { t: 'social:state' }>).players[0].emote?.id).toBe('sit');
    expect(sys.sitOn({ id: 'bench:l', pos: [1, 0, 2], facing: 0 })).toBe(true);
    const snap = (room.snapshotFor() as Extract<S2CSocial, { t: 'social:state' }>).players[0];
    expect(snap.emote).toBeUndefined();
    expect(snap.seat).toBe('ucla#-#bench:l');
    expect(sys.playEmote('wave')).toBe(false);            // no emotes on a seat
  });

  it('pings sent indoors carry the interior and are not shown to the sender once outdoors', () => {
    const { sys, st } = client();
    st.interior = 'way/42';
    expect(sys.quickChat('over-here')).toBe(true);
    expect(st.sent.at(-1)).toMatchObject({ t: 'social:ping', space: 'way/42' });
    expect(sys.pings.markers).toHaveLength(1);
    st.interior = null; st.now += 16;
    sys.update(0.016, { anim: 'idle', speed: 0, wantsToMove: false });
    expect(sys.pings.markers).toHaveLength(0);
  });

  it('NaN / negative / huge frame times and a vanished avatar never poison a rig', () => {
    const { sys, st, idle } = client();
    const remote = createTestAvatarGroup(); st.remotes.set('b', remote);
    sys.handleServer({ t: 'social:emote', from: 'b', id: 'dance-bounce', ts: st.now });
    sys.handleServer({ t: 'social:sit', from: 'b', seat: 'ucla#-#x' });
    sys.playEmote('dance-shuffle');
    for (const dt of [NaN, -1, 0, 1e9, Infinity, 0.016]) { st.now += 16; sys.update(dt, idle); }
    expect(rigFinite(st.local!)).toBe(true); expect(rigFinite(remote)).toBe(true);
    st.local = null; st.remotes.clear();
    expect(() => { st.now += 16; sys.update(0.016, idle); sys.onPlayerLeft('b'); sys.onPlayerLeft('nobody'); sys.reset(); sys.update(0.016, idle); }).not.toThrow();
  });

  it('reset() gives back the joint channels of remote avatars that keep existing', () => {
    const { sys, st, idle } = client();
    const remote = createTestAvatarGroup(); st.remotes.set('b', remote);
    sys.handleServer({ t: 'social:emote', from: 'b', id: 'dance-shuffle', ts: st.now - 2000 });
    st.now += 500; sys.update(0.5, idle);
    const rig = findRig(remote)!;
    expect(Math.abs(rig.body.rotation.y) + Math.abs(rig.legL.root.rotation.z)).toBeGreaterThan(0.01);
    sys.reset();
    for (const v of [rig.body.rotation.y, rig.body.position.z, rig.legL.root.rotation.z, rig.head.rotation.y]) expect(Math.abs(v)).toBe(0);
  });

  it('removeAppearance restores the original shirt colour and leaks no pooled materials', () => {
    const g = createTestAvatarGroup(), rig = findRig(g)!;
    const shirt = rig.torso.material as THREE.MeshBasicMaterial;
    shirt.color.set('#123456');
    const before = outfitPoolSize();
    for (let i = 0; i < 20; i++) applyAppearance(g, { ...DEFAULT_APPEARANCE, body: i % 2 ? '#e4572e' : '#2f8f6a', top: i % 2 ? 'hoodie' : 'varsity', bottom: 'shorts', hat: i % 3 ? 'cap' : 'none', tone: i % 10 });
    expect(shirt.color.getHexString()).toBe('e4572e');
    removeAppearance(g);
    expect(shirt.color.getHexString()).toBe('123456');
    expect(outfitPoolSize()).toBe(before);
    expect(g.getObjectByName('social:outfit-head')).toBeUndefined(); expect(g.getObjectByName('social:outfit-body')).toBeUndefined();
    removeAppearance(g);                                  // twice is fine
  });
});
