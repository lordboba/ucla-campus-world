import { describe, expect, it } from 'vitest';
import { QUICK_CHAT_IDS, SOCIAL_LIMITS, parseC2SSocial, type S2CSocial } from '../../../shared/social.ts';
import {
  BUBBLE_LIMITS, BubbleModel, bubbleDistanceAlpha, bubbleLifetimeMs, bubbleTimeAlpha, estimateBubbleSize, wrapBubbleText, type BubbleAnchor,
} from '../../src/social/bubbles.ts';
import { PingModel, QUICK_CHATS, formatQuickChat, nearestLandmark, pingPhase, pingSpaceId, placesFromPois } from '../../src/social/pings.ts';

const at = (x: number, y: number, dist: number, visible = true): BubbleAnchor => ({ x, y, dist, visible });
const wellFormed = (s: string): boolean => (s as unknown as { isWellFormed?: () => boolean }).isWellFormed?.() ?? true;

describe('bubble text', () => {
  it('wraps on words, splits over-long words and emoji safely, truncates to 3 lines with an ellipsis', () => {
    expect(wrapBubbleText('hello there')).toEqual(['hello there']);
    expect(wrapBubbleText('meet me at the top of Janss Steps in five')).toEqual(['meet me at the top of', 'Janss Steps in five']);
    const long = wrapBubbleText('a'.repeat(60));
    expect(long).toHaveLength(3);
    expect(long.every((l) => [...l].length <= BUBBLE_LIMITS.lineChars)).toBe(true);
    const many = wrapBubbleText('word '.repeat(40).trim());
    expect(many).toHaveLength(3);
    expect(many[2].endsWith('…')).toBe(true);
    expect([...many[2]].length).toBeLessThanOrEqual(BUBBLE_LIMITS.lineChars);
    for (const l of wrapBubbleText('😀'.repeat(60))) { expect([...l].length).toBeLessThanOrEqual(BUBBLE_LIMITS.lineChars); expect(wellFormed(l)).toBe(true); }
    expect(wrapBubbleText('a b c', 1, 2)).toEqual(['a', '…']);
    expect(wrapBubbleText('     ')).toEqual([]);
  });
  it('sanitises and truncates what goes into a bubble', () => {
    const m = new BubbleModel();
    expect(m.add('p', '  <script>alert(1)</script>\nhi  ', 0)!.text).toBe('scriptalert(1)/script hi');
    expect(m.add('p', ' \n\t ', 0)).toBeNull();
    expect(m.add('p', '<>', 0)).toBeNull();
    const big = m.add('p', 'x'.repeat(500), 0)!;
    expect([...big.text].length).toBe(SOCIAL_LIMITS.bubbleMaxLen);
    expect(big.lines.length).toBeLessThanOrEqual(BUBBLE_LIMITS.maxLines);
  });
});

