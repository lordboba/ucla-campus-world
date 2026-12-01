// Test helpers for the quests client: a recording QuestHost, a controllable clock and an honest "player".
import { solveKick } from '../../../shared/quests.ts';
import type { C2SQuest, CarryItem, CosmeticReward, QuestData, QuestPlace } from '../../../shared/quests.ts';
import { QuestManager } from '../../src/quests/manager.ts';
import type { QuestHost, QuestManagerOptions, QuestResult, QuestWaypoint, ToastOptions } from '../../src/quests/manager.ts';
import type { PhotoLadder } from '../../src/quests/photoModel.ts';
import { memoryStore } from '../../src/quests/storage.ts';
import type { EquippedCosmetics } from '../../src/quests/storage.ts';
import { nextEvent } from '../quests-core/helpers.ts';

export class FakeHost implements QuestHost {
  toasts: { text: string; opts?: ToastOptions }[] = [];
  waypoints: { wp: QuestWaypoint | null; place: QuestPlace | null }[] = [];
  rewards: { reward: CosmeticReward; fresh: boolean }[] = [];
  photos: (PhotoLadder | null)[] = [];
  carried: ({ item: CarryItem; count: number } | null)[] = [];
  cosmetics: EquippedCosmetics[] = [];
  sent: C2SQuest[] = [];
  claims: string[] = [];
  results: QuestResult[] = [];
  toast(text: string, opts?: ToastOptions): void { this.toasts.push(opts ? { text, opts } : { text }); }
  setWaypoint(wp: QuestWaypoint | null, place: QuestPlace | null): void { this.waypoints.push({ wp, place }); }
  giveReward(reward: CosmeticReward, fresh: boolean): void { this.rewards.push({ reward, fresh }); }
  showPhoto(photo: PhotoLadder | null): void { this.photos.push(photo); }
  carry = {
    attach: (item: CarryItem, count: number): void => { this.carried.push({ item, count }); },
    detach: (): void => { this.carried.push(null); },
  };
  applyCosmetics(equipped: EquippedCosmetics): void { this.cosmetics.push(equipped); }
  send(msg: C2SQuest): void { this.sent.push(msg); }
  claimRush(classroomId: string): void { this.claims.push(classroomId); }
  onResult(r: QuestResult): void { this.results.push(r); }
  get lastWaypoint(): QuestWaypoint | null | undefined { return this.waypoints[this.waypoints.length - 1]?.wp; }
  /** Every host call that would put something on screen or on the wire. */
  get calls(): number {
    return this.toasts.length + this.waypoints.length + this.rewards.length + this.photos.length + this.carried.length + this.sent.length + this.claims.length + this.results.length;
  }
}

export interface Rig { host: FakeHost; manager: QuestManager; store: ReturnType<typeof memoryStore>; clock: { now: number }; advance(ms: number): void }

export function makeRig(data: QuestData | undefined, extra: Partial<QuestManagerOptions> = {}, store = memoryStore()): Rig {
  const host = new FakeHost();
  const clock = { now: 1_700_000_000_000 };
  const opts: QuestManagerOptions = { host, store, now: () => clock.now, playerId: 'me', ...extra };
  if (data) opts.data = data;
  const manager = new QuestManager(opts);
  return { host, manager, store, clock, advance: (ms) => { clock.now += ms; } };
}

/** Plays the running solo quest honestly through the manager's public API until it is no longer running. */
export function playSolo(rig: Rig, stepMs = 1000, maxSteps = 400): number {
  let steps = 0;
  while (rig.manager.getState().solo && steps < maxSteps) {
    rig.advance(stepMs);
    const inst = rig.manager.getState().solo!;
    const ev = nextEvent(inst);
    if (ev.t === 'kicked') {
      const k = rig.manager.kickSetup()!;
      const sol = solveKick(k.setup)!;
      rig.manager.kick(sol.power, sol.angle, sol.aimX);
    } else {
      rig.manager.feed(ev);
    }
    steps++;
  }
  return steps;
}
