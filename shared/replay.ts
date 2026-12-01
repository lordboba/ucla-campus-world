// ============================================================================================
// shared/replay.ts - compact deterministic GHOST recordings + time-trial bookkeeping. Pure: no DOM,
// no three.js, no Node APIs. Used by the swing time trials and the tunnel dash (client), and by the
// server to sanity-check submitted runs (see validateRun in shared/minigames.ts).
//
// WHAT IS IN HERE
//   GhostRecorder          sample { pos, yaw, anim, grapple } at GHOST_HZ (10 Hz) while a run is going
//   encodeGhost/decodeGhost  delta-quantised int16 stream -> base64 text (about 6-8 kB per minute)
//   sampleGhost            interpolated playback (position lerp, shortest-arc yaw, stepped anim / grapple)
//   ghostCheckpointTimes   when (and whether, in order) a ghost passes a list of checkpoints
//   RunTimer               live run: checkpoints in order, split times, +/- deltas against a reference
//   medalFor               MedalTimes -> Medal
//   BestRunStore           versioned local best-run storage per course (injected key/value storage)
//   startGhostRace         the two flows: 'own-best' (race your stored ghost) and 'shared' (a ghost string
//                          from the leaderboard / a friend); returns the decoded ghost + reference splits
//
// FORMAT (version 1, little-endian), then base64:
//   header 20 bytes: 'G' '1', hz u8, flags u8, count u32, totalMs u32, origin x/y/z as int32 centimetres... (12 bytes
//   but stored as 3 x int32 => header is 24 bytes in total)
//   per sample: dx dy dz int16 (POS_Q = 2 cm steps, closed-loop so quantisation error never accumulates),
//               yaw u8 (360/256 degrees), anim u8 (bits 0-5 anim index, bit 6 = grapple attached,
//               bit 7 = grapple anchor follows), [anchor dx dy dz int16 in 10 cm steps relative to the sample]
// ============================================================================================
import type { Medal, MedalTimes } from './quests/types.ts';

export const GHOST_HZ = 10;
export const GHOST_VERSION = 1;
/** Position quantum in metres. */
export const GHOST_POS_Q = 0.02;
const ANCHOR_Q = 0.1;
const HEADER = 24;
/** Hard caps so a hostile string can never allocate much: 10 minutes at 10 Hz. */
export const GHOST_LIMITS = { maxSamples: 6000, maxBase64: 120_000, budgetBytesPerMinute: 10_000 } as const;

/** Animation names a ghost can carry (index = stored value). Unknown names are stored as 'idle'. */
export const GHOST_ANIMS = ['idle', 'walk', 'run', 'jump', 'fall', 'swing', 'wallrun', 'climb', 'roll', 'sit'] as const;
export type GhostAnim = (typeof GHOST_ANIMS)[number];

export type Vec3 = [number, number, number];

/** One input sample for the recorder. */
export interface GhostFrame {
  pos: Vec3;
  /** three.js rotation.y, 0 faces north (-z). */
  yaw: number;
  anim?: string;
  /** Grapple anchor in zone coordinates while a line is attached. */
  grapple?: Vec3 | null;
}

/** Decoded ghost: structure-of-arrays, sample i is at time i / hz seconds. */
export interface Ghost {
  hz: number;
  count: number;
  /** Official run time (the last sample may be a little earlier). */
  totalMs: number;
  x: Float32Array; y: Float32Array; z: Float32Array;
  yaw: Float32Array;
  anim: Uint8Array;
  /** 1 while a grapple line is attached. */
  hooked: Uint8Array;
  gx: Float32Array; gy: Float32Array; gz: Float32Array;
}

export interface GhostPose {
  pos: Vec3;
  yaw: number;
  anim: GhostAnim;
  grapple: Vec3 | null;
  /** True once playback has passed the end of the recording. */
  done: boolean;
}

const fin = (v: number, fallback = 0): number => (Number.isFinite(v) ? v : fallback);
const clampInt16 = (v: number): number => (v > 32767 ? 32767 : v < -32768 ? -32768 : v);
const TAU = Math.PI * 2;

