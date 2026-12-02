// Play statistics: who is on, for how long, and what they do. The Hub reports joins, leaves, accepted movement and
// the outbound messages of accepted actions (emotes, finished games ...); the tracker turns them into visit rows and a
// per-minute "players online" series in a StatsStore. Report: stats/report.ts, served at /stats (stats/http.ts).
//
// Privacy: no address or user agent is stored. A visitor is the random id their browser keeps (C2S join `vid`), or,
// for a client too old to send one, a hash of address + browser salted with a random value that lives only as long
// as this tracker. The device class (phone / tablet / desktop) and Cloudflare's country code are kept per visit.
import type { Device, SessionRow, StatsStore } from './store.ts';
import { buildReport, type Report } from './report.ts';

/** What the transport knows about a connection (server.ts / room.ts fill it in). */
export interface ConnInfo {
  ip?: string;
  userAgent?: string;
  /** ISO country code (Cloudflare request.cf.country). */
  country?: string;
}

export interface StatsTrackerOptions {
  store: StatsStore;
  now: () => number;
  random?: () => number;
  /** One JSON line per visit start and end (Cloudflare Workers Logs / the Node server log). */
  log?: (line: string) => void;
  /** Open visits are saved this often (default 5 min), so a crash or redeploy loses at most that much of them. */
  flushMs?: number;
  /** Building name of a Building.id, for the report (worldData.ts worldBuildingNames). */
  placeName?: (id: string) => string | undefined;
}

/** A single movement report further than this from the last one is a jump (bad network, respawn), not travel. */
const MAX_STEP_M = 25;
/** A report is reused for this long (the online count in it stays live). */
const REPORT_CACHE_MS = 60_000;
/** Bounds on what one visit can record. */
const MAX_PLACES = 200, MAX_EVENT_KINDS = 100;

interface Live {
  row: SessionRow;
  pos: { zone: string; interior: string | null; x: number; z: number } | null;
}

export class StatsTracker {
  private readonly store: StatsStore;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly log: (line: string) => void;
  private readonly flushMs: number;
  private readonly placeName: (id: string) => string | undefined;
  private readonly live = new Map<string, Live>();
  private readonly salt: string;
  private minute = -1;
  private minuteMax = 0;
  private lastFlush: number;
  /** Recent reports by range: /stats is public and building a report over many visits takes a while (see report()). */
  private readonly reports = new Map<string, { at: number; report: Report }>();

  constructor(opts: StatsTrackerOptions) {
    this.store = opts.store;
    this.now = opts.now;
    this.random = opts.random ?? Math.random;
    this.log = opts.log ?? (() => {});
    this.flushMs = opts.flushMs ?? 5 * 60_000;
    this.placeName = opts.placeName ?? (() => undefined);
    this.salt = this.randomId();
    this.lastFlush = this.now();
  }

  get online(): number { return this.live.size; }

  join(playerId: string, name: string, vid: string | undefined, info: ConnInfo = {}): void {
    const now = this.now();
    const row: SessionRow = {
      id: this.randomId(),
      vid: vid ?? `h-${hash(`${this.salt}|${info.ip ?? ''}|${info.userAgent ?? ''}`)}`,
      name,
      started: now,
      lastSeen: now,
      walkM: 0,
      bearM: 0,
      zones: [],
      buildings: [],
      events: {},
      device: deviceOf(info.userAgent),
      country: info.country && /^[A-Z]{2}$/.test(info.country) ? info.country : null,
    };
    this.live.set(playerId, { row, pos: null });
    this.store.saveSession(row);
    this.countOnline(now);
    this.log(JSON.stringify({ stats: 'join', visitor: row.vid.slice(0, 8), device: row.device, country: row.country, online: this.live.size }));
  }

  /**
   * An accepted state report. `jumped`: the report changed space or teleported (bus, door, map teleport), so the
   * step since the last report is not travel.
   */
  move(playerId: string, s: { zone: string; interior: string | null; p: readonly number[]; m?: number }, jumped: boolean): void {
    const l = this.live.get(playerId);
    if (!l) return;
    const x = s.p[0]!, z = s.p[2]!;
    const prev = l.pos;
    if (prev && !jumped && prev.zone === s.zone && prev.interior === s.interior) {
      const d = Math.hypot(x - prev.x, z - prev.z);
      if (d <= MAX_STEP_M) { if (s.m) l.row.bearM += d; else l.row.walkM += d; }
    }
    if (!l.row.zones.includes(s.zone) && l.row.zones.length < MAX_PLACES) l.row.zones.push(s.zone);
    if (s.interior !== null && !l.row.buildings.includes(s.interior) && l.row.buildings.length < MAX_PLACES) l.row.buildings.push(s.interior);
    l.pos = { zone: s.zone, interior: s.interior, x, z };
  }

  /** Count something a player did (see SessionRow.events for the keys). */
  event(playerId: string, key: string): void {
    const ev = this.live.get(playerId)?.row.events;
    if (!ev) return;
    const k = key.slice(0, 64);
    if (ev[k] === undefined && Object.keys(ev).length >= MAX_EVENT_KINDS) return;
    ev[k] = (ev[k] ?? 0) + 1;
  }

