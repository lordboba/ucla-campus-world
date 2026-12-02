// Pure logic behind the world markers: deterministic placement, visibility capping per quality preset,
// proximity discovery and the "cycle through the facts of a place" interaction. No three.js in here.

import type { Fact, FactPlace, ZoneId } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { Almanac } from './almanac.ts';
import type { FactIndex } from './factIndex.ts';
import { hash32 } from './types.ts';

export interface MarkerSpec {
  /** Index into FactField.markers (stable for the lifetime of the field). */
  index: number;
  placeId: string;
  x: number; y: number; z: number;
  /** rotation.y of the plaque (0 faces north), deterministic from the place id. */
  yaw: number;
  /** 0..1 animation phase offset, deterministic from the place id. */
  phase: number;
  factCount: number;
  /** Ground slope under the marker (dy/dx, dy/dz, each clamped to ±0.5) so the glow ring can lie on a hillside. */
  sx: number; sz: number;
  /** True for places tied to a classroom (their real plaque belongs inside the building). */
  indoor: boolean;
}

export interface MarkerBudget {
  /** Maximum number of marker instances drawn at once. */
  maxVisible: number;
  /** Distance at which markers start to fade / are fully gone (metres). */
  fadeStart: number;
  fadeEnd: number;
}

/** Per-preset caps. Discovery itself is never capped — only what is drawn. */
export const MARKER_BUDGET: Record<QualityPreset, MarkerBudget> = {
  phone: { maxVisible: 24, fadeStart: 45, fadeEnd: 70 },
  laptop: { maxVisible: 64, fadeStart: 90, fadeEnd: 130 },
  desktop: { maxVisible: 160, fadeStart: 140, fadeEnd: 200 },
};

export interface LayoutOptions {
  /** Ground height at (x, z); defaults to flat y = 0. */
  groundAt?: (x: number, z: number) => number;
  /** Leave out places with a classroomId (when the interior scene shows their plaque instead). Default false. */
  skipIndoor?: boolean;
  /** Minimum distance between two markers; later ones are nudged aside deterministically. Default 1.6 m. */
  minSpacing?: number;
  /**
   * Explicit placements instead of the automatic outdoor layout — for interior scenes that hang the plaques
   * of `plaquesFor(...)` on their own walls. Places without facts are ignored.
   */
  placements?: ReadonlyArray<{ placeId: string; x: number; y: number; z: number; yaw?: number }>;
}

/**
 * One marker per place of `zone` that has at least one fact, at place.pos (nudged only when two places
 * coincide). Deterministic: same input -> identical output, independent of call order or time.
 */
export function layoutMarkers(index: FactIndex, zone: ZoneId, opts: LayoutOptions = {}): MarkerSpec[] {
  const groundAt = opts.groundAt, spacing = opts.minSpacing ?? 1.6;
  const out: MarkerSpec[] = [];
  if (opts.placements) {
    for (const pl of opts.placements) {
      const n = index.factsAt(pl.placeId).length;
      if (!n || out.some((m) => m.placeId === pl.placeId)) continue;
      const h = hash32(pl.placeId);
      out.push({
        index: out.length, placeId: pl.placeId, x: pl.x, y: pl.y, z: pl.z, yaw: pl.yaw ?? 0,
        phase: ((h >>> 4) % 1000) / 1000, factCount: n, sx: 0, sz: 0, indoor: !!index.place(pl.placeId)?.classroomId,
      });
    }
    return out;
  }
  for (const p of index.placesIn(zone)) {
    const indoor = !!p.classroomId;
    if (indoor && opts.skipIndoor) continue;
    const h = hash32(p.id);
    let x = p.pos[0], z = p.pos[1];
    if (spacing > 0 && collides(out, x, z, spacing)) {
      const a0 = (h % 360) * Math.PI / 180;
      search: for (let ring = 1; ring <= 4; ring++) {
        for (let k = 0; k < 8; k++) {
          const a = a0 + k * Math.PI / 4;
          const nx = p.pos[0] + Math.sin(a) * spacing * ring, nz = p.pos[1] - Math.cos(a) * spacing * ring;
          if (!collides(out, nx, nz, spacing)) { x = nx; z = nz; break search; }
        }
      }
    }
    x = Math.round(x * 100) / 100; z = Math.round(z * 100) / 100;
    const y = groundAt ? groundAt(x, z) : 0;
    let sx = 0, sz = 0;
    if (groundAt) {
      sx = slope(groundAt(x + SLOPE_D, z), groundAt(x - SLOPE_D, z));
      sz = slope(groundAt(x, z + SLOPE_D), groundAt(x, z - SLOPE_D));
    }
    out.push({
      index: out.length, placeId: p.id, x, y: Number.isFinite(y) ? y : 0, z,
      yaw: ((h >>> 8) % 628) / 100, phase: ((h >>> 4) % 1000) / 1000,
      factCount: index.factsAt(p.id).length, sx, sz, indoor,
    });
  }
  return out;
}

