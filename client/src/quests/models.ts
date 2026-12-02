// View models (pure, DOM-free): what the quest board, the tracker chip and the wardrobe SHOW for a given
// manager state. The DOM views render these objects and nothing else, so "what is on screen" is unit-testable.
import { currentObjective, getReward, QUEST_DEFS, questTimeLeft, COSMETIC_REWARDS } from '../../../shared/quests.ts';
import type { CosmeticReward, CosmeticSlot, QuestDef, QuestId, QuestInstance } from '../../../shared/quests.ts';
import { fmtClock, fmtPrecise, MEDAL_LABEL, safeColor, SLOT_LABEL, SLOT_ORDER } from './format.ts';
import type { QuestManagerState, QuestSlot } from './manager.ts';

// ---------------------------------------------------------------- quest board
export interface RewardChip { id: string; name: string; slot: string; color: string | null; owned: boolean; hint: string }
export type CardAction =
  | 'start' | 'restart' | 'abandon' | 'open-lobby' | 'rush-on' | 'rush-off' | 'stamp-book' | 'none';
export interface QuestCard {
  id: QuestId;
  title: string;
  blurb: string;
  tag: 'Solo' | 'Multiplayer' | 'Always on';
  /** "~12 min", "No timer". */
  timeText: string;
  whereText: string;
  playersText: string;
  rewards: RewardChip[];
  /** "Best 1:23.4", "Gold medal - best 0:41.2", "Played 3 times", or '' when never finished. */
  bestText: string;
  status: 'idle' | 'active' | 'unavailable' | 'offline' | 'on' | 'in-lobby';
  /** Short line under the blurb: why it cannot start, or live info for a running one. Never set for an opted-out Class Rush. */
  note: string;
  action: CardAction;
  actionLabel: string;
  disabled: boolean;
  /** Second, quieter button (e.g. "Abandon" next to "Restart"). */
  secondary: { action: CardAction; label: string } | null;
}

function rewardChip(id: string, owned: readonly string[], hint: string): RewardChip | null {
  const r = getReward(id);
  if (!r) return null;
  return { id: r.id, name: r.name, slot: SLOT_LABEL[r.slot], color: r.color !== undefined ? safeColor(r.color) : null, owned: owned.includes(r.id), hint };
}

export interface BoardExtras {
  /** Stamp book progress for the Campus Explorer card (from the facts module / buildStampBook). */
  stamps?: { collected: number; total: number } | null;
  /** True when the integrator supplied an "open stamp book" callback. */
  canOpenStampBook?: boolean;
}

