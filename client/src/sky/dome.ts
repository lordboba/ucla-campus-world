// Sky dome: analytic gradient + sun disc/glow + moon with real phase + layered noise clouds +
// horizon haze, and a Points star field. Both draw at infinity (z = w), so they need no scaling,
// never clip against the far plane and are hidden by all scene geometry.

import * as THREE from 'three';
import { makeCloudNoise } from './noise.ts';
import type { SkyQuality } from './quality.ts';
import type { SkyState } from './skyState.ts';
import { siderealAngleDeg } from './solar.ts';

const CLOUD_GLSL = /* glsl */ `
  uniform sampler2D uNoise;
  uniform vec2 uCloudOffset;
  uniform float uCloudCover;
  vec2 cloudUv(vec3 d) { return d.xz / (max(d.y, 0.0) + 0.1); }
  float cloudNoise(vec2 uv) {
    return texture2D(uNoise, uv * 0.2 + uCloudOffset).r * 0.64
         + texture2D(uNoise, uv * 0.74 + uCloudOffset * 3.0 + vec2(0.37, 0.11)).r * 0.36;
  }
  float cloudThreshold() { return mix(0.8, 0.06, uCloudCover); }
  float cloudDensityFromNoise(float n) {
    float thr = cloudThreshold();
    return smoothstep(thr, thr + 0.17, n) * smoothstep(0.0, 0.1, uCloudCover);
  }
`;

const DOME_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    gl_Position = p.xyww;
  }
