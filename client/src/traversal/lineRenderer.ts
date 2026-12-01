// GrappleLineRenderer: draws the grapple lines of the local and remote players.
// One merged, pre-allocated ribbon mesh for all lines (camera-facing, tapered from the hand to the anchor)
// plus one additive mesh for the anchor flashes: 2 draw calls regardless of the number of players,
// no per-frame allocation. Shape comes from ribbon.ts (taut line, slack sag, cast animation).
import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { PoseHint } from './camera.ts';
import { RIBBON_FLASH_TIME, RIBBON_THROW_TIME, ribbonPoint } from './ribbon.ts';
import { TRAVERSAL as T } from './types.ts';
import type { TraversalState } from './types.ts';

export interface GrappleLineOptions {
  /** Maximum simultaneous lines (local + remote). Default 24. */
  maxLines?: number;
  quality?: QualityPreset;
  /** Default line colour (hex). */
  color?: number;
}

interface Slot {
  key: string;
  used: boolean;
  /** Set by setLine() each frame; a line not refreshed before update() starts to fade. */
  fresh: boolean;
  hx: number; hy: number; hz: number;
  ax: number; ay: number; az: number;
  slack: number;
  age: number;
  /** 1 = fully visible, fades to 0 after release. */
  alpha: number;
  seed: number;
  r: number; g: number; b: number;
}

const SPIKES = 6;
const FADE_TIME = 0.16;
const NEAR_WIDTH = 0.06, FAR_WIDTH = 0.028;

export class GrappleLineRenderer {
  /** Add this to the scene that is being rendered (it holds both meshes). */
  readonly group = new THREE.Group();
  private slots: Slot[] = [];
  private byKey = new Map<string, Slot>();
  private segments: number;
  private lineGeo = new THREE.BufferGeometry();
  private flashGeo = new THREE.BufferGeometry();
  private lineMat: THREE.MeshBasicMaterial;
  private flashMat: THREE.MeshBasicMaterial;
  private linePos: Float32Array; private lineCol: Float32Array;
  private flashPos: Float32Array; private flashCol: Float32Array;
  private time = 0;
  private color = new THREE.Color();
  private p = [0, 0, 0]; private q = [0, 0, 0];
  private camPos = new THREE.Vector3(); private camRight = new THREE.Vector3(); private camUp = new THREE.Vector3();