describe('bubble lifetimes, fading and layout', () => {
  it('lifetime grows with length within limits; fades in, holds, fades out; distance fade is linear and NaN-safe', () => {
    expect(bubbleLifetimeMs('GG')).toBe(BUBBLE_LIMITS.minLifeMs);
    expect(bubbleLifetimeMs('x'.repeat(50))).toBeGreaterThan(bubbleLifetimeMs('x'.repeat(20)));
    expect(bubbleLifetimeMs('x'.repeat(500))).toBe(BUBBLE_LIMITS.maxLifeMs);
    const b = { bornMs: 1000, dieMs: 5000 };
    expect(bubbleTimeAlpha(b, 999)).toBe(0);
    expect(bubbleTimeAlpha(b, 1000 + BUBBLE_LIMITS.fadeInMs / 2)).toBeCloseTo(0.5, 6);
    expect(bubbleTimeAlpha(b, 3000)).toBe(1);
    expect(bubbleTimeAlpha(b, 5000 - BUBBLE_LIMITS.fadeOutMs / 2)).toBeCloseTo(0.5, 6);
    expect(bubbleTimeAlpha(b, 5000)).toBe(0);
    expect(bubbleDistanceAlpha(5)).toBe(1);
    expect(bubbleDistanceAlpha((BUBBLE_LIMITS.nearM + BUBBLE_LIMITS.farM) / 2)).toBeCloseTo(0.5, 6);
    expect(bubbleDistanceAlpha(BUBBLE_LIMITS.farM)).toBe(0);
    expect(bubbleDistanceAlpha(BUBBLE_LIMITS.farM, 'quick')).toBeGreaterThan(0);
    expect(bubbleDistanceAlpha(NaN)).toBe(0);
  });
  it('prunes expired bubbles, expires the oldest beyond the per-speaker cap, removeOwner and clear drop bubbles', () => {
    const m = new BubbleModel();
    for (let i = 0; i < 5; i++) m.add('p', `line ${i}`, i * 10);
    expect(m.count).toBe(5);
    m.prune(40 + BUBBLE_LIMITS.fadeOutMs + 1);
    expect(m.all().map((b) => b.text)).toEqual(['line 2', 'line 3', 'line 4']);
    m.add('q', 'x', 0);
    m.removeOwner('p');
    expect(m.all().map((b) => b.owner)).toEqual(['q']);
    m.clear();
    expect(m.count).toBe(0);
  });
  it('stacks one speaker upwards with the newest at the anchor, without overlap', () => {
    const m = new BubbleModel();
    m.add('p', 'first', 0); m.add('p', 'second line that wraps onto two lines here', 100); m.add('p', 'third', 200);
    const placed = [...m.layout(1000, () => at(400, 300, 5))];
    expect(placed.map((p) => p.bubble.text)).toEqual(['third', 'second line that wraps onto two lines here', 'first']);
    expect(placed[0].y).toBe(300);
    for (let i = 1; i < placed.length; i++) expect(placed[i].y).toBeLessThanOrEqual(placed[i - 1].y - placed[i - 1].height - BUBBLE_LIMITS.gapPx + 1e-9);
    expect(placed.every((p) => p.x === 400 && p.alpha === 1 && p.scale === 1)).toBe(true);
    expect(placed[1].height).toBeGreaterThan(placed[0].height);
  });
  it('hides speakers that are off screen, unknown, too far or at a NaN distance, scales distant ones down and caps to the nearest', () => {
    const m = new BubbleModel();
    for (const o of ['near', 'far', 'off', 'gone', 'mid', 'nan']) m.add(o, 'hi', 0);
    const anchors: Record<string, BubbleAnchor> = { near: at(10, 10, 3), far: at(20, 20, 100), off: at(0, 0, 3, false), mid: at(30, 30, 24), nan: at(0, 0, NaN) };
    const placed = m.layout(500, (o) => anchors[o] ?? null);
    expect(placed.map((p) => p.bubble.owner).sort()).toEqual(['mid', 'near']);
    const mid = placed.find((p) => p.bubble.owner === 'mid')!;
    expect(mid.alpha).toBeCloseTo(0.5, 6);
    expect(mid.scale).toBeLessThan(1); expect(mid.scale).toBeGreaterThanOrEqual(0.62);
    expect(mid.width).toBeCloseTo(estimateBubbleSize(mid.bubble).width * mid.scale, 6);
    const crowd = new BubbleModel();
    for (let i = 0; i < 20; i++) crowd.add(`p${i}`, 'hello', 0);
    const shown = crowd.layout(500, (o) => at(0, 0, 1 + Number(o.slice(1)) * 0.5));
    expect(shown.map((p) => p.bubble.owner)).toEqual(Array.from({ length: BUBBLE_LIMITS.maxVisible }, (_, i) => `p${i}`));
  });
});

