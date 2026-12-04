// Pure input validation / sanitisation for the wire protocol. No I/O, no clocks.
import { STATUS_COS_IDS, type C2S, type PlayerState, type ZoneId } from '../../shared/types.ts';
import { MOUNT_MAX_SPEED, decodeMount } from '../../shared/mount.ts';

export const LIMITS = {
  maxMessageBytes: 4096,
  nameMax: 20,
  idMax: 64,            // Building.id / Classroom.id string bound
  maxHorizontal: 50_000, // metres from a zone origin
  minY: -1_000,
  maxY: 5_000,
  maxSpeed: 60,         // m/s
  mountMaxSpeed: MOUNT_MAX_SPEED, // m/s while the report says the player rides the bear (shared/mount.ts)
  speedSlack: 5,        // metres of tolerance for jitter / batching
  floodBurst: 120,      // total messages per connection ...
  floodWindowMs: 1_000, // ... per second (excess is dropped silently)
  grappleMax: 80,       // metres between a player and the grapple anchor they report (client rope: 54 m + lag)
  cosMax: 5,            // equipped cosmetic ids per player (one per slot)
  maxPlayers: 250,      // movement is sent lazily (hub.ts tick): ~9 KB/s per client at 100 players spread over campus
} as const;

export const ZONES: readonly ZoneId[] = ['ucla', 'rosebowl', 'jrs'];
// 'fall' | 'swing' | 'wallrun' | 'climb' | 'roll' are the traversal (grapple-and-swing) anims, outdoors only on the client
export const ANIMS: readonly PlayerState['anim'][] = ['idle', 'walk', 'run', 'bus', 'fall', 'swing', 'wallrun', 'climb', 'roll'];

export const PALETTE = [
  '#2774ae', '#ffd100', '#e4572e', '#17bebb', '#76b041', '#a23b72',
  '#f18f01', '#5f4bb6', '#3bb273', '#e15554', '#4d9de0', '#c5a3ff',
] as const;

const CONTROL = /[\p{C}\p{Zl}\p{Zp}]/gu;
const HEX = /^#[0-9a-f]{6}$/i;
const COS_ID = /^[a-z0-9-]{1,40}$/;
const STATUS_COS: ReadonlySet<string> = new Set(STATUS_COS_IDS);

function clip(s: string, n: number): string {
  if (s.length <= n) return s;
  return Array.from(s).slice(0, n).join('');
}

/** 1-20 printable characters; anything unusable becomes "Bruin". */
export function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Bruin';
  const s = clip(raw.slice(0, 400).replace(CONTROL, ' ').replace(/\s+/g, ' ').trim(), LIMITS.nameMax).trim();
  return s.length > 0 ? s : 'Bruin';
}

/** Returns a lowercased #rrggbb or null when the colour must be assigned by the server. */
export function sanitizeColor(raw: unknown): string | null {
  return typeof raw === 'string' && HEX.test(raw) ? raw.toLowerCase() : null;
}

export function assignColor(seq: number): string {
  return PALETTE[((seq % PALETTE.length) + PALETTE.length) % PALETTE.length]!;
}

function finite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

function optId(v: unknown): string | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string' || v.length === 0 || v.length > LIMITS.idMax || CONTROL.test(v)) {
    CONTROL.lastIndex = 0;
    return undefined;
  }
  CONTROL.lastIndex = 0;
  return v;
}

type StateMsg = Extract<C2S, { t: 'state' }>;

