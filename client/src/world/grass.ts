// Lawn grass near the player: the greenery library's turf (models/greenery/lawn_warm_season.glb,
// tools/blender/greenery/forms/turf.py) planted on the lawn cells of world/<zone>.lawn.png (1 m
// cells that the aerial photo shows as low green ground, tools/blender/procgen/ground_texture.py).
// Blade patches (1 m2 each) close by, tuft cards further out, the ground image beyond. Each patch
// is tilted to the terrain so blades neither float nor sink on slopes.

import * as THREE from 'three';
import { gltfLoader } from './landmarks.ts';
import { GROUND_ALBEDO_SCALE } from './sky.ts';
import type { Terrain } from './terrain.ts';

/** Blade height x this: the library's 4.8 cm mowed blades vanish from a third-person camera. */
const BLADE_Y = 2.2;

interface LawnManifest { file: string; nodes: { patch: { node: string }; tufts: { node: string } }; lodDistances: [number, number] }

/** Same scale as the trees (greenery.ts LOD_SCALE). */
const LOD_SCALE = 0.7;
const MOVE = 3; // re-plant after the player moved this far
const MID_TUFTS = false;

function hash2(i: number, j: number): number {
  let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

export class Grass {
  readonly group = new THREE.Group();
  private last: [number, number] = [Infinity, Infinity];
  private patches: THREE.InstancedMesh[] = [];
  private tufts: THREE.InstancedMesh[] = [];
  private near: number; private far: number;
  private tint: Float32Array = new Float32Array(0);
  private norm = new Map<string, [number, number, number]>();
  private patchNode = ''; private tuftNode = '';
  /** Graphics settings: share of the lawn cells planted (stable per cell). */
  private density = 1;
  setDensity(d: number): void { if (d !== this.density) { this.density = d; this.last = [Infinity, Infinity]; } }

  private constructor(private terrain: Terrain, private mask: Uint8Array, private mw: number, private mh: number,
    private cell: number, private x0: number, private z0: number, lod: [number, number]) {
    this.group.name = 'grass';
    this.near = lod[0] * LOD_SCALE; this.far = lod[1] * LOD_SCALE;
  }

  static async load(terrain: Terrain): Promise<Grass | null> {
    const g = terrain.ground;
    if (!g?.lawn) return null;
    const manifest = await (await fetch('models/greenery/manifest.json', { cache: 'no-cache' })).json();
    const spec = manifest.species?.lawn_warm_season as LawnManifest | undefined;
    if (!spec) return null;
    const [gltf, img] = await Promise.all([
      gltfLoader().loadAsync(`models/greenery/${spec.file}`),
      new THREE.ImageLoader().loadAsync(`world/${g.lawn.file}`),
    ]);
    const cv = document.createElement('canvas');
    cv.width = img.width; cv.height = img.height;
    const ctx = cv.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, img.width, img.height).data;
    // alpha = lawn, rgb = the ground image's colour of the cell (sRGB display colour)
    const mask = new Uint8Array(img.width * img.height);
    const tint = new Float32Array(img.width * img.height * 3);
    const c = new THREE.Color();
    for (let k = 0; k < mask.length; k++) {
      mask[k] = px[k * 4 + 3] > 127 ? 1 : 0;
      if (!mask[k]) continue;
      c.setRGB(px[k * 4] / 255, px[k * 4 + 1] / 255, px[k * 4 + 2] / 255, THREE.SRGBColorSpace);
      tint[k * 3] = c.r; tint[k * 3 + 1] = c.g; tint[k * 3 + 2] = c.b;
    }
    const grass = new Grass(terrain, mask, img.width, img.height, g.lawn.cell, g.x0, g.z0, spec.lodDistances);
    grass.tint = tint;
    gltf.scene.updateMatrixWorld(true);
    const make = (nodeName: string, capacity: number, out: THREE.InstancedMesh[]): void => {
      const node = gltf.scene.getObjectByName(nodeName);
      if (!node) return;
      const inv = new THREE.Matrix4().copy(node.matrixWorld).invert(), m = new THREE.Matrix4();
      node.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const geo = mesh.geometry.clone().applyMatrix4(m.multiplyMatrices(inv, mesh.matrixWorld));
        for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          if (mat.side !== THREE.DoubleSide) continue;
          mat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;', 'float faceDirection = 1.0;'); };
          mat.customProgramCacheKey = () => 'greenery-cards';
        }
        // per-instance colour = ground colour / the model's own mean colour, so the blades take the
        // lawn's colour (ground palette display colours are ~1/GROUND_ALBEDO_SCALE x real albedo)
        const col = geo.getAttribute('color');
        const mean = [0, 0, 0];
        if (col) { for (let i = 0; i < col.count; i++) { mean[0] += col.getX(i); mean[1] += col.getY(i); mean[2] += col.getZ(i); } }
        const n = col ? col.count : 1;
        grass.norm.set(nodeName, mean.map((v) => (col ? GROUND_ALBEDO_SCALE / Math.max(v / n, 0.02) : GROUND_ALBEDO_SCALE)) as [number, number, number]);
        const im = new THREE.InstancedMesh(geo, mesh.material, capacity);
        im.setColorAt(0, c.setRGB(1, 1, 1));
        im.count = 0; im.frustumCulled = false; im.receiveShadow = true;
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.name = `${nodeName}:${mesh.name}`;
        out.push(im); grass.group.add(im);
      });
    };
    const sq = (r: number) => Math.ceil((2 * r) / grass.cell + 2) ** 2;
    make(spec.nodes.patch.node, sq(grass.near), grass.patches);
    // the tuft cards read as scattered clumps, not a lawn: off until a full-coverage tile exists
    if (MID_TUFTS) make(spec.nodes.tufts.node, sq(grass.far), grass.tufts);
    grass.patchNode = spec.nodes.patch.node; grass.tuftNode = spec.nodes.tufts.node;
    return grass;
  }

  /** Is the 1 m cell (i, j) of the mask lawn? */
  private lawn(i: number, j: number): boolean {
    return i >= 0 && j >= 0 && i < this.mw && j < this.mh && this.mask[j * this.mw + i] === 1;
  }

  update(px: number, pz: number): void {
    if (Math.hypot(px - this.last[0], pz - this.last[1]) < MOVE) return;
    this.last = [px, pz];
    const c = this.cell, t = this.terrain;
    const ci = Math.floor((px - this.x0) / c), cj = Math.floor((pz - this.z0) / c), R = Math.ceil(this.far / c);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), qn = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1);
    const up = new THREE.Vector3(0, 1, 0), n = { x: 0, y: 1, z: 0 }, nv = new THREE.Vector3(), col = new THREE.Color();
    let np = 0, nt = 0;
    for (let j = cj - R; j <= cj + R; j++) {
      for (let i = ci - R; i <= ci + R; i++) {
        if (!this.lawn(i, j)) continue;
        if (this.density < 1 && hash2(i + 7919, j - 104729) >= this.density) continue;
        const x = this.x0 + (i + 0.5) * c, z = this.z0 + (j + 0.5) * c;
        const d = Math.hypot(x - px, z - pz);
        if (d > this.far) continue;
        t.normalAt(x, z, n);
        qn.setFromUnitVectors(up, nv.set(n.x, n.y, n.z));
        q.setFromAxisAngle(up, Math.floor(hash2(i, j) * 4) * (Math.PI / 2)).premultiply(qn);
        m.compose(p.set(x, t.heightAt(x, z) + 0.01, z), q, s.set(c, BLADE_Y, c));
        const k = (j * this.mw + i) * 3, tr = this.tint[k], tg = this.tint[k + 1], tb = this.tint[k + 2];
        const near = d < this.near, list = near ? this.patches : this.tufts, idx = near ? np++ : nt++;
        const f = this.norm.get(near ? this.patchNode : this.tuftNode) ?? [1, 1, 1];
        col.setRGB(tr * f[0], tg * f[1], tb * f[2]);
        for (const im of list) { im.setMatrixAt(idx, m); im.setColorAt(idx, col); }
      }
    }
    for (const im of this.patches) { im.count = np; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
    for (const im of this.tufts) { im.count = nt; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
  }

  dispose(): void {
    for (const im of [...this.patches, ...this.tufts]) { im.geometry.dispose(); im.dispose(); }
  }
}
