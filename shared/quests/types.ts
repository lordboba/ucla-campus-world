// Quest core types: definitions, objectives, instance state, client events and reducer effects.
// Pure data only (JSON-serialisable) so instances can be persisted or sent over the wire.
import type { XZ, ZoneId } from '../types.ts';

export type QuestId =
  | 'first-day'        // First Day Schedule
  | 'photo-hunt'       // Photo Hunt
  | 'bear-tag'         // Bruin Bear Tag (multiplayer)
  | 'finals-delivery'  // Finals Week Delivery
  | 'game-day'         // Game Day at the Rose Bowl
  | 'explorer-stamps'  // Campus Explorer Stamps (passive collection, never "started")
  | 'hide-seek'        // Hide and Seek in Classrooms (multiplayer)
  | 'dorm-move-in'     // Dorm Move-In
  | 'swing-trials'     // Swing Time Trials
  | 'landmark-tour'    // Landmark Tour
  | 'tunnel-survey'    // Steam Tunnel Survey
  | 'class-rush';      // the server's Class Rush as an opt-in multiplayer activity

export type QuestKind = 'solo' | 'multiplayer';

/** Rewards are cosmetic by construction: there is no slot for an ability, key or access right. */
export type CosmeticSlot = 'title' | 'trail' | 'accessory' | 'stamp-page' | 'line-color';
export interface CosmeticReward {
  id: string;
  slot: CosmeticSlot;
  name: string;
  description: string;
  /** Hex colour for trails / grapple line colours / stamp-page ink. */
  color?: string;
  cosmetic: true;
}

export interface QuestDef {
  id: QuestId;
  title: string;
  blurb: string;
  kind: QuestKind;
  /** 'collection' = always-on passive stamp book; 'activity' = server-run multiplayer; 'quest' = opt-in solo run. */
  mode: 'quest' | 'activity' | 'collection';
  estimatedMinutes: number;
  /** Zones the quest takes place in (the player travels there by bus as part of the quest; nothing is locked). */
  zones: ZoneId[];
  minPlayers: number;
  maxPlayers: number;
  /** Cosmetic granted on completion. */
  rewardId: string;
  /** Optional second cosmetic for a standout run (all on time, gold medal, no hints...). */
  masteryRewardId?: string;
  masteryHint?: string;
  /** Always true: every quest can be dropped at any time with no penalty. */
  abandonable: true;
  /** Always false: no quest gates any place, ability or other quest. */
  gatesContent: false;
}

/** Where a waypoint goes. `y` is metres ABOVE LOCAL GROUND (the integrator adds terrain height). */
export interface QuestPlace {
  zone: ZoneId;
  pos: XZ;
  y?: number;
  radius: number;
  label: string;
  buildingId?: string;
  floor?: number;
}

/** A thing the player has to get to. Shared by the simple objectives and by carry pickups/drop-offs. */
export type QuestTarget =
  | { kind: 'point'; id: string; place: QuestPlace }
  | { kind: 'building'; buildingId: string; place: QuestPlace }
  | { kind: 'classroom'; classroomId: string; buildingId: string; place: QuestPlace }
  | { kind: 'dorm-room'; dormId: string; buildingIds: string[]; room: string; floor: number; place: QuestPlace }
  | { kind: 'poi'; poiId: string; buildingId?: string; place: QuestPlace };

interface ObjectiveBase {
  id: string;
  label: string;
  /** Optional objectives can be skipped with a `skip` event (bus legs of the tour). */
  optional?: boolean;
  /** Soft deadline measured from the moment the objective becomes current. */
  timeLimitMs?: number;
  /** 'late' (default): keep going, the stop is just scored as late. 'fail': the run ends as failed-timeout. */
  onTimeout?: 'late' | 'fail';
  points?: number;
}

