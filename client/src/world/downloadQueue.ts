// The download queue's rules, shared by the download worker (world/downloadWorker.ts) and the page's own fallback
// queue (world/downloads.ts): a download that belongs to a place waits for a slot, and whenever a slot frees up the
// waiting download closest to the player goes next. No DOM, no fetch: the owner supplies how a job starts.

import type { ZoneId } from '../../../shared/types.ts';

/** Where a download is used: a circle in a zone's frame (metres); `r` 0 for a point. */
export interface DownloadSpot { zone: ZoneId; x: number; z: number; r: number }
/**
 * A spot, several (a paving material laid in many places, a tree species in many groves: the nearest one counts),
 * or 'here': used wherever the player is (ground cover drawn only round the camera), as urgent as the nearest ground.
 */
export type DownloadWhere = DownloadSpot | readonly DownloadSpot[] | 'here';
export interface DownloadFocus { zone: ZoneId; x: number; z: number }

/** Downloads running at once. Enough to fill a long, fast connection; few enough that the nearest finish first. */
export const MAX_DOWNLOADS = 6;
/** Added to the distance of a download for another zone than the player's (it runs after the player's zone). */
export const OTHER_ZONE = 1e7;

/**
 * Pure: how far the player is from where a download is used (0 inside its circle; the nearest of several). Lower
 * goes first; an empty list of spots (used nowhere) goes last.
 */
export function downloadPriority(where: DownloadWhere, focus: DownloadFocus | null): number {
  if (!focus || where === 'here') return 0;
  const one = (spot: DownloadSpot): number => {
    const d = Math.max(0, Math.hypot(spot.x - focus.x, spot.z - focus.z) - spot.r);
    return spot.zone === focus.zone ? d : OTHER_ZONE + d;
  };
  if (!Array.isArray(where)) return one(where as DownloadSpot);
  let best = Infinity;
  for (const s of where as readonly DownloadSpot[]) best = Math.min(best, one(s));
  return best;
}

/**
 * Pure: index of the waiting download that goes next (lowest priority plus its `bias`, metres; first queued on a
 * tie); -1 when none.
 */
export function pickNext(waiting: ReadonlyArray<{ where: DownloadWhere; bias?: number }>, focus: DownloadFocus | null): number {
  let best = -1, bestP = Infinity;
  for (let i = 0; i < waiting.length; i++) {
    const p = downloadPriority(waiting[i].where, focus) + (waiting[i].bias ?? 0);
    if (p < bestP || best < 0) { bestP = p; best = i; }
  }
  return best;
}

/**
 * At most `max` jobs running; the rest wait and start nearest first. Jobs added in one task are compared with each
 * other before any starts (the first `max` of a batch are not simply the first added).
 */
export class DownloadQueue<J extends { where: DownloadWhere; bias?: number }> {
  focus: DownloadFocus | null = null;
  private readonly waiting: J[] = [];
  private active = 0;
  private pumpQueued = false;

  constructor(private readonly start: (job: J) => Promise<void>, private readonly max = MAX_DOWNLOADS) {}

  get waitingCount(): number { return this.waiting.length; }
  get running(): number { return this.active; }

  add(job: J): void {
    this.waiting.push(job);
    if (this.pumpQueued) return;
    this.pumpQueued = true;
    queueMicrotask(() => { this.pumpQueued = false; this.pump(); });
  }

  /** Forget the jobs still waiting (tests). */
  clear(): void { this.waiting.length = 0; }

  private pump(): void {
    while (this.active < this.max && this.waiting.length) {
      const job = this.waiting.splice(pickNext(this.waiting, this.focus), 1)[0]!;
      this.active++;
      void this.start(job).catch(() => { /* the owner reports */ }).finally(() => { this.active--; this.pump(); });
    }
  }
}
