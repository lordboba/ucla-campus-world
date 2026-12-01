// The small interface between a minigame and whatever runs it (the real Game later, the harness now).
import type * as THREE from 'three';
import type { ActivityId, MiniBoardEntry, MiniResult } from '../../../shared/minigames.ts';
import type { KeyValueStore } from '../../../shared/replay.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';

/** Audio cue names the minigames emit through host.sfx (the audio module maps them to sounds; unknown names are ignored). */
export const SFX_NAMES = [
  'ui-tap', 'ui-open', 'ui-close', 'countdown', 'go', 'buzzer', 'score-pop', 'streak-up', 'streak-lost',
  'medal-gold', 'medal-silver', 'medal-bronze', 'personal-best', 'crowd-cheer', 'crowd-groan', 'crowd-murmur',
  'ball-release', 'swish', 'rim', 'backboard', 'ball-bounce',
  'pitch-release', 'bat-swing', 'bat-crack', 'bat-tick', 'ball-land', 'wall-thud',
  'meter-tick', 'kick-thump', 'doink', 'whistle',
  'checkpoint', 'split-ahead', 'split-behind', 'ghost-pass',
  'clue-open', 'hint', 'warmer', 'colder', 'plaque-read',
  'glow-stick', 'stamp', 'tunnel-reveal',
] as const;
export type SfxName = (typeof SFX_NAMES)[number];
export interface SfxOpts { volume?: number; pitch?: number; /** -1 (left) .. 1 (right) */ pan?: number }

export interface LeaderboardReply { accepted: boolean; rank?: number; reason?: string }
export interface MinigameHost {
  /** The camera the minigame drives while it runs (between acquireCamera and releaseCamera). */
  camera: THREE.PerspectiveCamera;
  /** Called once when the minigame takes the camera / gives it back (the game pauses its own camera rig). */
  acquireCamera?(): void;
  releaseCamera?(): void;
  /** Element the HUD overlay is appended to (it covers the canvas; the HUD positions itself absolutely inside). */
  hudRoot: HTMLElement;
  quality: QualityPreset;
  sfx(name: SfxName, opts?: SfxOpts): void;
  /** Cosmetic reward earned (id from ACTIVITIES[].rewards). Called at most once per id per browser profile. */
  reward(id: string): void;
  /**
   * The player left. result = the finished round (left from the results card), the round so far with
   * completed = false (left mid-play), or null (left from the rules card / countdown). Everything is already disposed.
   */
  onExit(result: MiniResult | null): void;
  /** Optional online board. Without it everything works locally. */
  leaderboard?: {
    submit(result: MiniResult): Promise<LeaderboardReply> | void;
    top(boardId: string, n: number): Promise<MiniBoardEntry[]>;
    /** Encoded ghost of a board entry (time games), or null. */
    ghost?(boardId: string, name: string): Promise<string | null>;
  };
  playerName?: string;
  /** localStorage-like store for personal bests (null / omitted = memory only). */
  storage?: KeyValueStore | null;
}

/**
 * Device-independent input. Pointer coordinates are fractions of the canvas (x right, y down, 0..1).
 * 'action' is the semantic layer used by HUD buttons, bots and scripts (each minigame documents its actions).
 */
export type MiniInput =
  | { type: 'pointer'; phase: 'down' | 'move' | 'up' | 'cancel'; x: number; y: number; id: number; touch: boolean }
  | { type: 'key'; phase: 'down' | 'up'; code: string; repeat?: boolean }
  | { type: 'action'; name: string; x?: number; y?: number };

export interface Minigame {
  readonly id: ActivityId;
  /** Everything the minigame renders; the runner adds it to the scene. */
  readonly group: THREE.Group;
  /** Its HUD overlay (already attached to host.hudRoot). */
  readonly hud: HTMLElement;
  /** Optional: take the camera and frame the scene before the countdown (the clock does not start). */
  prepare?(): void;
  start(): void;
  update(dt: number): void;
  handleInput(input: MiniInput): void;
  /** null until the round is over. */
  readonly result: MiniResult | null;
  /** Result so far, for "leave early" (completed = false). */
  abandon(): MiniResult;
  /** Lets the built-in bot play (skill 0..1), or hands control back with null. */
  autoplay(skill: number | null): void;
  /** Plain-data snapshot for tests / window.__mini. */
  debug(): Record<string, unknown>;
  dispose(): void;
}

/** Placement shared by all presenters: where the minigame's local origin sits in the scene. */
export interface Placement { position?: [number, number, number]; yaw?: number }
