// SkyDriver: real Los Angeles time + server weather DRIVING the lit exterior's own rig (world/sky.ts:
// golden-hour sun, HDR sky light, AgX grading — that file stays the renderer of sky and lighting).
// Owns the pure SkyController (sun / moon ephemeris, weather smoothing — sky/skyState.ts), turns its state
// into a SkyLook (sky/look.ts) every frame, and layers the cheap extras on top: rain streaks (sky/rain.ts)
// and the shared wind / wetness uniforms. The dome, cloud shader and cascaded light rig of this directory
// (dome.ts, lights.ts, skySystem.ts) are NOT used by the game any more.
// Owner rule: always real time and real weather; setTestOverride is for automated tests only.

import * as THREE from 'three';
import type { QualityPreset, Weather } from '../../../shared/protocol-ext.ts';
import type { ZoneId } from '../../../shared/types.ts';
import { createSkyLook, skyLookInto, type LookOptions, type RigReference, type SkyLookOut } from './look.ts';
import { Rain } from './rain.ts';
import { SkyController, type SkyState, type SkyTestOverride } from './skyState.ts';
import { ZONE_LATLON } from './solar.ts';
import type { WindUniforms } from './skySystem.ts';

export interface SkyDriverOptions extends LookOptions {
  preset: QualityPreset;
  zone?: ZoneId;
  /** The reference rig the look is anchored on (world/sky.ts LIGHTING). */
  rig: RigReference;
  /** Seconds for a weather change to blend in (default 10). */
  blendSeconds?: number;
}

/** Visibility that counts as a perfectly clear day for the weather model (fog only below it). */
const CLEAR_VISIBILITY_M = 10000;

export class SkyDriver {
  readonly controller: SkyController;
  /** Live, smoothed state (mutated in place by update()). */
  readonly state: SkyState;
  /** The rig parameters of this frame (mutated in place by update()). */
  readonly look: SkyLookOut = createSkyLook();
  readonly wind: WindUniforms = { dir: { value: new THREE.Vector2(1, 0) }, strength: { value: 0 }, time: { value: 0 } };
  /** Ground wetness 0..1 as a shareable uniform (also state.wetness). */
  readonly wetness: THREE.IUniform<number> = { value: 0 };
  rain: Rain;
  preset: QualityPreset;
  private zone: ZoneId;
  private opts: LookOptions;
  private readonly rig: RigReference;
  private scene: THREE.Scene | null = null;
  private weatherList: readonly Weather[] | null = null;

  constructor(options: SkyDriverOptions) {
    this.preset = options.preset;
    this.zone = options.zone ?? 'ucla';
    this.rig = options.rig;
    this.opts = { drawDistance: options.drawDistance, fogStart: options.fogStart, envLighting: options.envLighting };
    this.controller = new SkyController({ zone: this.zone, clearVisibilityM: CLEAR_VISIBILITY_M, blendSeconds: options.blendSeconds });
    this.state = this.controller.state;
    this.rain = new Rain(options.preset);
  }

  /** Graphics settings changed: fog range / HDR use, and the rain budget of the preset. */
  configure(preset: QualityPreset, opts: LookOptions): void {
    this.opts = { drawDistance: opts.drawDistance, fogStart: opts.fogStart, envLighting: opts.envLighting };
    if (preset !== this.preset) {
      this.preset = preset;
      const scene = this.scene;
      this.rain.dispose();
      this.rain = new Rain(preset);
      if (scene) scene.add(this.rain.mesh);
    }
  }

  /** Rain falls in this (outdoor) scene; one scene at a time. */
  attach(scene: THREE.Scene): void {
    if (this.scene === scene) return;
    this.detach();
    this.scene = scene;
    scene.add(this.rain.mesh);
    this.rain.enabled = true;
  }

  detach(): void {
    this.scene?.remove(this.rain.mesh);
    this.scene = null;
    this.rain.enabled = false;
  }

  get attached(): boolean { return this.scene !== null; }

  setWeather(weather: Weather | null): void { this.controller.setWeather(weather); }

  /** Pick this zone's entry out of an S2CWeather payload; the list is remembered for setZone(). */
  setWeatherList(list: readonly Weather[]): void {
    if (!Array.isArray(list)) return;
    this.weatherList = list;
    for (const w of list) if (w && w.zone === this.zone) { this.controller.setWeather(w); return; }
  }

  /** Switch the geographic anchor (sun / moon geometry) and to that zone's weather report, at once. */
  setZone(zone: ZoneId): void {
    if (zone === this.zone || !(zone in ZONE_LATLON)) return;
    this.zone = zone;
    this.controller.setZone(zone);
    if (this.weatherList) for (const w of this.weatherList) if (w && w.zone === zone) { this.controller.setWeather(w); break; }
    this.controller.snap();
  }

  /** TEST ONLY (automated tests / screenshots): pin time and/or weather. Never wired to player UI. */
  setTestOverride(override: SkyTestOverride | null): void { this.controller.setTestOverride(override); }

  /** Per frame: advance the state for the real clock `nowMs` and derive the rig look from it. */
  update(dt: number, nowMs: number, camera: THREE.Camera): SkyLookOut {
    if (!(dt > 0) || !Number.isFinite(dt)) dt = 0;
    const s = this.controller.update(dt, nowMs);
    const w = this.wind;
    if (s.windSpeed > 1e-3) w.dir.value.set(s.wind.x / s.windSpeed, s.wind.z / s.windSpeed);
    w.strength.value = s.windStrength;
    w.time.value = (w.time.value + dt * (0.6 + 1.6 * s.windStrength)) % 3600;
    this.wetness.value = s.wetness;
    if (this.scene) this.rain.update(dt, s, camera);
    return skyLookInto(this.look, s, this.rig, this.opts);
  }

  dispose(): void {
    this.detach();
    this.rain.dispose();
  }
}
