import { describe, expect, it } from 'vitest';
import {
  ACTIVITIES, ACTIVITY_IDS, buildTunnelGraph, dashBot, DerbyGame, derbyBot, FieldGoalGame, fieldGoalBot, FreeThrowGame, freeThrowBot, generateDash, generateHunt, getActivity, huntBot,
  makeFgKicks, medalFor, mulberry32, ScavengerHunt, TunnelDash, type MiniResult,
} from '../../../shared/minigames.ts';
import type { FactFile, TunnelFile } from '../../../shared/types.ts';
import {
  betterMedal, derbyCall, formatClock, formatScore, heatBanner, heatColor, isBetter, kickCount, kickMeterModel, ordinal, proximityText, resultsModel, rewardLabel, splitText, timingWord,
} from '../../src/minigames/hudModels.ts';
import { SFX_NAMES } from '../../src/minigames/host.ts';
import { MINI_STORE_KEY, MiniProgress } from '../../src/minigames/storage.ts';
import { mean, MemoryStore, stats, world } from './_data.ts';

describe('ACTIVITIES catalogue', () => {
  it('lists every activity once with what the quest board needs; rewards are cosmetic ids', () => {
    expect(ACTIVITIES.map((a) => a.id).sort()).toEqual([...ACTIVITY_IDS].sort());
    const rewards = new Set<string>();
    for (const a of ACTIVITIES) {
      expect(a.title.length).toBeGreaterThan(8); expect(a.blurb.length).toBeGreaterThan(40); expect(a.rules).toHaveLength(3);
      expect(a.estMinutes[0]).toBeGreaterThanOrEqual(1); expect(a.estMinutes[0]).toBeLessThanOrEqual(3);
      expect(['ucla', 'rosebowl', 'jrs']).toContain(a.where.zone); expect(a.where.label.length).toBeGreaterThan(3);
      expect(a.players.startsWith('solo')).toBe(true);                    // everything works alone
      if (a.scoreKind === 'points') expect(a.medalPoints!.gold > a.medalPoints!.silver && a.medalPoints!.silver > a.medalPoints!.bronze).toBe(true);
      for (const id of Object.values(a.rewards)) { expect(id).toMatch(/^mini-[a-z]+-[a-z-]+$/); expect(rewards.has(id!)).toBe(false); rewards.add(id!); }
      expect(Object.keys(a).some((k) => /lock|gate|require/i.test(k))).toBe(false);
    }
    expect(() => getActivity('nope' as never)).toThrow();
    expect(new Set(SFX_NAMES).size).toBe(SFX_NAMES.length);
    for (const n of ['bat-crack', 'swish', 'rim', 'kick-thump', 'doink', 'crowd-cheer', 'countdown', 'medal-gold']) expect(SFX_NAMES).toContain(n);
  });
});