  constructor(opts: GrappleLineOptions = {}) {
    const max = opts.maxLines ?? 24;
    const seg = this.segments = opts.quality === 'phone' ? 8 : opts.quality === 'laptop' ? 12 : 16;
    this.color.set(opts.color ?? 0xf4f1e6);
    for (let i = 0; i < max; i++) {
      this.slots.push({ key: '', used: false, fresh: false, hx: 0, hy: 0, hz: 0, ax: 0, ay: 0, az: 0, slack: 0, age: 0, alpha: 0, seed: i * 1.7, r: 1, g: 1, b: 1 });
    }
    // ---- ribbons: (seg + 1) cross-sections of 2 vertices per line ----
    const vPer = (seg + 1) * 2;
    this.linePos = new Float32Array(max * vPer * 3);
    this.lineCol = new Float32Array(max * vPer * 4);
    const index: number[] = [];
    for (let l = 0; l < max; l++) {
      for (let s = 0; s < seg; s++) {
        const a = l * vPer + s * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    this.lineGeo.setAttribute('position', new THREE.BufferAttribute(this.linePos, 3).setUsage(THREE.DynamicDrawUsage));
    this.lineGeo.setAttribute('color', new THREE.BufferAttribute(this.lineCol, 4).setUsage(THREE.DynamicDrawUsage));
    this.lineGeo.setIndex(index);
    this.lineGeo.setDrawRange(0, 0);
    this.lineMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const lines = new THREE.Mesh(this.lineGeo, this.lineMat);
    lines.frustumCulled = false; lines.renderOrder = 5; lines.name = 'grapple-lines';
    // ---- flashes: a small star of SPIKES triangles per line (centre bright, tips transparent) ----
    const fPer = SPIKES * 3;
    this.flashPos = new Float32Array(max * fPer * 3);
    this.flashCol = new Float32Array(max * fPer * 4);
    this.flashGeo.setAttribute('position', new THREE.BufferAttribute(this.flashPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.flashGeo.setAttribute('color', new THREE.BufferAttribute(this.flashCol, 4).setUsage(THREE.DynamicDrawUsage));
    this.flashGeo.setDrawRange(0, 0);
    this.flashMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false, fog: false });
    const flashes = new THREE.Mesh(this.flashGeo, this.flashMat);
    flashes.frustumCulled = false; flashes.renderOrder = 6; flashes.name = 'grapple-flashes';
    this.group.add(lines, flashes);
    this.group.name = 'grapple';
  }

  /**
   * Show / refresh a line this frame (call every frame while it is attached). A new key, or an anchor that
   * moved, restarts the cast animation and the anchor flash. `slack` = spare rope in metres.
   */
  setLine(key: string, hx: number, hy: number, hz: number, ax: number, ay: number, az: number, slack = 0, color?: number): void {
    let s = this.byKey.get(key);
    if (!s) {
      s = this.slots.find((c) => !c.used);
      if (!s) return; // pool exhausted: skip (never throws)
      s.used = true; s.key = key; s.age = 0; this.byKey.set(key, s);
      s.ax = ax; s.ay = ay; s.az = az;
    } else if (Math.abs(s.ax - ax) + Math.abs(s.ay - ay) + Math.abs(s.az - az) > 0.5 || s.alpha < 1 && !s.fresh) {
      s.age = 0;
    }
    s.fresh = true; s.alpha = 1;
    s.hx = hx; s.hy = hy; s.hz = hz; s.ax = ax; s.ay = ay; s.az = az; s.slack = slack > 0 ? slack : 0;
    if (color !== undefined) { const c = this.color; const r = c.r, g = c.g, b = c.b; c.set(color); s.r = c.r; s.g = c.g; s.b = c.b; c.setRGB(r, g, b); }
    else { s.r = this.color.r; s.g = this.color.g; s.b = this.color.b; }
  }

  /** Stop showing a line (it fades out quickly). Safe to call for unknown keys. */
  clearLine(key: string): void {
    const s = this.byKey.get(key);
    if (s) s.fresh = false;
  }

  /** Local player: derive the line from the simulation state (and the avatar's hand when a pose is given). */
  setLocal(state: TraversalState, pose?: PoseHint, key = 'local', renderX = state.x, renderY = state.y, renderZ = state.z): void {
    if (!state.attached) { this.clearLine(key); return; }
    const hx = pose ? pose.handX + (renderX - state.x) : renderX;
    const hy = pose ? pose.handY + (renderY - state.y) : renderY + T.HAND;
    const hz = pose ? pose.handZ + (renderZ - state.z) : renderZ;
    const d = Math.hypot(state.x - state.ax, state.y + T.HAND - state.ay, state.z - state.az);
    this.setLine(key, hx, hy, hz, state.ax, state.ay, state.az, state.ropeLen - d);
    // the cast / flash follow simulation time, so they stay right when the sim runs ahead of (or without) rendering
    const slot = this.byKey.get(key);
    if (slot) slot.age = state.attachAge;
  }

  /**
   * Remote player: p = PlayerState.p (feet), g = the PlayerTraversalExt anchor (null / undefined = no line).
   * Remote lines are drawn taut.
   */
  setRemote(id: string, p: ArrayLike<number>, g: ArrayLike<number> | null | undefined, color?: number): void {
    if (!g) { this.clearLine(id); return; }
    this.setLine(id, p[0], p[1] + T.HAND + 0.45, p[2], g[0], g[1], g[2], 0, color);
  }

  /** Forget lines whose key is not in `keep` (e.g. players that left). */
  retain(keep: (key: string) => boolean): void {
    for (const s of this.slots) if (s.used && !keep(s.key)) s.fresh = false;
  }

  get activeLines(): number { return this.byKey.size; }

  /** Rebuild the ribbons for this frame. Call once per frame after all setLine/setLocal/setRemote calls. */
  update(dt: number, camera: THREE.Camera): void {
    this.time += dt;
    const seg = this.segments, vPer = (seg + 1) * 2, fPer = SPIKES * 3;
    const pos = this.linePos, col = this.lineCol, fpos = this.flashPos, fcol = this.flashCol;
    camera.getWorldPosition(this.camPos);
    this.camRight.setFromMatrixColumn(camera.matrixWorld, 0);
    this.camUp.setFromMatrixColumn(camera.matrixWorld, 1);
    const cx = this.camPos.x, cy = this.camPos.y, cz = this.camPos.z;
    let nl = 0, nf = 0;
    const p = this.p, q = this.q;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.used) continue;
      s.age += dt;
      if (!s.fresh) {
        s.alpha -= dt / FADE_TIME;
        if (s.alpha <= 0) { s.used = false; this.byKey.delete(s.key); s.key = ''; continue; }
      }
      const reach = s.age >= RIBBON_THROW_TIME ? 1 : s.age / RIBBON_THROW_TIME;
      // released lines retract towards the hand
      const tipT = s.fresh ? 1 : s.alpha;
      const vo = nl * vPer;
      for (let k = 0; k <= seg; k++) {
        const t = (k / seg) * tipT;
        ribbonPoint(p, t, s.hx, s.hy, s.hz, s.ax, s.ay, s.az, s.slack, reach, this.time, s.seed);
        ribbonPoint(q, t + 0.02, s.hx, s.hy, s.hz, s.ax, s.ay, s.az, s.slack, reach, this.time, s.seed);
        // side = tangent x view, so the ribbon always faces the camera
        const tx = q[0] - p[0], ty = q[1] - p[1], tz = q[2] - p[2];
        const vx = cx - p[0], vy = cy - p[1], vz = cz - p[2];
        let sx = ty * vz - tz * vy, sy = tz * vx - tx * vz, sz = tx * vy - ty * vx;
        const sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
        const dist = Math.sqrt(vx * vx + vy * vy + vz * vz);
        // taper from the hand to the anchor, never thinner than ~1.5 px
        let w = NEAR_WIDTH + (FAR_WIDTH - NEAR_WIDTH) * (k / seg);
        const minW = dist * 0.0016;
        if (w < minW) w = minW;
        if (sl > 1e-9) { const f = (w * 0.5) / sl; sx *= f; sy *= f; sz *= f; } else { sx = w * 0.5; sy = 0; sz = 0; }
        const o = (vo + k * 2) * 3;
        pos[o] = p[0] - sx; pos[o + 1] = p[1] - sy; pos[o + 2] = p[2] - sz;
        pos[o + 3] = p[0] + sx; pos[o + 4] = p[1] + sy; pos[o + 5] = p[2] + sz;
        const c = (vo + k * 2) * 4;
        // slightly darker towards the anchor gives the line some depth
        const shade = 1 - 0.25 * (k / seg);
        const a = s.alpha * 0.95;
        col[c] = s.r * shade; col[c + 1] = s.g * shade; col[c + 2] = s.b * shade; col[c + 3] = a;
        col[c + 4] = s.r * shade; col[c + 5] = s.g * shade; col[c + 6] = s.b * shade; col[c + 7] = a;
      }
      nl++;
      // ---- anchor flash: a quick expanding star when the tip lands ----
      const fa = s.age - RIBBON_THROW_TIME * 0.8;
      if (s.fresh && fa > 0 && fa < RIBBON_FLASH_TIME) {
        const u = fa / RIBBON_FLASH_TIME;
        const dxc = cx - s.ax, dyc = cy - s.ay, dzc = cz - s.az;
        const dist = Math.sqrt(dxc * dxc + dyc * dyc + dzc * dzc);
        const size = (0.35 + 1.1 * Math.sqrt(u)) * (1 + dist * 0.012);
        const bright = (1 - u) * (1 - u);
        const rx = this.camRight.x, ry = this.camRight.y, rz = this.camRight.z;
        const ux = this.camUp.x, uy = this.camUp.y, uz = this.camUp.z;
        const fo = nf * fPer;
        for (let k = 0; k < SPIKES; k++) {
          const ang = (k / SPIKES) * Math.PI * 2 + s.seed + u * 1.2;
          const len = size * (k % 2 === 0 ? 1 : 0.55), half = 0.16 * size;
          const ca = Math.cos(ang), sa = Math.sin(ang);
          const o = (fo + k * 3) * 3, c = (fo + k * 3) * 4;
          // base of the spike straddles the centre, tip points outwards
          fpos[o] = s.ax + (-sa * rx + ca * ux) * half; fpos[o + 1] = s.ay + (-sa * ry + ca * uy) * half; fpos[o + 2] = s.az + (-sa * rz + ca * uz) * half;
          fpos[o + 3] = s.ax - (-sa * rx + ca * ux) * half; fpos[o + 4] = s.ay - (-sa * ry + ca * uy) * half; fpos[o + 5] = s.az - (-sa * rz + ca * uz) * half;
          fpos[o + 6] = s.ax + (ca * rx + sa * ux) * len; fpos[o + 7] = s.ay + (ca * ry + sa * uy) * len; fpos[o + 8] = s.az + (ca * rz + sa * uz) * len;
          fcol[c] = bright; fcol[c + 1] = bright * 0.95; fcol[c + 2] = bright * 0.75; fcol[c + 3] = 1;
          fcol[c + 4] = bright; fcol[c + 5] = bright * 0.95; fcol[c + 6] = bright * 0.75; fcol[c + 7] = 1;
          fcol[c + 8] = 0; fcol[c + 9] = 0; fcol[c + 10] = 0; fcol[c + 11] = 1;
        }
        nf++;
      }
      s.fresh = false; // must be refreshed by setLine() before the next update
    }
    this.lineGeo.setDrawRange(0, nl * seg * 6);
    this.flashGeo.setDrawRange(0, nf * fPer);
    if (nl > 0) { this.lineGeo.attributes.position.needsUpdate = true; this.lineGeo.attributes.color.needsUpdate = true; }
    if (nf > 0) { this.flashGeo.attributes.position.needsUpdate = true; this.flashGeo.attributes.color.needsUpdate = true; }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.lineGeo.dispose(); this.flashGeo.dispose();
    this.lineMat.dispose(); this.flashMat.dispose();
    this.byKey.clear();
    for (const s of this.slots) { s.used = false; s.key = ''; }
  }
}
