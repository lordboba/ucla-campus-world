// Squirrel showdown rules: a pure, seeded, turn-based scrap between the player and a campus squirrel.
// No DOM, no three.js. The cutscene (mount/squirrelFight.ts) plays the events this module returns.
//
// One round: the player acts first, then (if the squirrel still has nerve left) the squirrel answers.
// Player "Composure" and squirrel "Nerve" are the two health bars. Nobody gets hurt, they just give up.

import { Rng } from '../ambient/rng.ts';

export type PlayerActionId = 'swing' | 'textbook' | 'clap' | 'sidestep' | 'trailmix';
export type SquirrelMoveId = 'acorn' | 'pounce' | 'grab' | 'chitter';
export type BattleOutcome = 'ongoing' | 'won' | 'lost' | 'ran';

/** Small animation cue for the cutscene. */
export type BattleAnim =
  | 'swing' | 'textbook' | 'clap' | 'sidestep' | 'eat'      // player side
  | 'acorn' | 'lunge' | 'grab' | 'chitter'                   // squirrel side
  | 'flinch' | 'whiff' | 'dodged' | 'none';

export interface PlayerAction {
  id: PlayerActionId;
  name: string;
  blurb: string;
  /** Uses per battle (Infinity = unlimited). */
  uses: number;
}

export const PLAYER_ACTIONS: readonly PlayerAction[] = [
  { id: 'swing', name: 'Backpack Swing', blurb: 'Reliable thump with a laptop-heavy backpack.', uses: Infinity },
  { id: 'textbook', name: 'Textbook Thwack', blurb: 'A 1,200-page chem textbook. Heavy, hard to aim.', uses: 3 },
  { id: 'clap', name: 'Eight-Clap', blurb: 'Rattle it with school spirit. Lowers its attack.', uses: Infinity },
  { id: 'sidestep', name: 'Sidestep', blurb: 'Dodge its next move and line up a bonus hit.', uses: Infinity },
  { id: 'trailmix', name: 'Trail Mix Break', blurb: 'Eat a handful and steady yourself.', uses: 2 },
];

export const SQUIRREL_MOVE_NAMES: Record<SquirrelMoveId, string> = {
  acorn: 'Acorn Lob',
  pounce: 'Pounce',
  grab: 'Snack Grab',
  chitter: 'Angry Chitter',
};

export const BATTLE_RULES = {
  playerMaxHp: 26,
  squirrelMaxHp: 28,
  swing: { min: 6, max: 9, acc: 0.9 },
  textbook: { min: 9, max: 13, acc: 0.6 },
  clapAcc: 0.85,
  /** Bonus damage on the next hit after a successful sidestep. */
  sidestepBonus: 3,
  /** Chance a damaging squirrel move misses while you sidestep. */
  sidestepEvade: 0.8,
  trailmixHeal: 10,
  crit: 0.08,
  acorn: { min: 5, max: 7, acc: 0.85 },
  pounce: { min: 7, max: 10, acc: 0.7 },
  grab: { min: 3, max: 4, acc: 0.85, heal: 5 },
  /** Attack stages run -2..+2; each stage is 25 % of base damage. */
  stageStep: 0.25,
  maxStage: 2,
  /** Each friendship level above 1 trims squirrel damage by this much (capped). */
  friendTrimPerLevel: 0.05,
  friendTrimMax: 0.2,
  /** A beaten squirrel sulks for this long before it will fight again. */
  grudgeMs: 3 * 60 * 1000,
} as const;

export interface BattleState {
  playerHp: number;
  squirrelHp: number;
  /** Squirrel attack stage, -2..+2. */
  squirrelStage: number;
  /** Damage multiplier from feeding friendship (0.8..1). */
  friendTrim: number;
  /** Next player hit gets the sidestep bonus. */
  lineUp: boolean;
  uses: Record<PlayerActionId, number>;
  turn: number;
  outcome: BattleOutcome;
  seed: number;
  /** Internal RNG state (mulberry32). */
  rng: Rng;
}

export interface BattleEvent {
  actor: 'player' | 'squirrel' | 'system';
  move: PlayerActionId | SquirrelMoveId | 'run' | 'end';
  anim: BattleAnim;
  hit: boolean;
  damage: number;
  heal: number;
  crit: boolean;
  text: string;
  /** Health after this event, for the bars. */
  playerHp: number;
  squirrelHp: number;
}