// ---------------------------------------------------------------- base64 (no btoa/Buffer dependency)
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_REV = (() => { const t = new Int16Array(128).fill(-1); for (let i = 0; i < 64; i++) t[B64.charCodeAt(i)] = i; return t; })();

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  const n = bytes.length;
  for (let i = 0; i < n; i += 3) {
    const a = bytes[i]!, b = i + 1 < n ? bytes[i + 1]! : 0, c = i + 2 < n ? bytes[i + 2]! : 0;
    out += B64[a >> 2]! + B64[((a & 3) << 4) | (b >> 4)]!;
    out += i + 1 < n ? B64[((b & 15) << 2) | (c >> 6)]! : '=';
    out += i + 2 < n ? B64[c & 63]! : '=';
  }
  return out;
}

/** Strict decoder: returns null for anything that is not canonical padded base64. */
export function base64ToBytes(text: string): Uint8Array | null {
  if (typeof text !== 'string' || text.length % 4 !== 0) return null;
  const n = text.length;
  if (n === 0) return new Uint8Array(0);
  const pad = text[n - 1] === '=' ? (text[n - 2] === '=' ? 2 : 1) : 0;
  const out = new Uint8Array((n / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < n; i += 4) {
    const q = [0, 0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const ch = text.charCodeAt(i + k);
      if (ch === 61 && i + k >= n - pad) { q[k] = 0; continue; }
      const v = ch < 128 ? B64_REV[ch]! : -1;
      if (v < 0) return null;
      q[k] = v;
    }
    const v = (q[0]! << 18) | (q[1]! << 12) | (q[2]! << 6) | q[3]!;
    if (o < out.length) out[o++] = (v >> 16) & 255;
    if (o < out.length) out[o++] = (v >> 8) & 255;
    if (o < out.length) out[o++] = v & 255;
  }
  return out;
}

// ---------------------------------------------------------------- recording
/**
 * Collects frames at a fixed rate. Call `push(elapsedMs, frame)` every game frame; it keeps one sample per
 * 1/hz seconds (linearly interpolating the position onto the sample time so the stream is frame-rate independent).
 */
export class GhostRecorder {
  readonly hz: number;
  private readonly xs: number[] = [];
  private readonly ys: number[] = [];
  private readonly zs: number[] = [];
  private readonly yaws: number[] = [];
  private readonly anims: number[] = [];
  private readonly hooks: (Vec3 | null)[] = [];
  private lastT = -1;
  private last: GhostFrame | null = null;
  private totalMs = 0;

  constructor(hz: number = GHOST_HZ) { this.hz = Math.max(1, Math.min(60, Math.round(fin(hz, GHOST_HZ)))); }

  get count(): number { return this.xs.length; }
  get full(): boolean { return this.xs.length >= GHOST_LIMITS.maxSamples; }

  reset(): void {
    this.xs.length = this.ys.length = this.zs.length = this.yaws.length = this.anims.length = this.hooks.length = 0;
    this.lastT = -1; this.last = null; this.totalMs = 0;
  }

  /** @param tMs time since the run started (monotonic, >= 0). Non-finite input is ignored. */
  push(tMs: number, f: GhostFrame): void {
    if (!Number.isFinite(tMs) || tMs < 0 || !f || !f.pos.every(Number.isFinite)) return;
    if (tMs < this.lastT) return;
    const step = 1000 / this.hz;
    let due = this.xs.length * step;
    while (due <= tMs + 1e-6 && !this.full) {
      let px = f.pos[0], py = f.pos[1], pz = f.pos[2];
      if (this.last && tMs > this.lastT && due < tMs) {
        const k = (due - this.lastT) / (tMs - this.lastT);
        px = this.last.pos[0] + (px - this.last.pos[0]) * k;
        py = this.last.pos[1] + (py - this.last.pos[1]) * k;
        pz = this.last.pos[2] + (pz - this.last.pos[2]) * k;
      }
      this.xs.push(px); this.ys.push(py); this.zs.push(pz);
      this.yaws.push(fin(f.yaw));
      const ai = GHOST_ANIMS.indexOf((f.anim ?? 'idle') as GhostAnim);
      this.anims.push(ai < 0 ? 0 : ai);
      const g = f.grapple;
      this.hooks.push(g && g.every(Number.isFinite) ? [g[0], g[1], g[2]] : null);
      due = this.xs.length * step;
    }
    this.lastT = tMs;
    this.last = { pos: [f.pos[0], f.pos[1], f.pos[2]], yaw: f.yaw };
    this.totalMs = Math.max(this.totalMs, tMs);
  }

  /**
   * Encodes what has been recorded. `totalMs` defaults to the time of the last push. The very last frame is
   * appended as a closing sample (it would otherwise be lost between two sample times, and it is the one that
   * touches the finish checkpoint).
   */
  finish(totalMs: number = this.totalMs): string {
    const step = 1000 / this.hz;
    if (this.last && !this.full && this.lastT > (this.xs.length - 1) * step + 1e-6) {
      this.xs.push(this.last.pos[0]); this.ys.push(this.last.pos[1]); this.zs.push(this.last.pos[2]);
      this.yaws.push(fin(this.last.yaw));
      this.anims.push(this.anims[this.anims.length - 1] ?? 0);
      this.hooks.push(this.hooks[this.hooks.length - 1] ?? null);
    }
    return encodeGhostArrays(this.hz, Math.max(0, Math.round(fin(totalMs, this.totalMs))), this.xs, this.ys, this.zs, this.yaws, this.anims, this.hooks);
  }
}

function encodeGhostArrays(hz: number, totalMs: number, xs: readonly number[], ys: readonly number[], zs: readonly number[],
  yaws: readonly number[], anims: readonly number[], hooks: readonly (Vec3 | null)[]): string {
  const n = Math.min(xs.length, GHOST_LIMITS.maxSamples);
  const buf = new Uint8Array(HEADER + n * 14);       // worst case: every sample carries an anchor
  const dv = new DataView(buf.buffer);
  buf[0] = 71; buf[1] = 48 + GHOST_VERSION; buf[2] = hz; buf[3] = 0;
  dv.setUint32(4, n, true);
  dv.setUint32(8, Math.min(0xffffffff, totalMs), true);
  // origin in centimetres (int32): exact enough for a +-21 000 km world
  let rx = n ? Math.round(xs[0]! * 100) / 100 : 0, ry = n ? Math.round(ys[0]! * 100) / 100 : 0, rz = n ? Math.round(zs[0]! * 100) / 100 : 0;
  dv.setInt32(12, Math.round(rx * 100), true); dv.setInt32(16, Math.round(ry * 100), true); dv.setInt32(20, Math.round(rz * 100), true);
  let o = HEADER;
  let pgx = NaN, pgy = NaN, pgz = NaN, wasHooked = false;
  for (let i = 0; i < n; i++) {
    const dx = clampInt16(Math.round((xs[i]! - rx) / GHOST_POS_Q));
    const dy = clampInt16(Math.round((ys[i]! - ry) / GHOST_POS_Q));
    const dz = clampInt16(Math.round((zs[i]! - rz) / GHOST_POS_Q));
    rx += dx * GHOST_POS_Q; ry += dy * GHOST_POS_Q; rz += dz * GHOST_POS_Q;   // closed loop: track what the decoder sees
    dv.setInt16(o, dx, true); dv.setInt16(o + 2, dy, true); dv.setInt16(o + 4, dz, true);
    const yawN = ((yaws[i]! % TAU) + TAU) % TAU;
    buf[o + 6] = Math.round((yawN / TAU) * 256) & 255;
    let flags = anims[i]! & 63;
    const g = hooks[i] ?? null;
    let anchor = false;
    if (g) {
      flags |= 64;
      // the anchor is sent when it attaches or moves by more than one quantum
      if (!wasHooked || Math.abs(g[0] - pgx) > ANCHOR_Q || Math.abs(g[1] - pgy) > ANCHOR_Q || Math.abs(g[2] - pgz) > ANCHOR_Q) anchor = true;
    }
    if (anchor) flags |= 128;
    buf[o + 7] = flags;
    o += 8;
    if (anchor && g) {
      const ax = clampInt16(Math.round((g[0] - rx) / ANCHOR_Q)), ay = clampInt16(Math.round((g[1] - ry) / ANCHOR_Q)), az = clampInt16(Math.round((g[2] - rz) / ANCHOR_Q));
      dv.setInt16(o, ax, true); dv.setInt16(o + 2, ay, true); dv.setInt16(o + 4, az, true);
      o += 6;
      pgx = rx + ax * ANCHOR_Q; pgy = ry + ay * ANCHOR_Q; pgz = rz + az * ANCHOR_Q;
    }
    wasHooked = !!g;
  }
  return bytesToBase64(buf.subarray(0, o));
}

/** Encodes a list of frames that are already spaced 1/hz apart (tests, tools). */
export function encodeGhost(frames: readonly GhostFrame[], totalMs: number, hz: number = GHOST_HZ): string {
  const anims = frames.map((f) => Math.max(0, GHOST_ANIMS.indexOf((f.anim ?? 'idle') as GhostAnim)));
  return encodeGhostArrays(hz, Math.max(0, Math.round(fin(totalMs))), frames.map((f) => f.pos[0]), frames.map((f) => f.pos[1]), frames.map((f) => f.pos[2]),
    frames.map((f) => fin(f.yaw)), anims, frames.map((f) => f.grapple ?? null));
}

/** Strict decoder. Returns null for anything malformed, truncated, too long or of another version. */
export function decodeGhost(text: unknown): Ghost | null {
  if (typeof text !== 'string' || text.length > GHOST_LIMITS.maxBase64) return null;
  const buf = base64ToBytes(text);
  if (!buf || buf.length < HEADER || buf[0] !== 71 || buf[1] !== 48 + GHOST_VERSION) return null;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const hz = buf[2]!;
  const n = dv.getUint32(4, true);
  if (hz < 1 || hz > 60 || n > GHOST_LIMITS.maxSamples) return null;
  const g: Ghost = {
    hz, count: n, totalMs: dv.getUint32(8, true),
    x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), yaw: new Float32Array(n),
    anim: new Uint8Array(n), hooked: new Uint8Array(n), gx: new Float32Array(n), gy: new Float32Array(n), gz: new Float32Array(n),
  };
  let rx = dv.getInt32(12, true) / 100, ry = dv.getInt32(16, true) / 100, rz = dv.getInt32(20, true) / 100;
  let o = HEADER;
  let ax = 0, ay = 0, az = 0;
  for (let i = 0; i < n; i++) {
    if (o + 8 > buf.length) return null;
    rx += dv.getInt16(o, true) * GHOST_POS_Q; ry += dv.getInt16(o + 2, true) * GHOST_POS_Q; rz += dv.getInt16(o + 4, true) * GHOST_POS_Q;
    g.x[i] = rx; g.y[i] = ry; g.z[i] = rz;
    g.yaw[i] = (buf[o + 6]! / 256) * TAU;
    const flags = buf[o + 7]!;
    const anim = flags & 63;
    g.anim[i] = anim < GHOST_ANIMS.length ? anim : 0;
    o += 8;
    if (flags & 128) {
      if (o + 6 > buf.length) return null;
      ax = rx + dv.getInt16(o, true) * ANCHOR_Q; ay = ry + dv.getInt16(o + 2, true) * ANCHOR_Q; az = rz + dv.getInt16(o + 4, true) * ANCHOR_Q;
      o += 6;
    }
    if (flags & 64) { g.hooked[i] = 1; g.gx[i] = ax; g.gy[i] = ay; g.gz[i] = az; }
  }
  if (o !== buf.length) return null;                  // trailing junk
  return g;
}

