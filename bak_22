// Sitting (pure): seat descriptors, seats derived from bench / picnic-table / outdoor-seating POIs, nearest-free-seat
// selection, the sit/stand state machine, the seated pose and a camera hint. No three.js, no DOM.
import type { Poi, ZoneId } from '../../../shared/types.ts';
import { setNeutral, smooth, type Pose } from './pose.ts';

export type SeatKind = 'bench' | 'chair' | 'stool' | 'ground';
export interface Seat {
  /** Unique within its space (zone + interior). */
  id: string;
  /** Where the avatar's origin (feet) goes while seated: the point on the floor under the seat's front edge. */
  pos: [number, number, number];
  /** Yaw the seated avatar faces (three.js rotation.y; 0 = north / -z). */
  facing: number;
  kind?: SeatKind;
  /** Seat surface height above pos.y in metres (default 0.45; 'ground' = 0). */
  height?: number;
  /** Shown in the prompt: "Sit — <label>". */
  label?: string;
}

export const SEAT_REACH = 2.2;
export const DEFAULT_SEAT_HEIGHT = 0.45;

/** Network id of a seat: unique across zones and interiors (what C2SSocial 'social:sit' carries). */
export function seatNetId(zone: ZoneId, interior: string | null, seatId: string): string {
  return `${zone}|${interior ?? '-'}|${seatId}`.replace(/[^A-Za-z0-9_:\/.\-#|]/g, '_').replace(/\|/g, '#').slice(0, 80);
}

export interface PoiSeatOptions {
  zone: ZoneId;
  /** Ground height (absolute y) at a point; default 0. */
  groundAt?: (x: number, z: number) => number;
  /**
   * Where the prop for this POI actually stands (the POI layer aligns benches to paths): return its yaw
   * (the direction a sitter faces) and optionally a corrected position. Default: a stable hash-based yaw.
   */
  placement?: (poi: Poi) => { yaw: number; x?: number; z?: number } | null;
}

function hashYaw(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (((h >>> 0) % 8) / 8) * Math.PI * 2;
}

/** Local offset (right, forward) rotated by yaw into zone x/z. Forward at yaw 0 is -z, right is +x. */
function offset(x: number, z: number, yaw: number, right: number, fwd: number): [number, number] {
  const s = Math.sin(yaw), c = Math.cos(yaw);
  return [x + right * c - fwd * s, z - right * s - fwd * c];
}

/**
 * Seats for the street-furniture POIs of one zone: a bench seats 2 side by side, a picnic table 4 (two per side,
 * facing the table), an outdoor seating set 2 chairs facing each other. Area / line variants (seating terraces,
 * bench rows) get one seat at their centre.
 */
export function seatsFromPois(pois: readonly Poi[], opts: PoiSeatOptions): Seat[] {
  const out: Seat[] = [];
  const ground = opts.groundAt ?? (() => 0);
  for (const poi of pois) {
    if (poi.zone !== opts.zone) continue;
    if (poi.kind !== 'bench' && poi.kind !== 'picnic_table' && poi.kind !== 'outdoor_seating') continue;
    const pl = opts.placement?.(poi) ?? null;
    const yaw = pl?.yaw ?? hashYaw(poi.id), cx = pl?.x ?? poi.pos[0], cz = pl?.z ?? poi.pos[1];
    const add = (suffix: string, right: number, fwd: number, facing: number, kind: SeatKind, label: string): void => {
      const [x, z] = offset(cx, cz, yaw, right, fwd);
      const y = ground(x, z);
      out.push({ id: `${poi.id}:${suffix}`, pos: [x, Number.isFinite(y) ? y : 0, z], facing, kind, height: DEFAULT_SEAT_HEIGHT, label });
    };
    if (poi.ring || poi.line) { add('0', 0, 0, yaw, 'bench', poi.name ?? 'seat'); continue; }
    if (poi.kind === 'bench') {
      add('l', -0.42, 0.3, yaw, 'bench', 'bench'); add('r', 0.42, 0.3, yaw, 'bench', 'bench');
    } else if (poi.kind === 'picnic_table') {
      for (const side of [-1, 1]) for (const along of [-0.4, 0.4]) add(`${side < 0 ? 'a' : 'b'}${along < 0 ? 0 : 1}`, along, side * 0.26, side < 0 ? yaw : yaw + Math.PI, 'bench', 'picnic table');
    } else {
      add('a', -0.39, 0, yaw - Math.PI / 2, 'chair', 'chair'); add('b', 0.39, 0, yaw + Math.PI / 2, 'chair', 'chair');
    }
  }
  return out;
}

export interface SeatQuery {
  x: number; y?: number; z: number;
  /** Seat ids (local ids, same namespace as Seat.id) taken by other players. */
  occupied?: ReadonlySet<string> | ((seatId: string) => boolean);
  reach?: number;
  /** Seats more than this far above / below the player are another storey (default 1.6 m; needs query.y). */
  maxDy?: number;
  /** Player heading: among near-equal seats prefer the one in front (optional). */
  yaw?: number;
}

/** Nearest free seat within reach, or null. O(n); feed it the seats of the current space only. */
export function selectSeat(seats: readonly Seat[], q: SeatQuery): Seat | null {
  const reach = q.reach ?? SEAT_REACH, maxDy = q.maxDy ?? 1.6;
  const taken = typeof q.occupied === 'function' ? q.occupied : q.occupied ? (id: string) => (q.occupied as ReadonlySet<string>).has(id) : () => false;
  let best: Seat | null = null, bestScore = Infinity;
  for (const s of seats) {
    const dx = s.pos[0] - q.x, dz = s.pos[2] - q.z, d = Math.hypot(dx, dz);
    if (d > reach) continue;
    if (q.y !== undefined && Math.abs(s.pos[1] - q.y) > maxDy) continue;
    if (taken(s.id)) continue;
    let score = d;
    if (q.yaw !== undefined && d > 1e-3) {
      // facing bonus: up to 0.35 m of "virtual distance" for seats straight ahead
      const ahead = (-Math.sin(q.yaw) * dx - Math.cos(q.yaw) * dz) / d;
      score -= 0.35 * Math.max(0, ahead);
    }
    if (score < bestScore || (score === bestScore && best !== null && s.id < best.id)) { best = s; bestScore = score; }
  }
  return best;
}

export interface SeatInteractable { id: string; kind: 'seat'; x: number; z: number; radius: number; prompt: string; owner: string; data: { seat: Seat } }
/** Interactable-shaped descriptors (player/interaction.ts) for the free seats; register with game.interactions.add. */
export function seatInteractables(seats: readonly Seat[], owner: string, occupied?: ReadonlySet<string>): SeatInteractable[] {
  const out: SeatInteractable[] = [];
  for (const s of seats) {
    if (occupied?.has(s.id)) continue;
    out.push({ id: `seat:${s.id}`, kind: 'seat', x: s.pos[0], z: s.pos[2], radius: SEAT_REACH, prompt: s.label ? `Sit — ${s.label}` : 'Sit', owner, data: { seat: s } });
  }
  return out;
}

/** Where a seated avatar's root goes (the feet rest in front of the seat). */
export function seatedTransform(seat: Seat): { x: number; y: number; z: number; yaw: number } {
  return { x: seat.pos[0], y: seat.pos[1], z: seat.pos[2], yaw: seat.facing };
}

/** Where to put the player when standing up: 0.55 m in front of the seat. */
export function standUpPosition(seat: Seat): [number, number, number] {
  const [x, z] = offset(seat.pos[0], seat.pos[2], seat.facing, 0, 0.55);
  return [x, seat.pos[1], z];
}

/** Pose of an avatar sitting on a seat of the given height (0 = on the ground, legs out). k = 0..1 blend-in. */
export function seatedPose(out: Pose, height: number = DEFAULT_SEAT_HEIGHT, k = 1, t = 0): Pose {
  setNeutral(out);
  const h = Math.max(0, Math.min(0.75, height));
  // thigh horizontal on a 0.45 m seat; lower seats raise the knees
  const HIP = 0.88, drop = HIP - Math.max(h, 0.12) - 0.085;
  const kneeUp = Math.max(0, 0.45 - h) * 1.2;
  out.bodyY = -drop * k; out.bodyZ = 0.36 * k;                 // hips slide back onto the seat
  out.legLX = (1.5 + kneeUp) * k; out.legRX = (1.5 + kneeUp) * k;
  out.kneeL = -(1.5 + kneeUp * 1.6) * k; out.kneeR = -(1.5 + kneeUp * 1.6) * k;
  out.legLZ = -0.06 * k; out.legRZ = 0.06 * k;
  out.armLX = 0.75 * k; out.armRX = 0.75 * k; out.elbowL = 0.08 + 0.55 * k; out.elbowR = 0.08 + 0.55 * k;
  out.bodyRX = 0.05 * k; out.headRY = Math.sin(t * 0.4) * 0.2 * k; out.headRX = Math.sin(t * 0.9) * 0.02 * k;
  return out;
}

export interface SitCameraHint {
  /** Lower the orbit target by this much (m) and pull the camera in to `distance`. */
  targetYOffset: number; distance: number;
  /** Suggested orbit yaw so the camera looks at the sitter's front three-quarter (rotation.y convention). */
  yaw: number; minPitch: number;
}
export function sitCameraHint(seat: Seat): SitCameraHint {
  const h = seat.height ?? DEFAULT_SEAT_HEIGHT;
  return { targetYOffset: -(0.88 - Math.max(h, 0.12) - 0.085), distance: 3.4, yaw: seat.facing + Math.PI * 0.85, minPitch: 0.08 };
}

export type SitPhase = 'standing' | 'sitting-down' | 'seated' | 'standing-up';
export const SIT_DOWN_S = 0.45;
export const STAND_UP_S = 0.3;

/**
 * Local sit/stand state machine. `request` is optimistic (the caller sends { t: 'social:sit', seat } at the same
 * time); `denied()` (server said 'taken') stands the player back up. Movement input stands up after a short grace
 * period so the key press that walked the player to the seat does not cancel it immediately.
 */
export class SitController {
  phase: SitPhase = 'standing';
  seat: Seat | null = null;
  private t = 0;

  get sitting(): boolean { return this.phase === 'sitting-down' || this.phase === 'seated'; }
  /** 0 standing .. 1 fully seated (smooth). */
  get blend(): number {
    if (this.phase === 'seated') return 1;
    if (this.phase === 'sitting-down') return smooth(this.t / SIT_DOWN_S);
    if (this.phase === 'standing-up') return 1 - smooth(this.t / STAND_UP_S);
    return 0;
  }

  request(seat: Seat): boolean {
    if (this.sitting) return false;
    this.seat = seat; this.phase = 'sitting-down'; this.t = 0;
    return true;
  }
  stand(): boolean {
    if (!this.sitting) return false;
    this.phase = 'standing-up'; this.t = 0;
    return true;
  }
  denied(): void { if (this.sitting) { this.phase = 'standing-up'; this.t = STAND_UP_S * 0.5; } }

  /** Advance; returns 'stood' on the frame the player is back on their feet (teleport to standUpPosition then). */
  update(dt: number, wantsToMove: boolean): 'stood' | 'seated' | null {
    if (this.phase === 'standing') return null;
    if (dt > 0) this.t += dt;                    // NaN / negative frame times are ignored (never get stuck mid-transition)
    if (this.phase === 'sitting-down') { if (this.t >= SIT_DOWN_S) { this.phase = 'seated'; this.t = 0; return 'seated'; } return null; }
    if (this.phase === 'seated') { if (wantsToMove && this.t > 0.35) this.stand(); return null; }
    if (this.t >= STAND_UP_S) { this.phase = 'standing'; this.t = 0; return 'stood'; }
    return null;
  }
}

/** Seat occupancy as known from the network (seat net id -> player id). */
export class SeatOccupancy {
  private bySeat = new Map<string, string>();
  private byPlayer = new Map<string, string>();
  set(playerId: string, seatNet: string | null): void {
    const prev = this.byPlayer.get(playerId);
    if (prev !== undefined) { this.bySeat.delete(prev); this.byPlayer.delete(playerId); }
    if (seatNet !== null) { this.bySeat.set(seatNet, playerId); this.byPlayer.set(playerId, seatNet); }
  }
  remove(playerId: string): void { this.set(playerId, null); }
  clear(): void { this.bySeat.clear(); this.byPlayer.clear(); }
  owner(seatNet: string): string | null { return this.bySeat.get(seatNet) ?? null; }
  seatOf(playerId: string): string | null { return this.byPlayer.get(playerId) ?? null; }
  /** Predicate over LOCAL seat ids of one space, excluding seats held by `selfId`. */
  takenIn(zone: ZoneId, interior: string | null, selfId: string | null): (seatId: string) => boolean {
    return (seatId) => { const o = this.bySeat.get(seatNetId(zone, interior, seatId)); return o !== undefined && o !== selfId; };
  }
}