function validateState(m: Record<string, unknown>): StateMsg | string {
  if (!ZONES.includes(m.zone as ZoneId)) return 'state: unknown zone';
  const interior = optId(m.interior);
  if (interior === undefined) return 'state: bad interior';
  const room = optId(m.room);
  if (room === undefined) return 'state: bad room';
  const p = m.p;
  if (!Array.isArray(p) || p.length !== 3 || !p.every(finite)) return 'state: p must be 3 finite numbers';
  const [x, y, z] = p as [number, number, number];
  if (Math.abs(x) > LIMITS.maxHorizontal || Math.abs(z) > LIMITS.maxHorizontal || y < LIMITS.minY || y > LIMITS.maxY) {
    return 'state: position out of range';
  }
  if (!finite(m.yaw) || Math.abs(m.yaw) > 1e6) return 'state: bad yaw';
  if (!ANIMS.includes(m.anim as PlayerState['anim'])) return 'state: bad anim';
  // equipped cosmetics (display only): a short list of reward-id shaped strings; anything else is a bad frame
  let cos: string[] | undefined;
  if (m.cos !== undefined && m.cos !== null) {
    if (!Array.isArray(m.cos) || m.cos.length > LIMITS.cosMax + STATUS_COS_IDS.length || !m.cos.every((c) => typeof c === 'string' && COS_ID.test(c))) return 'state: bad cos';
    // the 5 quest slots, plus each live status id (Banana Man costume, HYPER underglow) at most once on top
    const status = m.cos.filter((c) => STATUS_COS.has(c as string));
    if (m.cos.length - status.length > LIMITS.cosMax || new Set(status).size !== status.length) return 'state: bad cos';
    if (m.cos.length > 0) cos = m.cos as string[];
  }
  // grapple anchor (display only: others draw the line): 3 finite numbers near the player, outdoors; else a bad frame
  let g: [number, number, number] | undefined;
  if (m.g !== undefined && m.g !== null) {
    const a = m.g;
    if (!Array.isArray(a) || a.length !== 3 || !a.every(finite)) return 'state: g must be 3 finite numbers';
    const [gx, gy, gz] = a as [number, number, number];
    if (Math.hypot(gx - x, gy - y, gz - z) > LIMITS.grappleMax) return 'state: grapple anchor out of range';
    if (interior === null) g = [gx, gy, gz]; // a line indoors is dropped, not an error
  }
  // riding the bear (display only): 1 + variant; anything else is a bad frame; indoors it is dropped
  let mnt: number | undefined;
  if (m.m !== undefined && m.m !== null && m.m !== 0) {
    if (decodeMount(m.m) === null) return 'state: bad m';
    if (interior === null) mnt = m.m as number;
  }
  return {
    ...(cos ? { cos } : {}),
    ...(mnt ? { m: mnt } : {}),
    ...(g ? { g } : {}),
    // explicit teleport (map teleport, test helpers): relocation.ts rule (c); anything truthy-looking else is ignored
    ...(m.tp === 1 || m.tp === true ? { tp: 1 as const } : {}),
    t: 'state',
    zone: m.zone as ZoneId,
    interior,
    room,
    p: [x, y, z],
    yaw: m.yaw,
    anim: m.anim as PlayerState['anim'],
  };
}

/** Shape of the anonymous visitor id a client may send in 'join' (a random id the browser keeps); anything else is dropped. */
export const VISITOR_ID = /^[A-Za-z0-9_-]{8,64}$/;

const utf8 = new TextEncoder();
// Node's Buffer.byteLength counts without allocating; the Worker may not have Buffer, so it falls back to TextEncoder.
// Both count a lone surrogate as the 3 bytes of U+FFFD, so the two paths agree on every string.
const nodeBuffer = (globalThis as { Buffer?: { byteLength(s: string, enc: 'utf8'): number } }).Buffer;
/** Size of `s` in UTF-8 bytes (what the socket carries). Works in Node (Buffer) and in the Worker (TextEncoder). */
export function utf8Length(s: string): number { return nodeBuffer ? nodeBuffer.byteLength(s, 'utf8') : utf8.encode(s).length; }

/**
 * Same answer as `utf8Length(s) > limit`, without counting when the UTF-16 length decides it: every UTF-16 code unit
 * is at least 1 and at most 3 UTF-8 bytes (a surrogate pair is 2 units and 4 bytes), so `s.length <= bytes <= 3 * s.length`.
 */
export function utf8Exceeds(s: string, limit: number): boolean {
  if (s.length > limit) return true;
  if (s.length * 3 <= limit) return false;
  return utf8Length(s) > limit;
}

export type ParseResult = { ok: true; msg: C2S } | { ok: false; error: string };

/**
 * Parse + validate one text frame. For 'join' the name is already sanitised and the colour is
 * either a valid lowercase hex or '' (meaning "server assigns").
 */
