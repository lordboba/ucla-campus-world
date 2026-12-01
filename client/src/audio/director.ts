// AmbienceDirector: picks and cross-fades ambience beds from a state object the integrator feeds
// every frame (or every second). `ambienceTargets` is the pure state -> bed-level function;
// the class smooths towards it, starts/stops loops and raises the random events (thunder, cheers,
// wind gusts) with a seeded RNG.

import type { AudioEngine, LoopHandle } from './engine.ts';
import type { LoopName } from './recipes.ts';
import { clamp01, fin, makeRng, smoothstep, type Rng } from './util.ts';

export type IndoorKind = 'classroom' | 'corridor' | 'dorm' | 'dining' | 'lab3420' | 'tunnel' | 'bus';

export interface AmbienceState {
  /** Zone id ('ucla', 'rosebowl'); beds are restarted quickly on a zone change. */
  zone: string;
  /** null = outdoors. */
  indoor: IndoorKind | null;
  /** Sun elevation in degrees (SkyState / sunPosition().elevation): > 0 day, < -6 night. */
  timeOfDay: number;
  /** Subset of shared Weather (condition, precipMmH, windSpeedMs). */
  weather: { condition: string; precipMmH: number; windSpeedMs: number | null };
  /** Distance in metres to the nearest fountain / water feature (Infinity or > 60 = none). */
  nearWater: number;
  /** Which fountain bed nearWater refers to (default 'basin'; 'inverted' = the Inverted Fountain). */
  waterKind?: 'basin' | 'inverted';
  /** Player speed m/s (beds duck a little under the wind rush at high speed). */
  speed: number;
  /** Metres above the ground: ground-level beds thin out, weather wind grows. */
  heightAboveGround: number;
  /** 0..1 stadium crowd presence (quest game days). */
  crowd: number;
  /** Metres to the nearest zone boundary (traffic bed near the campus edge). Omit = far from the edge. */
  edgeDistance?: number;
}

/** The beds the director owns, in a fixed order (index = position in the targets array). */
export const BEDS = [
  'amb.birds', 'amb.crickets', 'amb.traffic', 'amb.wind', 'amb.rain', 'amb.rainRoof',
  'amb.fountain', 'amb.fountainInverted', 'amb.crowd',
  'room.classroom', 'room.corridor', 'room.dorm', 'room.dining', 'room.lab3420', 'room.tunnel', 'room.bus',
] as const satisfies readonly LoopName[];
export type BedName = (typeof BEDS)[number];
export const BED_INDEX = Object.fromEntries(BEDS.map((b, i) => [b, i])) as Readonly<Record<BedName, number>>;

const ROOM_BED: Readonly<Record<IndoorKind, BedName>> = {
  classroom: 'room.classroom', corridor: 'room.corridor', dorm: 'room.dorm', dining: 'room.dining',
  lab3420: 'room.lab3420', tunnel: 'room.tunnel', bus: 'room.bus',
};

const RAINY = new Set(['drizzle', 'rain', 'thunderstorm']);

/** 0..1 rain loudness from the precipitation rate (mm/h); a wet condition with no rate still drizzles. */
export function rainAmount(condition: string, precipMmH: number): number {
  const p = Math.max(0, fin(precipMmH, 0));
  const floor = condition === 'drizzle' ? 0.15 : condition === 'rain' ? 0.3 : condition === 'thunderstorm' ? 0.5 : 0;
  return Math.max(floor, Math.pow(clamp01(p / 10), 0.6));
}
/** 0 at night .. 1 in daylight, across civil twilight (-6 .. +6 degrees of sun elevation). */
export const dayness = (sunElevationDeg: number): number => smoothstep(-6, 6, fin(sunElevationDeg, 30));
/** Distance from (x, z) to the nearest edge of a zone whose bounds are x in +-halfX, z in +-halfZ (ucla: 737, 884). */
export function distanceToBounds(x: number, z: number, halfX: number, halfZ: number): number {
  return Math.max(0, Math.min(halfX - Math.abs(x), halfZ - Math.abs(z)));
}

/**
 * Pure: writes the target level (0..1) of every bed into `out` (length BEDS.length) and returns it.
 * Outdoors: birds by day, crickets by night, rain replaces both, wind follows windSpeedMs, traffic
 * near the edge, water near fountains, crowd in stadiums. Indoors: the room tone of that interior
 * (+ muffled roof rain); tunnels hear nothing of the outside.
 */
