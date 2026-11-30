// GhostPlayer: plays a decoded ghost (shared/replay.ts) as a translucent avatar with its grapple line and a
// faint line along its whole route. The avatar comes from an injected factory (the real game passes its own
// avatar builder); the default is a simple capsule figure.
import * as THREE from 'three';
import { sampleGhost, type Ghost, type GhostPose } from '../../../shared/replay.ts';

export interface GhostAvatar {
  object: THREE.Object3D;
  /** Called when the ghost's animation changes ('idle', 'run', 'swing', ...). */
  setAnim?(anim: string): void;
  dispose?(): void;
}
export type AvatarFactory = () => GhostAvatar;

export interface GhostPlayerOptions {
  avatar?: AvatarFactory;
  color?: number;
  opacity?: number;
  /** Draw the route line (default true). */
  route?: boolean;
  /** Max vertices of the route line. */
  routePoints?: number;
}

function defaultAvatar(color: number, owned: { dispose(): void }[]): GhostAvatar {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color });
  const body = new THREE.CapsuleGeometry(0.32, 0.9, 4, 10), head = new THREE.SphereGeometry(0.24, 12, 8);
  owned.push(mat, body, head);
  const b = new THREE.Mesh(body, mat); b.position.y = 0.85;
  const h = new THREE.Mesh(head, mat); h.position.y = 1.72;
  g.add(b, h);
  return { object: g };
}

export class GhostPlayer {
  readonly group = new THREE.Group();
  readonly ghost: Ghost;
  private readonly avatar: GhostAvatar;
  private readonly owned: { dispose(): void }[] = [];
  private readonly lineGeo: THREE.BufferGeometry;
  private readonly linePos: Float32Array;
  private readonly line: THREE.Line;
  private readonly pose: GhostPose = { pos: [0, 0, 0], yaw: 0, anim: 'idle', grapple: null, done: false };
  private lastAnim = '';

  constructor(ghost: Ghost, opts: GhostPlayerOptions = {}) {
    this.ghost = ghost;
    const color = opts.color ?? 0x8fd0ff, opacity = opts.opacity ?? 0.42;
    this.group.name = 'ghost';
    this.avatar = (opts.avatar ?? (() => defaultAvatar(color, this.owned)))();
    // make whatever the factory returned translucent without touching materials it may share with live avatars
    this.avatar.object.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const fade = (mat: THREE.Material): THREE.Material => { const c = mat.clone(); c.transparent = true; c.opacity = opacity; c.depthWrite = false; this.owned.push(c); return c; };
      m.material = Array.isArray(m.material) ? m.material.map(fade) : fade(m.material);
      m.renderOrder = 3;
    });
    this.group.add(this.avatar.object);
    // grapple line (2 vertices)
    this.linePos = new Float32Array(6);
    this.lineGeo = new THREE.BufferGeometry();
    this.lineGeo.setAttribute('position', new THREE.BufferAttribute(this.linePos, 3));
    this.lineGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const lineMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: Math.min(1, opacity + 0.25), depthWrite: false });
    this.line = new THREE.Line(this.lineGeo, lineMat);
    this.line.frustumCulled = false;
    this.line.visible = false;
    this.owned.push(this.lineGeo, lineMat);
    this.group.add(this.line);
    if (opts.route !== false && ghost.count > 1) {
      const max = Math.max(2, opts.routePoints ?? 400);
      const step = Math.max(1, Math.ceil(ghost.count / max));
      const pts: number[] = [];
      for (let i = 0; i < ghost.count; i += step) pts.push(ghost.x[i]!, ghost.y[i]! + 0.9, ghost.z[i]!);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: opacity * 0.55, depthWrite: false });
      this.owned.push(geo, mat);
      this.group.add(new THREE.Line(geo, mat));
    }
    this.update(0);
  }

  /** Current interpolated pose (valid after update). */
  get current(): Readonly<GhostPose> { return this.pose; }

  /** Moves the ghost to `tMs` into its recording. Allocation-free. */
  update(tMs: number): void {
    const p = sampleGhost(this.ghost, tMs, this.pose);
    const o = this.avatar.object;
    o.position.set(p.pos[0], p.pos[1], p.pos[2]);
    o.rotation.y = p.yaw;
    if (p.anim !== this.lastAnim) { this.lastAnim = p.anim; this.avatar.setAnim?.(p.anim); }
    if (p.grapple) {
      const a = this.linePos;
      a[0] = p.pos[0]; a[1] = p.pos[1] + 1.3; a[2] = p.pos[2];
      a[3] = p.grapple[0]; a[4] = p.grapple[1]; a[5] = p.grapple[2];
      (this.lineGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      this.line.visible = true;
    } else this.line.visible = false;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.avatar.dispose?.();
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
  }
}
