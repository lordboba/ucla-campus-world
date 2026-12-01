// In-memory cosmetic leaderboards for solo quests (fastest first, top QUEST_LIMITS.boardSize per quest).
// Pure: the caller supplies names and timestamps. Nothing here is persisted; a restart clears the boards.
import {
  QUEST_LIMITS, insertBoardEntry, type C2SQuest, type QuestBoardEntry, type QuestId,
} from '../../../shared/quests.ts';
import { sanitizeName } from '../validation.ts';

export type DoneMsg = Extract<C2SQuest, { t: 'quest:done' }>;

export class SoloBoards {
  private readonly boards = new Map<QuestId, QuestBoardEntry[]>();

  /** Current board (a copy; at most QUEST_LIMITS.boardSize entries). */
  get(questId: QuestId): QuestBoardEntry[] {
    return (this.boards.get(questId) ?? []).slice();
  }

  /**
   * Record a validated run. `rawName` goes through the same rules as join names (validation.ts sanitizeName).
   * Returns true when the board changed (new entry or a personal best that still fits the top N).
   */
  submit(msg: DoneMsg, rawName: unknown, at: number): boolean {
    const entry: QuestBoardEntry = { name: sanitizeName(rawName), ms: msg.ms, at };
    if (msg.score !== undefined) entry.score = msg.score;
    if (msg.medal !== undefined) entry.medal = msg.medal;
    const before = this.boards.get(msg.questId) ?? [];
    const after = insertBoardEntry(before, entry).slice(0, QUEST_LIMITS.boardSize);
    this.boards.set(msg.questId, after);
    return after.includes(entry);
  }

  /** Number of quests that have at least one entry (bounded by the number of solo quests). */
  get size(): number { return this.boards.size; }
}
