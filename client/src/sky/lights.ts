// Light rig: one hemisphere light + one directional light (sun by day, moon at night), with a
// near-only shadow frustum that follows the player. Desktop adds a second, wide cascade: the
// directional energy is split 62/38 between a crisp near light and a far light whose shadow map is
// refreshed only when its (texel-snapped) centre moves or every few frames.

import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { SKY_QUALITY, type SkyQuality } from './quality.ts';
import { computeShadowFit, createShadowFit } from './shadowFit.ts';
import type { SkyState } from './skyState.ts';

const NEAR_SHARE = 0.62;
const FAR_REFRESH_FRAMES = 12;

export class SkyLightRig {
  /** Add this to the scene (attach() of SkySystem does). Must stay at the origin, unrotated. */
  readonly group = new THREE.Group();
  readonly hemi: THREE.HemisphereLight;
  /** Main directional light (near cascade). */
  readonly sun: THREE.DirectionalLight;
  /** Far cascade (desktop only). */
  readonly sunFar: THREE.DirectionalLight | null = null;
  readonly cascades: 0 | 1 | 2;
  private readonly quality: SkyQuality;
  private readonly dir = new THREE.Vector3(0.3, 0.8, 0.5).normalize();
  private readonly fit = createShadowFit();
  private readonly fwd = new THREE.Vector3();
  private readonly focus = new THREE.Vector3();
  private farFrame = 0;
  private readonly farFocus = new THREE.Vector3(NaN, NaN, NaN);

  constructor(preset: QualityPreset) {
    this.quality = SKY_QUALITY[preset];
    this.cascades = this.quality.shadowCascades;
    this.group.name = 'sky-lights';
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
    this.sun = this.makeLight('sky-sun', 0);
    this.group.add(this.hemi, this.sun, this.sun.target);
    if (this.cascades === 2) {
      this.sunFar = this.makeLight('sky-sun-far', 1);
      this.sunFar.shadow.autoUpdate = false;
      this.group.add(this.sunFar, this.sunFar.target);
    }
  }

  private makeLight(name: string, cascade: number): THREE.DirectionalLight {
    const l = new THREE.DirectionalLight(0xffffff, 1);
    l.name = name;
    l.position.copy(this.dir).multiplyScalar(200);
    if (this.cascades > 0) {
      const r = this.quality.shadowRadii[cascade];
      l.castShadow = true;
      l.shadow.mapSize.set(this.quality.shadowMapSize, this.quality.shadowMapSize);
      const texel = (2 * r) / this.quality.shadowMapSize;
      l.shadow.bias = -0.00035;
      l.shadow.normalBias = texel * 1.6;
      l.shadow.radius = cascade === 0 ? 2 : 3;
      const c = l.shadow.camera;
      c.left = -r; c.right = r; c.top = r; c.bottom = -r;
      c.updateProjectionMatrix();
    }
    return l;
  }

  /** Copy colours / intensities / direction from a SkyState. */
  apply(s: SkyState): void {
    this.hemi.color.setRGB(s.ambientSkyColor.r, s.ambientSkyColor.g, s.ambientSkyColor.b);
    this.hemi.groundColor.setRGB(s.ambientGroundColor.r, s.ambientGroundColor.g, s.ambientGroundColor.b);
    this.hemi.intensity = s.ambientIntensity;
    this.dir.set(s.lightDir.x, s.lightDir.y, s.lightDir.z);
    const far = this.sunFar;
    this.sun.color.setRGB(s.sunColor.r, s.sunColor.g, s.sunColor.b);
    this.sun.intensity = far ? s.sunIntensity * NEAR_SHARE : s.sunIntensity;
    // castShadow stays constant (toggling it recompiles every lit material); with no direct light
    // we just stop refreshing the shadow map.
    const lit = s.sunIntensity > 0.002;
    if (this.cascades > 0) this.sun.shadow.autoUpdate = lit;
    if (far) {
      far.color.copy(this.sun.color);
      far.intensity = s.sunIntensity * (1 - NEAR_SHARE);
      if (!lit) this.farFrame = 0;
    }
    if (this.cascades === 0) {
      this.sun.position.copy(this.dir).multiplyScalar(200);
    }
  }

  /**
   * Fit the shadow frustum(s) around the player. Call once per frame after apply().
   * @param camera the active camera
   * @param focus point to centre the near cascade on (normally the player's position). When
   *              omitted, a point a little ahead of the camera on its own height is used.
   */
  fitShadowToCamera(camera: THREE.Camera, focus?: { x: number; y: number; z: number }): void {
    if (this.cascades === 0) return;
    const f = this.focus;
    if (focus && Number.isFinite(focus.x + focus.y + focus.z)) f.set(focus.x, focus.y, focus.z);
    else {
      camera.getWorldDirection(this.fwd);
      this.fwd.y = 0;
      if (this.fwd.lengthSq() > 1e-6) this.fwd.normalize();
      f.setFromMatrixPosition(camera.matrixWorld).addScaledVector(this.fwd, this.quality.shadowRadii[0] * 0.5);
    }
    this.place(this.sun, 0, f);
    const far = this.sunFar;
    if (far && this.sun.shadow.autoUpdate) {
      // The wide cascade only re-centres once the focus has drifted, and otherwise refreshes at a low rate.
      const r = this.quality.shadowRadii[1];
      const moved = !(this.farFocus.distanceToSquared(f) < (r * 0.15) ** 2);
      if (moved || ++this.farFrame >= FAR_REFRESH_FRAMES) {
        this.farFrame = 0;
        if (moved) this.farFocus.copy(f);
        this.place(far, 1, this.farFocus);
        far.shadow.needsUpdate = true;
      }
    }
  }

  private place(light: THREE.DirectionalLight, cascade: number, f: THREE.Vector3): void {
    const d = this.dir;
    const fit = computeShadowFit(this.fit, d.x, d.y, d.z, f.x, f.y, f.z, this.quality.shadowRadii[cascade], this.quality.shadowMapSize);
    light.position.set(fit.px, fit.py, fit.pz);
    light.target.position.set(fit.cx, fit.cy, fit.cz);
    light.target.updateMatrixWorld();
    const c = light.shadow.camera;
    if (c.far !== fit.far) { c.near = fit.near; c.far = fit.far; c.updateProjectionMatrix(); }
  }

  dispose(): void {
    this.sun.shadow.map?.dispose();
    this.sunFar?.shadow.map?.dispose();
    this.sun.dispose();
    this.sunFar?.dispose();
    this.hemi.dispose();
    this.group.removeFromParent();
  }
}
