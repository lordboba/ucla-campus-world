// Social protocol (additive): emotes, quick-chat pings, appearance and sitting.
// Self-contained like shared/protocol-ext.ts: the unions below are merged into C2S / S2C at integration time
// (`C2S | C2SSocial`, `S2C | S2CSocial`). Everything here is pure and shared by client and server.
//
// SERVER WIRING (integrator) — see also `SocialRoom` at the bottom, which implements all of this as a pure reducer:
//   const social = new SocialRoom();
//   on join:        send(ws, social.snapshotFor(playerId))                    // { t: 'social:state', players }
//   on frame:       if (isC2SSocialType(msg.t)) {
//                     const m = parseC2SSocial(msg); if (!m) return error('bad social message');
//                     const out = social.handle(playerId, playerName, playerZone, m, Date.now());
//                     out.broadcast.forEach(b => broadcastToAll(b));          // pings: only to players in b.zone
//                     out.reply.forEach(r => send(ws, r));
//                   }
//   on leave:       social.leave(playerId).forEach(b => broadcastToAll(b));   // frees the seat
//   The server is authoritative for seat occupancy only (first come, first served); everything else is relayed
//   after validation and rate limiting. All of it is cosmetic.
import type { ZoneId } from './types.ts';

// ---------------------------------------------------------------- feature flag
/**
 * ONE switch for the preset social signals: quick-chat phrases (wheel on V, Social panel), world pings (X),
 * emotes (wheel on T, Emote entry) and the bubbles / beacons they show over avatars.
 * These are fixed phrases and poses, not typed text — free-text chat does not exist in the game any more.
 * false: the client offers none of it and ignores such frames, and the server refuses 'social:emote' and
 * 'social:ping' (appearance and sitting keep working).
 */
export const SOCIAL_PRESETS_ENABLED: boolean = true;

// ---------------------------------------------------------------- ids
export const EMOTE_IDS = ['wave', 'cheer', 'dance-shuffle', 'dance-bounce', 'eight-clap', 'point', 'shrug', 'sit', 'thumbs-up', 'facepalm', 'bow'] as const;
export type EmoteId = (typeof EMOTE_IDS)[number];

export const QUICK_CHAT_IDS = ['over-here', 'follow-me', 'nice-swing', 'race-you', 'meet-at', 'gg', 'go-bruins'] as const;
export type QuickChatId = (typeof QUICK_CHAT_IDS)[number];

export const SOCIAL_LIMITS = {
  /** Minimum time between two emote starts of one player. */
  emoteMinIntervalMs: 350,
  /** Emote start times further than this from the server clock are replaced by the server clock. */
  emoteMaxSkewMs: 3_000,
  /** Pings / quick-chats: token bucket (burst, then one per refill interval). */
  pingBurst: 3,
  pingRefillMs: 2_500,
  /** How long a world ping marker lives on the receiving clients. */
  pingLifetimeMs: 6_000,
  /** Longest place REFERENCE of 'race-you' / 'meet-at' (see isPlaceRef) — and the cap on the name a client shows for it. */
  argMaxLen: 40,
  /** Horizontal coordinates accepted for a ping (generous: largest zone is +-900 m). */
  coordMax: 2_000,
  heightMin: -100,
  heightMax: 600,
  seatIdMaxLen: 80,
  sitMinIntervalMs: 250,
  /** Encoded appearance string (see encodeAppearance). */
  appearanceMaxLen: 64,
  appearanceMinIntervalMs: 500,
  /** Proximity chat bubbles: text is cut to this many characters. */
  bubbleMaxLen: 90,
} as const;

// ---------------------------------------------------------------- appearance (compact wire form)
export const APPEARANCE_VERSION = 1;
/** Stylised, deliberately non-realistic "body tone" palette (index 0 is the base avatar's default). */
export const TONE_PALETTE = ['#e0b592', '#f3d9c0', '#c98f62', '#8f5a3c', '#5c3a28', '#9fb8d8', '#b9d6a8', '#d9b8e6', '#f2c14e', '#9aa3ad'] as const;
export const HAIR_PALETTE = ['#3a2a1e', '#15120f', '#7a4a22', '#c9a15a', '#e8e2d2', '#b5432e', '#2774ae', '#6a4bb3', '#2f8f6a', '#e77fb0'] as const;
export const TOP_IDS = ['tee', 'hoodie', 'jacket', 'varsity', 'vest', 'stripe-tee'] as const;
export const BOTTOM_IDS = ['pants', 'shorts', 'joggers'] as const;
export const PACK_IDS = ['none', 'daypack', 'satchel', 'drawstring', 'roll-top'] as const;
/** Free hats first; ids starting with "acc-" are quest rewards (shared/quests catalog, slot 'accessory'). */
export const HAT_IDS = ['none', 'beanie', 'cap', 'visor', 'grad-cap', 'headphones',
  'acc-viewfinder', 'acc-scantron-crown', 'acc-foam-paw', 'acc-desk-fort', 'acc-cardboard-box', 'acc-hard-hat-lamp', 'acc-compass-beanie'] as const;