export function ambienceTargets(s: AmbienceState, out: Float32Array): Float32Array {
  out.fill(0);
  const cond = s.weather?.condition ?? 'clear';
  const rain = RAINY.has(cond) || fin(s.weather?.precipMmH, 0) > 0.05 ? rainAmount(cond, s.weather?.precipMmH ?? 0) : 0;
  if (s.indoor) {
    const bed = ROOM_BED[s.indoor];
    if (bed !== undefined) out[BED_INDEX[bed]] = 1;
    if (s.indoor !== 'tunnel') out[BED_INDEX['amb.rainRoof']] = rain * (s.indoor === 'bus' ? 0.9 : 0.7);
    return out;
  }
  const day = dayness(s.timeOfDay);
  const night = 1 - smoothstep(-8, 2, fin(s.timeOfDay, 30));
  const h = Math.max(0, fin(s.heightAboveGround, 0));
  const ground = 1 - 0.7 * smoothstep(8, 60, h);              // ground-level life thins out with height
  const duck = 1 - 0.35 * smoothstep(12, 40, Math.abs(fin(s.speed, 0))); // leave room for the wind rush
  const crowd = clamp01(s.crowd);
  const dry = 1 - smoothstep(0.02, 0.35, rain);
  const wind = clamp01(Math.max(0, fin(s.weather?.windSpeedMs, 0)) / 15);

  out[BED_INDEX['amb.birds']] = day * dry * ground * duck * (1 - 0.6 * crowd) * (1 - 0.5 * wind);
  out[BED_INDEX['amb.crickets']] = night * dry * ground * duck * (1 - 0.6 * crowd);
  const edge = s.edgeDistance === undefined ? 0 : 1 - smoothstep(20, 220, Math.max(0, fin(s.edgeDistance, 1e9)));
  out[BED_INDEX['amb.traffic']] = (0.06 + 0.94 * edge) * (0.35 + 0.65 * day) * duck * 0.8;
  out[BED_INDEX['amb.wind']] = Math.pow(wind, 1.2) * (0.45 + 0.55 * smoothstep(0, 40, h));
  out[BED_INDEX['amb.rain']] = rain;
  const water = (1 - smoothstep(4, 50, Math.max(0, fin(s.nearWater, 1e9)))) * duck;
  out[BED_INDEX[s.waterKind === 'inverted' ? 'amb.fountainInverted' : 'amb.fountain']] = water;
  out[BED_INDEX['amb.crowd']] = crowd;
  return out;
}

export interface AmbienceDirectorOptions {
  seed?: number;
  /** Seconds between target re-evaluations (default 0.25). */
  interval?: number;
}

const SILENT = 0.004;
const START_OPTS = { gain: 0, fade: 0 } as const;

export class AmbienceDirector {
  /** Current target level per bed (index = BEDS order), including the gust factor on 'amb.wind'. */
  readonly targets = new Float32Array(BEDS.length);
  /** Current wind gust multiplier (0.65 .. 1.35). */
  gust = 1;
  private readonly handles: Array<LoopHandle | null> = BEDS.map(() => null);
  private readonly applied = new Float32Array(BEDS.length);
  private readonly quiet = new Float32Array(BEDS.length); // seconds each bed has been silent
  private readonly hold = new Float32Array(BEDS.length);  // seconds to wait before freeing it (5 fade time constants)
  private readonly rng: Rng;
  private readonly interval: number;
  private acc = Infinity;
  private lastIndoor: IndoorKind | null | undefined = undefined;
  private lastZone = '';
  private fastFor = 0;
  private thunderIn = -1;
  private cheerIn = -1;
  private gustIn = 0;

  constructor(private readonly engine: AudioEngine, opts: AmbienceDirectorOptions = {}) {
    this.rng = makeRng(opts.seed ?? 0xa3b1c2d);
    this.interval = Math.max(0, opts.interval ?? 0.25);
  }

  /** Target level of one bed (0..1). */
  level(bed: BedName): number { return this.targets[BED_INDEX[bed]]; }
  /** True while that bed's loop exists in the engine. */
  playing(bed: BedName): boolean { return this.handles[BED_INDEX[bed]] !== null; }

