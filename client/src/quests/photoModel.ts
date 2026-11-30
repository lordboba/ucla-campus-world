// Photo Hunt hint ladder (pure). The shared reducer unlocks hints by elapsed time only; the "Hint" button is
// implemented by moving the objective's start time back so the next hint is due, then ticking the reducer.
// That costs exactly what a timed unlock costs (points, and the no-hint mastery cosmetic) and nothing else:
// photo-identify objectives have no deadline, and the run time is measured from QuestInstance.startedAt.
import { currentObjective } from '../../../shared/quests.ts';
import type { PhotoHint, QuestInstance } from '../../../shared/quests.ts';

export interface HintRung {
  level: PhotoHint['level'];
  title: string;
  unlocked: boolean;
  /** The hint text once unlocked, else null (never leaked early). */
  text: string | null;
  /** ms until it unlocks by itself (0 when unlocked). */
  unlocksInMs: number;
}
export interface PhotoLadder {
  /** Photo URL relative to the client root, e.g. "photos/BOELTER-3400-1.webp". */
  photo: string;
  rungs: HintRung[];
  unlocked: number;
  /** Next locked rung, or null when every hint is out. */
  next: HintRung | null;
  /** Points the room is worth right now. */
  worth: number;
  masteryStillPossible: boolean;
}

const RUNG_TITLE: Record<PhotoHint['level'], string> = { area: 'Part of campus', building: 'Building', floor: 'Floor' };
const PHOTO_BASE = 300, HINT_COST = 75; // mirrors SCORE.photoBase / photoHintCost in the shared reducer

/** The ladder for the instance's CURRENT objective, or null when that is not a photo hunt. */
export function photoLadder(instance: QuestInstance | null, now: number): PhotoLadder | null {
  if (!instance) return null;
  const obj = currentObjective(instance);
  if (!obj || obj.kind !== 'photo-identify') return null;
  const elapsed = now - instance.objectiveStartedAt;
  const n = Math.min(instance.progress.hintsUnlocked, obj.hints.length);
  const rungs: HintRung[] = obj.hints.map((h, i) => ({
    level: h.level, title: RUNG_TITLE[h.level] ?? 'Hint', unlocked: i < n, text: i < n ? h.text : null,
    unlocksInMs: i < n ? 0 : Math.max(0, h.afterMs - elapsed),
  }));
  return {
    photo: obj.photo, rungs, unlocked: n, next: rungs[n] ?? null,
    worth: Math.max(HINT_COST, PHOTO_BASE - HINT_COST * n), masteryStillPossible: instance.hintsUsed === 0,
  };
}

/**
 * Returns a copy of the instance whose next hint is due at `now` (feed it one `tick` to unlock it), or null
 * when there is nothing to unlock. Never touches a non-photo objective.
 */
export function requestNextHint(instance: QuestInstance, now: number): QuestInstance | null {
  const obj = currentObjective(instance);
  if (!obj || obj.kind !== 'photo-identify' || !Number.isFinite(now)) return null;
  const next = obj.hints[instance.progress.hintsUnlocked];
  if (!next) return null;
  const due = now - next.afterMs;
  return { ...instance, objectiveStartedAt: Math.min(instance.objectiveStartedAt, due) };
}

/** Resolves a data-file photo path against the client root; rejects anything that is not a plain relative image path. */
export function photoUrl(photo: string, base = ''): string | null {
  if (typeof photo !== 'string' || !/^[A-Za-z0-9_\-./]+\.(?:webp|jpg|jpeg|png|avif)$/i.test(photo) || photo.includes('..') || photo.startsWith('/')) return null;
  return `${base}${photo}`;
}