export interface PhotoHint { afterMs: number; level: 'area' | 'building' | 'floor'; text: string }
export interface TrialCheckpoint { pos: XZ; y: number; radius: number; label?: string }
export interface MedalTimes { goldMs: number; silverMs: number; bronzeMs: number }
export type Medal = 'gold' | 'silver' | 'bronze' | 'finisher';
export interface CarryItem { id: string; label: string; plural: string }
export interface Wind { x: number; z: number }
/** Goal posts as seen from the kicker: `distance` straight ahead, `centerX` lateral offset of the goal centre. */
export interface GoalGeometry { distance: number; centerX: number; width: number; crossbarHeight: number; uprightHeight?: number }
export interface KickSetup { goal: GoalGeometry; wind: Wind; label: string }

export type QuestObjective =
  | (ObjectiveBase & { kind: 'go-to'; pointId: string; place: QuestPlace })
  | (ObjectiveBase & { kind: 'enter-zone'; zone: ZoneId; place?: QuestPlace })
  | (ObjectiveBase & { kind: 'enter-building'; buildingId: string; place: QuestPlace })
  | (ObjectiveBase & { kind: 'enter-classroom'; classroomId: string; buildingId: string; place: QuestPlace })
  | (ObjectiveBase & { kind: 'enter-dorm-room'; dormId: string; buildingIds: string[]; room: string; floor: number; place: QuestPlace })
  | (ObjectiveBase & { kind: 'reach-poi'; poiId: string; buildingId?: string; place: QuestPlace })
  | (ObjectiveBase & { kind: 'collect-stamp'; stampKey: string; place?: QuestPlace })
  | (ObjectiveBase & {
      kind: 'carry'; item: CarryItem; pickup: QuestTarget; dropoff: QuestTarget;
      /** Total items to deliver; one per trip, or `cartCapacity` per trip once the cart is taken. */
      items: number; cartAvailable?: boolean; cartCapacity?: number;
    })
  | (ObjectiveBase & {
      kind: 'photo-identify'; photo: string; classroomId: string; buildingId: string;
      /** Revealed only once the 'building' hint has unlocked. */
      place: QuestPlace; hints: PhotoHint[];
    })
  | (ObjectiveBase & { kind: 'read-plaque'; landmarkId: string; place: QuestPlace; plaqueTitle: string; plaqueText?: string; factId?: string })
  | (ObjectiveBase & { kind: 'tag-player'; activity: 'bear-tag' })
  | (ObjectiveBase & { kind: 'hide-seek-role'; activity: 'hide-seek'; buildingId: string; /** the round's building: the guide keeps pointing at it for every participant during the round */ place?: QuestPlace })
  | (ObjectiveBase & { kind: 'reach-seat-section'; sectionId: string; place: QuestPlace })
  | (ObjectiveBase & { kind: 'kick-field-goal'; kicks: KickSetup[]; needed: number; place?: QuestPlace })
  | (ObjectiveBase & { kind: 'time-trial'; checkpoints: TrialCheckpoint[]; zone: ZoneId; medals: MedalTimes; distance: number })
  | (ObjectiveBase & {
      kind: 'tunnel-stamps'; stampIds: string[]; needed: number; places: Record<string, QuestPlace>;
      /** Collecting this one among the `needed` earns the mastery cosmetic. */
      starredStampId?: string;
    });

export type ObjectiveKind = QuestObjective['kind'];

/** Output of a generator; `startQuest` turns it into a running instance. */
export interface QuestPlan {
  questId: QuestId;
  seed: number;
  title: string;
  summary: string;
  objectives: QuestObjective[];
  /** Whole-run limit; running out ends the run as 'failed-timeout' (no penalty, it can simply be started again). */
  timeLimitMs?: number;
}
export type GenResult<P = QuestPlan> = { quest: P; reason?: undefined } | { quest: null; reason: string };

export type QuestStatus = 'active' | 'completed' | 'abandoned' | 'failed-timeout';