export function createBattle(seed: number, friendshipLevel = 1): BattleState {
  const lvl = Math.max(1, Math.floor(friendshipLevel));
  const trim = Math.min(BATTLE_RULES.friendTrimMax, (lvl - 1) * BATTLE_RULES.friendTrimPerLevel);
  const uses = {} as Record<PlayerActionId, number>;
  for (const a of PLAYER_ACTIONS) uses[a.id] = a.uses;
  return {
    playerHp: BATTLE_RULES.playerMaxHp,
    squirrelHp: BATTLE_RULES.squirrelMaxHp,
    squirrelStage: 0,
    friendTrim: 1 - trim,
    lineUp: false,
    uses,
    turn: 0,
    outcome: 'ongoing',
    seed: seed >>> 0,
    rng: new Rng(seed),
  };
}

export function canUse(st: BattleState, id: PlayerActionId): boolean {
  return st.outcome === 'ongoing' && st.uses[id] > 0;
}

const rollInt = (r: Rng, min: number, max: number): number => min + r.int(max - min + 1);
const pick = <T>(r: Rng, list: readonly T[]): T => list[r.int(list.length)]!;

function event(st: BattleState, e: Omit<BattleEvent, 'playerHp' | 'squirrelHp'>): BattleEvent {
  return { ...e, playerHp: st.playerHp, squirrelHp: st.squirrelHp };
}

function hurtSquirrel(st: BattleState, dmg: number): number {
  const d = Math.max(0, Math.min(st.squirrelHp, Math.round(dmg)));
  st.squirrelHp -= d;
  return d;
}

function hurtPlayer(st: BattleState, dmg: number): number {
  const d = Math.max(0, Math.min(st.playerHp, Math.round(dmg)));
  st.playerHp -= d;
  return d;
}

/** Squirrel damage multiplier from its attack stage and friendship. */
export function squirrelDamageScale(st: BattleState): number {
  return Math.max(0.25, (1 + st.squirrelStage * BATTLE_RULES.stageStep) * st.friendTrim);
}

function playerAct(st: BattleState, id: PlayerActionId): BattleEvent {
  const r = st.rng;
  const R = BATTLE_RULES;
  st.uses[id] -= 1;
  const base = { actor: 'player' as const, move: id, heal: 0, crit: false };
  if (id === 'swing' || id === 'textbook') {
    const spec = id === 'swing' ? R.swing : R.textbook;
    const acc = Math.min(0.98, spec.acc + (st.lineUp ? 0.1 : 0));
    if (r.next() >= acc) {
      st.lineUp = false;
      return event(st, { ...base, anim: 'whiff', hit: false, damage: 0, text: pick(r, id === 'swing'
        ? ['You swing your backpack. The squirrel hops over it like it has done this before.', 'Your backpack swing hits nothing but air and a passing breeze.']
        : ['The textbook flies wide and lands open to the index. The squirrel looks unimpressed.', 'You heave the textbook. It thuds into the grass a full metre away.']) });
    }
    let dmg = rollInt(r, spec.min, spec.max) + (st.lineUp ? R.sidestepBonus : 0);
    const crit = r.next() < R.crit;
    if (crit) dmg = Math.round(dmg * 1.5);
    st.lineUp = false;
    const d = hurtSquirrel(st, dmg);
    const line = id === 'swing'
      ? pick(r, ['Thwump! Your backpack bonks the squirrel.', 'Your backpack catches it right in the fluff.', 'A solid backpack swing. Your laptop survives, probably.'])
      : pick(r, ['The textbook lands squarely. Chapter 7 hits hard.', 'Thwack! The squirrel gets a crash course in organic chemistry.']);
    return event(st, { ...base, anim: id, hit: true, damage: d, crit, text: crit ? `${line} A perfect hit!` : line });
  }
  if (id === 'clap') {
    if (r.next() >= R.clapAcc || st.squirrelStage <= -R.maxStage) {
      return event(st, { ...base, anim: 'clap', hit: false, damage: 0, text: st.squirrelStage <= -R.maxStage
        ? 'You do the Eight-Clap again. The squirrel is already as rattled as it gets.'
        : 'You do the Eight-Clap. The squirrel scratches its ear, unmoved by school spirit.' });
    }
    st.squirrelStage = Math.max(-R.maxStage, st.squirrelStage - 1);
    return event(st, { ...base, anim: 'clap', hit: true, damage: 0, text: pick(r, [
      'Clap, clap, clap... eight claps and a shout! The squirrel\'s attack fell.',
      'Your Eight-Clap echoes off Royce. The squirrel flattens its ears. Its attack fell.',
    ]) });
  }
  if (id === 'sidestep') {
    st.lineUp = true;
    return event(st, { ...base, anim: 'sidestep', hit: true, damage: 0, text: 'You bounce on your toes, ready to sidestep.' });
  }
  // trailmix
  const before = st.playerHp;
  st.playerHp = Math.min(R.playerMaxHp, st.playerHp + R.trailmixHeal);
  const healed = st.playerHp - before;
  return event(st, { ...base, anim: 'eat', hit: true, damage: 0, heal: healed, text: `You munch some trail mix and steady your nerves (+${healed}). The squirrel watches every raisin.` });
}