describe('HUD models', () => {
  const base: MiniResult = { activityId: 'free-throw', boardId: 'free-throw', scoreKind: 'points', score: 60, medal: 'silver', completed: true, seed: 1, stats: [{ label: 'Made', value: '20 / 30' }] };
  it('formatting helpers', () => {
    expect([formatClock(60), formatClock(59.2), formatClock(0.01), formatClock(0), formatClock(-3), formatClock(NaN)]).toEqual(['1:00', '1:00', '0:01', '0:00', '0:00', '0:00']);
    expect(formatScore({ scoreKind: 'points', score: 12345 })).toBe('12,345'); expect(formatScore({ scoreKind: 'time', score: 61_230 })).toBe('1:01.23');
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 103, 111].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '103rd', '111th']);
    expect(isBetter('points', 5, 4)).toBe(true); expect(isBetter('time', 5, 4)).toBe(false); expect(isBetter('time', 5, null)).toBe(true);
    expect(betterMedal('bronze', 'gold')).toBe('gold'); expect(betterMedal(null, 'finisher')).toBe('finisher'); expect(betterMedal('silver', null)).toBe('silver');
    expect(rewardLabel('mini-ft-gold-net-trail')).toBe('Gold Net Trail'); expect(rewardLabel('mini-hr-title-slugger')).toBe('Title: Slugger');
    expect(heatBanner(0, 2)).toBe(''); expect(heatBanner(2, 7)).toBe('On fire  x3  (7 in a row)');
    expect(timingWord(0)).toBe('Perfect timing'); expect(timingWord(-0.03)).toBe('A touch early'); expect(timingWord(0.1)).toBe('Way late');
    expect(derbyCall('home-run', 461.4, true)).toBe('MOONSHOT!  461 ft'); expect(derbyCall('whiff', 0, false)).toBe('Swing and a miss'); expect(derbyCall('in-play', 250, false)).toBe('250 ft - in play');
    expect(splitText({ index: 2, ms: 12_340, delta: -310 })).toEqual({ text: '0:12.34  -0.31', tone: 'ahead' });
    expect(splitText({ index: 2, ms: 12_340, delta: 5 }).tone).toBe('behind'); expect(splitText({ index: 0, ms: 0, delta: null }).tone).toBe('neutral');
    expect(heatColor(0)).toBe('hsl(215, 85%, 52%)'); expect(heatColor(1)).toBe('hsl(0, 85%, 60%)'); expect(heatColor(9)).toBe(heatColor(1));
    expect(proximityText({ level: 'hot', heat: 0.8, trend: 'warmer', meters: 40 })).toBe('Hot - getting warmer'); expect(proximityText({ level: 'cold', heat: 0, trend: 'steady', meters: Infinity })).toBe('Start walking');
    expect(kickCount(4)).toBe('Kick 5 of 5');
  });
  it('kick meter model reads the wind in plain words', () => {
    const kicks = makeFgKicks(1, { x: 4, z: -3 });
    const m = kickMeterModel(kicks[4]!);
    expect(m.label).toBe('52 yd  -  PRESSURE KICK x2'); expect(m.pressure).toBe(true); expect(m.min).toBe(kicks[4]!.minPower);
    expect(m.wind).toMatch(/^\d+ mph pushing right, in your face$/);
    expect(kickMeterModel(makeFgKicks(1, { x: 0, z: 0 })[0]!).wind).toBe('Calm');
    expect(kickMeterModel(makeFgKicks(1, { x: -5, z: 0 })[0]!).wind).toMatch(/pushing left$/);
  });
  it('results screen model: medal, personal best, next goal, leaderboard snippet, rewards', () => {
    const first = resultsModel({ result: base, previousBest: null, me: 'Me', board: [{ name: 'Zed', score: 90, at: 1 }, { name: 'Me', score: 60, at: 2 }], newRewards: ['mini-ft-wristband'] });
    expect(first).toMatchObject({ title: 'Pauley Free-Throw Shootout', headline: 'Silver medal', score: '60', scoreLabel: 'Score', medal: 'silver', newBest: true, bestText: 'First score on the board', nextGoal: 'Gold at 90', canRetry: true });
    expect(first.board).toEqual([{ rank: '1st', name: 'Zed', score: '90', me: false }, { rank: '2nd', name: 'Me', score: '60', me: true }]);
    expect(first.rewards).toEqual(['mini-ft-wristband']);
    expect(resultsModel({ result: base, previousBest: 50 })).toMatchObject({ newBest: true, bestText: 'New personal best!', board: [], boardTitle: '' });
    expect(resultsModel({ result: base, previousBest: 80 })).toMatchObject({ newBest: false, bestText: 'Personal best: 80' });
    expect(resultsModel({ result: { ...base, score: 3, medal: null }, previousBest: null })).toMatchObject({ headline: 'Round over', medalText: 'No medal this time', nextGoal: 'Bronze at 25' });
    expect(resultsModel({ result: { ...base, completed: false, medal: null }, previousBest: 80 })).toMatchObject({ headline: 'Left early', newBest: false, medal: null, nextGoal: '' });
    const t: MiniResult = { ...base, activityId: 'swing-trial', boardId: 'swing-trial:x', scoreKind: 'time', score: 41_500, medal: 'bronze' };
    expect(resultsModel({ result: t, previousBest: 40_000, medalTimes: { goldMs: 30_000, silverMs: 38_000, bronzeMs: 50_000 } })).toMatchObject({ score: '0:41.50', scoreLabel: 'Time', newBest: false, bestText: 'Personal best: 0:40.00', nextGoal: 'Silver at 0:38.00' });
    expect(resultsModel({ result: { ...base, activityId: 'scavenger-hunt', score: 2000, medal: 'bronze' }, previousBest: null, medalPoints: { gold: 4250, silver: 3000, bronze: 1500 } }).nextGoal).toBe('Silver at 3,000');
    expect(medalFor(41_500, { goldMs: 30_000, silverMs: 38_000, bronzeMs: 50_000 })).toBe('bronze');
  });
  it('MiniProgress: bests, medals, each reward exactly once, versioned storage', () => {
    const mem = new MemoryStore();
    const p = new MiniProgress(mem);
    const rewards = getActivity('free-throw').rewards;
    expect(p.record('free-throw', 'points', 40)).toEqual({ previous: null, improved: true });
    expect(p.record('free-throw', 'points', 30)).toEqual({ previous: 40, improved: false });
    expect(p.record('swing-trial:x', 'time', 5000).improved).toBe(true); expect(p.record('swing-trial:x', 'time', 6000).improved).toBe(false);
    expect(p.earn('free-throw', null, rewards)).toEqual([]);
    expect(p.earn('free-throw', 'silver', rewards)).toEqual([rewards.bronze, rewards.silver]);
    expect(p.earn('free-throw', 'bronze', rewards)).toEqual([]);
    expect(p.earn('free-throw', 'gold', rewards)).toEqual([rewards.gold]);
    expect(p.earn('free-throw', 'gold', rewards)).toEqual([]);
    const again = new MiniProgress(mem);
    expect(again.bestScore('free-throw')).toBe(40); expect(again.bestMedal('free-throw')).toBe('gold'); expect(again.hasReward(rewards.gold!)).toBe(true);
    mem.setItem(MINI_STORE_KEY, JSON.stringify({ v: 2, best: { 'free-throw': 999 } }));
    expect(new MiniProgress(mem).bestScore('free-throw')).toBeNull();
    mem.setItem(MINI_STORE_KEY, 'not json');
    expect(new MiniProgress(mem).bestScore('free-throw')).toBeNull();
    mem.setItem(MINI_STORE_KEY, JSON.stringify({ v: 1, best: { a: 'x', b: -1, c: 7 }, medals: { 'free-throw': 'platinum' }, claimed: [5, 'ok'] }));
    const odd = new MiniProgress(mem);
    expect([odd.bestScore('a'), odd.bestScore('b'), odd.bestScore('c'), odd.bestMedal('free-throw'), odd.hasReward('ok')]).toEqual([null, null, 7, null, true]);
    expect(new MiniProgress(null).record('x', 'points', 1).improved).toBe(true);
  });
});