export const GLASSES_IDS = ['none', 'round', 'square', 'shades'] as const;
export type TopId = (typeof TOP_IDS)[number];
export type BottomId = (typeof BOTTOM_IDS)[number];
export type PackId = (typeof PACK_IDS)[number];
export type HatId = (typeof HAT_IDS)[number];
export type GlassesId = (typeof GLASSES_IDS)[number];

export interface Appearance {
  v: typeof APPEARANCE_VERSION;
  /** Main colour (top). '#rrggbb', lower case. Same meaning as PlayerState.color. */
  body: string;
  /** Secondary colour: trim, sleeves, bottoms, hat accents. */
  secondary: string;
  /** Index into TONE_PALETTE / HAIR_PALETTE. */
  tone: number;
  hair: number;
  top: TopId;
  bottom: BottomId;
  pack: PackId;
  hat: HatId;
  glasses: GlassesId;
}

export const DEFAULT_APPEARANCE: Appearance = Object.freeze({
  v: APPEARANCE_VERSION, body: '#2774ae', secondary: '#ffd100', tone: 0, hair: 0, top: 'tee', bottom: 'pants', pack: 'none', hat: 'none', glasses: 'none',
}) as Appearance;

const HEX6 = /^[0-9a-f]{6}$/;
const idx = (v: unknown, n: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < n ? v : null);

/** True when the hat is a quest reward that needs `isUnlocked(id)` on the wearer's client. */
export function isRewardPiece(id: string): boolean { return id.startsWith('acc-'); }

/** Normalise '#RGB' / '#RRGGBB' / 'rrggbb' to '#rrggbb'; null when it is not a colour. */
export function normalizeHex(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  let s = v.trim().toLowerCase();
  if (s.startsWith('#')) s = s.slice(1);
  if (/^[0-9a-f]{3}$/.test(s)) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
  return HEX6.test(s) ? '#' + s : null;
}

/**
 * Compact wire / storage form: "1.2774ae.ffd100.0.0.1.0.2.3.1" =
 * version . body . secondary . tone . hair . top . bottom . pack . hat . glasses (indices into the *_IDS tables;
 * new ids are only ever appended, so old strings stay valid). At most SOCIAL_LIMITS.appearanceMaxLen characters.
 */
export function encodeAppearance(a: Appearance): string {
  return [a.v, a.body.slice(1), a.secondary.slice(1), a.tone, a.hair, TOP_IDS.indexOf(a.top), BOTTOM_IDS.indexOf(a.bottom),
    PACK_IDS.indexOf(a.pack), HAT_IDS.indexOf(a.hat), GLASSES_IDS.indexOf(a.glasses)].join('.');
}

/** Strict decoder: null for anything that is not a well-formed, in-bounds appearance of a known version. */
export function decodeAppearance(raw: unknown): Appearance | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > SOCIAL_LIMITS.appearanceMaxLen) return null;
  const f = raw.split('.');
  if (f.length !== 10 || f[0] !== String(APPEARANCE_VERSION)) return null;
  if (!HEX6.test(f[1]) || !HEX6.test(f[2])) return null;
  const n: number[] = [];
  for (let i = 3; i < 10; i++) { if (!/^\d{1,3}$/.test(f[i])) return null; n.push(Number(f[i])); }
  const tone = idx(n[0], TONE_PALETTE.length), hair = idx(n[1], HAIR_PALETTE.length), top = idx(n[2], TOP_IDS.length),
    bottom = idx(n[3], BOTTOM_IDS.length), pack = idx(n[4], PACK_IDS.length), hat = idx(n[5], HAT_IDS.length), glasses = idx(n[6], GLASSES_IDS.length);
  if (tone === null || hair === null || top === null || bottom === null || pack === null || hat === null || glasses === null) return null;
  return { v: APPEARANCE_VERSION, body: '#' + f[1], secondary: '#' + f[2], tone, hair, top: TOP_IDS[top], bottom: BOTTOM_IDS[bottom],
    pack: PACK_IDS[pack], hat: HAT_IDS[hat], glasses: GLASSES_IDS[glasses] };
}