/** Progress inside the CURRENT objective; reset whenever the index moves. */
export interface ObjectiveProgress {
  carrying: number;          // carry: items in hand
  delivered: number;         // carry: items delivered so far
  cart: boolean;             // carry: cart taken
  hintsUnlocked: number;     // photo-identify
  checkpoint: number;        // time-trial: next checkpoint index
  trialStartedAt: number;    // time-trial: epoch ms when checkpoint 0 was crossed (0 = not yet)
  /** time-trial: simulation clock (ms) at checkpoint 0, when the position events carry one. The result is measured on it, so a 2 fps and a 60 fps player get the same time for the same run (as in the Swing Time Trial activity). */
  trialSimStart?: number;
  kicksTaken: number;        // kick-field-goal
  kicksGood: number;
  collected: string[];       // tunnel-stamps: stamp ids collected in this run
  tags: number;              // tag-player
  lateNotified: boolean;     // soft deadline toast already emitted
}

export interface QuestInstance {
  questId: QuestId;
  seed: number;
  title: string;
  status: QuestStatus;
  objectives: QuestObjective[];
  /** Index of the current objective (== objectives.length once completed). */
  index: number;
  progress: ObjectiveProgress;
  startedAt: number;
  objectiveStartedAt: number;
  /** Epoch ms of the whole-run deadline, when the plan has one. */
  deadline?: number;
  finishedAt?: number;
  score: number;
  /** Objectives finished after their soft deadline. */
  lateCount: number;
  skippedCount: number;
  hintsUsed: number;
  medal?: Medal;
  /** Time-trial: gate-to-gate time. Reported as `ms` by the complete effect instead of the wall time. */
  resultMs?: number;
  /** True when the run met the quest's mastery condition. */
  mastery: boolean;
}

/**
 * What the client reports to the reducer. Position-like events are cheap to send often: the reducer
 * checks them against the current objective itself, so the client does not need to know what counts.
 */
export type QuestEvent =
  | { t: 'tick' }                                                       // send ~1 Hz; drives timers and hints
  | { t: 'entered-zone'; zone: ZoneId }
  | { t: 'entered-building'; buildingId: string }
  | { t: 'entered-room'; classroomId: string }
  | { t: 'entered-dorm-room'; dormId: string; room: string }
  | { t: 'reached-point'; zone: ZoneId; pos: XZ; agl?: number; sim?: number } // player position (agl = metres above ground; sim = simulation clock, ms: sum of the frame steps the player was moved by)
  | { t: 'reached-poi'; poiId: string }
  | { t: 'reached-section'; sectionId: string }
  | { t: 'checkpoint'; index: number }                                  // time-trial ring crossed
  | { t: 'collected'; stampKey: string }
  | { t: 'interacted'; targetId: string }                               // plaque read / item counter / 'cart'
  | { t: 'kicked'; power: number; angle: number; aimX: number }
  | { t: 'tagged'; targetId: string }                                   // relayed from the server (you tagged someone)
  | { t: 'match-ended'; outcome: 'win' | 'loss' | 'draw' | 'cancelled'; points?: number } // relayed multiplayer result
  | { t: 'skip' }                                                       // skip the current OPTIONAL objective
  | { t: 'abandon' };

/**
 * Everything the reducer can ask the client to do. Deliberately presentation-only: there is no
 * lock / unlock / grant-ability / teleport effect, so a quest cannot gate anything.
 */
export type QuestEffect =
  | { t: 'toast'; text: string; tone?: 'info' | 'good' | 'warn' }
  | { t: 'waypoint'; place: QuestPlace | null }
  | { t: 'objective'; index: number; label: string }
  | { t: 'hint'; level: PhotoHint['level']; text: string }
  | { t: 'carry'; item: CarryItem | null; count: number }               // show / hide the carried prop
  | { t: 'reward'; rewardId: string }
  | { t: 'complete'; questId: QuestId; ms: number; score: number; medal?: Medal; mastery: boolean }
  | { t: 'ended'; questId: QuestId; status: 'abandoned' | 'failed-timeout' };

export const QUEST_EFFECT_KINDS = ['toast', 'waypoint', 'objective', 'hint', 'carry', 'reward', 'complete', 'ended'] as const satisfies readonly QuestEffect['t'][];

export interface QuestStep { instance: QuestInstance; effects: QuestEffect[] }