`;

const DOME_FRAG = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uFogColor;
  uniform vec3 uSunColor;
  uniform vec3 uCloudLit;
  uniform vec3 uCloudShade;
  uniform float uHaze;
  uniform float uSunGlow;
  uniform float uSunDisc;
  uniform float uTwilight;
  uniform float uMoonBright;
  uniform float uNightness;
  uniform float uLightning;
  varying vec3 vDir;
  ${CLOUD_GLSL}

  void main() {
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);
    float above = smoothstep(-0.02, 0.015, d.y);
    vec3 col = mix(uHorizon, uZenith, 1.0 - exp(-h * 4.5));

    float sd = max(dot(d, uSunDir), 0.0);
    float dens = 0.0;
    vec3 cloudCol = vec3(0.0);
    float cloudFade = smoothstep(0.0, 0.16, d.y);
    if (uCloudCover > 0.004 && d.y > 0.0) {
      vec2 uv = cloudUv(d);
      float n = cloudNoise(uv);
      float thr = cloudThreshold();
      dens = cloudDensityFromNoise(n);
      #if CLOUD_DETAIL >= 1
        vec2 toSun = uSunDir.xz / (length(uSunDir.xz) + 0.25);
        float n2 = cloudNoise(uv + toSun * 0.22);
        float lit = 1.0 - 0.8 * smoothstep(thr, thr + 0.38, n2);
        lit *= 1.0 - 0.3 * smoothstep(thr + 0.18, thr + 0.55, n);
      #else
        float lit = 1.0 - 0.75 * smoothstep(thr + 0.05, thr + 0.45, n);
      #endif
      cloudCol = mix(uCloudShade, uCloudLit, lit) * (0.9 + 0.2 * n);
      // Thin edges near the sun light up.
      cloudCol += uSunColor * uSunGlow * pow(sd, 20.0) * (1.0 - dens * 0.7) * 0.9;
      cloudCol += vec3(0.75, 0.8, 1.0) * uLightning * (0.35 + 0.65 * n);
      #if CLOUD_DETAIL >= 2
        float wisp = texture2D(uNoise, uv * 0.11 + uCloudOffset * 2.0 + vec2(0.5, 0.23)).r;
        float w = smoothstep(0.5, 0.95, wisp) * 0.4 * smoothstep(0.03, 0.4, uCloudCover) * cloudFade;
        col = mix(col, uCloudLit, w * (1.0 - dens));
      #endif
      dens *= cloudFade;
    }

    // Moon: a small sphere shaded by the real sun direction, so the phase and tilt are correct.
    float md = dot(d, uMoonDir);
    if (md > 0.9995) {
      vec3 mx = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir));
      vec3 my = cross(uMoonDir, mx);
      vec2 p = vec2(dot(d, mx), dot(d, my)) / 0.021;
      float r2 = dot(p, p);
      if (r2 < 1.0) {
        vec3 n = vec3(p, sqrt(1.0 - r2));
        vec3 l = vec3(dot(uSunDir, mx), dot(uSunDir, my), -dot(uSunDir, uMoonDir));
        float lit = smoothstep(-0.04, 0.12, dot(n, l));
        float mare = 0.82 + 0.18 * texture2D(uNoise, p * 0.11 + 0.3).r;
        float edge = smoothstep(1.0, 0.86, r2);
        // The unlit part stays sky-coloured (plus a trace of earthshine at night).
        vec3 moonCol = vec3(0.86, 0.85, 0.8) * mare;
        col = mix(col, moonCol, edge * max(lit, 0.03 * uNightness) * uMoonBright * above);
      }
    }

    // Sun disc (hidden by cloud) and composite the cloud layer.
    float disc = smoothstep(0.99982, 0.99994, sd) * uSunDisc * above;
    col = mix(col, cloudCol, dens);

    // Horizon haze: the horizon line is exactly the fog colour so distant geometry melts into it.
    // In fog the whole dome sinks into it (a marine layer has no clear sky above).
    float hz = exp(-h * mix(9.0, 0.5, uHaze));
    col = mix(col, uFogColor, max(hz, pow(uHaze, 0.7) * 0.9));
    col = mix(uFogColor, col, above);

    // Scattering around the sun: tight + wide lobes, and a low band along the horizon at twilight.
    float clearing = 1.0 - dens * 0.85;
    float lobe = pow(sd, 48.0) * 0.55 + pow(sd, 7.0) * 0.22;
    vec2 sh = uSunDir.xz / (length(uSunDir.xz) + 1e-4);
    float band = pow(max(dot(normalize(d.xz + 1e-5), sh) * 0.5 + 0.5, 0.0), 3.0) * exp(-h * 5.5) * uTwilight;
    float lowFade = smoothstep(-0.25, 0.0, d.y);
    col += uSunColor * uSunGlow * (lobe * clearing + band * 1.1) * lowFade;
    col += uSunColor * disc * (1.0 - dens) * 6.0;

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const STAR_VERT = /* glsl */ `
  attribute vec3 aStar; // x: size px, y: brightness, z: twinkle phase
  uniform mat3 uStarRot;
  uniform float uVisibility;
  uniform float uPixelRatio;
  uniform float uTime;
  uniform vec3 uMoonDir;
  varying float vAlpha;
  varying float vTint;
  ${CLOUD_GLSL}
  void main() {
    vec3 d = uStarRot * position;
    float a = aStar.y * uVisibility * smoothstep(0.02, 0.22, d.y);
    a *= 0.82 + 0.18 * sin(uTime * (1.5 + aStar.z) + aStar.z * 40.0);
    // No stars in front of the moon disc (it is drawn by the dome, which renders before the stars).
    a *= 1.0 - smoothstep(0.99962, 0.99974, dot(d, uMoonDir));
    if (uCloudCover > 0.004 && d.y > 0.0) {
      vec2 uv = cloudUv(d);
      float n = textureLod(uNoise, uv * 0.2 + uCloudOffset, 0.0).r * 0.64
              + textureLod(uNoise, uv * 0.74 + uCloudOffset * 3.0 + vec2(0.37, 0.11), 0.0).r * 0.36;
      a *= 1.0 - cloudDensityFromNoise(n);
    }
    vAlpha = a;
    vTint = aStar.z;
    vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * d, 1.0);
    gl_Position = a > 0.004 ? p.xyww : vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = aStar.x * uPixelRatio;
  }