/** Duration covered by the samples, ms. */
export function ghostDurationMs(g: Ghost): number { return g.count > 1 ? ((g.count - 1) * 1000) / g.hz : 0; }

const lerpAngle = (a: number, b: number, k: number): number => {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU;
  return a + d * k;
};

/** Interpolated pose at `tMs`. Writes into `out` (allocation-free when `out` is reused) and returns it. */
export function sampleGhost(g: Ghost, tMs: number, out?: GhostPose): GhostPose {
  const o = out ?? { pos: [0, 0, 0], yaw: 0, anim: 'idle', grapple: null, done: false };
  if (g.count === 0) { o.done = true; o.grapple = null; return o; }
  const f = Math.max(0, fin(tMs)) * g.hz / 1000;
  const last = g.count - 1;
  const i = Math.min(last, Math.floor(f));
  const j = Math.min(last, i + 1);
  const k = i === j ? 0 : f - i;
  o.pos[0] = g.x[i]! + (g.x[j]! - g.x[i]!) * k;
  o.pos[1] = g.y[i]! + (g.y[j]! - g.y[i]!) * k;
  o.pos[2] = g.z[i]! + (g.z[j]! - g.z[i]!) * k;
  o.yaw = lerpAngle(g.yaw[i]!, g.yaw[j]!, k);
  const s = k < 0.5 ? i : j;
  o.anim = GHOST_ANIMS[g.anim[s]!] ?? 'idle';
  if (g.hooked[s]) {
    if (!o.grapple) o.grapple = [0, 0, 0];
    o.grapple[0] = g.gx[s]!; o.grapple[1] = g.gy[s]!; o.grapple[2] = g.gz[s]!;
  } else o.grapple = null;
  o.done = f >= last;
  return o;
}