describe('quick chat and pings', () => {
  it('formats a phrase for every protocol id and picks the nearest named place, favouring landmarks, per zone', () => {
    expect(QUICK_CHATS.map((q) => q.id)).toEqual([...QUICK_CHAT_IDS]);
    expect(formatQuickChat('go-bruins')).toBe('Go Bruins!');
    expect(formatQuickChat('meet-at', 'Bruin Bear')).toBe('Meet at Bruin Bear');
    expect(formatQuickChat('meet-at')).toBe('Meet up here');
    expect(formatQuickChat('race-you', '<Royce>')).toBe('Race you to Royce!');
    expect(formatQuickChat('gg', 'ignored')).toBe('GG');
    const places = placesFromPois([
      { name: 'Corner Cafe', zone: 'ucla', pos: [60, 0] }, { name: 'Bruin Bear', zone: 'ucla', pos: [80, 0], landmark: true },
      { zone: 'ucla', pos: [1, 0] }, { name: 'Gate A', zone: 'rosebowl', pos: [2, 0] },
    ]);
    expect(places).toHaveLength(3);
    expect(nearestLandmark(places, 'ucla', 0, 0)?.name).toBe('Bruin Bear');
    expect(nearestLandmark(places, 'ucla', 55, 0)?.name).toBe('Corner Cafe');
    expect(nearestLandmark(places, 'rosebowl', 0, 0)?.name).toBe('Gate A');
    expect(nearestLandmark(places, 'ucla', 5000, 0)).toBeNull();
  });
  it('composes valid frames and rate limits locally like the server', () => {
    const m = new PingModel();
    const a = m.compose('over-here', 0, [1, 2, 3])!;
    expect(a).toEqual({ t: 'social:ping', phrase: 'over-here', p: [1, 2, 3] });
    expect(parseC2SSocial(a)).toEqual(a);
    expect(m.compose('gg', 1, [1, 2, 3])).toEqual({ t: 'social:ping', phrase: 'gg' });          // no marker for GG
    expect(m.compose('meet-at', 2, [0, 0, 0], ' Powell <Library> ')).toEqual({ t: 'social:ping', phrase: 'meet-at', arg: 'Powell Library', p: [0, 0, 0] });
    expect(m.compose('gg', 3)).toBeNull();
    expect(m.cooldownMs(3)).toBeGreaterThan(0);
    expect(m.composeMarker(3 + SOCIAL_LIMITS.pingRefillMs, [5, 0, 5])).toEqual({ t: 'social:ping', p: [5, 0, 5] });
    const fresh = new PingModel();
    expect(fresh.composeMarker(0, [NaN, 0, 0])).toBeNull();
    expect(fresh.compose('over-here', 0, [0, Infinity, 0])).toEqual({ t: 'social:ping', phrase: 'over-here' });
  });
  it('keeps one sanitised live marker per sender in the viewer zone, drops bad positions, caps and expires them', () => {
    const m = new PingModel();
    const ping = (from: string, zone: 'ucla' | 'rosebowl', p?: [number, number, number]) => ({ t: 'social:ping' as const, from, name: from, zone, phrase: 'over-here' as const, p, ts: 0 });
    expect(m.receive(ping('a', 'ucla', [1, 0, 1]), 0, 'ucla')?.text).toBe('Over here!');
    expect(m.receive(ping('a', 'ucla', [2, 0, 2]), 100, 'ucla')?.p).toEqual([2, 0, 2]);
    expect(m.markers).toHaveLength(1);
    expect(m.receive(ping('b', 'rosebowl', [1, 0, 1]), 100, 'ucla')).toBeNull();
    expect(m.receive(ping('c', 'ucla'), 100, 'ucla')).toBeNull();
    expect(m.receive(ping('d', 'ucla', [NaN, 0, 0]), 100, 'ucla')).toBeNull();
    for (let i = 0; i < 12; i++) m.receive({ ...ping(`x${i}`, 'ucla', [i, 0, 0]), name: '<b>n</b>'.repeat(20) }, 200, 'ucla');
    expect(m.markers).toHaveLength(PingModel.MAX_MARKERS);
    expect(m.markers.every((k) => k.name.length <= 24 && !/[<>]/.test(k.name))).toBe(true);
    m.update(200 + SOCIAL_LIMITS.pingLifetimeMs - 1, 'ucla');
    expect(m.markers.length).toBe(PingModel.MAX_MARKERS);
    m.update(200 + SOCIAL_LIMITS.pingLifetimeMs, 'ucla');
    expect(m.markers).toHaveLength(0);
    m.receive(ping('a', 'ucla', [1, 0, 1]), 0, 'ucla');
    m.update(1, 'rosebowl');
    expect(m.markers).toHaveLength(0);
    const mk = { bornMs: 0, dieMs: 6000 };
    expect(pingPhase(mk, 0).alpha).toBe(0);
    expect(pingPhase(mk, 3000).alpha).toBe(1);
    expect(pingPhase(mk, 5990).alpha).toBeLessThan(0.05);
    expect(pingPhase(mk, 600).pulse).toBeCloseTo(0.5, 6);
  });
  it('ping markers are scoped to the interior they were placed in', () => {
    const pm = new PingModel();
    const ping = (from: string, space?: string): Extract<S2CSocial, { t: 'social:ping' }> => ({ t: 'social:ping', from, name: from, zone: 'ucla', p: [1, 0, 2], ts: 0, ...(space ? { space } : {}) });
    expect(pm.receive(ping('in', 'way/42'), 0, 'ucla', '#fff', null)).toBeNull();          // viewer outdoors, ping indoors
    expect(pm.receive(ping('out'), 0, 'ucla', '#fff', 'way/42')).toBeNull();               // viewer indoors, ping outdoors
    expect(pm.receive(ping('other', 'way/7'), 0, 'ucla', '#fff', 'way/42')).toBeNull();
    expect(pm.receive(ping('in', 'way/42'), 0, 'ucla', '#fff', 'way/42')).toMatchObject({ space: 'way/42' });
    expect(pm.receive(ping('out'), 0, 'ucla', '#fff', null)).toMatchObject({ space: null });
    pm.update(1, 'ucla', null);                           // the viewer walked outside: the indoor beacon goes
    expect(pm.markers.map((m) => m.from)).toEqual(['out']);
    expect(pingSpaceId('bad id|x')).toBe('bad_id_x');
    expect(pingSpaceId(null)).toBeNull();
    // legacy call without a viewer interior keeps the old zone-only behaviour
    expect(new PingModel().receive(ping('in', 'way/42'), 0, 'ucla')).not.toBeNull();
  });
});
