// Friends on the map (pure): markers for other players on the minimap / full map, a "meet up" waypoint that
// follows a player's live position at 1 Hz, whereabouts text, and a local favourites list (by name; no accounts).
import type { PlayerState, ZoneId } from '../../../shared/types.ts';
import { sanitizeSocialText } from '../../../shared/social.ts';
import { safeLocalStorage, type StorageLike } from './appearance.ts';

export interface Viewer { zone: ZoneId; interior: string | null; pos: readonly [number, number, number]; playerId?: string | null }

/** Lookups the integrator injects (all optional; sensible fallbacks). */
export interface WorldLookup {
  /** Display name of a building, e.g. "Boelter Hall". */
  buildingName?: (zone: ZoneId, buildingId: string) => string | null;
  /** Storey number (as shown in the HUD) for a player indoors, from the building and the player's height. */
  floorOf?: (zone: ZoneId, buildingId: string, y: number) => number | null;
  /** Exterior point to navigate to for a building (its entrance), zone coordinates. */
  entranceOf?: (zone: ZoneId, buildingId: string) => { x: number; z: number } | null;
  zoneName?: (zone: ZoneId) => string;
  /** Name of a classroom / room id. */
  roomName?: (roomId: string) => string | null;
}

const ZONE_NAMES: Record<string, string> = { ucla: 'UCLA campus', rosebowl: 'the Rose Bowl' };
const zoneName = (z: ZoneId, w?: WorldLookup): string => w?.zoneName?.(z) ?? ZONE_NAMES[z as string] ?? String(z);

export function normalizeName(name: string): string { return sanitizeSocialText(name, 24).toLowerCase(); }

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const;
/** Compass word for the direction from (0,0) to (dx, dz); north is -z, east is +x. */
export function compassWord(dx: number, dz: number): string {
  const a = Math.atan2(dx, -dz);                 // 0 = north, clockwise
  return COMPASS[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8];
}

export function formatDistance(m: number): string {
  if (m < 10) return 'right here';
  if (m < 1000) return `${Math.round(m / 5) * 5} m`;
  return `${(m / 1000).toFixed(1)} km`;
}

/** "Alice is inside Boelter Hall, floor 3" / "Alice is 120 m north-east" / "Alice is at the Rose Bowl". */
export function describeWhereabouts(p: PlayerState, viewer: Viewer, world?: WorldLookup): string {
  const name = sanitizeSocialText(p.name, 24) || 'Player';
  const elsewhere = p.zone !== viewer.zone ? ` (${zoneName(p.zone, world)})` : '';
  if (p.interior) {
    if (p.interior.startsWith('bus')) return `${name} is on the bus`;
    const b = world?.buildingName?.(p.zone, p.interior) ?? null;
    const floor = world?.floorOf?.(p.zone, p.interior, p.p[1]) ?? null;
    const room = p.room ? world?.roomName?.(p.room) ?? null : null;
    let s = `${name} is inside ${b ?? 'a building'}`;
    if (floor !== null) s += `, floor ${floor}`;
    if (room) s += `, ${room}`;
    return s + elsewhere;
  }
  if (p.zone !== viewer.zone) return `${name} is at ${zoneName(p.zone, world)}`;
  const dx = p.p[0] - viewer.pos[0], dz = p.p[2] - viewer.pos[2], d = Math.hypot(dx, dz);
  return d < 10 ? `${name} is right here` : `${name} is ${formatDistance(d)} ${compassWord(dx, dz)}`;
}

export interface FriendMarker {
  id: string; name: string; color: string;
  zone: ZoneId;
  /** Zone coordinates to draw at: the player's position, or the building entrance when they are indoors. */
  x: number; z: number;
  sameZone: boolean; indoors: boolean; favourite: boolean;
  distance: number;      // metres from the viewer (Infinity in another zone)
  /** Name-tag text for the full map; `detail` for a tooltip / list row. */
  label: string; detail: string;
  /** Draw priority: favourites and nearby players first. */
  rank: number;
}

/**
 * Markers for every other player. Players in another zone are returned too (sameZone false) so a list can show
 * them; map drawing should skip those. Sorted: favourites first, then by distance, then by name.
 */