// ---------------------------------------------------------------- checkpoints, splits, medals
/** A checkpoint in absolute zone coordinates (y = metres, same datum as the ghost positions). */
export interface Checkpoint3 { pos: Vec3; radius: number }

/** Closest approach of segment p->q to point c: returns [distance, parameter 0..1]. */
function segPoint(px: number, py: number, pz: number, qx: number, qy: number, qz: number, c: Vec3): [number, number] {
  const dx = qx - px, dy = qy - py, dz = qz - pz;
  const len2 = dx * dx + dy * dy + dz * dz;
  let k = len2 > 0 ? ((c[0] - px) * dx + (c[1] - py) * dy + (c[2] - pz) * dz) / len2 : 0;
  k = k < 0 ? 0 : k > 1 ? 1 : k;
  return [Math.hypot(px + dx * k - c[0], py + dy * k - c[1], pz + dz * k - c[2]), k];
}

/**
 * Times (ms) at which the ghost passes each checkpoint IN ORDER (swept between samples, so a fast ghost
 * cannot tunnel through a ring). The result is shorter than `cps` when the ghost never reaches one.
 * `slack` widens every radius a little to absorb quantisation.
 */
export function ghostCheckpointTimes(g: Ghost, cps: readonly Checkpoint3[], slack = 0.5): number[] {
  const times: number[] = [];
  let next = 0;
  if (g.count === 0) return times;
  const step = 1000 / g.hz;
  for (let i = 0; i < g.count && next < cps.length; i++) {
    const j = Math.max(0, i - 1);
    // several checkpoints can be crossed within one sample interval
    let from = 0;
    while (next < cps.length) {
      const c = cps[next]!;
      const [d, k] = segPoint(g.x[j]!, g.y[j]!, g.z[j]!, g.x[i]!, g.y[i]!, g.z[i]!, c.pos);
      if (!(d <= c.radius + slack) || k < from) break;
      times.push(Math.round((j + (i - j) * k) * step));
      from = k;
      next++;
    }
  }
  return times;
}

