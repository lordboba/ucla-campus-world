// Minigame leaderboards (shared/minigames.ts section 8): top-N per board in memory, ghosts for the leading
// entries of the time boards. Transport independent: the Hub hands in decoded frames and a reply callback.
// Nothing is persisted (a restart clears the boards) and nothing here grants anything: boards are for show.
//
// Trust model
//   - point games: an integer within what the rules can produce (validateSubmission);
//   - tunnel-dash: the course is rebuilt from the board id (`tunnel-dash:dash-<variant>-<seed36>`) when the
//     server has world/tunnels.json, and the ghost must run it (validateRun);
//   - swing-trial: the server has no terrain, so the submission carries its course (MiniCourseWire); the board
//     id is the hash of that course, so one board = one set of rings, and the ghost must fly exactly those;
//   - time boards REQUIRE a ghost, and a run during which the server saw the player relocate (zone / interior
//     change such as a bus ride, or a position jump it refused as a teleport) is not eligible.
import {
  boardActivity, boardScoreKind, buildTunnelGraph, courseFromWire, courseWireId, dashCourse, generateDash, insertMiniEntry, isC2SMiniType,
  medalFor, MINI_LIMITS, parseC2SMini, pointsMedal, getActivity, huntBoardMaxScore, validateSubmission,
  type C2SMini, type DashVariant, type MiniBoardEntry, type S2CMini, type TrialCourse, type TunnelGraph,
} from '../../../shared/minigames.ts';
import type { TunnelFile } from '../../../shared/types.ts';
import { sanitizeName } from '../validation.ts';

export { isC2SMiniType };

/** Largest mini:* frame the hub accepts (a 40 k character ghost + a 40 ring course + envelope). */
export const MINI_MAX_FRAME_BYTES = 48_000;
/** How a frame that may exceed the ordinary limit must begin (the client serialises `t` first). Only submissions carry a ghost. */
export const MINI_SUBMIT_PREFIX = '{"t":"mini:submit"';

export interface MiniBoardsOptions {
  now(): number;
  /** world/tunnels.json when the server can read it (lazy; null = dash runs are checked against global limits only). */
  tunnels?: () => TunnelFile | null;
}

interface Board { kind: 'points' | 'time'; entries: MiniBoardEntry[]; ghosts: Map<string, string>; course: TrialCourse | null }

export class MiniBoards {
  private readonly boards = new Map<string, Board>();
  private readonly lastSubmit = new Map<string, number>();
  private graph: TunnelGraph | null = null;

  constructor(private readonly opts: MiniBoardsOptions) {}

  get size(): number { return this.boards.size; }
  top(boardId: string, n: number = MINI_LIMITS.topDefault): MiniBoardEntry[] { return (this.boards.get(boardId)?.entries ?? []).slice(0, n); }

  /**
   * A decoded frame whose `t` is a mini type, from a joined player. `relocatedAt` = server time of the player's
   * last relocation (zone / interior change or refused teleport), -Infinity when none.
   */
  onRaw(playerId: string, playerName: string, raw: unknown, relocatedAt: number, reply: (msg: S2CMini) => void): void {
    const msg = parseC2SMini(raw);
    if (!msg) {
      const b = (raw as { boardId?: unknown } | null)?.boardId;
      if ((raw as { t?: unknown } | null)?.t === 'mini:submit') reply({ t: 'mini:submitted', boardId: typeof b === 'string' ? b.slice(0, MINI_LIMITS.boardIdMaxLen) : '', accepted: false, reason: 'invalid submission' });
      return;
    }
    const name = sanitizeName(playerName).slice(0, MINI_LIMITS.nameMaxLen);
    switch (msg.t) {
      case 'mini:top': {
        const b = this.boards.get(msg.boardId);
        const entries = (b?.entries ?? []).slice(0, msg.n ?? MINI_LIMITS.topDefault);
        const rank = (b?.entries ?? []).findIndex((e) => e.name === name);
        reply({ t: 'mini:top', boardId: msg.boardId, scoreKind: boardScoreKind(msg.boardId) ?? 'points', entries, ...(rank >= 0 ? { you: { rank: rank + 1, score: b!.entries[rank]!.score } } : {}) });
        return;
      }
      case 'mini:ghost': {
        reply({ t: 'mini:ghost', boardId: msg.boardId, name: msg.name, ghost: this.boards.get(msg.boardId)?.ghosts.get(msg.name) ?? null });
        return;
      }
      case 'mini:submit': {
        const now = this.opts.now();
        const deny = (reason: string): void => reply({ t: 'mini:submitted', boardId: msg.boardId, accepted: false, reason });
        if (now - (this.lastSubmit.get(playerId) ?? -Infinity) < MINI_LIMITS.submitCooldownMs) return deny('too many submissions');
        this.lastSubmit.set(playerId, now);
        const why = this.check(msg, relocatedAt, now);
        if (why) return deny(why);
        let board = this.boards.get(msg.boardId);
        if (!board) {
          if (this.boards.size >= MINI_LIMITS.maxBoards) return deny('too many boards');
          board = { kind: boardScoreKind(msg.boardId)!, entries: [], ghosts: new Map(), course: this.courseOf(msg) };
          this.boards.set(msg.boardId, board);
        }
        const medal = this.medalOf(msg, board.course);
        const res = insertMiniEntry(board.entries, { name, score: msg.score, at: now, ...(medal ? { medal } : {}), ...(msg.ghost !== undefined ? { hasGhost: true } : {}) }, board.kind);
        board.entries = res.entries;
        if (board.kind === 'time') {
          if (res.improved && msg.ghost !== undefined) board.ghosts.set(name, msg.ghost);
          // ghosts are kept for the leading entries only
          const keep = new Set(board.entries.filter((e) => e.hasGhost).map((e) => e.name));
          for (const k of [...board.ghosts.keys()]) if (!keep.has(k)) board.ghosts.delete(k);
        }
        const mine = board.entries.find((e) => e.name === name);
        reply({ t: 'mini:submitted', boardId: msg.boardId, accepted: true, rank: res.rank, ...(mine ? { best: mine.score } : {}) });
        return;
      }
    }
  }

