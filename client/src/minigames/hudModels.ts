// Pure view models for the minigame HUDs and the results screen. No DOM, no three.js: unit-tested in node.
import { ACTIVITIES, boardSnippet, FIELD_GOAL, HEAT_LABEL, type ActivityInfo, type FgKick, type HeatLevel, type Medal, type MiniBoardEntry, type MiniResult, type Proximity } from '../../../shared/minigames.ts';
import { formatDelta, formatRunTime, type SplitInfo } from '../../../shared/replay.ts';

export const MEDAL_LABEL: Record<Medal, string> = { gold: 'Gold', silver: 'Silver', bronze: 'Bronze', finisher: 'Finished' };
export const MEDAL_COLOR: Record<Medal, string> = { gold: '#ffd100', silver: '#cfd8e3', bronze: '#d08a4e', finisher: '#8fb4d9' };
const MEDAL_RANK: Record<Medal, number> = { finisher: 0, bronze: 1, silver: 2, gold: 3 };
export function betterMedal(a: Medal | null | undefined, b: Medal | null | undefined): Medal | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return MEDAL_RANK[a] >= MEDAL_RANK[b] ? a : b;
}

/** "1:05" (whole seconds, rounded up so 0:00 only shows when time is really out). */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export function formatScore(result: Pick<MiniResult, 'scoreKind' | 'score'>): string {
  return result.scoreKind === 'time' ? formatRunTime(result.score) : Math.round(result.score).toLocaleString('en-US');
}
export function ordinal(n: number): string {
  const v = n % 100;
  const suffix = v >= 11 && v <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${n}${suffix}`;
}
/** True when `score` beats `best` for this kind of board. */
export function isBetter(kind: 'points' | 'time', score: number, best: number | null | undefined): boolean {
  if (best === null || best === undefined || !Number.isFinite(best)) return true;
  return kind === 'time' ? score < best : score > best;
}

export interface ResultsRow { rank: string; name: string; score: string; me: boolean }
export interface ResultsModel {
  title: string;
  headline: string;
  score: string;
  scoreLabel: string;
  medal: Medal | null;
  medalText: string;
  /** e.g. "New personal best!" or "Personal best: 1,240". */
  bestText: string;
  newBest: boolean;
  stats: { label: string; value: string }[];
  /** Next medal to aim for, if any: "Silver at 55". */
  nextGoal: string;
  board: ResultsRow[];
  boardTitle: string;
  rewards: string[];
  canRetry: boolean;
}

export interface ResultsInput {
  result: MiniResult;
  /** Best before this round (null = first time). */
  previousBest: number | null;
  /** Leaderboard entries, best first (may be empty / offline). */
  board?: readonly MiniBoardEntry[];
  me?: string;
  /** Reward ids newly earned this round. */
  newRewards?: readonly string[];
  /** For time games: the course's medal times, to name the next goal. */
  medalTimes?: { goldMs: number; silverMs: number; bronzeMs: number };
  /** For hunts and other games whose thresholds depend on the round. */
  medalPoints?: { gold: number; silver: number; bronze: number };
}

export function resultsModel(input: ResultsInput): ResultsModel {
  const { result } = input;
  const info: ActivityInfo | undefined = ACTIVITIES.find((a) => a.id === result.activityId);
  const kind = result.scoreKind;
  const newBest = result.completed && isBetter(kind, result.score, input.previousBest);
  const medal = result.completed ? result.medal : null;
  let headline = 'Round over';
  if (!result.completed) headline = 'Left early';
  else if (medal === 'gold') headline = 'Gold medal!';
  else if (medal === 'silver') headline = 'Silver medal';
  else if (medal === 'bronze') headline = 'Bronze medal';
  else if (kind === 'time') headline = 'Finished';
  let bestText = '';
  if (result.completed) {
    if (newBest) bestText = input.previousBest === null ? 'First score on the board' : 'New personal best!';
    else bestText = `Personal best: ${formatScore({ scoreKind: kind, score: input.previousBest! })}`;
  } else if (input.previousBest !== null) bestText = `Personal best: ${formatScore({ scoreKind: kind, score: input.previousBest })}`;

  let nextGoal = '';
  if (result.completed) {
    if (kind === 'time' && input.medalTimes) {
      const t = input.medalTimes;
      if (medal !== 'gold') nextGoal = medal === 'silver' ? `Gold at ${formatRunTime(t.goldMs)}` : medal === 'bronze' ? `Silver at ${formatRunTime(t.silverMs)}` : `Bronze at ${formatRunTime(t.bronzeMs)}`;
    } else if (kind === 'points') {
      const t = input.medalPoints ?? (result.activityId === 'scavenger-hunt' ? undefined : info?.medalPoints);
      if (t && medal !== 'gold') {
        const target = medal === 'silver' ? ['Gold', t.gold] as const : medal === 'bronze' ? ['Silver', t.silver] as const : ['Bronze', t.bronze] as const;
        nextGoal = `${target[0]} at ${Math.ceil(target[1]).toLocaleString('en-US')}`;
      }
    }
  }
  const me = input.me ?? '';
  const board = boardSnippet(input.board ?? [], me, 5).map((r) => ({ rank: ordinal(r.rank), name: r.entry.name, score: formatScore({ scoreKind: kind, score: r.entry.score }), me: r.me }));
  return {
    title: info?.title ?? 'Minigame', headline, score: formatScore(result), scoreLabel: kind === 'time' ? 'Time' : 'Score', medal,
    medalText: medal ? MEDAL_LABEL[medal] : result.completed ? 'No medal this time' : 'Not finished',
    bestText, newBest, stats: result.stats.slice(0, 4), nextGoal, board,
    boardTitle: board.length > 0 ? 'Leaderboard' : '', rewards: [...(input.newRewards ?? [])], canRetry: true,
  };
}

/** Human-readable name of a cosmetic reward id ("mini-ft-gold-net-trail" -> "Gold Net Trail"). */
export function rewardLabel(id: string): string {
  const words = id.replace(/^mini-[a-z]+-/, '').split('-').filter((w) => w !== 'title');
  const label = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  return id.includes('-title-') ? `Title: ${label}` : label;
}

// ---------------------------------------------------------------- per-game HUD text
export function heatBanner(heat: HeatLevel, streak: number): string { return heat === 0 ? '' : `${HEAT_LABEL[heat]}  x${1 + heat}  (${streak} in a row)`; }

/** Where the "enough power" band starts on the kick meter (0..1) and how it is labelled. */
export function kickMeterModel(kick: FgKick): { min: number; label: string; wind: string; windArrow: number; pressure: boolean } {
  const w = kick.wind;
  const speed = Math.hypot(w.x, w.z);
  const mph = Math.round(speed * 2.237);
  // arrow angle on the HUD: 0 = toward the posts (up the screen), clockwise
  const windArrow = Math.atan2(w.x, w.z);
  const cross = Math.abs(w.x) < 0.5 ? '' : w.x > 0 ? 'pushing right' : 'pushing left';
  const along = Math.abs(w.z) < 0.5 ? '' : w.z > 0 ? 'behind you' : 'in your face';
  const wind = mph < 1 ? 'Calm' : `${mph} mph ${[cross, along].filter(Boolean).join(', ') || 'swirling'}`;
  return { min: kick.minPower, label: `${kick.yards} yd${kick.pressure ? '  -  PRESSURE KICK x2' : ''}`, wind, windArrow, pressure: kick.pressure };
}
export function kickCount(index: number, total: number = FIELD_GOAL.yards.length): string { return `Kick ${Math.min(index + 1, total)} of ${total}`; }

export function splitText(s: SplitInfo): { text: string; tone: 'ahead' | 'behind' | 'neutral' } {
  if (s.delta === null) return { text: formatRunTime(s.ms), tone: 'neutral' };
  return { text: `${formatRunTime(s.ms)}  ${formatDelta(s.delta)}`, tone: s.delta <= 0 ? 'ahead' : 'behind' };
}

/** CSS colour for the hot/cold meter: blue (cold) through gold to red (burning). */
export function heatColor(heat: number): string {
  const h = Math.max(0, Math.min(1, heat));
  const hue = 215 - 215 * Math.pow(h, 0.8);
  return `hsl(${Math.round(hue)}, 85%, ${Math.round(52 + 8 * h)}%)`;
}
export function proximityText(p: Proximity): string {
  if (!Number.isFinite(p.meters)) return 'Start walking';
  const trend = p.trend === 'warmer' ? 'getting warmer' : p.trend === 'colder' ? 'getting colder' : '';
  const level = { cold: 'Cold', cool: 'Cool', warm: 'Warm', hot: 'Hot', burning: 'Burning!' }[p.level];
  return trend ? `${level} - ${trend}` : level;
}

/** Feet + a word for the crowd. */
export function derbyCall(kind: 'whiff' | 'foul' | 'in-play' | 'home-run' | 'take', distanceFt: number, moonshot: boolean): string {
  if (kind === 'whiff') return 'Swing and a miss';
  if (kind === 'take') return 'Watched it go by';
  if (kind === 'foul') return 'Foul ball';
  if (kind === 'home-run') return moonshot ? `MOONSHOT!  ${Math.round(distanceFt)} ft` : `HOME RUN!  ${Math.round(distanceFt)} ft`;
  return `${Math.round(distanceFt)} ft - in play`;
}
/** "A touch early" ... from a timing error in seconds (negative = early). */
export function timingWord(timing: number): string {
  const a = Math.abs(timing);
  if (a < 0.015) return 'Perfect timing';
  const how = a < 0.045 ? 'A touch' : a < 0.08 ? 'A bit' : 'Way';
  return `${how} ${timing < 0 ? 'early' : 'late'}`;
}