// ---------------------------------------------------------------- text
/**
 * Make free text safe to relay: control characters and markup brackets removed, whitespace collapsed, trimmed,
 * cut to `max` characters (with an ellipsis). Renderers must still use textContent / canvas text, never innerHTML.
 */
export function sanitizeSocialText(text: unknown, max: number): string {
  if (typeof text !== 'string') return '';
  let s = '';
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c < 0x20 || (c >= 0x7f && c < 0xa0) || c === 0x200b || c === 0x200e || c === 0x200f || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)) { s += ' '; continue; }
    if (ch === '<' || ch === '>') continue;
    s += ch;
  }
  s = s.replace(/\s+/g, ' ').trim();
  const chars = [...s];
  return chars.length > max ? chars.slice(0, Math.max(0, max - 1)).join('').trimEnd() + '…' : s;
}

// ---------------------------------------------------------------- frames
export type Vec3Tuple = [number, number, number];

export type C2SSocial =
  /** Start an emote (`ts` = sender's estimate of the server clock at the first frame) or cancel with id null. */
  | { t: 'social:emote'; id: EmoteId | null; ts: number }
  /**
   * Quick-chat phrase and/or world ping marker. At least one of `phrase`, `p`. `arg` only for race-you / meet-at:
   * a place REFERENCE (isPlaceRef), never text — every client looks the name up in its own world data, so nothing a
   * sender types can reach another player's screen. An arg that is not a reference is dropped (the phrase is kept).
   */
  /** `space` = the sender's interior id when `p` is in interior coordinates (omit outdoors). */
  | { t: 'social:ping'; phrase?: QuickChatId; arg?: string; p?: Vec3Tuple; space?: string }
  /** Encoded appearance (encodeAppearance). */
  | { t: 'social:appearance'; a: string }
  /** Sit on a seat (id from the seat descriptor) or stand up (null). */
  | { t: 'social:sit'; seat: string | null };

export interface SocialPlayerState { id: string; a?: string; seat?: string; emote?: { id: EmoteId; ts: number } }

export type S2CSocial =
  | { t: 'social:emote'; from: string; id: EmoteId | null; ts: number }      // ts in server time
  | { t: 'social:ping'; from: string; name: string; zone: ZoneId; phrase?: QuickChatId; arg?: string; p?: Vec3Tuple; space?: string; ts: number }
  | { t: 'social:appearance'; from: string; a: string }
  | { t: 'social:sit'; from: string; seat: string | null }
  /** Sent to a player when they join: everybody's appearance, seat and running looped emote. */
  | { t: 'social:state'; players: SocialPlayerState[] }
  | { t: 'social:denied'; what: 'emote' | 'ping' | 'appearance' | 'sit'; reason: 'rate' | 'taken' | 'invalid' };

const C2S_TYPES = new Set(['social:emote', 'social:ping', 'social:appearance', 'social:sit']);
/** True when a decoded frame's `t` belongs to this protocol (so the hub can route it here). */
export function isC2SSocialType(t: unknown): boolean { return typeof t === 'string' && C2S_TYPES.has(t); }

