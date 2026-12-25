import { describe, expect, it } from 'vitest';
import {
  areaHint, buildClue, CLUE_MASK, compassWord, dailySeed, distinctiveNameTokens, generateDailyHunt, generateHunt, HUNT, huntPlaces, laDateString, leaksPlaceName,
  maskPlaceName, proximityLevel, ScavengerHunt, splitSentences, UCLA_BOUNDS, type HuntEvent,
} from '../../../shared/minigames.ts';
import type { Fact, FactFile, FactPlace, Zone } from '../../../shared/types.ts';
import { world } from './_data.ts';

const facts = world<FactFile>('facts.json');
const placeOf = new Map(facts.places.map((p) => [p.id, p]));

// An INDEPENDENT leak check (own tokeniser, own stop list) so the test does not just mirror the implementation.
const TEST_STOP = new Set(['hall', 'building', 'center', 'centre', 'library', 'court', 'plaza', 'house', 'tower', 'apartments', 'suites', 'commons', 'garden', 'stadium', 'field', 'theater',
  'museum', 'school', 'campus', 'ucla', 'student', 'students', 'university', 'north', 'south', 'east', 'west', 'residence', 'residential', 'complex', 'the', 'and', 'for', 'off']);
function leaks(text: string, name: string): string | null {
  const lower = text.toLowerCase();
  const bare = name.replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();
  if (lower.includes(bare)) return bare;
  for (const w of name.toLowerCase().split(/[^a-z0-9À-ɏ]+/)) {
    if (w.length < 3 || TEST_STOP.has(w)) continue;
    if (new RegExp(`(^|[^a-z0-9À-ɏ])${w}([^a-z0-9À-ɏ]|$)`).test(lower)) return w;
  }
  return null;
}