export function friendMarkers(players: Iterable<PlayerState>, viewer: Viewer, isFavourite: (name: string) => boolean = () => false, world?: WorldLookup): FriendMarker[] {
  const out: FriendMarker[] = [];
  for (const p of players) {
    if (viewer.playerId && p.id === viewer.playerId) continue;
    const sameZone = p.zone === viewer.zone;
    const indoors = p.interior !== null;
    let x = p.p[0], z = p.p[2];
    if (indoors && p.interior) { const e = world?.entranceOf?.(p.zone, p.interior); if (e) { x = e.x; z = e.z; } }
    const distance = sameZone ? Math.hypot(x - viewer.pos[0], z - viewer.pos[2]) : Infinity;
    const name = sanitizeSocialText(p.name, 24) || 'Player';
    const favourite = isFavourite(p.name);
    out.push({ id: p.id, name, color: p.color, zone: p.zone, x, z, sameZone, indoors, favourite, distance,
      label: favourite ? `★ ${name}` : name, detail: describeWhereabouts(p, viewer, world), rank: 0 });
  }
  out.sort((a, b) => Number(b.favourite) - Number(a.favourite) || a.distance - b.distance || a.name.localeCompare(b.name));
  out.forEach((m, i) => { m.rank = i; });
  return out;
}

/** Which markers get a name label on a map of `radius` metres around the viewer (minimap: few; full map: all in zone). */
export function labelledMarkers(markers: readonly FriendMarker[], radius: number, max: number): FriendMarker[] {
  return markers.filter((m) => m.sameZone && (m.distance <= radius || m.favourite)).slice(0, max);
}

// ---------------------------------------------------------------- meet-up waypoint
/** Structurally compatible with core/events.ts Waypoint. */
export interface MeetWaypoint { x: number; z: number; label: string; zone: ZoneId; buildingId?: string; floor?: number }
export type MeetStatus = 'idle' | 'following' | 'arrived' | 'lost';
export interface MeetUpdate {
  status: MeetStatus;
  /** Set when the waypoint must be (re)sent to the game: at most once per second while following; null = clear it. */
  waypoint?: MeetWaypoint | null;
  /** One-line status for a toast / HUD. */
  text?: string;
}

export const MEET_INTERVAL_MS = 1000;
export const MEET_ARRIVE_M = 4;
export const MEET_LOST_MS = 15_000;
const MEET_MIN_MOVE = 1.5;

/**
 * "Meet up" with a player: produces a waypoint that follows them. Call update() every frame (cheap) or at any
 * rate; it only emits a waypoint when a second has passed AND the target moved, changed building or zone.
 */
export class MeetUp {
  targetId: string | null = null;
  targetName = '';
  private lastEmit = -Infinity;
  private lastSeen = 0;
  private last: MeetWaypoint | null = null;

  get active(): boolean { return this.targetId !== null; }

  start(target: Pick<PlayerState, 'id' | 'name'>, nowMs: number): void {
    this.targetId = target.id; this.targetName = sanitizeSocialText(target.name, 24) || 'Player';
    this.lastEmit = -Infinity; this.lastSeen = nowMs; this.last = null;
  }
  /** Stop following. Returns the update to apply (clears the waypoint). */
  stop(): MeetUpdate {
    const was = this.targetId !== null;
    this.targetId = null; this.last = null;
    return was ? { status: 'idle', waypoint: null } : { status: 'idle' };
  }

  /** Waypoint for a target right now (pure helper, also used by update). */
  static waypointFor(p: PlayerState, viewer: Viewer, world?: WorldLookup): MeetWaypoint {
    const name = sanitizeSocialText(p.name, 24) || 'Player';
    if (p.interior && !p.interior.startsWith('bus')) {
      const e = world?.entranceOf?.(p.zone, p.interior) ?? null;
      const b = world?.buildingName?.(p.zone, p.interior) ?? null;
      const floor = world?.floorOf?.(p.zone, p.interior, p.p[1]) ?? null;
      const w: MeetWaypoint = { x: e?.x ?? p.p[0], z: e?.z ?? p.p[2], zone: p.zone, buildingId: p.interior,
        label: `${name} · ${b ?? 'indoors'}${floor !== null ? `, floor ${floor}` : ''}` };
      if (floor !== null) w.floor = floor;
      return w;
    }
    return { x: p.p[0], z: p.p[2], zone: p.zone, label: p.zone !== viewer.zone ? `${name} · ${zoneName(p.zone, world)}` : name };
  }