  /**
   * An outbound server message: accepted actions show up here (a denied emote never gets broadcast). `to` is the
   * receiving player for messages sent to one player.
   */
  observe(message: object, to?: string): void {
    const msg = message as { t?: unknown } & Record<string, unknown>;
    const from = typeof msg.from === 'string' ? msg.from : null;
    switch (msg.t) {
      case 'social:emote': if (from && typeof msg.id === 'string') this.event(from, `emote:${msg.id}`); return;
      case 'social:ping': if (from) this.event(from, 'chat'); return;
      case 'social:sit': if (from && msg.seat !== null) this.event(from, 'sit'); return;
      case 'social:appearance': if (from) this.event(from, 'outfit'); return;
      case 'activity:result': {
        if (!to || typeof msg.activity !== 'string') return;
        this.event(to, `played:${msg.activity}`);
        const first = Array.isArray(msg.ranking) ? (msg.ranking[0] as { id?: unknown } | undefined) : undefined;
        if (first?.id === to) this.event(to, `won:${msg.activity}`);
        return;
      }
      case 'mini:submitted': if (to && msg.accepted === true && typeof msg.boardId === 'string') this.event(to, `mini:${msg.boardId}`); return;
      case 'rush:state': {
        const winner = (msg.game as { lastWinner?: unknown } | null | undefined)?.lastWinner;
        if (msg.event === 'round-won' && typeof winner === 'string') this.event(winner, 'rush:win');
        return;
      }
      default: return;
    }
  }

  leave(playerId: string): void {
    const l = this.live.get(playerId);
    if (!l) return;
    const now = this.now();
    this.live.delete(playerId);
    l.row.lastSeen = now;
    this.store.saveSession(l.row);
    this.countOnline(now);
    if (this.live.size === 0) this.writeMinute(); // nobody left to tick: the minute in progress is final
    this.log(JSON.stringify({
      stats: 'leave', visitor: l.row.vid.slice(0, 8), minutes: Math.round((now - l.row.started) / 6_000) / 10,
      walkedM: Math.round(l.row.walkM), bearM: Math.round(l.row.bearM), buildings: l.row.buildings.length, online: this.live.size,
    }));
  }

  /** Call often while anyone is online (the Hub's 10 Hz tick): rolls the per-minute series and saves open visits. */
  tick(): void {
    const now = this.now();
    this.countOnline(now);
    if (now - this.lastFlush >= this.flushMs) this.flush(now);
  }

  /** Save every open visit as it stands now. */
  flush(now = this.now()): void {
    this.lastFlush = now;
    for (const l of this.live.values()) { l.row.lastSeen = now; this.store.saveSession(l.row); }
    this.writeMinute();
  }

  /** The report over the last `days` days (all time when omitted), open visits included as they stand now. */
  report(days?: number): Report {
    // The report is built in the game's own thread (the Durable Object), about 7 ms per 1000 visits, so a page
    // refreshed over and over must not rebuild it every time: each range is rebuilt at most once a minute.
    const now = this.now();
    const key = String(days ?? 'all');
    const hit = this.reports.get(key);
    if (hit && now - hit.at < REPORT_CACHE_MS) return { ...hit.report, onlineNow: this.live.size };
    if (this.reports.size >= 16) this.reports.clear();
    const report = this.buildReport(days, now);
    this.reports.set(key, { at: now, report });
    return report;
  }

  private buildReport(days: number | undefined, now: number): Report {
    const since = days === undefined ? 0 : now - days * 86_400_000;
    const byId = new Map(this.store.sessions(since).map((r) => [r.id, r]));
    for (const l of this.live.values()) byId.set(l.row.id, { ...l.row, lastSeen: now });
    const presence = this.store.presence(Math.floor(since / 60_000));
    if (this.minute >= 0 && this.minuteMax > 0) {
      const cur = presence.find((p) => p.minute === this.minute);
      if (cur) cur.players = Math.max(cur.players, this.minuteMax); else presence.push({ minute: this.minute, players: this.minuteMax });
    }
    const firstSeen = this.store.firstSeen();
    for (const l of this.live.values()) firstSeen.set(l.row.vid, Math.min(firstSeen.get(l.row.vid) ?? Infinity, l.row.started));
    return buildReport({ sessions: [...byId.values()], presence, firstSeen, now, since, onlineNow: this.live.size, placeName: this.placeName });
  }

  private countOnline(now: number): void {
    const minute = Math.floor(now / 60_000);
    if (minute !== this.minute) {
      this.writeMinute();
      this.minute = minute;
      this.minuteMax = 0;
    }
    this.minuteMax = Math.max(this.minuteMax, this.live.size);
  }

  private writeMinute(): void {
    if (this.minute >= 0 && this.minuteMax > 0) this.store.notePresence(this.minute, this.minuteMax);
  }

  private randomId(): string {
    let s = '';
    for (let i = 0; i < 4; i++) s += Math.floor(this.random() * 0x100000000).toString(36).padStart(7, '0');
    return s;
  }
}

/** Phone, tablet or desktop from a User-Agent header. */
export function deviceOf(ua: string | undefined): Device {
  if (!ua) return 'unknown';
  if (/iPad|Tablet|PlayBook|Silk|Android(?!.*Mobile)/i.test(ua)) return 'tablet';
  if (/Mobi|iPhone|iPod|Android|IEMobile|Opera Mini/i.test(ua)) return 'mobile';
  return 'desktop';
}

/** 64-bit FNV-1a as hex (two 32-bit lanes); identifies, does not protect: the salt does that. */
function hash(s: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
