// Standalone dev harness for the sky module (client/harness/sky.html). Not part of the game bundle.
// URL params are TEST-ONLY overrides; with none, the page shows the real LA time and clear fallback weather.

import * as THREE from 'three';
import type { QualityPreset, Weather, WeatherCondition } from '../../../shared/protocol-ext.ts';
import type { ZoneId } from '../../../shared/types.ts';
import { SkySystem, fallbackWeather, formatLaClock, formatWeatherHud } from './index.ts';

const q = new URLSearchParams(location.search);
const num = (k: string): number | null => { const v = q.get(k); if (v === null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const preset = (['phone', 'laptop', 'desktop'].includes(q.get('preset') ?? '') ? q.get('preset') : 'laptop') as QualityPreset;
const zone = (q.get('zone') === 'rosebowl' ? 'rosebowl' : 'ucla') as ZoneId;

const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: preset !== 'phone', powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, preset === 'desktop' ? 2 : 1));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 1700);

const sky = new SkySystem({ preset, zone, drawDistance: 1700 });
sky.attach(scene);
renderer.shadowMap.enabled = sky.lights.cascades > 0;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

// ---- test-only overrides from the URL ----
const tParam = q.get('t');
const timeMs = tParam ? Date.parse(tParam) : NaN;
let weather: Weather | null = null;
if (q.has('cond') || q.has('cloud') || q.has('rain') || q.has('vis') || q.has('wind')) {
  // With no explicit condition, infer one from the numbers so ?rain=4 or ?cloud=0.9 alone look right.
  const rainP = num('rain') ?? 0, cloudP = num('cloud') ?? 0, visP = num('vis');
  const inferred: WeatherCondition = rainP >= 1 ? 'rain' : rainP > 0 ? 'drizzle' : visP !== null && visP < 1000 ? 'fog'
    : cloudP > 0.85 ? 'overcast' : cloudP > 0.5 ? 'cloudy' : cloudP > 0.15 ? 'partly-cloudy' : 'clear';
  const cond = (q.get('cond') ?? inferred) as WeatherCondition;
  weather = {
    ...fallbackWeather(zone, Date.now()), source: 'nws', station: 'TEST', condition: cond,
    description: q.get('desc') ?? '', cloudCover: num('cloud') ?? 0, precipMmH: num('rain') ?? 0,
    visibilityM: num('vis'), tempC: num('temp') ?? 18, windSpeedMs: num('wind') ?? 3.5, windDirDeg: num('winddir') ?? 260, humidity: 0.6,
  };
}
if (Number.isFinite(timeMs) || weather) {
  sky.setTestOverride({ timeMs: Number.isFinite(timeMs) ? timeMs : undefined, weather: weather ?? undefined });
}

// ---- a small scene: ground, boxes, swaying cone trees ----
const groundMat = new THREE.MeshStandardMaterial({ color: 0x7f8f62, roughness: 0.95, metalness: 0 });
const ground = new THREE.Mesh(new THREE.PlaneGeometry(3400, 3400).rotateX(-Math.PI / 2), groundMat);
ground.receiveShadow = true;
scene.add(ground);
const plazaMat = new THREE.MeshStandardMaterial({ color: 0xb9b2a4, roughness: 0.9, metalness: 0 });
const plaza = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), plazaMat);
plaza.position.y = 0.02; plaza.receiveShadow = true;
scene.add(plaza);

let seed = 12345;
const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const boxGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const boxMat = new THREE.MeshStandardMaterial({ color: 0xc98f6a, roughness: 0.85 });
const boxes = new THREE.InstancedMesh(boxGeo, boxMat, 60);
boxes.castShadow = boxes.receiveShadow = true;
const m4 = new THREE.Matrix4(), pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
const col = new THREE.Color();
for (let i = 0; i < 60; i++) {
  const a = rnd() * Math.PI * 2, r = i < 8 ? 55 + rnd() * 30 : 110 + Math.pow(rnd(), 1.5) * 900;
  pos.set(Math.cos(a) * r, 0, Math.sin(a) * r);
  scl.set(8 + rnd() * 16, i < 8 ? 4 + rnd() * 8 : 8 + rnd() * 30, 8 + rnd() * 16);
  quat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rnd() * Math.PI);
  boxes.setMatrixAt(i, m4.compose(pos, quat, scl));
  boxes.setColorAt(i, col.setHSL(0.05 + rnd() * 0.06, 0.35 + rnd() * 0.2, 0.5 + rnd() * 0.2));
}
scene.add(boxes);

