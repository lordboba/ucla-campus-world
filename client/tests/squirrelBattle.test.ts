import { describe, expect, it } from 'vitest';
import {
  BATTLE_RULES,
  PLAYER_ACTIONS,
  canUse,
  chooseSquirrelMove,
  createBattle,
  grudgeLeft,
  lossPenalty,
  playRound,
  runAway,
  squirrelKey,
  winReward,
  type BattleState,
  type PlayerActionId,
} from '../src/mount/squirrelBattle.ts';

const MOVES = ['acorn', 'pounce', 'grab', 'chitter'];

/** What a sensible player does: clap once or twice early, heal when low, otherwise swing. */
function sensible(st: BattleState): PlayerActionId {
  if (st.playerHp <= 12 && canUse(st, 'trailmix')) return 'trailmix';
  if (st.squirrelStage > -1 && st.turn < 3) return 'clap';
  return 'swing';
}

function play(seed: number, policy: (st: BattleState, i: number) => PlayerActionId, friendship = 1): BattleState {
  const st = createBattle(seed, friendship);
  for (let i = 0; i < 60 && st.outcome === 'ongoing'; i++) {
    const evs = playRound(st, policy(st, i));
    for (const e of evs) {
      expect(e.playerHp).toBeGreaterThanOrEqual(0);
      expect(e.squirrelHp).toBeGreaterThanOrEqual(0);
      expect(e.playerHp).toBeLessThanOrEqual(BATTLE_RULES.playerMaxHp);
      expect(e.squirrelHp).toBeLessThanOrEqual(BATTLE_RULES.squirrelMaxHp);
      expect(e.text.length).toBeGreaterThan(5);
      expect(e.text).not.toContain('—');
    }
  }
  return st;
}

describe('squirrel showdown rules', () => {
  it('offers about four campus actions with names and blurbs', () => {
    expect(PLAYER_ACTIONS.length).toBeGreaterThanOrEqual(4);
    for (const a of PLAYER_ACTIONS) {
      expect(a.name.length).toBeGreaterThan(3);
      expect(a.blurb.length).toBeGreaterThan(10);
    }
  });

  it('is deterministic for a seed', () => {
    const a = createBattle(1234);
    const b = createBattle(1234);
    const seq: PlayerActionId[] = ['clap', 'swing', 'sidestep', 'swing', 'textbook', 'swing', 'swing', 'swing'];
    for (const act of seq) expect(playRound(a, act)).toEqual(playRound(b, act));
    expect(a.playerHp).toBe(b.playerHp);
    expect(a.squirrelHp).toBe(b.squirrelHp);
  });

  it('the squirrel AI always picks a valid move and never chitters past the cap', () => {
    for (let seed = 1; seed < 300; seed++) {
      const st = createBattle(seed);
      st.squirrelStage = seed % 2 === 0 ? BATTLE_RULES.maxStage : -2;
      st.uses.trailmix = seed % 3;
      st.playerHp = 1 + (seed % 30);
      const m = chooseSquirrelMove(st);
      expect(MOVES).toContain(m);
      if (st.squirrelStage >= BATTLE_RULES.maxStage) expect(m).not.toBe('chitter');
    }
  });

  it('a sensible player wins most fights in 4 to 8 rounds', () => {
    let wins = 0;
    const turns: number[] = [];
    const N = 400;
    for (let seed = 1; seed <= N; seed++) {
      const st = play(seed, sensible);
      expect(st.outcome).not.toBe('ongoing');
      if (st.outcome === 'won') wins++;
      turns.push(st.turn);
    }
    turns.sort((x, y) => x - y);
    const median = turns[Math.floor(N / 2)]!;
    expect(wins / N).toBeGreaterThan(0.7);
    expect(wins / N).toBeLessThan(0.99);
    expect(median).toBeGreaterThanOrEqual(4);
    expect(median).toBeLessThanOrEqual(8);
  });

  it('reaches a win path and a lose path with no negative health', () => {
    const won = play(7, sensible);
    expect(won.outcome).toBe('won');
    expect(won.squirrelHp).toBe(0);
    // only ever eating and clapping, the squirrel eventually wins
    let lost: BattleState | null = null;
    for (let seed = 1; seed < 50 && !lost; seed++) {
      const st = play(seed, (s) => (canUse(s, 'trailmix') ? 'trailmix' : 'clap'));
      if (st.outcome === 'lost') lost = st;
    }
    expect(lost).not.toBeNull();
    expect(lost!.playerHp).toBe(0);
    expect(lost!.squirrelHp).toBeGreaterThan(0);
  });

  it('running away ends the fight and nothing plays afterwards', () => {
    const st = createBattle(99);
    playRound(st, 'swing');
    const evs = runAway(st);
    expect(evs.length).toBe(1);
    expect(st.outcome).toBe('ran');
    expect(playRound(st, 'swing')).toEqual([]);
    expect(runAway(st)).toEqual([]);
  });

  it('limited actions run out and refuse once spent', () => {
    const st = createBattle(5);
    st.playerHp = 1000; // keep it going
    for (let i = 0; i < 3; i++) playRound(st, 'textbook');
    if (st.outcome === 'ongoing') {
      expect(canUse(st, 'textbook')).toBe(false);
      expect(playRound(st, 'textbook')).toEqual([]);
    }
  });

  it('friendship makes the squirrel pull its punches', () => {
    const total = (lvl: number): number => {
      let dealt = 0;
      for (let seed = 1; seed <= 200; seed++) {
        const st = createBattle(seed, lvl);
        st.squirrelHp = 1e6;
        for (let i = 0; i < 4; i++) playRound(st, 'clap');
        dealt += BATTLE_RULES.playerMaxHp - st.playerHp;
      }
      return dealt;
    };
    expect(total(5)).toBeLessThan(total(1));
  });

  it('rewards and penalties are small and never take more than you have', () => {
    const st = createBattle(3);
    for (let i = 0; i < 50; i++) {
      const r = winReward(st);
      expect(r).toBeGreaterThanOrEqual(3);
      expect(r).toBeLessThanOrEqual(7);
      expect(lossPenalty(st, 0)).toBe(0);
      expect(lossPenalty(st, 1)).toBeLessThanOrEqual(1);
      const p = lossPenalty(st, 100);
      expect(p).toBeGreaterThanOrEqual(2);
      expect(p).toBeLessThanOrEqual(4);
    }
  });

  it('grudges expire', () => {
    const g = new Map<string, number>();
    const k = squirrelKey(10.4, -3.6);
    expect(k).toBe('10,-4');
    expect(grudgeLeft(g, k, 1000)).toBe(0);
    g.set(k, 1000 + BATTLE_RULES.grudgeMs);
    expect(grudgeLeft(g, k, 1000)).toBe(BATTLE_RULES.grudgeMs);
    expect(grudgeLeft(g, k, 1000 + BATTLE_RULES.grudgeMs + 1)).toBe(0);
  });
});