export function questCard(def: QuestDef, s: QuestManagerState, extras: BoardExtras = {}): QuestCard {
  const rec = s.records[def.id];
  const rewards: RewardChip[] = [];
  const base = rewardChip(def.rewardId, s.rewards, def.mode === 'collection' ? 'First page of the book' : 'For finishing');
  if (base) rewards.push(base);
  if (def.masteryRewardId !== undefined) {
    const m = rewardChip(def.masteryRewardId, s.rewards, def.masteryHint ?? 'For a standout run');
    if (m) rewards.push(m);
  }
  let bestText = '';
  if (rec && rec.completions > 0) {
    if (def.kind === 'solo' && rec.bestMs !== undefined) bestText = `${rec.bestMedal !== undefined ? `${MEDAL_LABEL[rec.bestMedal]} · ` : ''}Best ${fmtPrecise(rec.bestMs)}`;
    else bestText = `Played ${rec.completions} time${rec.completions === 1 ? '' : 's'}`;
  }
  const card: QuestCard = {
    id: def.id, title: def.title, blurb: def.blurb,
    tag: def.mode === 'collection' ? 'Always on' : def.kind === 'solo' ? 'Solo' : 'Multiplayer',
    timeText: def.estimatedMinutes > 0 ? `~${def.estimatedMinutes} min` : 'No timer',
    whereText: def.zones.includes('rosebowl') ? (def.zones.includes('ucla') ? 'Campus + Rose Bowl' : 'Rose Bowl') : 'Campus',
    playersText: def.kind === 'multiplayer' ? `${def.minPlayers}-${def.maxPlayers} players` : '1 player',
    rewards, bestText, status: 'idle', note: '', action: 'start', actionLabel: 'Start', disabled: false, secondary: null,
  };

  if (def.mode === 'collection') {
    card.action = extras.canOpenStampBook === true ? 'stamp-book' : 'none';
    card.actionLabel = 'Open stamp book';
    card.status = 'on';
    if (extras.stamps) card.note = `${extras.stamps.collected} of ${extras.stamps.total} stamps collected`;
    else card.note = 'Fills itself as you explore. Nothing to start.';
    return card;
  }
  if (def.id === 'class-rush') {
    if (s.rush.optedIn) {
      card.status = 'on';
      card.action = 'rush-off'; card.actionLabel = 'Opt out';
      card.note = s.rush.instance ? currentObjective(s.rush.instance)?.label ?? 'Round in progress'
        : s.rush.arrived ? 'You made it! Waiting for the next round.'
          : s.online ? 'You are in. Waiting for the next round.' : 'You are in. Rounds start when you are connected.';
      if (s.rush.players > 0) card.playersText = `${s.rush.players} playing now`;
    } else {
      card.action = 'rush-on'; card.actionLabel = 'Opt in';
      // opted out: deliberately no round info, no note, nothing live
    }
    return card;
  }
  if (def.kind === 'multiplayer') {
    card.action = 'open-lobby';
    const mine = s.lobby.lobby && s.lobby.lobby.activity === def.id ? s.lobby.lobby : null;
    if (mine) {
      card.status = 'in-lobby';
      card.actionLabel = mine.phase === 'lobby' ? 'Open lobby' : 'Open round';
      card.note = mine.phase === 'lobby' ? `In a lobby: ${mine.playerIds.length}/${mine.maxPlayers} players` : 'Round in progress';
    } else if (!s.online) {
      card.status = 'offline'; card.disabled = true; card.actionLabel = 'Find a lobby';
      card.note = 'Needs a connection to the game server.';
    } else {
      card.actionLabel = 'Find a lobby';
      const open = s.lobby.lobbies.filter((l) => l.activity === def.id && l.phase === 'lobby').length;
      if (open > 0) card.note = `${open} open lobb${open === 1 ? 'y' : 'ies'}`;
    }
    return card;
  }
  // solo quest
  if (s.solo && s.solo.questId === def.id) {
    card.status = 'active';
    card.action = 'restart'; card.actionLabel = 'Restart';
    card.secondary = { action: 'abandon', label: 'Abandon' };
    card.note = `Running: ${currentObjective(s.solo)?.label ?? ''}`;
    return card;
  }
  const why = s.unavailable[def.id];
  if (!s.ready) { card.status = 'unavailable'; card.disabled = true; card.note = 'The campus is still loading.'; }
  else if (why !== undefined) { card.status = 'unavailable'; card.disabled = true; card.note = 'Not available with the loaded world data.'; }
  else if (s.solo) { card.actionLabel = 'Start instead'; card.note = `Replaces "${s.solo.title}" (no penalty).`; }
  return card;
}

export type BoardFilter = 'all' | 'solo' | 'multiplayer';
export function buildBoard(s: QuestManagerState, extras: BoardExtras = {}, filter: BoardFilter = 'all'): QuestCard[] {
  return QUEST_DEFS
    .filter((d) => filter === 'all' || (filter === 'solo' ? d.kind === 'solo' : d.kind === 'multiplayer'))
    .map((d) => questCard(d, s, extras));
}

// ---------------------------------------------------------------- tracker chip
export type TrackerAction = 'abandon' | 'photo' | 'kick' | 'skip' | 'lobby' | 'leave-lobby' | 'rush-off';
export interface TrackerItem {
  slot: QuestSlot;
  questId: QuestId;
  title: string;
  objective: string;
  /** "2 / 4" objective counter ('' for single-objective runs). */
  stepText: string;
  /** 0..1 over the whole run. */
  progress: number;
  /** Extra progress line: "1/4 delivered", "Ring 3 of 7", "2 of 5 stamped"... */
  detail: string;
  /** Countdown ("4:59") or count-up; '' when the run has no clock at all. */
  timerText: string;
  timerLabel: string;
  timerTone: 'calm' | 'warn' | 'late';
  actions: TrackerAction[];
}
export interface TrackerModel { items: TrackerItem[]; minimized: boolean }

