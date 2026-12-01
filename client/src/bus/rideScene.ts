// The bus ride between zones: a tiny separate GameScene. The bus stands at the origin (facing
// north) while a looping strip of freeway scrolls past, so the seated player (and any other
// rider — they share PlayerState.interior = RIDE_INTERIOR) simply keeps a fixed seat position.

import * as THREE from 'three';
import type { GameScene } from '../core/sceneManager.ts';
import { CollisionGrid } from '../world/collision.ts';
import { GeomBuilder } from '../world/geomBuilder.ts';
import { TONE_MAPPING } from '../world/grading.ts';
import { buildSky, type Sky, type SkyLook } from '../world/sky.ts';
import { BUS_FLOOR_Y, buildBus, type BusMesh } from './busMesh.ts';

export const RIDE_SCENE_ID = 'ride:bus';
/** PlayerState.interior while riding (not a Building.id). */
export const RIDE_INTERIOR = 'bus:ride';
const PERIOD = 240;   // length of the looping scenery strip (m)
const SPEED = 27;     // m/s (~60 mph)
const LANE_X = 1.9;   // the bus drives in the right-hand lane of the northbound carriageway

function signTexture(lines: [string, string]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0d6b3c'; g.fillRect(0, 0, 1024, 256);
  g.strokeStyle = '#ffffff'; g.lineWidth = 8; g.strokeRect(10, 10, 1004, 236);
  g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '700 84px system-ui, "Segoe UI", Arial, sans-serif'; g.fillText(lines[0], 512, 88, 960);
  g.font = '600 58px system-ui, "Segoe UI", Arial, sans-serif'; g.fillText(lines[1], 512, 184, 960);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class BusRideScene implements GameScene {
  readonly id = RIDE_SCENE_ID;
  readonly scene = new THREE.Scene();
  readonly collider = new CollisionGrid(16);
  readonly bus: BusMesh;
  /** Under the open sky: Game drives this scene's light rig (applySky) from the real time / weather. */
  readonly outdoor = true;
  readonly toneMapping = TONE_MAPPING;
  /** The same rig the exteriors use (sun, sky light, fog, background), without shadows. */
  private sky: Sky;
  private groundMat: THREE.MeshBasicMaterial;
  private groundColor = new THREE.Color('#b7b08c');
  private strips: THREE.Group[] = [];
  private scroll = 0;
  private time = 0;
  private signMat: THREE.MeshBasicMaterial;
  private signTex: THREE.CanvasTexture | null = null;

  constructor() {
    this.scene.name = this.id;

    // lights, fog and sky colour: without a rig the lit bus and freeway are black on black
    this.sky = buildSky(this.scene, undefined, { shadows: false });
    this.groundMat = new THREE.MeshBasicMaterial({ color: this.groundColor.clone(), depthWrite: false });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), this.groundMat);
    ground.rotation.x = -Math.PI / 2; ground.renderOrder = -50;
    this.scene.add(ground);

    this.signMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const strip = this.buildStrip();
    for (let i = -1; i <= 2; i++) {
      const s = i === -1 ? strip : strip.clone();
      this.strips.push(s); this.scene.add(s);
    }

    // far hills (do not scroll)
    const hills = new GeomBuilder();
    const c = new THREE.Color();
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2, r = 620 + ((i * 37) % 90), h = 60 + ((i * 53) % 80), w = 150 + ((i * 29) % 90);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      c.setHSL(0.24 + ((i * 7) % 5) * 0.012, 0.22, 0.42 + ((i * 13) % 6) * 0.015);
      for (let k = 0; k < 5; k++) {
        const a0 = (k / 5) * Math.PI * 2, a1 = ((k + 1) / 5) * Math.PI * 2;
        hills.tri(x + Math.cos(a0) * w, 0, z + Math.sin(a0) * w, x, h, z, x + Math.cos(a1) * w, 0, z + Math.sin(a1) * w, c.r, c.g, c.b);
      }
    }
    const hillMesh = new THREE.Mesh(hills.build(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }));
    this.scene.add(hillMesh);

    this.bus = buildBus();
    this.bus.group.position.set(LANE_X, 0, 0);
    this.scene.add(this.bus.group);
  }

  /** One PERIOD of freeway: carriageways, lane dashes, median barrier, lamp posts, palms, one sign gantry. */
  private buildStrip(): THREE.Group {
    const group = new THREE.Group();
    const gb = new GeomBuilder();
    const box = (x: number, y: number, z: number, sx: number, sy: number, sz: number, color: string): void => gb.box(0, 0, 0, 0, x, y, z, sx, sy, sz, color);
    box(0, -0.05, 0, 30, 0.1, PERIOD, '#55585e');                        // asphalt
    box(0, 0.4, 0, 0.5, 0.8, PERIOD, '#b9b6ae');                          // median barrier
    for (const x of [-14.6, 14.6]) box(x, 0.005, 0, 0.25, 0.012, PERIOD, '#f3f3ee'); // edge lines
    for (const x of [0.6, -0.6]) box(x, 0.005, 0, 0.2, 0.012, PERIOD, '#e3c84a');
    for (let z = -PERIOD / 2 + 4; z < PERIOD / 2; z += 12) for (const x of [-10.9, -7.3, -3.7, 3.7, 7.3, 10.9]) box(x, 0.005, z, 0.16, 0.012, 3.2, '#f3f3ee');
    for (let z = -PERIOD / 2 + 20; z < PERIOD / 2; z += 40) {
      box(15.4, 4.5, z, 0.18, 9, 0.18, '#8c9096'); box(14.2, 8.9, z, 2.6, 0.14, 0.2, '#8c9096');   // lamp
      for (const [x, dz] of [[20, 9], [-21, 23], [27, 31], [-26, 3]] as const) {                    // palms
        box(x, 4.5, z + dz, 0.35, 9, 0.35, '#7a6248');
        box(x, 9.3, z + dz, 3.8, 0.5, 1.0, '#4f8a3c'); box(x, 9.3, z + dz, 1.0, 0.5, 3.8, '#5f9a48');
      }
    }
    for (let i = 0; i < 6; i++) box(i % 2 ? 42 : -44, 3 + (i % 3), -PERIOD / 2 + 20 + i * 40, 18, 6 + (i % 3) * 2, 26, i % 2 ? '#d8cdb8' : '#c9b8a0'); // roadside buildings
    // gantry over the northbound lanes
    const gz = -70;
    box(15.2, 3.6, gz, 0.4, 7.2, 0.4, '#70757c'); box(0.9, 3.6, gz, 0.4, 7.2, 0.4, '#70757c'); box(8, 7.1, gz, 14.8, 0.35, 0.35, '#70757c');
    const mesh = new THREE.Mesh(gb.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(11, 2.75), this.signMat);
    sign.position.set(8, 5.9, gz + 0.25);
    group.add(mesh, sign);
    return group;
  }

  /** Text of the freeway sign, e.g. ['134 EAST', 'Pasadena · Rose Bowl']; also sets the bus blind. */
  setRoute(sign: [string, string], destination: string): void {
    this.signTex?.dispose();
    this.signTex = signTexture(sign);
    this.signMat.map = this.signTex; this.signMat.needsUpdate = true;
    this.bus.setDestination(destination);
    this.scroll = 0;
  }

  /** Real time of day + weather (Game calls this every frame while the scene is shown). */
  applySky(look: SkyLook & { groundScale: readonly [number, number, number] }): void {
    this.sky.apply(look);
    // the far ground is unlit: scale it like the exteriors' ground layers
    this.groundMat.color.setRGB(this.groundColor.r * look.groundScale[0], this.groundColor.g * look.groundScale[1], this.groundColor.b * look.groundScale[2]);
  }

  enter(): void { this.bus.setDoorsOpen(false); }
  exit(): void { /* nothing registered */ }

  groundAt(): number { return BUS_FLOOR_Y; }

  update(dt: number, camera: THREE.PerspectiveCamera): void {
    this.time += dt;
    this.scroll = (this.scroll + SPEED * dt) % PERIOD;
    this.strips.forEach((s, i) => { s.position.z = (i - 1) * -PERIOD + this.scroll; });
    this.bus.roll(SPEED * dt);
    this.bus.update(dt);
    this.bus.group.position.y = Math.sin(this.time * 9) * 0.012;
    this.sky.update(camera, 0, 0);
  }

  dispose(): void {
    this.bus.dispose();
    this.signTex?.dispose();
    // geometries and materials (ground, hills, the freeway strip and its clones, the shared sign material)
    this.scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose(); });
  }
}
