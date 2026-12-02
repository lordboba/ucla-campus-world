// Where the play statistics live. Two stores with one interface:
//   * SqlStatsStore: the Durable Object's SQLite (worker.ts, the live site). Survives restarts and redeploys.
//   * MemoryStatsStore: the Node server (server.ts) and tests. Starts empty on every restart.
// Every call is synchronous (the Durable Object SQL API is), so the tracker never awaits.

export type Device = 'mobile' | 'tablet' | 'desktop' | 'unknown';

/** One visit: from a player's 'join' until their socket closes. Saved when it opens, every few minutes, and when it ends. */
export interface SessionRow {
  /** Random, unique per visit. */
  id: string;
  /** Anonymous visitor id: the browser's random id (C2S join `vid`), or a salted hash of address + browser for old clients. */
  vid: string;
  /** Display name chosen on the start screen (public in game anyway). */
  name: string;
  started: number;
  /** Last time the visit was known to be alive (epoch ms). For an ended visit: when it ended. */
  lastSeen: number;
  /** Metres moved on foot (or by bus) and on the Bruin Bear, inside one space; jumps between spaces don't count. */
  walkM: number;
  bearM: number;
  /** Zones visited (ucla, rosebowl, jrs) and building interiors entered, in first-visit order. */
  zones: string[];
  buildings: string[];
  /** Counts of things done: emote:<id>, chat, sit, outfit, bus, teleport, quest:<id>, played:<activity>, won:<activity>, mini:<board>, rush:win. */
  events: Record<string, number>;
  device: Device;
  /** ISO country code from Cloudflare (null on the Node server). */
  country: string | null;
}

export interface PresenceRow {
  /** Epoch minute (ms / 60 000, floored). */
  minute: number;
  /** Most players online at once during that minute. Minutes with nobody online have no row. */
  players: number;
}

export interface StatsStore {
  saveSession(s: SessionRow): void;
  /** Raise the minute's peak to `players` (never lowers it). */
  notePresence(minute: number, players: number): void;
  /** Visits still alive at or after `since` (epoch ms). */
  sessions(since: number): SessionRow[];
  presence(sinceMinute: number): PresenceRow[];
  /** Every visitor's first visit (epoch ms), across all time: tells new visitors from returning ones. */
  firstSeen(): Map<string, number>;
}

export class MemoryStatsStore implements StatsStore {
  private readonly rows = new Map<string, SessionRow>();
  private readonly mins = new Map<number, number>();
  saveSession(s: SessionRow): void { this.rows.set(s.id, cloneRow(s)); }
  notePresence(minute: number, players: number): void { this.mins.set(minute, Math.max(this.mins.get(minute) ?? 0, players)); }
  sessions(since: number): SessionRow[] { return [...this.rows.values()].filter((r) => r.lastSeen >= since).map(cloneRow); }
  presence(sinceMinute: number): PresenceRow[] {
    return [...this.mins].filter(([m]) => m >= sinceMinute).sort((a, b) => a[0] - b[0]).map(([minute, players]) => ({ minute, players }));
  }
  firstSeen(): Map<string, number> {
    const out = new Map<string, number>();
    for (const r of this.rows.values()) out.set(r.vid, Math.min(out.get(r.vid) ?? Infinity, r.started));
    return out;
  }
}

/** The slice of the Durable Object SQL API (ctx.storage.sql) the store uses; node:sqlite is adapted to it in tests. */
export interface SqlLike {
  exec(query: string, ...bindings: (string | number | null)[]): { toArray(): Record<string, unknown>[] };
}

/**
 * Durable Object SQLite. Tables are created on first use; add columns with ALTER TABLE ... ADD COLUMN guarded the
 * same way, never by editing these statements in a way old data can't follow.
 */
export class SqlStatsStore implements StatsStore {
  constructor(private readonly sql: SqlLike) {
    sql.exec(`CREATE TABLE IF NOT EXISTS stats_sessions (
      id TEXT PRIMARY KEY, vid TEXT NOT NULL, name TEXT NOT NULL, started INTEGER NOT NULL, last_seen INTEGER NOT NULL,
      walk_m REAL NOT NULL, bear_m REAL NOT NULL, zones TEXT NOT NULL, buildings TEXT NOT NULL, events TEXT NOT NULL,
      device TEXT NOT NULL, country TEXT)`);
    sql.exec('CREATE TABLE IF NOT EXISTS stats_presence (minute INTEGER PRIMARY KEY, players INTEGER NOT NULL)');
  }

  saveSession(s: SessionRow): void {
    this.sql.exec(
      `INSERT INTO stats_sessions (id, vid, name, started, last_seen, walk_m, bear_m, zones, buildings, events, device, country)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, last_seen = excluded.last_seen, walk_m = excluded.walk_m,
         bear_m = excluded.bear_m, zones = excluded.zones, buildings = excluded.buildings, events = excluded.events`,
      s.id, s.vid, s.name, s.started, s.lastSeen, round1(s.walkM), round1(s.bearM),
      JSON.stringify(s.zones), JSON.stringify(s.buildings), JSON.stringify(s.events), s.device, s.country,
    ).toArray();
  }

  notePresence(minute: number, players: number): void {
    this.sql.exec(
      'INSERT INTO stats_presence (minute, players) VALUES (?, ?) ON CONFLICT(minute) DO UPDATE SET players = max(players, excluded.players)',
      minute, players,
    ).toArray();
  }

  sessions(since: number): SessionRow[] {
    return this.sql.exec('SELECT * FROM stats_sessions WHERE last_seen >= ?', since).toArray().map((r) => ({
      id: String(r.id), vid: String(r.vid), name: String(r.name), started: Number(r.started), lastSeen: Number(r.last_seen),
      walkM: Number(r.walk_m), bearM: Number(r.bear_m),
      zones: parseJson(r.zones, []), buildings: parseJson(r.buildings, []), events: parseJson(r.events, {}),
      device: String(r.device) as Device, country: r.country === null || r.country === undefined ? null : String(r.country),
    }));
  }

  presence(sinceMinute: number): PresenceRow[] {
    return this.sql.exec('SELECT minute, players FROM stats_presence WHERE minute >= ? ORDER BY minute', sinceMinute).toArray()
      .map((r) => ({ minute: Number(r.minute), players: Number(r.players) }));
  }

  firstSeen(): Map<string, number> {
    const out = new Map<string, number>();
    for (const r of this.sql.exec('SELECT vid, MIN(started) AS first FROM stats_sessions GROUP BY vid').toArray()) out.set(String(r.vid), Number(r.first));
    return out;
  }
}

function cloneRow(r: SessionRow): SessionRow {
  return { ...r, zones: [...r.zones], buildings: [...r.buildings], events: { ...r.events } };
}
const round1 = (x: number): number => Math.round(x * 10) / 10;
function parseJson<T>(v: unknown, fallback: T): T {
  try { return typeof v === 'string' ? JSON.parse(v) as T : fallback; } catch { return fallback; }
}