`;

const STAR_FRAG = /* glsl */ `
  varying float vAlpha;
  varying float vTint;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float f = smoothstep(0.5, 0.08, length(c));
    vec3 tint = mix(vec3(1.0, 0.86, 0.7), vec3(0.75, 0.85, 1.0), fract(vTint * 3.7));
    gl_FragColor = vec4(mix(vec3(1.0), tint, 0.55) * vAlpha * f, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cloud drift: fraction of the noise tile per second per m/s of wind (exaggerated ~3x for readability). */
const CLOUD_DRIFT = 0.2 * 3 / 1500;

export class SkyDome {
  readonly group = new THREE.Group();
  /** Shared cloud uniforms, exposed so other effects (e.g. cloud shadows) can sample the same field. */
  readonly cloudUniforms: { uNoise: THREE.IUniform<THREE.DataTexture>; uCloudOffset: THREE.IUniform<THREE.Vector2>; uCloudCover: THREE.IUniform<number> };
  private readonly domeMat: THREE.ShaderMaterial;
  private readonly starMat: THREE.ShaderMaterial;
  private readonly dome: THREE.Mesh;
  private readonly stars: THREE.Points;
  private readonly noiseTex: THREE.DataTexture;
  private readonly starRot4 = new THREE.Matrix4();
  private readonly pole = new THREE.Vector3();
  private lastSiderealMs = NaN;
  private time = 0;

  constructor(quality: SkyQuality) {
    this.group.name = 'sky-dome';
    const noise = makeCloudNoise(256);
    this.noiseTex = new THREE.DataTexture(noise as BufferSource, 256, 256, THREE.RedFormat, THREE.UnsignedByteType);
    this.noiseTex.wrapS = this.noiseTex.wrapT = THREE.RepeatWrapping;
    this.noiseTex.magFilter = THREE.LinearFilter;
    this.noiseTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.noiseTex.generateMipmaps = true;
    this.noiseTex.needsUpdate = true;
    this.cloudUniforms = {
      uNoise: { value: this.noiseTex },
      uCloudOffset: { value: new THREE.Vector2() },
      uCloudCover: { value: 0 },
    };

    this.domeMat = new THREE.ShaderMaterial({
      name: 'sky-dome',
      side: THREE.BackSide, depthWrite: false, depthTest: true, depthFunc: THREE.LessEqualDepth, fog: false,
      defines: { CLOUD_DETAIL: quality.cloudDetail },
      uniforms: {
        ...this.cloudUniforms,
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
        uZenith: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uFogColor: { value: new THREE.Color() },
        uSunColor: { value: new THREE.Color() },
        uCloudLit: { value: new THREE.Color() },
        uCloudShade: { value: new THREE.Color() },
        uHaze: { value: 0 }, uSunGlow: { value: 0 }, uSunDisc: { value: 1 }, uTwilight: { value: 0 },
        uMoonBright: { value: 0 }, uNightness: { value: 0 }, uLightning: { value: 0 },
      },
      vertexShader: DOME_VERT,
      fragmentShader: DOME_FRAG,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, quality.domeSegments[0], quality.domeSegments[1]), this.domeMat);
    this.dome.name = 'sky-dome-mesh';
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 1000; // last of the opaque pass: everything in front has already written depth
    this.dome.matrixAutoUpdate = false;
    this.group.add(this.dome);

    // Stars: uniformly distributed on the sphere, brightness on a steep power law.
    const n = quality.starCount;
    const rand = mulberry32(90095);
    const pos = new Float32Array(n * 3);
    const attr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const y = rand() * 2 - 1;
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(1 - y * y);
      pos[i * 3] = Math.cos(a) * r; pos[i * 3 + 1] = y; pos[i * 3 + 2] = Math.sin(a) * r;
      const m = rand() ** 5;
      attr[i * 3] = 1.6 + m * 3.2;
      attr[i * 3 + 1] = 0.3 + m * 0.7 + rand() * 0.15;
      attr[i * 3 + 2] = rand();
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    starGeo.setAttribute('aStar', new THREE.BufferAttribute(attr, 3));
    this.starMat = new THREE.ShaderMaterial({
      name: 'sky-stars',
      transparent: true, depthWrite: false, depthTest: true, depthFunc: THREE.LessEqualDepth, fog: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        ...this.cloudUniforms,
        uStarRot: { value: new THREE.Matrix3() },
        uMoonDir: this.domeMat.uniforms.uMoonDir, // same Vector3 as the dome's
        uVisibility: { value: 0 }, uPixelRatio: { value: 1 }, uTime: { value: 0 },
      },
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
    });
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.stars.name = 'sky-stars';
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -1000; // first of the transparent pass, behind every other blended object
    this.stars.matrixAutoUpdate = false;
    this.stars.visible = false;
    this.group.add(this.stars);
  }

  /**
   * Copy a SkyState into the uniforms and advance cloud drift.
   * @param latDeg,lonDeg place, for the star-field rotation
   * @param pixelRatio renderer pixel ratio (star point size)
   */
  update(dt: number, s: SkyState, latDeg: number, lonDeg: number, pixelRatio: number): void {
    const u = this.domeMat.uniforms;
    (u.uSunDir.value as THREE.Vector3).set(s.sunDir.x, s.sunDir.y, s.sunDir.z);
    (u.uMoonDir.value as THREE.Vector3).set(s.moonDir.x, s.moonDir.y, s.moonDir.z);
    (u.uZenith.value as THREE.Color).setRGB(s.zenithColor.r, s.zenithColor.g, s.zenithColor.b);
    (u.uHorizon.value as THREE.Color).setRGB(s.horizonColor.r, s.horizonColor.g, s.horizonColor.b);
    (u.uFogColor.value as THREE.Color).setRGB(s.fogColor.r, s.fogColor.g, s.fogColor.b);
    (u.uSunColor.value as THREE.Color).setRGB(s.sunGlowColor.r, s.sunGlowColor.g, s.sunGlowColor.b);
    (u.uCloudLit.value as THREE.Color).setRGB(s.cloudLitColor.r, s.cloudLitColor.g, s.cloudLitColor.b);
    (u.uCloudShade.value as THREE.Color).setRGB(s.cloudShadeColor.r, s.cloudShadeColor.g, s.cloudShadeColor.b);
    u.uHaze.value = s.fogAmount;
    u.uSunGlow.value = s.sunGlow;
    u.uSunDisc.value = s.sunDisc;
    u.uTwilight.value = s.twilight;
    u.uMoonBright.value = 0.45 + 0.55 * (1 - s.daylight);
    u.uNightness.value = 1 - s.daylight;
    u.uLightning.value = s.lightning;
    this.cloudUniforms.uCloudCover.value = s.cloudCover;

    // Clouds move with the wind (the pattern slides toward where the wind blows).
    const off = this.cloudUniforms.uCloudOffset.value;
    off.x -= s.wind.x * dt * CLOUD_DRIFT;
    off.y -= s.wind.z * dt * CLOUD_DRIFT;
    off.x -= Math.floor(off.x);
    off.y -= Math.floor(off.y);

    const vis = s.starVisibility;
    this.stars.visible = vis > 0.01;
    if (this.stars.visible) {
      this.time = (this.time + dt) % 3600;
      const su = this.starMat.uniforms;
      su.uVisibility.value = vis;
      su.uPixelRatio.value = pixelRatio;
      su.uTime.value = this.time;
      // The star field turns about the celestial pole with sidereal time; refresh every few seconds.
      if (!(Math.abs(s.timeMs - this.lastSiderealMs) < 4000)) {
        this.lastSiderealMs = s.timeMs;
        const lat = latDeg * Math.PI / 180;
        this.pole.set(0, Math.sin(lat), -Math.cos(lat));
        this.starRot4.makeRotationAxis(this.pole, -siderealAngleDeg(s.timeMs, lonDeg) * Math.PI / 180);
        (su.uStarRot.value as THREE.Matrix3).setFromMatrix4(this.starRot4);
      }
    }
  }

  dispose(): void {
    this.dome.geometry.dispose();
    this.stars.geometry.dispose();
    this.domeMat.dispose();
    this.starMat.dispose();
    this.noiseTex.dispose();
    this.group.removeFromParent();
  }
}