export function medalFor(ms: number, medals: MedalTimes): Medal {
  if (!Number.isFinite(ms)) return 'finisher';
  return ms <= medals.goldMs ? 'gold' : ms <= medals.silverMs ? 'silver' : ms <= medals.bronzeMs ? 'bronze' : 'finisher';
}

export interface SplitInfo {
  index: number;
  /** Time since the start of the run when this checkpoint was reached. */
  ms: number;
  /** ms - reference split (negative = ahead), or null when there is no reference for this checkpoint. */
  delta: number | null;
}

/**
 * Live bookkeeping of a checkpoint run. The clock starts at the FIRST checkpoint (index 0, the start gate),
 * like the quest core's time trials; `splits[i]` is the time at checkpoint i (splits[0] === 0).
 */
export class RunTimer {
  readonly checkpoints: readonly Checkpoint3[];
  /** Reference split times (personal best or the ghost being raced), same indexing as `splits`. */
  reference: readonly number[] | null;
  readonly splits: number[] = [];
  private startAt = NaN;
  private px = NaN; private py = NaN; private pz = NaN;
  private pt = NaN;
  finishedMs: number | null = null;

  constructor(checkpoints: readonly Checkpoint3[], reference: readonly number[] | null = null) {
    this.checkpoints = checkpoints;
    this.reference = reference;
  }