const SLOPE_D = 0.8;
function slope(a: number, b: number): number {
  const s = (a - b) / (2 * SLOPE_D);
  return Number.isFinite(s) ? Math.max(-0.5, Math.min(0.5, Math.round(s * 1000) / 1000)) : 0;
}

function collides(list: readonly MarkerSpec[], x: number, z: number, spacing: number): boolean {
  const s2 = spacing * spacing * 0.999;
  for (const m of list) { const dx = m.x - x, dz = m.z - z; if (dx * dx + dz * dz < s2) return true; }
  return false;
}

/**
 * Picks the nearest `maxCount` markers within `maxDist` of (x, z). Writes marker indices into `out`
 * (nearest first, ties broken by index) and returns how many were written. `scratch` must be at least as
 * long as `out`; neither is allocated here so this can run in an update path.
 */
export function selectVisible(
  markers: readonly MarkerSpec[], x: number, z: number, maxCount: number, maxDist: number,
  out: Uint16Array, scratch: Float32Array,
): number {
  const cap = Math.min(maxCount, out.length, scratch.length);
  if (cap <= 0) return 0;
  const max2 = maxDist * maxDist;
  let n = 0;
  for (let i = 0; i < markers.length; i++) {
    const m = markers[i];
    const dx = m.x - x, dz = m.z - z, d2 = dx * dx + dz * dz;
    if (d2 > max2) continue;
    if (n === cap && d2 >= scratch[n - 1]) continue;
    let j = n < cap ? n : n - 1;
    while (j > 0 && scratch[j - 1] > d2) { scratch[j] = scratch[j - 1]; out[j] = out[j - 1]; j--; }
    scratch[j] = d2; out[j] = i;
    if (n < cap) n++;
  }
  return n;
}

/** What the InteractionSystem needs (client/src/player/interaction.ts `Interactable`). */
export interface FactInteractable {
  id: string;
  kind: 'fact';
  x: number; z: number;
  radius: number;
  prompt: string;
  owner: string;
  data: { placeId: string };
}

export interface ShowResult {
  place: FactPlace;
  fact: Fact;
  /** True when this interaction discovered the fact. */
  isNew: boolean;
  /** 1-based position of the fact among the place's facts, and how many there are. */
  position: number;
  count: number;
}

export interface PlaqueInfo {
  place: FactPlace;
  facts: readonly Fact[];
  discovered: number;
}

export interface FactFieldOptions extends LayoutOptions {
  /** Walk this close to discover (metres). Default 3. */
  radius?: number;
  /** Reach of the interactable (metres). Default radius + 0.75. */
  interactRadius?: number;
  /** Proximity discovers every fact of the place at once instead of one per visit. Default false. */
  proximityDiscoversAll?: boolean;
}

const NONE: Fact[] = [];

/** Marker state as drawn: 0 = something left to discover (gold), 1 = everything found (blue check). */
export type MarkerState = 0 | 1;

export class FactField {
  readonly markers: MarkerSpec[];
  readonly radius: number;
  readonly interactRadius: number;
  private readonly inside: Uint8Array;
  private readonly cursor: Int16Array;
  private readonly byPlace = new Map<string, number>();
  private readonly result: Fact[] = [];
  private readonly all: boolean;

  constructor(readonly index: FactIndex, readonly zone: ZoneId, readonly almanac: Almanac, opts: FactFieldOptions = {}) {
    this.markers = layoutMarkers(index, zone, opts);
    this.radius = opts.radius ?? 3;
    this.interactRadius = opts.interactRadius ?? this.radius + 0.75;
    this.all = opts.proximityDiscoversAll ?? false;
    this.inside = new Uint8Array(this.markers.length);
    this.cursor = new Int16Array(this.markers.length).fill(-1);
    for (const m of this.markers) this.byPlace.set(m.placeId, m.index);
  }

  marker(placeId: string): MarkerSpec | undefined {
    const i = this.byPlace.get(placeId);
    return i === undefined ? undefined : this.markers[i];
  }

