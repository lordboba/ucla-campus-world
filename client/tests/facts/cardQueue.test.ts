import { describe, expect, it } from 'vitest';
import { CardQueue, type CardItem } from '../../src/facts/cardQueue.ts';
import { FIXTURE_FACTS } from '../../src/facts/fixture.ts';

const item = (i: number, isNew = true): CardItem => ({ fact: FIXTURE_FACTS.facts[i], place: FIXTURE_FACTS.places.find((p) => p.id === FIXTURE_FACTS.facts[i].placeId), isNew });

describe('CardQueue', () => {
  it('shows the first card immediately and queues the rest in order', () => {
    const q = new CardQueue();
    expect(q.current).toBeNull();
    expect(q.push([item(0), item(1), item(2)])).toBe(3);
    expect(q.current!.fact.id).toBe(FIXTURE_FACTS.facts[0].id);
    expect(q.pendingCount).toBe(2);
    q.dismiss();
    expect(q.current!.fact.id).toBe(FIXTURE_FACTS.facts[1].id);
    q.dismiss(); q.dismiss();
    expect(q.current).toBeNull();
    q.dismiss(); // no-op on empty
    expect(q.current).toBeNull();
  });

  it('auto-dismisses after a reading time that grows with the text, within bounds', () => {
    const q = new CardQueue({ minMs: 6000, maxMs: 14000, msPerChar: 45 });
    const short: CardItem = { fact: { ...FIXTURE_FACTS.facts[0], title: 'Hi', text: 'Short.' }, isNew: true };
    const long: CardItem = { fact: { ...FIXTURE_FACTS.facts[0], id: 'long', text: 'x'.repeat(600) }, isNew: true };
    const mid: CardItem = { fact: { ...FIXTURE_FACTS.facts[0], id: 'mid', title: 't'.repeat(20), text: 'x'.repeat(100) }, isNew: true };
    expect(q.baseDuration(short)).toBe(6000);
    expect(q.baseDuration(long)).toBe(14000);
    expect(q.baseDuration(mid)).toBe(3000 + 120 * 45);
    q.push([short]);
    expect(q.tick(5999)).toBe(false);
    expect(q.progress).toBeCloseTo(5999 / 6000, 6);
    expect(q.tick(1)).toBe(true);
    expect(q.current).toBeNull();
    expect(q.progress).toBe(0);
  });

  it('advances through a backlog by itself and hurries when cards pile up', () => {
    const q = new CardQueue({ hurryAt: 2, hurryFactor: 0.5 });
    q.push([item(0), item(1), item(2)]);
    const base = q.baseDuration(q.current!);
    expect(q.duration).toBe(base * 0.5);             // two waiting -> hurried
    expect(q.tick(base * 0.5)).toBe(true);
    expect(q.current!.fact.id).toBe(FIXTURE_FACTS.facts[1].id);
    expect(q.elapsed).toBe(0);
    expect(q.duration).toBe(q.baseDuration(q.current!)); // one waiting -> normal pace
    let changes = 0;
    for (let t = 0; t < 60000 && q.current; t += 100) if (q.tick(100)) changes++;
    expect(changes).toBe(2);
    expect(q.current).toBeNull();
  });

  it('does not queue a fact twice (already showing or already waiting)', () => {
    const q = new CardQueue();
    expect(q.push([item(0), item(0), item(1), item(1)])).toBe(2);
    expect(q.push([item(0), item(1)])).toBe(0);
    expect(q.pendingCount).toBe(1);
  });

  it('holding (pointer over the card) pauses the countdown', () => {
    const q = new CardQueue();
    q.push([item(0)]);
    q.held = true;
    expect(q.tick(60000)).toBe(false);
    expect(q.elapsed).toBe(0);
    q.held = false;
    expect(q.tick(60000)).toBe(true);
    q.push([item(1)]);
    expect(q.held).toBe(false); // a new card never starts held
  });

  it('showNow replaces the current card, keeps the backlog, and avoids duplicates', () => {
    const q = new CardQueue();
    q.push([item(0), item(1), item(2)]);
    const rev = q.revision;
    q.showNow(item(2, false));
    expect(q.current!.fact.id).toBe(FIXTURE_FACTS.facts[2].id);
    expect(q.current!.isNew).toBe(false);
    expect(q.revision).toBeGreaterThan(rev);
    expect(q.pendingCount).toBe(1);
    q.dismiss();
    expect(q.current!.fact.id).toBe(FIXTURE_FACTS.facts[1].id);
  });

  it('caps the backlog and counts what it dropped', () => {
    const q = new CardQueue({ maxPending: 3 });
    expect(q.push(FIXTURE_FACTS.facts.map((_, i) => item(i)))).toBe(4);
    expect(q.pendingCount).toBe(3);
    expect(q.dropped).toBe(8);
  });

  it('ignores non-positive time steps and clear() empties everything', () => {
    const q = new CardQueue();
    q.push([item(0), item(1)]);
    expect(q.tick(0)).toBe(false);
    expect(q.tick(-5)).toBe(false);
    expect(q.tick(NaN)).toBe(false);
    expect(q.elapsed).toBe(0);
    q.clear();
    expect(q.current).toBeNull();
    expect(q.pendingCount).toBe(0);
  });
});
