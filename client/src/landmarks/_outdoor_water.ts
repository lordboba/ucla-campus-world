// Cheap animated-water shaders for the outdoor fountains: one fragment shader with a few variants
// (inward sheet flow, falling sheet, churning pool, rippled basin, jet / curtain strips) and a
// GPU-animated point spray (ballistic droplets or rising mist). No textures, no render targets, no
// refraction; scene fog is honoured. Creating the materials needs no WebGL context (node-safe).
import * as THREE from 'three';
import { makeRng } from './_outdoor_util.ts';

export type WaterVariant = 'inward' | 'fall' | 'pool' | 'basin' | 'strip';

const VERT = /* glsl */ `
varying vec3 vPos;
varying vec2 vUv;
#include <common>
#include <fog_pars_vertex>
void main() {
  vPos = position;
  vUv = uv;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAG_HEAD = /* glsl */ `
uniform float uTime;
uniform float uR;     // outer radius (inward / basin)
uniform float uWell;  // inner radius (inward)
uniform float uSpeed;
uniform vec3 uDeep;
uniform vec3 uShallow;
varying vec3 vPos;
varying vec2 vUv;
#include <common>
#include <fog_pars_fragment>
float hash21(vec2 p) {
  // wrap the lattice first: the flow terms grow with uTime (up to 3600 s) and fract(p * 123.34)
  // loses its float32 precision once p reaches the thousands
  p = mod(p, 289.0);
  p = fract(p * vec2(123.34, 345.45));
  p += dot(p, p + 34.345);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

const FRAG_BODY: Record<WaterVariant, string> = {
  // thin sheet running over the stones toward the centre, foaming where it wells up and where it drops
  inward: /* glsl */ `
    float r = length(vPos.xz);
    vec2 dir = vPos.xz / max(r, 1e-3);
    float rn = clamp((r - uWell) / max(uR - uWell, 1e-3), 0.0, 1.0);
    float t = uTime * uSpeed;
    // Flow noise: the angle picks a point on a fixed circle in noise space and the radial coordinate
    // (r + t * v) slides that circle along a fixed direction. (Scaling dir by (r + t * v) instead makes
    // the tangential frequency grow with time: the sheet turned into static within a couple of minutes.)
    float n1 = vnoise(dir * 4.5 + vec2(0.83, 0.56) * ((r + t * 0.9) * 1.15));
    float n2 = vnoise(dir * 11.0 + vec2(-0.48, 0.88) * ((r + t * 1.6) * 2.9) + 11.0);
    float n3 = vnoise(dir * 17.0 + (r + t * 2.4) * 0.33);            // long radial streaks sliding inward
    float ripple = n1 * 0.55 + n2 * 0.45;
    float streak = smoothstep(0.62, 0.92, n3) * (0.22 + 0.55 * (1.0 - rn)) * (0.35 + 0.65 * n1);
    float lip = smoothstep(0.17, 0.0, rn) * (0.55 + 0.45 * n2);      // white water accelerating into the drop
    float spring = smoothstep(0.90, 1.0, rn) * (0.35 + 0.65 * n2) * 0.7; // wells up at the perimeter
    float crest = smoothstep(0.70, 0.90, ripple) * 0.45;
    float foam = clamp(max(max(streak * 0.75, lip), max(spring, crest)), 0.0, 1.0);
    vec3 col = mix(uDeep, uShallow, smoothstep(0.2, 0.8, ripple));
    col += vec3(0.9, 0.95, 1.0) * pow(n2, 7.0) * 0.4;                // moving glints
    col = mix(col, vec3(0.93, 0.97, 1.0), foam * 0.85);
    float alpha = mix(0.36, 0.9, foam) + 0.10 * ripple;
  `,
  // sheet of water falling down the inside of the well (uv.y = 1 at the lip)
  fall: /* glsl */ `
    float r = length(vPos.xz);
    vec2 dir = vPos.xz / max(r, 1e-3);
    float t = uTime * uSpeed;
    float depth = 1.0 - vUv.y;
    float s1 = vnoise(dir * 23.0 + vec2(0.0, 1.0) * (depth * 2.2 - t * 1.9));
    float s2 = vnoise(dir * 57.0 + vec2(1.0, 0.0) * (depth * 5.0 - t * 3.1));
    float streak = s1 * 0.55 + s2 * 0.45;
    float sheet = smoothstep(0.30, 0.85, streak);
    vec3 col = mix(uShallow * 0.75, vec3(0.90, 0.96, 1.0), sheet * 0.7);
    col = mix(col, vec3(0.95, 0.98, 1.0), smoothstep(0.12, 0.0, depth) * 0.7);
    col *= 1.0 - depth * 0.78;
    float alpha = 1.0;
  `,
  // churning pool at the bottom of the well
  pool: /* glsl */ `
    float r = length(vPos.xz);
    float t = uTime * uSpeed;
    float n = vnoise(vPos.xz * 3.2 + vec2(t * 0.7, -t * 0.5)) * 0.6 + vnoise(vPos.xz * 7.5 - t) * 0.4;
    float edge = smoothstep(uR * 0.45, uR, r);
    float foam = smoothstep(0.50, 0.78, n + edge * 0.40);
    vec3 col = mix(uDeep * 0.5, vec3(0.80, 0.90, 0.95), foam * 0.75);
    float alpha = 1.0;
  `,
  // formal basin: concentric ripples from the centre plus a light chop
  basin: /* glsl */ `
    float r = length(vPos.xz);
    float t = uTime * uSpeed;
    float rings = sin(r * 7.5 - t * 4.2) * 0.5 + 0.5;
    rings *= exp(-r * 0.32);
    float n = vnoise(vPos.xz * 2.6 + vec2(t * 0.35, t * 0.22)) * 0.6 + vnoise(vPos.xz * 6.5 - t * 0.5) * 0.4;
    float k = clamp(n * 0.75 + rings * 0.55, 0.0, 1.0);
    vec3 col = mix(uDeep, uShallow, k);
    float foam = smoothstep(uWell + 0.55, uWell, r) * (0.55 + 0.45 * n);  // churn where the tiers land
    col = mix(col, vec3(0.93, 0.97, 1.0), foam * 0.8);
    col += vec3(1.0) * pow(n, 8.0) * 0.45;
    float alpha = 0.86;
  `,
  // jets, arcs and curtains: uv.y runs along the flow, uv.x across the strip
  strip: /* glsl */ `
    float t = uTime * uSpeed;
    float s1 = vnoise(vec2(vUv.x * 9.0, vUv.y * 5.0 - t * 3.2));
    float s2 = vnoise(vec2(vUv.x * 23.0 + 3.0, vUv.y * 11.0 - t * 5.5));
    float body = s1 * 0.6 + s2 * 0.4;
    float across = uWell > 0.5 ? 1.0 : smoothstep(0.0, 0.3, vUv.x) * smoothstep(1.0, 0.7, vUv.x);
    float ends = smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.82, vUv.y);
    vec3 col = mix(uShallow, vec3(0.96, 0.98, 1.0), smoothstep(0.35, 0.8, body));
    float alpha = smoothstep(0.22, 0.62, body) * across * mix(0.55, 1.0, ends) * uR;
  `,
};

const FRAG_TAIL = /* glsl */ `
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export interface WaterOptions {
  /** inward / basin / pool: outer radius in mesh-local metres. strip: overall opacity (0..1). */
  radius?: number;
  /** inward: well radius. basin: radius of the churn around the centre piece. strip: 1 = closed curtain (no edge fade). */
  inner?: number;
  speed?: number;
  deep?: THREE.ColorRepresentation;
  shallow?: THREE.ColorRepresentation;
}

/** Water material. Mesh-local x/z must be centred on the fountain axis for the radial variants. */
export function createWaterMaterial(variant: WaterVariant, o: WaterOptions = {}): THREE.ShaderMaterial {
  const transparent = variant === 'inward' || variant === 'basin' || variant === 'strip';
  return new THREE.ShaderMaterial({
    name: `outdoor-water-${variant}`,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uR: { value: o.radius ?? 1 },
        uWell: { value: o.inner ?? 0 },
        uSpeed: { value: o.speed ?? 1 },
        uDeep: { value: new THREE.Color(o.deep ?? 0x1d4a55) },
        uShallow: { value: new THREE.Color(o.shallow ?? 0x6fb3bd) },
      },
    ]),
    vertexShader: VERT,
    fragmentShader: `${FRAG_HEAD}\nvoid main() {\n${FRAG_BODY[variant]}\n${FRAG_TAIL}`,
    fog: true,
    transparent,
    depthWrite: !transparent,
    side: variant === 'strip' ? THREE.DoubleSide : variant === 'fall' ? THREE.BackSide : THREE.FrontSide,
  });
}

// ---------------------------------------------------------------- GPU point spray

export interface SprayEmitter {
  /** Emission point (mesh-local). */
  origin: [number, number, number];
  /** Mean initial velocity, m/s. */
  velocity: [number, number, number];
  /** Random velocity spread, m/s. */
  spread: number;
  /** Random start offset radius, metres. */
  jitter?: number;
  count: number;
  /** Seconds a droplet lives before it is recycled. */
  life: number;
}

export interface SprayOptions {
  gravity?: number;       // m/s^2 downward (negative = buoyant mist)
  size?: number;          // world-space diameter in metres
  color?: THREE.ColorRepresentation;
  opacity?: number;
  seed?: number;
  /** Fade in as well as out (mist). */
  soft?: boolean;
}

const SPRAY_VERT = /* glsl */ `
uniform float uTime;
uniform float uGravity;
uniform float uSize;
uniform float uPixels;
attribute vec3 aVel;
attribute vec2 aPhase; // x = phase 0..1, y = life seconds
varying float vAge;
#include <common>
#include <fog_pars_vertex>
void main() {
  float age = fract(uTime / aPhase.y + aPhase.x);
  float tt = age * aPhase.y;
  vec3 p = position + aVel * tt;
  p.y -= 0.5 * uGravity * tt * tt;
  vAge = age;
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = clamp(uSize * uPixels / max(0.1, -mvPosition.z), 1.0, 96.0);
  #include <fog_vertex>
}`;

const SPRAY_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uSoft;
varying float vAge;
#include <common>
#include <fog_pars_fragment>
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r2 = dot(d, d) * 4.0;
  if (r2 > 1.0) discard;
  float fade = mix(1.0 - vAge * vAge, sin(vAge * 3.14159), uSoft);
  float alpha = (1.0 - r2) * mix(1.0, 1.0 - r2, uSoft) * fade * uOpacity;
  gl_FragColor = vec4(uColor, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

/** Points whose motion is evaluated entirely in the vertex shader from `uTime` (zero CPU per frame). */
export function createSpray(emitters: ReadonlyArray<SprayEmitter>, o: SprayOptions = {}): THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> {
  let total = 0;
  for (const e of emitters) total += e.count;
  const pos = new Float32Array(total * 3), vel = new Float32Array(total * 3), ph = new Float32Array(total * 2);
  const rnd = makeRng(o.seed ?? 4242);
  let i = 0, maxReach = 0;
  for (const e of emitters) {
    for (let k = 0; k < e.count; k++, i++) {
      const j = e.jitter ?? 0;
      pos[i * 3] = e.origin[0] + (rnd() - 0.5) * 2 * j;
      pos[i * 3 + 1] = e.origin[1];
      pos[i * 3 + 2] = e.origin[2] + (rnd() - 0.5) * 2 * j;
      vel[i * 3] = e.velocity[0] + (rnd() - 0.5) * 2 * e.spread;
      vel[i * 3 + 1] = e.velocity[1] + (rnd() - 0.5) * 2 * e.spread;
      vel[i * 3 + 2] = e.velocity[2] + (rnd() - 0.5) * 2 * e.spread;
      ph[i * 2] = rnd();
      ph[i * 2 + 1] = e.life * (0.8 + rnd() * 0.4);
    }
    const g = Math.abs(o.gravity ?? 9.8);
    const reach = Math.hypot(...e.origin) + (Math.hypot(...e.velocity) + e.spread * 2) * e.life * 1.2 + 0.5 * g * e.life * e.life * 1.44;
    maxReach = Math.max(maxReach, reach);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aVel', new THREE.BufferAttribute(vel, 3));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(ph, 2));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), maxReach + 1);
  const mat = new THREE.ShaderMaterial({
    name: 'outdoor-spray',
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uGravity: { value: o.gravity ?? 9.8 },
        uSize: { value: o.size ?? 0.07 },
        uPixels: { value: 700 },
        uColor: { value: new THREE.Color(o.color ?? 0xeaf6ff) },
        uOpacity: { value: o.opacity ?? 0.85 },
        uSoft: { value: o.soft ? 1 : 0 },
      },
    ]),
    vertexShader: SPRAY_VERT,
    fragmentShader: SPRAY_FRAG,
    fog: true,
    transparent: true,
    depthWrite: false,
  });
  const points = new THREE.Points(geo, mat);
  points.name = 'outdoor-spray';
  return points;
}

/** Ribbon following a ballistic arc from `from` with initial velocity `vel` until it falls to y = endY. */
export function arcStripGeometry(from: THREE.Vector3, vel: THREE.Vector3, endY: number, width: number, segments: number, gravity = 9.8): THREE.BufferGeometry {
  // time of flight
  const a = -0.5 * gravity, b = vel.y, c = from.y - endY;
  const disc = Math.max(0, b * b - 4 * a * c);
  const T = (-b - Math.sqrt(disc)) / (2 * a);
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const side = new THREE.Vector3(-vel.z, 0, vel.x);
  if (side.lengthSq() < 1e-8) side.set(1, 0, 0);
  side.normalize().multiplyScalar(width / 2);
  for (let i = 0; i <= segments; i++) {
    const t = (T * i) / segments;
    const x = from.x + vel.x * t, y = from.y + vel.y * t - 0.5 * gravity * t * t, z = from.z + vel.z * t;
    const w = 1 + 0.5 * (i / segments);
    pos.push(x - side.x * w, y, z - side.z * w, x + side.x * w, y, z + side.z * w);
    uv.push(0, i / segments, 1, i / segments);
    if (i < segments) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}