  /** Undiscovered facts left at marker i. */
  remaining(i: number): number {
    let n = 0;
    for (const f of this.index.factsAt(this.markers[i].placeId)) if (!this.almanac.hasFact(f.id)) n++;
    return n;
  }
  state(i: number): MarkerState { return this.remaining(i) === 0 ? 1 : 0; }

  /**
   * Call every frame (or a few times per second) with the player position. Entering a marker's radius
   * discovers the next undiscovered fact there; the player must step out (radius + 1.5 m) before the same
   * marker can trigger again, so standing still never floods the card queue.
   * Returns the newly discovered facts — a shared array that is only valid until the next call.
   */
  update(x: number, z: number, now?: number): readonly Fact[] {
    const r2 = this.radius * this.radius, exit = this.radius + 1.5, e2 = exit * exit;
    let found: Fact[] = NONE;
    // a non-finite position (player not spawned yet, a physics hiccup) must never count as "close to everything"
    if (!Number.isFinite(x) || !Number.isFinite(z)) return found;
    const ms = this.markers;
    for (let i = 0; i < ms.length; i++) {
      const dx = ms[i].x - x, dz = ms[i].z - z, d2 = dx * dx + dz * dz;
      if (this.inside[i]) { if (d2 > e2) this.inside[i] = 0; continue; }
      if (!(d2 <= r2)) continue;
      this.inside[i] = 1;
      // housing outside the zone has no real anchor: its plaque stands at the campus bus stop (FactPlace.id
      // "place/off-campus-…"). Walking past the stop must not pop "Venice-Barry Apartments" as if one were there
      // (fun review r1) — the plaque is still there to be read on purpose (E).
      if (isOffCampusPlace(ms[i].placeId)) continue;
      const facts = this.index.factsAt(ms[i].placeId);
      for (let k = 0; k < facts.length; k++) {
        if (this.almanac.hasFact(facts[k].id)) continue;
        this.almanac.discoverFact(facts[k].id, now);
        if (found === NONE) { found = this.result; found.length = 0; }
        found.push(facts[k]);
        this.cursor[i] = k;
        if (!this.all) break;
      }
    }
    return found;
  }

  /**
   * The player used the plaque. Shows the first undiscovered fact if there is one (discovering it),
   * otherwise cycles to the next already-known fact.
   */
  interact(placeId: string, now?: number): ShowResult | null {
    const i = this.byPlace.get(placeId);
    const place = this.index.place(placeId);
    const facts = this.index.factsAt(placeId);
    if (!place || !facts.length) return null;
    let k = facts.findIndex((f) => !this.almanac.hasFact(f.id));
    let isNew = false;
    if (k >= 0) {
      isNew = this.almanac.discoverFact(facts[k].id, now);
    } else {
      const cur = i === undefined ? -1 : this.cursor[i];
      k = (cur + 1) % facts.length;
    }
    if (i !== undefined) this.cursor[i] = k;
    return { place, fact: facts[k], isNew, position: k + 1, count: facts.length };
  }

  promptFor(placeId: string): string {
    const place = this.index.place(placeId);
    if (!place) return 'Read the plaque';
    const { have, total } = this.almanac.placeProgress(this.index, placeId);
    if (have >= total) return total > 1 ? `Re-read the plaque: ${place.name} (${total} facts)` : `Re-read the plaque: ${place.name}`;
    return total > 1 ? `Read the plaque: ${place.name} (${have}/${total} found)` : `Read the plaque: ${place.name}`;
  }

  interactable(placeId: string, owner: string): FactInteractable | null {
    const m = this.marker(placeId);
    if (!m) return null;
    return { id: `fact:${placeId}`, kind: 'fact', x: m.x, z: m.z, radius: this.interactRadius, prompt: this.promptFor(placeId), owner, data: { placeId } };
  }

  /** Descriptors for every marker, ready for `game.interactions.add(...)`. */
  interactables(owner: string): FactInteractable[] {
    const out: FactInteractable[] = [];
    for (const m of this.markers) { const it = this.interactable(m.placeId, owner); if (it) out.push(it); }
    return out;
  }

  /** Places (with their facts) attached to a building, dorm or classroom id — for plaques inside interiors. */
  plaquesFor(refId: string): PlaqueInfo[] {
    return this.index.placesFor(refId).map((place) => {
      const facts = this.index.factsAt(place.id);
      return { place, facts, discovered: this.almanac.placeProgress(this.index, place.id).have };
    });
  }
}

/** A fact place for housing outside the zone (its marker is parked at the zone's bus stop, see shared/types.ts FactPlace). */
export function isOffCampusPlace(placeId: string): boolean { return placeId.startsWith('place/off-campus-'); }