function describe(inst: QuestInstance, slot: QuestSlot, now: number, s: QuestManagerState, sim?: number): TrackerItem {
  const obj = currentObjective(inst);
  const total = inst.objectives.length;
  const p = inst.progress;
  let detail = '';
  let frac = 0;
  const actions: TrackerAction[] = [];
  if (obj) {
    switch (obj.kind) {
      case 'carry':
        detail = `${p.delivered}/${obj.items} delivered${p.carrying > 0 ? ` · carrying ${p.carrying}` : ''}${p.cart ? ' · cart' : obj.cartAvailable === true ? ' · a cart is around' : ''}`;
        frac = obj.items > 0 ? (p.delivered + p.carrying * 0.5) / obj.items : 0;
        break;
      case 'photo-identify':
        detail = p.hintsUnlocked === 0 ? 'No hints used yet' : `${p.hintsUnlocked} of ${obj.hints.length} hints out`;
        actions.push('photo');
        break;
      case 'kick-field-goal':
        detail = `Kick ${Math.min(p.kicksTaken + 1, obj.kicks.length)} of ${obj.kicks.length} · ${p.kicksGood} good`;
        frac = obj.kicks.length > 0 ? p.kicksTaken / obj.kicks.length : 0;
        actions.push('kick');
        break;
      case 'time-trial':
        detail = p.checkpoint === 0 ? `${obj.checkpoints.length} rings · the clock starts at the first one` : `Ring ${Math.min(p.checkpoint + 1, obj.checkpoints.length)} of ${obj.checkpoints.length}`;
        frac = obj.checkpoints.length > 0 ? p.checkpoint / obj.checkpoints.length : 0;
        break;
      case 'tunnel-stamps': {
        const need = Math.min(obj.needed, obj.stampIds.length);
        detail = `${p.collected.length} of ${need} stamped`;
        frac = need > 0 ? p.collected.length / need : 0;
        break;
      }
      case 'tag-player': detail = p.tags > 0 ? `${p.tags} tag${p.tags === 1 ? '' : 's'} made` : ''; break;
      default: break;
    }
    if (obj.optional === true && slot === 'solo') actions.push('skip');
  }
  // timer: whole-run / objective countdown, else the time-trial stopwatch
  let timerText = '', timerLabel = '', timerTone: TrackerItem['timerTone'] = 'calm';
  const left = questTimeLeft(inst, now);
  if (left !== null) {
    timerText = fmtClock(left);
    timerLabel = inst.deadline !== undefined ? 'left' : 'to the bell';
    if (left <= 0) { timerTone = 'late'; timerText = inst.deadline !== undefined ? '0:00' : 'late'; timerLabel = ''; }
    else if (left < 30_000) timerTone = 'warn';
  } else if (obj?.kind === 'time-trial' && p.trialStartedAt > 0) {
    // the stopwatch runs on the clock the result is measured on (shared/quests/reducer.ts): simulation time when the
    // run started on it and the caller has it, so the live time and the finishing time agree; wall clock otherwise
    const onSim = sim !== undefined && Number.isFinite(sim) && p.trialSimStart !== undefined && sim >= p.trialSimStart;
    timerText = fmtPrecise(onSim ? sim - p.trialSimStart! : now - p.trialStartedAt); timerLabel = 'run';
  }
  if (slot === 'solo') actions.push('abandon');
  else if (slot === 'activity') actions.push('lobby', 'leave-lobby');
  else actions.push('rush-off');
  const title = slot === 'rush' ? 'Class Rush' : inst.title;
  return {
    slot, questId: inst.questId, title, objective: obj?.label ?? '',
    stepText: total > 1 ? `${Math.min(inst.index + 1, total)} / ${total}` : '',
    progress: Math.max(0, Math.min(1, total > 0 ? (inst.index + Math.min(1, frac)) / total : 0)),
    detail: slot === 'rush' && s.rush.players > 1 ? `${s.rush.players} racing` : detail,
    timerText, timerLabel, timerTone, actions,
  };
}