  update(nowMs: number, players: ReadonlyMap<string, PlayerState> | ((id: string) => PlayerState | undefined), viewer: Viewer, world?: WorldLookup): MeetUpdate {
    if (this.targetId === null) return { status: 'idle' };
    const p = typeof players === 'function' ? players(this.targetId) : players.get(this.targetId);
    if (!p) {
      if (nowMs - this.lastSeen < MEET_LOST_MS) return { status: 'following' };
      const name = this.targetName;
      this.targetId = null; this.last = null;
      return { status: 'lost', waypoint: null, text: `${name} left` };
    }
    this.lastSeen = nowMs;
    const sameSpace = p.zone === viewer.zone && (p.interior ?? null) === (viewer.interior ?? null);
    if (sameSpace && Math.hypot(p.p[0] - viewer.pos[0], p.p[2] - viewer.pos[2]) <= MEET_ARRIVE_M && Math.abs(p.p[1] - viewer.pos[1]) < 3) {
      const name = this.targetName;
      this.targetId = null; this.last = null;
      return { status: 'arrived', waypoint: null, text: `You met up with ${name}` };
    }
    if (nowMs - this.lastEmit < MEET_INTERVAL_MS) return { status: 'following' };
    const w = MeetUp.waypointFor(p, viewer, world);
    const l = this.last;
    if (l && l.zone === w.zone && l.buildingId === w.buildingId && l.floor === w.floor && l.label === w.label && Math.hypot(l.x - w.x, l.z - w.z) < MEET_MIN_MOVE) return { status: 'following' };
    const first = l === null;
    this.last = w; this.lastEmit = nowMs;
    return first || l.zone !== w.zone || l.buildingId !== w.buildingId || l.floor !== w.floor
      ? { status: 'following', waypoint: w, text: describeWhereabouts(p, viewer, world) }
      : { status: 'following', waypoint: w };
  }
}

// ---------------------------------------------------------------- favourites (local only)
export const FAVOURITES_STORAGE_KEY = 'ucw.social.favourites';
export const FAVOURITES_MAX = 50;

export class Favourites {
  private names = new Map<string, string>();   // normalised -> display

  constructor(private storage: StorageLike | null = safeLocalStorage()) { this.load(); }

  private load(): void {
    try {
      const raw = this.storage?.getItem(FAVOURITES_STORAGE_KEY);
      if (!raw) return;
      const o = JSON.parse(raw) as { v?: unknown; names?: unknown };
      if (o.v !== 1 || !Array.isArray(o.names)) return;
      for (const n of o.names) { if (typeof n !== 'string') continue; const k = normalizeName(n); if (k && this.names.size < FAVOURITES_MAX) this.names.set(k, sanitizeSocialText(n, 24)); }
    } catch { /* corrupt: start empty */ }
  }
  private save(): void { try { this.storage?.setItem(FAVOURITES_STORAGE_KEY, JSON.stringify({ v: 1, names: this.list() })); } catch { /* quota / private mode */ } }

  has = (name: string): boolean => this.names.has(normalizeName(name));
  list(): string[] { return [...this.names.values()].sort((a, b) => a.localeCompare(b)); }
  get size(): number { return this.names.size; }
  add(name: string): boolean {
    const k = normalizeName(name);
    if (!k || this.names.has(k) || this.names.size >= FAVOURITES_MAX) return false;
    this.names.set(k, sanitizeSocialText(name, 24)); this.save();
    return true;
  }
  remove(name: string): boolean { const ok = this.names.delete(normalizeName(name)); if (ok) this.save(); return ok; }
  toggle(name: string): boolean { if (this.has(name)) { this.remove(name); return false; } return this.add(name); }
}