const fin = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
export function isEmoteId(v: unknown): v is EmoteId { return typeof v === 'string' && (EMOTE_IDS as readonly string[]).includes(v); }
export function isQuickChatId(v: unknown): v is QuickChatId { return typeof v === 'string' && (QUICK_CHAT_IDS as readonly string[]).includes(v); }
/** Phrases that name a place (sent as a place reference, see isPlaceRef). */
export function quickChatTakesArg(id: QuickChatId): boolean { return id === 'race-you' || id === 'meet-at'; }
const SEAT_ID = /^[A-Za-z0-9_:\/.\-#]+$/;
const PLACE_REF = /^[lbp]:[A-Za-z0-9_:\/.\-#]+$/;
export type PlaceRefKind = 'l' | 'b' | 'p';
/** Wire form of a place: 'l:<landmark id>', 'b:<building id>' or 'p:<POI id>' (null when the id cannot be sent). */
export function placeRef(kind: PlaceRefKind, id: string): string | null { const r = `${kind}:${id}`; return isPlaceRef(r) ? r : null; }
/** True for a well-formed place reference. It says nothing about whether the place exists: receivers resolve it. */
export function isPlaceRef(v: unknown): v is string { return typeof v === 'string' && v.length <= SOCIAL_LIMITS.argMaxLen && PLACE_REF.test(v); }

/**
 * Strict decoder for client -> server social frames. Returns a clean copy (unknown fields dropped, text
 * sanitised, coordinates rounded to centimetres) or null when the frame is not a valid social message.
 */
export function parseC2SSocial(raw: unknown): C2SSocial | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  switch (m.t) {
    case 'social:emote': {
      if (!(m.id === null || isEmoteId(m.id))) return null;
      if (!fin(m.ts, 0, 8.64e15)) return null;
      return { t: 'social:emote', id: m.id, ts: Math.round(m.ts) };
    }
    case 'social:ping': {
      const out: C2SSocial = { t: 'social:ping' };
      if (m.phrase !== undefined) { if (!isQuickChatId(m.phrase)) return null; out.phrase = m.phrase; }
      // a place reference only; anything else (free text from a modified client) is dropped, the phrase stays
      if (out.phrase && quickChatTakesArg(out.phrase) && isPlaceRef(m.arg)) out.arg = m.arg;
      if (m.p !== undefined && m.p !== null) {
        const p = m.p;
        if (!Array.isArray(p) || p.length !== 3 || !fin(p[0], -SOCIAL_LIMITS.coordMax, SOCIAL_LIMITS.coordMax)
          || !fin(p[1], SOCIAL_LIMITS.heightMin, SOCIAL_LIMITS.heightMax) || !fin(p[2], -SOCIAL_LIMITS.coordMax, SOCIAL_LIMITS.coordMax)) return null;
        out.p = [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100, Math.round(p[2] * 100) / 100];
      }
      if (m.space !== undefined && m.space !== null) {
        if (typeof m.space !== 'string' || m.space.length === 0 || m.space.length > SOCIAL_LIMITS.seatIdMaxLen || !SEAT_ID.test(m.space)) return null;
        if (out.p) out.space = m.space;
      }
      return out.phrase || out.p ? out : null;
    }
    case 'social:appearance': {
      const a = decodeAppearance(m.a);
      return a ? { t: 'social:appearance', a: encodeAppearance(a) } : null;
    }
    case 'social:sit': {
      if (m.seat === null) return { t: 'social:sit', seat: null };
      if (typeof m.seat !== 'string' || m.seat.length === 0 || m.seat.length > SOCIAL_LIMITS.seatIdMaxLen || !SEAT_ID.test(m.seat)) return null;
      return { t: 'social:sit', seat: m.seat };
    }
    default: return null;
  }
}

// ---------------------------------------------------------------- rate limiting
/** Token bucket (pure; time is passed in). `take` returns false when the action must be dropped. */
export class TokenBucket {
  private tokens: number;
  private last = -Infinity;
  constructor(private readonly burst: number, private readonly refillMs: number) { this.tokens = burst; }
  take(now: number): boolean {
    if (!Number.isFinite(now)) return false;     // a broken clock must not turn the limiter off
    if (this.last !== -Infinity) this.tokens = Math.min(this.burst, this.tokens + Math.max(0, now - this.last) / this.refillMs);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
  /** ms until the next token (0 when one is available now). */
  waitMs(now: number): number {
    const t = this.last === -Infinity ? this.burst : Math.min(this.burst, this.tokens + Math.max(0, now - this.last) / this.refillMs);
    return t >= 1 ? 0 : Math.ceil((1 - t) * this.refillMs);
  }
}

// ---------------------------------------------------------------- server-side room state (pure reducer)
/** Emotes that keep running until cancelled (late joiners are told about them). */
export const LOOPING_EMOTES: ReadonlySet<EmoteId> = new Set<EmoteId>(['dance-shuffle', 'dance-bounce', 'sit']);

interface RoomPlayer { a?: string; seat?: string; emote?: { id: EmoteId; ts: number }; emoting?: boolean; lastEmote: number; lastSit: number; lastAppearance: number; pings: TokenBucket }
export interface SocialOut { broadcast: S2CSocial[]; reply: S2CSocial[] }

/**
 * Everything the server has to remember for the social features. Seat ids are namespaced by the client
 * ("<zone>|<interior or ->|<seat id>"), so one map is enough. Pure: no timers, no I/O.
 */
export class SocialRoom {
  private players = new Map<string, RoomPlayer>();
  private seats = new Map<string, string>();   // seat id -> player id

  private player(id: string): RoomPlayer {
    let p = this.players.get(id);
    if (!p) { p = { lastEmote: -Infinity, lastSit: -Infinity, lastAppearance: -Infinity, pings: new TokenBucket(SOCIAL_LIMITS.pingBurst, SOCIAL_LIMITS.pingRefillMs) }; this.players.set(id, p); }
    return p;
  }

  seatOwner(seat: string): string | null { return this.seats.get(seat) ?? null; }

  snapshotFor(excludeId?: string): S2CSocial {
    const players: SocialPlayerState[] = [];
    for (const [id, p] of this.players) {
      if (id === excludeId || (!p.a && !p.seat && !p.emote)) continue;
      const s: SocialPlayerState = { id };
      if (p.a) s.a = p.a;
      if (p.seat) s.seat = p.seat;
      if (p.emote) s.emote = { ...p.emote };
      players.push(s);
    }
    return { t: 'social:state', players };
  }

  /** `msg` must come from parseC2SSocial. `zone` is the sender's current zone (pings are zone-scoped). */
  handle(id: string, name: string, zone: ZoneId, msg: C2SSocial, now: number): SocialOut {
    const out: SocialOut = { broadcast: [], reply: [] };
    const p = this.player(id);
    switch (msg.t) {
      case 'social:emote': {
        if (msg.id === null) {
          // one cancel per start: a cancel with nothing running is dropped silently (no broadcast amplification)
          if (!p.emoting) break;
          p.emoting = false; delete p.emote;
          out.broadcast.push({ t: 'social:emote', from: id, id: null, ts: now });
          break;
        }
        if (now - p.lastEmote < SOCIAL_LIMITS.emoteMinIntervalMs) { out.reply.push({ t: 'social:denied', what: 'emote', reason: 'rate' }); break; }
        p.lastEmote = now; p.emoting = true;
        const ts = Math.abs(msg.ts - now) <= SOCIAL_LIMITS.emoteMaxSkewMs ? msg.ts : now;
        if (LOOPING_EMOTES.has(msg.id)) p.emote = { id: msg.id, ts }; else delete p.emote;
        out.broadcast.push({ t: 'social:emote', from: id, id: msg.id, ts });
        break;
      }
      case 'social:ping': {
        if (!p.pings.take(now)) { out.reply.push({ t: 'social:denied', what: 'ping', reason: 'rate' }); break; }
        const b: S2CSocial = { t: 'social:ping', from: id, name, zone, ts: now };
        if (msg.phrase) b.phrase = msg.phrase;
        if (msg.arg) b.arg = msg.arg;
        if (msg.p) b.p = msg.p;
        if (msg.p && msg.space) b.space = msg.space;
        out.broadcast.push(b);
        break;
      }
      case 'social:appearance': {
        if (now - p.lastAppearance < SOCIAL_LIMITS.appearanceMinIntervalMs) { out.reply.push({ t: 'social:denied', what: 'appearance', reason: 'rate' }); break; }
        p.lastAppearance = now;
        p.a = msg.a;
        out.broadcast.push({ t: 'social:appearance', from: id, a: msg.a });
        break;
      }
      case 'social:sit': {
        if (msg.seat === null) {
          if (p.seat) { this.seats.delete(p.seat); delete p.seat; out.broadcast.push({ t: 'social:sit', from: id, seat: null }); }
          break;
        }
        if (now - p.lastSit < SOCIAL_LIMITS.sitMinIntervalMs) { out.reply.push({ t: 'social:denied', what: 'sit', reason: 'rate' }); break; }
        p.lastSit = now;
        const owner = this.seats.get(msg.seat);
        if (owner !== undefined && owner !== id) { out.reply.push({ t: 'social:denied', what: 'sit', reason: 'taken' }); break; }
        if (p.seat && p.seat !== msg.seat) this.seats.delete(p.seat);
        p.seat = msg.seat;
        this.seats.set(msg.seat, id);
        out.broadcast.push({ t: 'social:sit', from: id, seat: msg.seat });
        break;
      }
    }
    return out;
  }

  /** Player disconnected: frees the seat. Returns the frames to broadcast. */
  leave(id: string): S2CSocial[] {
    const p = this.players.get(id);
    if (!p) return [];
    this.players.delete(id);
    if (!p.seat) return [];
    this.seats.delete(p.seat);
    return [{ t: 'social:sit', from: id, seat: null }];
  }
}
