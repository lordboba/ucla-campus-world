// SkySystem: the one object the game talks to. Owns the SkyController (pure state + smoothing),
// the dome/stars, rain, light rig, scene fog and the shared wind / wetness uniforms.

import * as THREE from 'three';
import type { QualityPreset, Weather } from '../../../shared/protocol-ext.ts';
import type { ZoneId } from '../../../shared/types.ts';
import { SkyDome } from './dome.ts';
import { SkyLightRig } from './lights.ts';
import { SKY_QUALITY, type SkyQuality } from './quality.ts';
import { Rain } from './rain.ts';
import { SkyController, type SkyState, type SkyTestOverride } from './skyState.ts';
import { ZONE_LATLON } from './solar.ts';

/**
 * Uniforms other modules' shaders (trees, flags, grass, water) can share BY REFERENCE:
 *   material.uniforms.uWindDir = sky.wind.dir  (etc.) — the values update every frame.
 */
export interface WindUniforms {
  /** Unit vector the wind blows TOWARD, as (x east, z south). */
  dir: THREE.IUniform<THREE.Vector2>;
  /** 0 calm .. 1 gale (about 14 m/s). */
  strength: THREE.IUniform<number>;
  /** Seconds, advancing faster in stronger wind, wrapped at 3600 (use only inside sin/cos/fract). */
  time: THREE.IUniform<number>;
}

export interface SkySystemOptions {
  preset: QualityPreset;
  zone?: ZoneId;
  /** Camera far plane / draw distance in metres: clear-day fog reaches ~95 % there. Default 1700. */
  drawDistance?: number;
  /** Seconds for a weather change to blend in (default 10). */
  blendSeconds?: number;
}

export class SkySystem {
  readonly preset: QualityPreset;
  readonly quality: SkyQuality;
  readonly controller: SkyController;
  /** Live, smoothed state (mutated in place by update()). */
  readonly state: SkyState;
  readonly dome: SkyDome;
  readonly rain: Rain;
  readonly lights: SkyLightRig;
  /** Assign to scene.fog (attach() does). Density and colour follow the weather. */
  readonly fog = new THREE.FogExp2(0xc9ddec, 0.001);
  readonly wind: WindUniforms = {
    dir: { value: new THREE.Vector2(1, 0) }, strength: { value: 0 }, time: { value: 0 },
  };
  /** Ground wetness 0..1 as a shareable uniform (also state.wetness). */
  readonly wetness: THREE.IUniform<number> = { value: 0 };
  /** Everything visual except lights: dome, stars, rain. */
  readonly group = new THREE.Group();
  private zone: ZoneId;
  private scene: THREE.Scene | null = null;
  private indoor = false;
  private weatherList: readonly Weather[] | null = null;

  constructor(options: SkySystemOptions) {
    this.preset = options.preset;
    this.quality = SKY_QUALITY[options.preset];
    this.zone = options.zone ?? 'ucla';
    this.controller = new SkyController({
      zone: this.zone, clearVisibilityM: options.drawDistance, blendSeconds: options.blendSeconds,
    });
    this.state = this.controller.state;
    this.dome = new SkyDome(this.quality);
    this.rain = new Rain(options.preset);
    this.lights = new SkyLightRig(options.preset);
    this.group.name = 'sky';
    this.group.add(this.dome.group, this.rain.mesh);
  }

  /**
   * Add dome, rain and lights to a scene and install the fog. A SkySystem lives in one scene at a
   * time; attaching to another scene moves it. Pass `{ indoor: true }` for interior scenes: no rain,
   * no dome, no fog, lights only (so windows-less rooms still follow day/night ambience if wanted).
   */
  attach(scene: THREE.Scene, opts: { indoor?: boolean } = {}): void {
    if (this.scene && this.scene !== scene) this.detach();
    this.scene = scene;
    this.indoor = opts.indoor === true;
    scene.add(this.lights.group);
    if (!this.indoor) {
      scene.add(this.group);
      scene.fog = this.fog;
    } else {
      // Re-attaching the same scene as indoor must take the dome / rain / fog back out.
      scene.remove(this.group);
      if (scene.fog === this.fog) scene.fog = null;
    }
    this.rain.enabled = !this.indoor;
  }

  detach(): void {
    const scene = this.scene;
    if (!scene) return;
    scene.remove(this.group, this.lights.group);
    if (scene.fog === this.fog) scene.fog = null;
    this.scene = null;
  }

  /** Feed the latest report for the CURRENT zone (from S2CWeather); null = none yet. */
  setWeather(weather: Weather | null): void { this.controller.setWeather(weather); }

  /**
   * Pick this zone's entry out of an S2CWeather payload and apply it. The list is remembered, so a
   * later setZone() switches to the other zone's report without the integrator re-feeding it.
   * A list with no entry for the current zone leaves the current weather unchanged.
   */
  setWeatherList(list: readonly Weather[]): void {
    if (!Array.isArray(list)) return;
    this.weatherList = list;
    for (const w of list) if (w && w.zone === this.zone) { this.controller.setWeather(w); return; }
  }

  /**
   * Switch the geographic anchor (sun/moon geometry) and, if the last setWeatherList() payload has a
   * report for the new zone, to that report. The change is applied at once (no blend). If weather is
   * fed with setWeather() instead, call it again for the new zone.
   */
  setZone(zone: ZoneId): void {
    if (zone === this.zone || !(zone in ZONE_LATLON)) return;
    this.zone = zone;
    this.controller.setZone(zone);
    if (this.weatherList) {
      for (const w of this.weatherList) if (w && w.zone === zone) { this.controller.setWeather(w); break; }
    }
    this.controller.snap();
  }

  /** TEST ONLY (automated tests / screenshot harness): pin time and/or weather. Not for player UI. */
  setTestOverride(override: SkyTestOverride | null): void { this.controller.setTestOverride(override); }

  /**
   * Per-frame update.
   * @param dt seconds since the last frame
   * @param nowMs real epoch ms (server-synchronised clock if available, else Date.now())
   * @param camera active camera
   * @param focus shadow focus (player position); optional
   * @param pixelRatio renderer.getPixelRatio() (star size); default 1
   */
  update(dt: number, nowMs: number, camera: THREE.Camera, focus?: { x: number; y: number; z: number }, pixelRatio = 1): SkyState {
    // A NaN / negative / infinite frame time must not poison the accumulated wind time, cloud drift
    // or rain offsets (they are shared with other modules' shaders and never recover from NaN).
    if (!(dt > 0) || !Number.isFinite(dt)) dt = 0;
    const s = this.controller.update(dt, nowMs);
    const ll = ZONE_LATLON[this.zone];

    this.lights.apply(s);
    this.lights.fitShadowToCamera(camera, focus);

    // Wind uniforms: direction eases with the smoothed wind, time runs faster when it blows harder.
    const w = this.wind;
    if (s.windSpeed > 1e-3) w.dir.value.set(s.wind.x / s.windSpeed, s.wind.z / s.windSpeed);
    w.strength.value = s.windStrength;
    w.time.value = (w.time.value + dt * (0.6 + 1.6 * s.windStrength)) % 3600;
    this.wetness.value = s.wetness;

    this.fog.color.setRGB(s.fogColor.r, s.fogColor.g, s.fogColor.b);
    this.fog.density = s.fogDensity;

    if (!this.indoor) {
      this.dome.update(dt, s, ll.lat, ll.lon, pixelRatio);
      this.rain.update(dt, s, camera);
    }
    return s;
  }

  dispose(): void {
    this.detach();
    this.dome.dispose();
    this.rain.dispose();
    this.lights.dispose();
  }
}