/** Weighted AI pick. Always returns one of the four squirrel moves. */
export function chooseSquirrelMove(st: BattleState): SquirrelMoveId {
  const R = BATTLE_RULES;
  const w: [SquirrelMoveId, number][] = [
    ['acorn', 4],
    ['pounce', st.playerHp <= 10 ? 4 : 2.5],
    ['grab', st.uses.trailmix > 0 ? 2 : 1],
    ['chitter', st.squirrelStage >= R.maxStage ? 0 : st.squirrelStage < 0 ? 2.5 : 1.2],
  ];
  let total = 0;
  for (const [, x] of w) total += x;
  let t = st.rng.next() * total;
  for (const [id, x] of w) {
    if ((t -= x) < 0) return id;
  }
  return 'acorn';
}

function squirrelAct(st: BattleState, dodging: boolean): BattleEvent {
  const r = st.rng;
  const R = BATTLE_RULES;
  const move = chooseSquirrelMove(st);
  const base = { actor: 'squirrel' as const, move, heal: 0, crit: false };
  if (move === 'chitter') {
    st.squirrelStage = Math.min(R.maxStage, st.squirrelStage + 1);
    return event(st, { ...base, anim: 'chitter', hit: true, damage: 0, text: pick(r, [
      'The squirrel chitters furiously and puffs up its tail. Its attack rose.',
      'Chk-chk-chk-chk! The squirrel gets itself hyped up. Its attack rose.',
    ]) });
  }
  const spec = R[move];
  const anim: BattleAnim = move === 'acorn' ? 'acorn' : move === 'pounce' ? 'lunge' : 'grab';
  if (dodging && r.next() < R.sidestepEvade) {
    return event(st, { ...base, anim: 'dodged', hit: false, damage: 0, text: move === 'acorn'
      ? 'An acorn whistles past your ear. Nice sidestep! Your next hit is lined up.'
      : move === 'pounce'
        ? 'The squirrel pounces at the spot you just left. Your next hit is lined up.'
        : 'Tiny paws grab at your bag and miss. Your next hit is lined up.' });
  }
  if (r.next() >= spec.acc) {
    if (dodging) st.lineUp = false;
    return event(st, { ...base, anim, hit: false, damage: 0, text: move === 'acorn'
      ? 'The squirrel lobs an acorn. It bounces off a bench instead.'
      : move === 'pounce'
        ? 'The squirrel pounces, overshoots, and has to pretend it meant to.'
        : 'The squirrel lunges for your snacks and comes up with a gum wrapper.' });
  }
  if (dodging) st.lineUp = false;
  const dmg = rollInt(r, spec.min, spec.max) * squirrelDamageScale(st);
  const d = hurtPlayer(st, Math.max(1, dmg));
  if (move === 'grab') {
    let healed = 0;
    let stole = false;
    if (st.uses.trailmix > 0) {
      st.uses.trailmix -= 1;
      stole = true;
      const before = st.squirrelHp;
      st.squirrelHp = Math.min(R.squirrelMaxHp, st.squirrelHp + R.grab.heal);
      healed = st.squirrelHp - before;
    }
    return event(st, { ...base, anim, hit: true, damage: d, heal: healed, text: stole
      ? 'The squirrel snatches a handful of your trail mix and eats it right in front of you!'
      : 'The squirrel rifles through your pockets, finds nothing, and scratches you out of spite.' });
  }
  return event(st, { ...base, anim, hit: true, damage: d, text: move === 'acorn'
    ? pick(r, ['Bonk! An acorn hits you right on the forehead.', 'The squirrel lobs an acorn with alarming accuracy.'])
    : pick(r, ['The squirrel pounces onto your shoe and nips your shoelace!', 'A furry blur launches at your face. You flail.']) });
}