export function parseC2S(raw: string): ParseResult {
  if (typeof raw !== 'string') return { ok: false, error: 'text frames only' };
  if (utf8Exceeds(raw, LIMITS.maxMessageBytes)) return { ok: false, error: 'message too large' };
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'invalid JSON' };
  }
  return validateParsed(v);
}

/**
 * The validation half of parseC2S for a frame the caller already JSON.parse'd (and size-checked against
 * LIMITS.maxMessageBytes): the Hub parses each frame once to route it and hands the object on here.
 */
export function validateParsed(v: unknown): ParseResult {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return { ok: false, error: 'message must be an object' };
  const m = v as Record<string, unknown>;
  switch (m.t) {
    case 'join':
      if (typeof m.name !== 'string') return { ok: false, error: 'join: name must be a string' };
      if (typeof m.vid === 'string' && VISITOR_ID.test(m.vid)) return { ok: true, msg: { t: 'join', name: sanitizeName(m.name), color: sanitizeColor(m.color) ?? '', vid: m.vid } };
      return { ok: true, msg: { t: 'join', name: sanitizeName(m.name), color: sanitizeColor(m.color) ?? '' } };
    case 'state': {
      const s = validateState(m);
      return typeof s === 'string' ? { ok: false, error: s } : { ok: true, msg: s };
    }
    case 'claim': {
      const id = optId(m.classroomId);
      return id ? { ok: true, msg: { t: 'claim', classroomId: id } } : { ok: false, error: 'claim: bad classroomId' };
    }
    case 'ping':
      return finite(m.ts) ? { ok: true, msg: { t: 'ping', ts: m.ts } } : { ok: false, error: 'ping: ts must be a finite number' };
    default:
      return { ok: false, error: 'unknown message type' };
  }
}

/**
 * Speed cap by state (m/s): riding the bear on both ends of the move (PlayerState.m) -> mountMaxSpeed, else maxSpeed.
 * A move that starts or ends on foot (mounting, the rider leaping off into a swing) gets the on-foot / swing cap, so
 * the mount flag can only ever make the check stricter — it never raises the limit.
 */
export function speedCap(prev: Pick<PlayerState, 'm'>, next: Pick<PlayerState, 'm'>): number {
  return decodeMount(prev.m) !== null && decodeMount(next.m) !== null ? Math.min(LIMITS.maxSpeed, LIMITS.mountMaxSpeed) : LIMITS.maxSpeed;
}

/**
 * Speed sanity: true when moving prev -> next in dtMs would exceed the state's speed cap (speedCap: 60 m/s on foot /
 * swinging, 42 m/s riding the bear) plus a small slack. Zone or interior changes are legitimate teleports (bus ride,
 * entering/leaving a building).
 */
export function isTeleport(
  prev: Pick<PlayerState, 'zone' | 'interior' | 'p' | 'm'>,
  next: Pick<PlayerState, 'zone' | 'interior' | 'p' | 'm'>,
  dtMs: number,
): boolean {
  if (prev.zone !== next.zone || prev.interior !== next.interior) return false;
  const d = Math.hypot(next.p[0] - prev.p[0], next.p[1] - prev.p[1], next.p[2] - prev.p[2]);
  return d > (speedCap(prev, next) * Math.max(0, dtMs)) / 1000 + LIMITS.speedSlack;
}

/** Sliding-window rate limiter; the caller supplies the clock. `max` must be finite (it sizes the ring buffer). */
export class RateLimiter {
  // Accepted timestamps in a fixed ring (oldest at `head`): no per-message allocation or array shifting.
  private readonly hits: Float64Array;
  private readonly cap: number;
  private head = 0;
  private count = 0;
  constructor(max: number, private readonly windowMs: number) {
    this.cap = Math.max(0, Math.ceil(max));
    this.hits = new Float64Array(this.cap);
  }
  allow(now: number): boolean {
    const cutoff = now - this.windowMs;
    while (this.count > 0 && this.hits[this.head]! <= cutoff) {
      this.head = this.head + 1 === this.cap ? 0 : this.head + 1;
      this.count--;
    }
    if (this.count >= this.cap) return false;
    const tail = this.head + this.count;
    this.hits[tail >= this.cap ? tail - this.cap : tail] = now;
    this.count++;
    return true;
  }
}