  /** Disconnect: forget the rate limiter entry. */
  onLeave(playerId: string): void { this.lastSubmit.delete(playerId); }

  private check(msg: Extract<C2SMini, { t: 'mini:submit' }>, relocatedAt: number, now: number): string | null {
    const kind = boardScoreKind(msg.boardId);
    if (!kind) return 'unknown board';
    if (kind === 'points') {
      if (msg.course !== undefined) return 'this board takes no course';
      if (boardActivity(msg.boardId) === 'scavenger-hunt' && huntBoardMaxScore(msg.boardId) === 0) return 'unknown board';
      if (boardActivity(msg.boardId) !== 'scavenger-hunt' && msg.boardId.includes(':')) return 'unknown board';
      return validateSubmission(msg);
    }
    if (msg.ghost === undefined) return 'a ghost is required on time boards';
    // the run ended about now and lasted `score` ms: no relocation may fall inside it
    if (relocatedAt > now - msg.score - 1500) return 'not eligible: the run included a teleport or a ride';
    const course = this.courseOf(msg);
    if (boardActivity(msg.boardId) === 'swing-trial') {
      if (!msg.course) return 'the course is required';
      if (!course) return 'course does not match the board';
    }
    return validateSubmission(msg, course);
  }

  /** The course a time board is run on: the stored one, the submitted wire (swing) or the rebuilt dash. */
  private courseOf(msg: Extract<C2SMini, { t: 'mini:submit' }>): TrialCourse | null {
    const known = this.boards.get(msg.boardId)?.course;
    if (known) return known;
    const act = boardActivity(msg.boardId), rest = msg.boardId.slice(msg.boardId.indexOf(':') + 1);
    if (act === 'swing-trial') {
      if (!msg.course || courseWireId(msg.course) !== rest) return null;
      return courseFromWire(msg.course);
    }
    if (act === 'tunnel-dash') {
      const m = /^dash-(normal|lights-out)-([0-9a-z]{1,7})$/.exec(rest);
      const g = this.tunnelGraph();
      if (!m || !g) return null;
      const seed = parseInt(m[2]!, 36);
      if (!Number.isFinite(seed) || seed > 0xffffffff) return null;
      const plan = generateDash(g, seed, { variant: m[1] as DashVariant });
      return plan ? dashCourse(g, plan) : null;
    }
    return null;
  }

  private medalOf(msg: Extract<C2SMini, { t: 'mini:submit' }>, course: TrialCourse | null): MiniBoardEntry['medal'] {
    const act = boardActivity(msg.boardId)!;
    const info = getActivity(act);
    if (info.scoreKind === 'time') return course ? medalFor(msg.score, course.medals) : undefined;
    if (act === 'scavenger-hunt') { const max = huntBoardMaxScore(msg.boardId), f = info.medalPoints!; return pointsMedal(msg.score, { gold: max * f.gold, silver: max * f.silver, bronze: max * f.bronze }) ?? undefined; }
    return info.medalPoints ? pointsMedal(msg.score, info.medalPoints) ?? undefined : undefined;
  }

  private tunnelGraph(): TunnelGraph | null {
    if (this.graph) return this.graph;
    let file: TunnelFile | null = null;
    try { file = this.opts.tunnels?.() ?? null; } catch { file = null; }
    if (file) { try { this.graph = buildTunnelGraph(file); } catch { this.graph = null; } }
    return this.graph;
  }
}
