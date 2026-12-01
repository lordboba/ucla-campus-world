// Mount state machine and the auto-dismount rules — pure, unit tested.
//
//   off ──summon──▶ mounting (0.45 s hop-up) ──▶ riding ──dismiss──▶ dismounting (0.35 s hop-off) ──▶ off
//    │  ▲                                          │
//    │  └──────── auto-dismount (instant) ◀────────┘  indoors / tunnels / bus / swing line / incompatible minigame /
//    │                                                emote or seat (forced animation) / zone change
//    └─summon while airborne or swinging──▶ queued ──landed outdoors──▶ mounting   (summon again: cancel)
//
// The player is never trapped: every state other than riding hands movement back to the walker / traversal, a
// dismount is one key, and any blocking situation dismounts on its own.
import { DISMOUNT_TIME, MOUNT_TIME } from './tuning.ts';

export type MountPhase = 'off' | 'queued' | 'mounting' | 'riding' | 'dismounting';

/** What the world looks like this frame (filled in by the feature). */
export interface MountEnv {
  /** In an exterior scene, not in a building / tunnel / bus. */
  outdoors: boolean;
  /** The player stands on the ground (not falling, not on a swing line). */
  grounded: boolean;
  /** Riding the bus or a cut-scene owns the avatar (PlayerController.forcedAnim / anim 'bus'). */
  bus: boolean;
  /** An emote or a seat poses the avatar. */
  posed: boolean;
  /** An activity that needs the player on foot is running (e.g. the Swing Time Trial). */
  minigame: boolean;
  /** The swing button is held (throwing a line dismounts: the traversal takes over). */
  grapple: boolean;
}

export type BlockReason = 'indoors' | 'bus' | 'posed' | 'minigame' | 'grapple';

/** Why the bear cannot be (or stay) ridden right now, or null. Airborne is not a block: the summon queues. */
export function blockReason(env: MountEnv): BlockReason | null {
  if (!env.outdoors) return 'indoors';
  if (env.bus) return 'bus';
  if (env.minigame) return 'minigame';
  if (env.posed) return 'posed';
  if (env.grapple) return 'grapple';
  return null;
}

export const BLOCK_TEXT: Record<BlockReason, string> = {
  indoors: 'The bear waits outside — ride it outdoors',
  bus: 'No bears on the bus',
  minigame: 'This activity is on foot — the bear waits',
  posed: 'Stand up first',
  grapple: 'Let go of the line first',
};

export type MachineEvent =
  | { type: 'mount-start' }
  | { type: 'mounted' }
  | { type: 'dismount-start'; reason: string }
  | { type: 'dismounted'; reason: string; instant: boolean }
  | { type: 'queued' }
  | { type: 'unqueued' }
  | { type: 'refused'; reason: BlockReason };

export class MountMachine {
  phase: MountPhase = 'off';
  /** Seconds into the current phase. */
  t = 0;
  /** Seconds queued (a queued summon expires after QUEUE_MAX). */
  static readonly QUEUE_MAX = 6;
  private lastReason = '';

  /** 0..1 progress of mounting (1 while riding, falling to 0 while dismounting): the blend of rider + bear. */
  get blend(): number {
    switch (this.phase) {
      case 'mounting': return Math.min(1, this.t / MOUNT_TIME);
      case 'riding': return 1;
      case 'dismounting': return Math.max(0, 1 - this.t / DISMOUNT_TIME);
      default: return 0;
    }
  }
  /** The bear moves the player (mounting, riding, dismounting). */
  get active(): boolean { return this.phase === 'mounting' || this.phase === 'riding' || this.phase === 'dismounting'; }
  get riding(): boolean { return this.phase === 'riding' || this.phase === 'mounting'; }

  /** The one key: summon when off, cancel a queued summon, dismount when riding. */
  toggle(env: MountEnv, out: MachineEvent[] = []): MachineEvent[] {
    if (this.phase === 'off') return this.summon(env, out);
    if (this.phase === 'queued') { this.set('off'); out.push({ type: 'unqueued' }); return out; }
    if (this.phase === 'riding' || this.phase === 'mounting') return this.dismiss('key', out);
    return out; // dismounting: let it finish
  }

  summon(env: MountEnv, out: MachineEvent[] = []): MachineEvent[] {
    if (this.phase !== 'off' && this.phase !== 'queued') return out;
    const r = blockReason(env);
    // a held swing line is not a refusal for a summon: queue it, the bear meets you where you land
    if (r && r !== 'grapple') { if (this.phase === 'queued') this.set('off'); out.push({ type: 'refused', reason: r }); return out; }
    if (!env.grounded || r === 'grapple') {
      if (this.phase !== 'queued') { this.set('queued'); out.push({ type: 'queued' }); }
      return out;
    }
    this.set('mounting'); out.push({ type: 'mount-start' });
    return out;
  }

  /** Animated dismount (key, bear stop). */
  dismiss(reason: string, out: MachineEvent[] = []): MachineEvent[] {
    if (this.phase === 'queued') { this.set('off'); out.push({ type: 'unqueued' }); return out; }
    if (this.phase !== 'riding' && this.phase !== 'mounting') return out;
    this.lastReason = reason;
    this.set('dismounting'); out.push({ type: 'dismount-start', reason });
    return out;
  }

  /** Instant dismount (the world took the player away: door, bus, line, activity). */
  drop(reason: string, out: MachineEvent[] = []): MachineEvent[] {
    if (this.phase === 'off') return out;
    if (this.phase === 'queued') { this.set('off'); out.push({ type: 'unqueued' }); return out; }
    this.set('off'); out.push({ type: 'dismounted', reason, instant: true });
    return out;
  }

  /** Per frame: timers, queued summons, auto-dismount. */
  update(dt: number, env: MountEnv, out: MachineEvent[] = []): MachineEvent[] {
    this.t += dt;
    const r = blockReason(env);
    switch (this.phase) {
      case 'queued':
        if (r && r !== 'grapple') { this.set('off'); out.push({ type: 'unqueued' }); }
        else if (this.t > MountMachine.QUEUE_MAX) { this.set('off'); out.push({ type: 'unqueued' }); }
        else if (!r && env.grounded) { this.set('mounting'); out.push({ type: 'mount-start' }); }
        break;
      case 'mounting':
        if (r) return this.drop(r, out);
        if (this.t >= MOUNT_TIME) { this.set('riding'); out.push({ type: 'mounted' }); }
        break;
      case 'riding':
        if (r) return this.drop(r, out);
        break;
      case 'dismounting':
        if (r) return this.drop(r, out);
        if (this.t >= DISMOUNT_TIME) { this.set('off'); out.push({ type: 'dismounted', reason: this.lastReason, instant: false }); }
        break;
    }
    return out;
  }

  private set(p: MountPhase): void { this.phase = p; this.t = 0; }
}