// Trees: cones that bend with the shared wind uniforms (how other modules would consume sky.wind).
const coneGeo = new THREE.ConeGeometry(1, 1, 9, 5).translate(0, 0.5, 0);
const treeMat = new THREE.MeshStandardMaterial({ color: 0x3f6b3a, roughness: 0.9 });
treeMat.onBeforeCompile = (shader) => {
  shader.uniforms.uWindDir = sky.wind.dir;
  shader.uniforms.uWindStrength = sky.wind.strength;
  shader.uniforms.uWindTime = sky.wind.time;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nuniform vec2 uWindDir; uniform float uWindStrength; uniform float uWindTime;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      {
        vec3 ip = instanceMatrix[3].xyz;
        float hgt = position.y;                       // 0 at the base .. 1 at the tip (pre-instance scale)
        float ph = dot(ip.xz, vec2(0.13, 0.17));
        float sway = (0.35 + 0.65 * sin(uWindTime * 1.7 + ph) * 0.5 + 0.5 * sin(uWindTime * 4.1 + ph * 2.3) * 0.3);
        float bend = hgt * hgt * (0.03 + 0.5 * uWindStrength) * sway;
        transformed.xz += uWindDir * bend * 2.0 / max(1.0, length(instanceMatrix[0].xyz) * 0.5);
      }`);
};
const trees = new THREE.InstancedMesh(coneGeo, treeMat, 46);
trees.castShadow = true;
const trunkGeo = new THREE.CylinderGeometry(0.25, 0.3, 1, 6).translate(0, 0.5, 0);
const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5b4634, roughness: 1 });
const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, 46);
trunks.castShadow = true;
quat.identity();
for (let i = 0; i < 46; i++) {
  const a = rnd() * Math.PI * 2, r = i < 12 ? 16 + rnd() * 22 : 45 + rnd() * 260;
  const h = 4 + rnd() * 5;
  pos.set(Math.cos(a) * r, 1.6, Math.sin(a) * r);
  trees.setMatrixAt(i, m4.compose(pos, quat, scl.set(1.3 + rnd() * 0.9, h, 1.3 + rnd() * 0.9)));
  trees.setColorAt(i, col.setHSL(0.27 + rnd() * 0.08, 0.35, 0.28 + rnd() * 0.12));
  pos.y = 0;
  trunks.setMatrixAt(i, m4.compose(pos, quat, scl.set(1, 2, 1)));
}
scene.add(trees, trunks);
// A stand-in "player" so the shadow focus has something to follow.
const player = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 1.0, 4, 10), new THREE.MeshStandardMaterial({ color: 0x2774ae }));
player.position.set(0, 0.9, 0); player.castShadow = true;
scene.add(player);

// ---- camera: 9 m behind the player, facing a compass bearing (default: toward the sun or moon) ----
const hud = document.getElementById('hud') as HTMLDivElement;
if (q.get('hud') === '0') hud.style.display = 'none';
const pitchDeg = num('pitch') ?? 16;
let bearing = num('look');
const baseGround = groundMat.color.clone(), basePlaza = plazaMat.color.clone();

function placeCamera(): void {
  const s = sky.state;
  if (bearing === null) {
    // Look ~22 deg to the side of the sun (moon at night) so the disc and the lit side of things are both in view.
    const d = s.sunElevationDeg > -6 ? s.sunDir : s.moonDir.y > 0 ? s.moonDir : s.sunDir;
    bearing = (Math.atan2(d.x, -d.z) * 180 / Math.PI + 22 + 360) % 360;
  }
  const b = bearing * Math.PI / 180, p = pitchDeg * Math.PI / 180;
  const fx = Math.sin(b), fz = -Math.cos(b);
  camera.position.set(-fx * 9, 3.2, -fz * 9);
  camera.lookAt(camera.position.x + fx * Math.cos(p), camera.position.y + Math.sin(p), camera.position.z + fz * Math.cos(p));
}

function resize(): void {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
let hudAt = 0;
let frames = 0;
let raf = 0;
function frame(now: number): void {
  raf = requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const nowMs = Date.now();
  camera.updateMatrixWorld();
  const s = sky.update(dt, nowMs, camera, player.position, renderer.getPixelRatio());
  placeCamera();
  // Wet ground: darker and glossier (what ground materials in the game would do with sky.wetness).
  const wet = sky.wetness.value;
  groundMat.roughness = 0.95 - 0.5 * wet; groundMat.color.copy(baseGround).multiplyScalar(1 - 0.35 * wet);
  plazaMat.roughness = 0.9 - 0.65 * wet; plazaMat.color.copy(basePlaza).multiplyScalar(1 - 0.4 * wet);
  renderer.render(scene, camera);
  frames++;
  if (now - hudAt > 500) {
    hudAt = now;
    const t = sky.controller.effectiveTime(nowMs);
    hud.textContent = `${formatLaClock(t)}  ·  ${formatWeatherHud(sky.controller.getWeather() ?? fallbackWeather(zone, nowMs)) || '—'}\n`
      + `sun el ${s.sunElevationDeg.toFixed(1)}° az ${s.sunAzimuthDeg.toFixed(0)}°  cloud ${s.cloudCover.toFixed(2)}  rain ${s.rainIntensity.toFixed(2)} (${sky.rain.count} streaks)  `
      + `fog ${s.fogAmount.toFixed(2)}  wet ${s.wetness.toFixed(2)}  stars ${s.starVisibility.toFixed(2)}  preset ${preset}`;
  }
}
raf = requestAnimationFrame(frame);

// Test handle for Playwright.
(window as unknown as { __sky: unknown }).__sky = {
  sky, renderer, scene, camera,
  get frames() { return frames; },
  stop(): void { cancelAnimationFrame(raf); sky.dispose(); renderer.dispose(); },
};