/**
 * Resolve one round with the player's chosen action. Returns the events to play, in order.
 * An unusable action (no uses left, battle over) returns an empty list and changes nothing.
 */
export function playRound(st: BattleState, action: PlayerActionId): BattleEvent[] {
  if (!canUse(st, action)) return [];
  st.turn += 1;
  const out: BattleEvent[] = [playerAct(st, action)];
  if (st.squirrelHp <= 0) {
    st.outcome = 'won';
    out.push(event(st, { actor: 'system', move: 'end', anim: 'none', hit: true, damage: 0, heal: 0, crit: false,
      text: 'The squirrel has had enough! It scampers off and zips up the nearest tree.' }));
    return out;
  }
  out.push(squirrelAct(st, action === 'sidestep'));
  if (st.playerHp <= 0) {
    st.outcome = 'lost';
    out.push(event(st, { actor: 'system', move: 'end', anim: 'none', hit: true, damage: 0, heal: 0, crit: false,
      text: 'You trip over your own backpack and land flat on your back. The squirrel wins this one.' }));
  }
  return out;
}

/** Walk away. Always works; the squirrel gets the last word. */
export function runAway(st: BattleState): BattleEvent[] {
  if (st.outcome !== 'ongoing') return [];
  st.outcome = 'ran';
  return [event(st, { actor: 'player', move: 'run', anim: 'none', hit: true, damage: 0, heal: 0, crit: false,
    text: pick(st.rng, [
      'You back away slowly. The squirrel chitters something rude at you.',
      'You decide you have a class to get to. The squirrel claims the lawn.',
    ]) })];
}

/** BruinBucks for a win (3..6, one extra for a flawless fight). */
export function winReward(st: BattleState): number {
  return 3 + st.rng.int(4) + (st.playerHp >= BATTLE_RULES.playerMaxHp ? 1 : 0);
}

/** BruinBucks the squirrel makes off with after a loss (never more than you have). */
export function lossPenalty(st: BattleState, bucks: number): number {
  const have = Math.max(0, Math.floor(bucks));
  return Math.min(have, 2 + st.rng.int(3));
}

// ---------- grudges and the saved record

/** Key a squirrel by its home tree (pool slots are reused for different animals). */
export function squirrelKey(homeX: number, homeZ: number): string {
  return `${Math.round(homeX)},${Math.round(homeZ)}`;
}

/** Milliseconds until a squirrel will fight again (0 = ready). */
export function grudgeLeft(grudges: ReadonlyMap<string, number>, key: string, now: number): number {
  const until = grudges.get(key) ?? 0;
  return Math.max(0, until - now);
}

export interface SquirrelFightRecord {
  wins: number;
  losses: number;
  runs: number;
}

const STORAGE_KEY = 'ucw.squirrelFight';

export function loadSquirrelFight(): SquirrelFightRecord {
  const blank = { wins: 0, losses: 0, runs: 0 };
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return blank;
    const p = JSON.parse(raw) as Partial<SquirrelFightRecord>;
    const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0);
    return { wins: n(p.wins), losses: n(p.losses), runs: n(p.runs) };
  } catch {
    return blank;
  }
}

export function recordSquirrelFight(rec: SquirrelFightRecord, outcome: BattleOutcome): SquirrelFightRecord {
  if (outcome === 'won') rec.wins += 1;
  else if (outcome === 'lost') rec.losses += 1;
  else if (outcome === 'ran') rec.runs += 1;
  else return rec;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(rec));
  } catch { /* ignore private mode */ }
  return rec;
}