  /** Feed the current state. Cheap to call every frame; allocation-free while nothing starts or stops. */
  update(state: AmbienceState, dt: number): void {
    const d = dt > 0 && dt < 5 ? dt : 0;
    this.events(state, d);
    this.acc += d;
    if (state.indoor !== this.lastIndoor || state.zone !== this.lastZone) {
      // walking through a door / changing zone: swap beds quickly instead of the slow weather drift
      this.lastIndoor = state.indoor; this.lastZone = state.zone;
      this.fastFor = 2; this.acc = Infinity;
    }
    if (this.acc < this.interval) return;
    const step = this.acc === Infinity ? 0 : this.acc;
    this.acc = 0;
    this.fastFor = Math.max(0, this.fastFor - step);
    const tc = this.fastFor > 0 ? 0.35 : 1.5;

    ambienceTargets(state, this.targets);
    this.targets[BED_INDEX['amb.wind']] = clamp01(this.targets[BED_INDEX['amb.wind']] * this.gust);

    for (let i = 0; i < BEDS.length; i++) {
      const t = this.targets[i];
      let h = this.handles[i];
      if (t > SILENT) {
        this.quiet[i] = 0;
        if (!h) {
          h = this.handles[i] = this.engine.startLoop(BEDS[i], START_OPTS);
          if (!h) { this.evictFading(); continue; } // locked or over budget: retry on the next evaluation
          this.applied[i] = 0;
        }
        if (Math.abs(t - this.applied[i]) > 0.01) { h.setGain(t, tc); this.applied[i] = t; }
      } else if (h) {
        if (this.applied[i] !== 0) { h.setGain(0, tc); this.applied[i] = 0; this.hold[i] = tc * 5; }
        this.quiet[i] += step;
        if (this.quiet[i] > this.hold[i]) { h.stop(0.1); this.handles[i] = null; } // faded out (-43 dB): free the nodes
      }
    }
  }

  /** Fade every bed out and forget the state (zone unload, game paused to menu). */
  stop(fade = 0.5): void {
    for (let i = 0; i < this.handles.length; i++) { this.handles[i]?.stop(fade); this.handles[i] = null; }
    this.applied.fill(0); this.targets.fill(0); this.quiet.fill(0); this.hold.fill(0);
    this.acc = Infinity; this.lastIndoor = undefined;
  }
  dispose(): void { this.stop(0); }

  /**
   * A wanted bed could not start (loop budget, mostly on 'phone'): free one bed that is only still
   * alive to finish its fade-out, so walking through a door never leaves the room silent for seconds.
   */
  private evictFading(): void {
    if (!this.engine.unlocked) return;
    for (let j = 0; j < BEDS.length; j++) {
      const h = this.handles[j];
      if (h && this.targets[j] <= SILENT) { h.stop(0.1); this.handles[j] = null; this.applied[j] = 0; return; }
    }
  }

  private events(s: AmbienceState, dt: number): void {
    // wind gusts: a new random strength every few seconds, applied through the slow cross-fade
    this.gustIn -= dt;
    if (this.gustIn <= 0) { this.gust = 0.65 + this.rng() * 0.7; this.gustIn = 3 + this.rng() * 6; }

    // thunder: random delay between strikes, quieter indoors, never in the tunnels
    if (s.weather?.condition === 'thunderstorm' && s.indoor !== 'tunnel') {
      if (this.thunderIn < 0) this.thunderIn = 3 + this.rng() * 10;
      this.thunderIn -= dt;
      if (this.thunderIn <= 0) {
        this.engine.play('world.thunder', { gain: (s.indoor ? 0.45 : 1) * (0.6 + 0.4 * this.rng()) });
        this.thunderIn = 9 + this.rng() * 28;
      }
    } else this.thunderIn = -1;

    // stadium cheer swells: more often the bigger the crowd
    const crowd = clamp01(s.crowd);
    if (crowd > 0.35 && !s.indoor) {
      if (this.cheerIn < 0) this.cheerIn = 4 + this.rng() * 10;
      this.cheerIn -= dt * crowd;
      if (this.cheerIn <= 0) {
        this.engine.play('world.cheer', { gain: 0.5 + 0.5 * crowd });
        this.cheerIn = 8 + this.rng() * 14;
      }
    } else this.cheerIn = -1;
  }
}