  get next(): number { return this.splits.length; }
  get started(): boolean { return this.splits.length > 0; }
  get finished(): boolean { return this.finishedMs !== null; }
  /** ms since the start gate (0 before it), frozen at the finish. */
  elapsed(now: number): number { return this.finishedMs ?? (this.started && Number.isFinite(now) ? Math.max(0, now - this.startAt) : 0); }

  reset(): void { this.splits.length = 0; this.startAt = NaN; this.px = this.py = this.pz = this.pt = NaN; this.finishedMs = null; }

  /**
   * Feed the runner's position every frame. Returns the splits reached by this movement (usually none).
   * `now` is a monotonic clock in ms. Crossing is swept from the previous position.
   */
  update(pos: Vec3, now: number): SplitInfo[] {
    const hit: SplitInfo[] = NO_SPLITS;
    if (this.finished || !Number.isFinite(now) || !pos.every(Number.isFinite)) return hit;
    const fx = Number.isFinite(this.px) ? this.px : pos[0], fy = Number.isFinite(this.py) ? this.py : pos[1], fz = Number.isFinite(this.pz) ? this.pz : pos[2];
    const ft = Number.isFinite(this.pt) ? this.pt : now;
    let out: SplitInfo[] | null = null;
    let from = 0;
    while (this.next < this.checkpoints.length) {
      const c = this.checkpoints[this.next]!;
      const [d, k] = segPoint(fx, fy, fz, pos[0], pos[1], pos[2], c.pos);
      if (!(d <= c.radius) || k < from) break;
      const at = ft + (now - ft) * k;
      if (this.next === 0) this.startAt = at;
      const ms = Math.max(0, Math.round(at - this.startAt));
      const index = this.next;
      this.splits.push(ms);
      const ref = this.reference && index < this.reference.length ? this.reference[index]! : null;
      (out ??= []).push({ index, ms, delta: ref === null || index === 0 ? null : ms - ref });
      from = k;
      if (this.next === this.checkpoints.length) this.finishedMs = ms;
    }
    this.px = pos[0]; this.py = pos[1]; this.pz = pos[2]; this.pt = now;
    return out ?? hit;
  }
}
const NO_SPLITS: SplitInfo[] = [];

/** "+1.24" / "-0.30" (seconds) for a split delta. */
export function formatDelta(deltaMs: number): string {
  const s = Math.abs(deltaMs) / 1000;
  return `${deltaMs < 0 ? '-' : '+'}${s.toFixed(2)}`;
}