/** null = the tracker is not on screen at all (free roam). */
export function trackerModel(s: QuestManagerState, now: number, /** simulation clock, ms (QuestManager.simNow()): what a time trial's stopwatch shows */ sim?: number): TrackerModel | null {
  const items: TrackerItem[] = [];
  if (s.solo) items.push(describe(s.solo, 'solo', now, s, sim));
  if (s.activity) items.push(describe(s.activity, 'activity', now, s, sim));
  if (s.rush.optedIn && s.rush.instance) items.push(describe(s.rush.instance, 'rush', now, s, sim));
  return items.length > 0 ? { items, minimized: s.trackerMinimized } : null;
}

/** Everything the quest UI has on screen when no panel is open. */
export interface HudModel {
  /** The small "Quests" button: always there, never animated, the only always-on element. */
  button: { label: string; badge: number };
  tracker: TrackerModel | null;
  /** True when anything about Class Rush is visible outside the board. */
  rushVisible: boolean;
  /** A results card wants to be shown. */
  result: boolean;
}
export function hudModel(s: QuestManagerState, now: number, sim?: number): HudModel {
  const tracker = trackerModel(s, now, sim);
  return {
    button: { label: 'Quests', badge: tracker ? tracker.items.length : 0 },
    tracker,
    rushVisible: tracker !== null && tracker.items.some((i) => i.slot === 'rush'),
    result: s.lastResult !== null,
  };
}

// ---------------------------------------------------------------- wardrobe
export interface WardrobeItem {
  id: string; name: string; description: string; color: string | null;
  owned: boolean; equipped: boolean;
}
export interface WardrobeSection { slot: CosmeticSlot; label: string; equippedName: string; ownedCount: number; items: WardrobeItem[] }
export interface WardrobeModel { sections: WardrobeSection[]; owned: number; total: number }

/** Owned items first (catalogue order within each group). Locked items show how they are earned, never a price. */
export function wardrobeModel(s: Pick<QuestManagerState, 'rewards' | 'equipped'>, catalogue: readonly CosmeticReward[] = COSMETIC_REWARDS): WardrobeModel {
  const sections: WardrobeSection[] = SLOT_ORDER.map((slot) => {
    const all = catalogue.filter((r) => r.slot === slot).map((r): WardrobeItem => ({
      id: r.id, name: r.name, description: r.description, color: r.color !== undefined ? safeColor(r.color) : null,
      owned: s.rewards.includes(r.id), equipped: s.equipped[slot] === r.id,
    }));
    const items = [...all.filter((i) => i.owned), ...all.filter((i) => !i.owned)];
    const eq = items.find((i) => i.equipped);
    return { slot, label: SLOT_LABEL[slot], equippedName: eq ? eq.name : 'None', ownedCount: items.filter((i) => i.owned).length, items };
  });
  return { sections, owned: sections.reduce((n, x) => n + x.ownedCount, 0), total: catalogue.length };
}

// ---------------------------------------------------------------- timed runs: no shortcuts (pure)
/**
 * Why a map teleport / bus ride is refused right now, or null when it is fine: a Class Rush round the player is
 * racing (joined, round active, room not reached yet) or a Hoop Dash whose clock has started. Everything else —
 * free roam, untimed quests, quests that include a bus leg — travels as usual.
 */
export function timedTravelRefusal(how: 'teleport' | 'bus', rush: { joined: boolean; phase: string; claimed: boolean }, solo: QuestInstance | null): string | null {
  const what = how === 'bus' ? 'Bus rides' : 'Map teleports';
  if (rush.joined && rush.phase === 'active' && !rush.claimed) return `${what} are off during a Class Rush round — get there on foot or by swinging (press R to leave Class Rush).`;
  const obj = solo && solo.status === 'active' ? solo.objectives[solo.index] : undefined;
  if (solo && obj?.kind === 'time-trial' && solo.progress.trialStartedAt > 0) return `${what} are off while the Hoop Dash clock is running — finish the hoops or drop the run first.`;
  return null;
}