describe('clue building over the REAL facts.json', () => {
  it('never leaks the place name (or any identifying word of it) in any clue of any fact; clues are card-sized', () => {
    expect(facts.facts.length).toBeGreaterThan(200);
    let fallbacks = 0;
    for (const f of facts.facts) {
      const p = placeOf.get(f.placeId)!;
      const c = buildClue(f, p);
      const shown = `${c.title} ${c.text}`;
      expect(leaks(shown, p.name), `fact ${f.id} @ ${p.name}: "${shown}"`).toBeNull();
      expect(leaksPlaceName(shown, p.name)).toBe(false);
      if (c.fallback) fallbacks++;
      expect(c.text.length).toBeGreaterThan(20); expect(c.text.length).toBeLessThanOrEqual(330);
      expect(c.title.trim().length).toBeGreaterThan(0);
    }
    expect(fallbacks).toBeLessThan(facts.facts.length * 0.1);       // almost every fact yields a real riddle
  });

  it('shows only text from the file: every non-fallback clue is a masked sentence of that fact', () => {
    const squash = (s: string): string => s.replace(/this place's|this place|___/gi, '\u0000').replace(/\s+/g, ' ').toLowerCase();
    for (const f of facts.facts) {
      const p = placeOf.get(f.placeId)!;
      const c = buildClue(f, p);
      if (c.fallback) { expect(c.text).toMatch(/^Look for a place .* in the .* of campus\.$|middle of campus\.$/); continue; }
      const masked = squash(maskPlaceName(f.text, p.name));
      expect(masked.includes(squash(c.text)), `${f.id}: ${c.text}`).toBe(true);
      // and what is left between the blanks is verbatim source text
      for (const piece of squash(c.text).split('\u0000')) if (piece.trim().length > 12) expect(f.text.toLowerCase().replace(/\s+/g, ' ')).toContain(piece.trim().replace(/^the /, ''));
    }
  });

  it('masking details', () => {
    expect(maskPlaceName('Royce Hall opened in 1929. Josiah Royce never saw it.', 'Royce Hall')).toBe(`This place opened in 1929. Josiah ${CLUE_MASK} never saw it.`);
    expect(maskPlaceName("The Bruin Bear's nose is rubbed for luck; the bear weighs two tons.", 'Bruin Bear')).toBe(`This place's nose is rubbed for luck; the ${CLUE_MASK} weighs two tons.`);
    expect(maskPlaceName('ROYCE and royces', 'Royce Hall')).toBe(`${CLUE_MASK} and ${CLUE_MASK}`);
    expect(maskPlaceName('Rose Avenue Apartments has 93 units', 'Rose Avenue Apartments (off campus)')).toBe('This place has 93 units');
    expect(maskPlaceName('Room 3420 of Boelter', 'Boelter Hall 3420')).toBe(`Room ${CLUE_MASK} of ${CLUE_MASK}`);
    expect(maskPlaceName('A proce­ssion', 'Royce Hall')).toBe('A proce­ssion');          // no partial-word masking
    expect(distinctiveNameTokens('Center for Health Sciences')).toEqual(['health', 'sciences']);
    expect(splitSentences('Built by I.M. Pei in Jan. 1990. It is tall! "Really?" Yes.')).toEqual(['Built by I.M. Pei in Jan. 1990.', 'It is tall!', '"Really?"', 'Yes.']);
    const fake: Fact = { id: 'x', placeId: 'p', title: 'Royce Royce', text: 'Royce Hall. Royce.', sourceUrl: 'https://example.org', category: 'history', verifiedAt: '2026-01-01' };
    const place: FactPlace = { id: 'p', name: 'Royce Hall', zone: 'ucla', pos: [600, -800] };
    expect(buildClue(fake, place)).toMatchObject({ fallback: true, title: 'Mystery spot', text: 'Look for a place with a story from the past in the north-east of campus.' });
    // regex metacharacters, case, possessives, hyphenation, names inside other words, empty input
    expect(maskPlaceName('At C++ (Lab) [1] things happen. c++ (lab) [1] again.', 'C++ (Lab) [1]')).not.toMatch(/c\+\+/i);
    const m = maskPlaceName("ROYCE HALL, Royce-Hall, royce's and Royces all refer to it; Joyce does not.", 'Royce Hall');
    expect(m).not.toMatch(/royce/i); expect(m).toContain('Joyce');
    expect(maskPlaceName('', 'Royce Hall')).toBe('');
    expect(maskPlaceName('Nothing to hide here.', '')).toBe('Nothing to hide here.');
    for (const p of huntPlaces(facts)) expect(leaksPlaceName(maskPlaceName(`Welcome to ${p.name}, also written ${p.name.toUpperCase()}.`, p.name), p.name)).toBe(false);
  });

  it('area and compass words', () => {
    expect(areaHint([-1000, -800])).toBe('the north-west of campus');
    expect(areaHint([-230, 160])).toBe('the middle of campus');
    expect(areaHint([-230, 1100])).toBe('the south of campus');
    expect(compassWord([0, 0], [0, -10])).toBe('north'); expect(compassWord([0, 0], [10, 10])).toBe('south-east'); expect(compassWord([0, 0], [-10, 0])).toBe('west');
    const b = world<Zone>('ucla.json').bounds;
    expect(UCLA_BOUNDS).toEqual({ minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ });      // stays in step with the published zone
  });
});

describe('hunt generation', () => {
  it('chains of 5 / 10 / 20 distinct on-campus places with walkable legs, deterministic per seed', () => {
    for (const length of HUNT.lengths) for (let seed = 1; seed <= 10; seed++) {
      const h = generateHunt(facts, seed, { length })!;
      expect(h.stops).toHaveLength(length);
      expect(new Set(h.stops.map((s) => s.placeId)).size).toBe(length);
      for (const s of h.stops) {
        const p = placeOf.get(s.placeId)!;
        expect(p.zone).toBe('ucla'); expect(p.name).not.toMatch(/off campus/i);
        expect(s.fact.placeId).toBe(s.placeId);
        expect(s.pos[0] >= h.bounds.minX && s.pos[0] <= h.bounds.maxX && s.pos[1] >= h.bounds.minZ && s.pos[1] <= h.bounds.maxZ).toBe(true);
        if (s.index > 0) { expect(s.legM).toBeGreaterThanOrEqual(HUNT.legM[0] * 0.5); expect(s.legM).toBeLessThanOrEqual(HUNT.legM[1] * 1.6); }
        expect(leaks(`${s.clue.title} ${s.clue.text}`, s.name)).toBeNull();
      }
      expect(generateHunt(facts, seed, { length })).toEqual(h);
      if (seed > 2) continue;
      // hints 1-2 never leak the name, hint 3 names it, there is no 4th; the score stays within its bounds
      const play = new ScavengerHunt(h); play.start();
      for (const s of h.stops) {
        expect(leaksPlaceName(play.hint([0, 0])!.text, s.name)).toBe(false); expect(leaksPlaceName(play.hint([0, 0])!.text, s.name)).toBe(false);
        expect(play.hint([0, 0])!.text).toContain(s.name); expect(play.hint([0, 0])).toBeNull();
        play.readPlaque(s.placeId);
      }
      expect(play.done).toBe(true); expect(play.score).toBeLessThanOrEqual(play.maxScore); expect(play.score).toBeGreaterThanOrEqual(length * 50);
    }
    expect(generateHunt(facts, 1, { length: 5 })!.stops.map((s) => s.placeId)).not.toEqual(generateHunt(facts, 2, { length: 5 })!.stops.map((s) => s.placeId));
    expect(huntPlaces(facts).length).toBeGreaterThan(100);
    expect(generateHunt({ ...facts, places: [], facts: [] }, 1)).toBeNull();
  });

  it('daily seed: the LA date, stable all day, different the next day', () => {
    expect(laDateString(Date.UTC(2026, 10, 30, 7, 59))).toBe('2026-11-29');     // 23:59 PST the evening before
    expect(laDateString(Date.UTC(2026, 10, 30, 8, 0))).toBe('2026-11-30');      // midnight PST
    expect(laDateString(Date.UTC(2026, 6, 4, 6, 59))).toBe('2026-07-03');       // PDT in summer
    expect(laDateString(Date.UTC(2026, 6, 4, 7, 0))).toBe('2026-07-04');
    expect(dailySeed('2026-11-30')).toBe(dailySeed('2026-11-30'));
    expect(dailySeed('2026-11-30')).not.toBe(dailySeed('2026-12-01'));
    const a = generateDailyHunt(facts, '2026-11-30')!, b = generateDailyHunt(facts, '2026-11-30')!, c = generateDailyHunt(facts, '2026-12-01')!;
    expect(a).toEqual(b); expect(a.daily).toBe('2026-11-30');
    expect(a.stops.map((s) => s.placeId)).not.toEqual(c.stops.map((s) => s.placeId));
    expect(generateDailyHunt(facts, '2026-11-30', { length: 10 })).toEqual(generateDailyHunt(facts, '2026-11-30', { length: 10 }));
    for (const t of [NaN, -1, 8.64e15]) expect(laDateString(t)).toMatch(/^\d{4}-\d{2}-\d{2}$/);   // junk clock -> still a valid date
  });
});

describe('playing a hunt', () => {
  it('hot / cold, hint ladder, plaque solving, scoring', () => {
    const plan = generateHunt(facts, 5, { length: 5 })!;
    const h = new ScavengerHunt(plan);
    const ev: HuntEvent[] = [];
    h.start();
    const first = plan.stops[0]!;
    ev.push(...h.update(1, [first.pos[0] + 500, first.pos[1]]));
    expect(h.proximity.level).toBe('cold');
    ev.push(...h.update(1, [first.pos[0] + 100, first.pos[1]]));
    expect(h.proximity).toMatchObject({ level: 'warm', trend: 'warmer' });
    ev.push(...h.update(1, [first.pos[0] + 140, first.pos[1]]));
    expect(h.proximity.trend).toBe('colder');
    expect([proximityLevel(10), proximityLevel(60), proximityLevel(1000)]).toEqual(['burning', 'hot', 'cold']);
    expect(h.readPlaque('way/nope').ok).toBe(false);
    const before = h.stopValue;
    const h1 = h.hint([first.pos[0] + 300, first.pos[1] + 300])!, h2 = h.hint([first.pos[0] + 300, first.pos[1] + 300])!, h3 = h.hint(null)!;
    expect([h1.kind, h2.kind, h3.kind]).toEqual(['area', 'compass', 'building']);
    expect(h1.text).not.toContain(first.name); expect(h2.text).toMatch(/^Head north-west, about 4[12]0 m\.$/); expect(h3.text).toBe(`It is ${first.name}.`);
    expect(h.hint(null)).toBeNull();
    expect(h.stopValue).toBe(before - 450);
    expect(h.canRead([first.pos[0] + 30, first.pos[1]])).toBe(false);
    expect(h.canRead([first.pos[0] + 5, first.pos[1]])).toBe(true);
    const r = h.readPlaque(first.placeId);
    expect(r).toMatchObject({ ok: true, points: before - 450 });
    ev.push(...h.update(0.1, null));
    expect(ev.map((e) => e.kind)).toEqual(expect.arrayContaining(['clue', 'proximity', 'hint', 'wrong-plaque', 'solved']));
    expect(h.index).toBe(1); expect(h.hintLevel).toBe(0);
    for (const s of plan.stops.slice(1)) { for (let i = 0; i < 400; i++) h.update(1, null); expect(h.readPlaque(s.placeId).points).toBe(HUNT.basePoints); }
    expect(h.done).toBe(true);
    const res = h.result();
    expect(res).toMatchObject({ completed: true, score: before - 450 + 4 * HUNT.basePoints, medal: 'bronze' });
    expect(h.readPlaque(first.placeId).ok).toBe(false);
    const fast = new ScavengerHunt(plan); fast.start();
    for (const s of plan.stops) fast.readPlaque(s.placeId);
    expect(fast.result()).toMatchObject({ score: 5000, medal: 'gold' });
  });
});

describe('a one-place fact file', () => {
  it('gives a one-stop hunt; a wrong plaque and a plaque read twice do not score', () => {
    const one: FactFile = { generatedAt: '', sources: [], places: [facts.places.find((p) => facts.facts.some((f) => f.placeId === p.id) && p.zone === 'ucla')!], facts: facts.facts };
    const plan = generateHunt(one, 1, { length: 20 })!;
    expect(plan.stops.length).toBe(1);
    const h = new ScavengerHunt(plan); h.start();
    expect(h.readPlaque('nope').ok).toBe(false);
    expect(h.readPlaque(plan.stops[0]!.placeId).ok).toBe(true);
    expect(h.done).toBe(true);
    expect(h.readPlaque(plan.stops[0]!.placeId).ok).toBe(false);
    expect(h.score).toBeLessThanOrEqual(h.maxScore);
  });
});