/** "1:07.42" */
export function formatRunTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '--:--.--';
  const cs = Math.round(ms / 10);
  const m = Math.floor(cs / 6000), s = Math.floor((cs % 6000) / 100), c = cs % 100;
  return `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- best-run storage (local, versioned)
export interface KeyValueStore { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

export interface StoredRun {
  courseId: string;
  ms: number;
  splits: number[];
  medal: Medal;
  /** Encoded ghost (may be absent when it did not fit the size budget). */
  ghost?: string;
  /** Epoch ms when the run was set. */
  at: number;
}

export const BEST_RUN_VERSION = 1;
export const BEST_RUN_KEY = 'ucw.minigames.bestRuns';
const MAX_COURSES = 40;
const MAX_GHOST_CHARS = 60_000;

function saneRun(r: unknown): StoredRun | null {
  if (!r || typeof r !== 'object') return null;
  const o = r as Record<string, unknown>;
  if (typeof o.courseId !== 'string' || o.courseId.length === 0 || o.courseId.length > 96) return null;
  if (typeof o.ms !== 'number' || !Number.isFinite(o.ms) || o.ms <= 0) return null;
  if (!Array.isArray(o.splits) || o.splits.length > 64 || !o.splits.every((s) => typeof s === 'number' && Number.isFinite(s) && s >= 0)) return null;
  const medal = o.medal === 'gold' || o.medal === 'silver' || o.medal === 'bronze' ? o.medal : 'finisher';
  const run: StoredRun = { courseId: o.courseId, ms: o.ms, splits: (o.splits as number[]).slice(), medal, at: typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : 0 };
  if (typeof o.ghost === 'string' && o.ghost.length <= MAX_GHOST_CHARS && decodeGhost(o.ghost)) run.ghost = o.ghost;
  return run;
}

/**
 * Personal bests per course. Everything read from storage is validated; a blob written by another version
 * (or corrupted) is dropped silently - nothing but a ghost is ever lost. Storage failures are swallowed
 * (private mode / quota): the store then simply works in memory.
 */
export class BestRunStore {
  private readonly runs = new Map<string, StoredRun>();
  private readonly storage: KeyValueStore | null;
  private readonly key: string;

  constructor(storage: KeyValueStore | null, key: string = BEST_RUN_KEY) {
    this.storage = storage;
    this.key = key;
    try {
      const raw = storage?.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as { v?: unknown; runs?: unknown };
        if (parsed && parsed.v === BEST_RUN_VERSION && Array.isArray(parsed.runs)) {
          for (const r of parsed.runs.slice(0, MAX_COURSES)) { const run = saneRun(r); if (run) this.runs.set(run.courseId, run); }
        }
      }
    } catch { /* unreadable: start empty */ }
  }

  get(courseId: string): StoredRun | null { return this.runs.get(courseId) ?? null; }
  list(): StoredRun[] { return [...this.runs.values()]; }

  /** Keeps the run when it beats the stored one. Returns whether it is a new personal best and the previous best. */
  submit(run: StoredRun): { improved: boolean; previous: StoredRun | null } {
    const clean = saneRun(run);
    const previous = clean ? this.get(clean.courseId) : null;
    if (!clean || (previous && previous.ms <= clean.ms)) return { improved: false, previous };
    this.runs.delete(clean.courseId);
    this.runs.set(clean.courseId, clean);                              // most recent last
    while (this.runs.size > MAX_COURSES) this.runs.delete(this.runs.keys().next().value as string);
    this.persist();
    return { improved: true, previous };
  }

  clear(courseId?: string): void {
    if (courseId === undefined) this.runs.clear(); else this.runs.delete(courseId);
    this.persist();
  }

  private persist(): void {
    if (!this.storage) return;
    const blob = (runs: StoredRun[]): string => JSON.stringify({ v: BEST_RUN_VERSION, runs });
    try { this.storage.setItem(this.key, blob(this.list())); }
    catch {
      // quota: keep the times, drop the ghosts
      try { this.storage.setItem(this.key, blob(this.list().map(({ ghost: _g, ...rest }) => rest))); } catch { /* memory only */ }
    }
  }
}

// ---------------------------------------------------------------- race flows
export type GhostSource = 'own-best' | 'shared';
export interface GhostRace {
  source: GhostSource;
  /** Who set it ("You" for own-best, the leaderboard name for a shared ghost). */
  label: string;
  ghost: Ghost;
  /** Reference splits: the stored ones for own-best, otherwise derived from the ghost itself. */
  splits: number[];
  ms: number;
  /** Ghost time (ms into the recording) at which it passes the start gate: play the ghost at elapsed + offsetMs. */
  offsetMs: number;
}

/** Race against your stored best on this course; null when there is none (or it has no ghost). */
export function startOwnGhostRace(store: BestRunStore, courseId: string): GhostRace | null {
  const run = store.get(courseId);
  const ghost = run?.ghost ? decodeGhost(run.ghost) : null;
  if (!run || !ghost) return null;
  return { source: 'own-best', label: 'Your best', ghost, splits: run.splits.slice(), ms: run.ms, offsetMs: 0 };
}

/** Race against a ghost string someone else produced (leaderboard entry, friend). Null when it does not decode. */
export function startSharedGhostRace(encoded: string, label: string, checkpoints: readonly Checkpoint3[], ms?: number): GhostRace | null {
  const ghost = decodeGhost(encoded);
  if (!ghost) return null;
  const splits = ghostCheckpointTimes(ghost, checkpoints);
  const base = splits[0] ?? 0;
  return { source: 'shared', label: String(label).slice(0, 24) || 'Ghost', ghost, splits: splits.map((s) => s - base), ms: Number.isFinite(ms) ? (ms as number) : ghost.totalMs, offsetMs: base };
}