// The autoplay bots double as a tuning instrument: better play must earn clearly more. Distributions are printed.
describe('bots: score distributions separate skill levels', () => {
  const SKILLS = [0, 0.25, 0.5, 0.75, 1];
  const N = 16;
  const rising = (means: number[], factor = 1.15): void => { for (let i = 1; i < means.length; i++) expect(means[i]!, `skill ${SKILLS[i]} vs ${SKILLS[i - 1]}: ${means.join(', ')}`).toBeGreaterThan(means[i - 1]! * factor); };

  it('free-throw shootout', () => {
    const means = SKILLS.map((skill) => {
      const scores: number[] = [], acc: number[] = [];
      for (let seed = 1; seed <= N; seed++) {
        const g = new FreeThrowGame(seed), rng = mulberry32(seed * 7 + 1), st = { wait: 0.5 };
        g.start();
        for (let i = 0; i < 60 * 80 && !g.done; i++) { const s = freeThrowBot(g, skill, rng, st, 1 / 60); if (s) g.shoot(s.power, s.aim); g.update(1 / 60); }
        expect(g.done).toBe(true);
        scores.push(g.score); acc.push(Math.round(g.accuracy * 100));
      }
      console.log(`free-throw   skill ${skill}: score ${stats(scores)} | accuracy% ${stats(acc)}`);
      return mean(scores);
    });
    rising(means);
  });
  it('home-run derby', () => {
    const means = SKILLS.map((skill) => {
      const scores: number[] = [], hrs: number[] = [];
      for (let seed = 1; seed <= N; seed++) {
        const g = new DerbyGame(seed), rng = mulberry32(seed * 13 + 5), st = { planned: -1, swingAt: 0, ox: 0, oy: 0 };
        g.start();
        for (let i = 0; i < 60 * 300 && !g.done; i++) { derbyBot(g, skill, rng, st); g.update(1 / 60); }
        expect(g.done).toBe(true);
        scores.push(g.score); hrs.push(g.homeRuns);
      }
      console.log(`derby        skill ${skill}: score ${stats(scores)} | home runs ${stats(hrs)}`);
      return mean(scores);
    });
    rising(means);
  });
  it('field goals (cross wind)', () => {
    const means = SKILLS.map((skill) => {
      const scores: number[] = [], made: number[] = [];
      for (let seed = 1; seed <= N; seed++) {
        const g = new FieldGoalGame(seed, { x: 5, z: -2 }), rng = mulberry32(seed * 3 + 9), st = { planned: -1, power: 0, acc: 0, wait: 0 };
        g.start();
        for (let i = 0; i < 60 * 300 && !g.done; i++) { fieldGoalBot(g, skill, rng, st, 1 / 60); g.update(1 / 60); }
        expect(g.done).toBe(true);
        scores.push(g.score); made.push(g.made);
      }
      console.log(`field-goal   skill ${skill}: score ${stats(scores)} | made ${stats(made)}`);
      return mean(scores);
    });
    rising(means, 1.05);
  });
  it('scavenger hunt (5 stops)', () => {
    const facts = world<FactFile>('facts.json');
    const means = [0, 0.5, 1].map((skill) => {
      const scores: number[] = [];
      for (let seed = 1; seed <= 10; seed++) {
        const h = new ScavengerHunt(generateHunt(facts, seed, { length: 5 })!), rng = mulberry32(seed), st = { stop: -1, knowsAt: 0, hints: 0, wander: 0, dir: [1, 0] as [number, number] };
        const pos: [number, number] = [0, 0];
        h.start();
        for (let i = 0; i < 20 * 3600 && !h.done; i++) { const d = huntBot(h, pos, skill, rng, st, 0.05); pos[0] += d[0] * 12 * 0.05; pos[1] += d[1] * 12 * 0.05; h.update(0.05, pos); }
        expect(h.done).toBe(true);
        scores.push(h.score);
      }
      console.log(`hunt         skill ${skill}: score ${stats(scores)}`);
      return mean(scores);
    });
    for (let i = 1; i < means.length; i++) expect(means[i]!).toBeGreaterThan(means[i - 1]! * 1.15);
  });
  it('tunnel dash (time: lower is better)', () => {
    const g = buildTunnelGraph(world<TunnelFile>('tunnels.json'));
    const means = [0, 0.5, 1].map((skill) => {
      const times: number[] = []; const medals: Record<string, number> = {};
      for (let seed = 1; seed <= 14; seed++) {
        const d = new TunnelDash(g, generateDash(g, seed)!), rng = mulberry32(seed + 77), st = { at: '', path: [] as [number, number][], visits: new Map<string, number>() };
        d.start();
        for (let i = 0; i < 60 * 600 && !d.done; i++) { const dir = dashBot(d, skill, rng, st); d.move(dir[0], dir[1], 1 / 60); d.update(1 / 60); }
        times.push(Math.round((d.finishedMs ?? 600_000) / 1000));
        const m = d.done ? medalFor(d.finishedMs!, d.plan.medals) : 'dnf'; medals[m] = (medals[m] ?? 0) + 1;
      }
      console.log(`tunnel-dash  skill ${skill}: seconds ${stats(times)} | ${JSON.stringify(medals)}`);
      if (skill === 1) expect(medals.gold).toBe(14);
      return mean(times);
    });
    expect(means[1]!).toBeLessThan(means[0]! * 0.8); expect(means[2]!).toBeLessThan(means[1]! * 0.9);
  });
});
