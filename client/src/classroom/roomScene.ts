// A walk-in room as a GameScene: real classrooms ("room:<Classroom.id>") and the
// generic rooms of buildings without classroom data ("room:<door key>").
// Geometry comes from classroom/layout.ts; photos are loaded lazily when the
// scene is entered and every GPU resource is released in dispose().

import * as THREE from 'three';
import type { Classroom } from '../../../shared/types.ts';
import type { GameScene, SceneBounds } from '../core/sceneManager.ts';
import type { InteractionSystem } from '../player/interaction.ts';
import { RoomCollider } from '../interior/floorBuild.ts';
import { disposeTree, faceYaw, signMesh, signTexture, type SignLine } from '../interior/signs.ts';
import { GeomBuilder } from '../world/geomBuilder.ts';
import { layoutGroundAt, type RoomLayout } from './layout.ts';

export const roomSceneId = (key: string): string => `room:${key}`;

export interface RoomInfo {
  /** Classroom.id, or the generic door key. */
  key: string;
  /** "Boelter Hall 3400" */
  title: string;
  /** "Floor 3 · Classroom · 174 seats" */
  subtitle: string;
  classroom: Classroom | null;
  /** Extra plaque lines (approximate host building, procedural note ...). */
  notes: string[];
  /** Public references for a dedicated room's location and design. */
  sources?: { title: string; url: string }[];
  /** Photo URLs (relative to the page). */
  photos: string[];
}

export interface PhotoPanel { url: string; mesh: THREE.Mesh; loaded: boolean; failed: boolean; x: number; z: number; }

const WALL_T = 0.2;
const C = {
  floor: '#a79f8e', carpet: '#4b6078', wall: '#efe9dc', wallLow: '#b7ad98', ceiling: '#f5f3ec', board: '#f8f8f4', boardFrame: '#6b6f76', screen: '#fdfdfd',
  seatAud: '#2774ae', seat: '#39414d', desk: '#c9b48f', door: '#7a5230', frame: '#3b2a1c', gold: '#ffd100', tier: '#8f8878',
};

function chairGeometry(color: string, fixed: boolean): THREE.BufferGeometry {
  const g = new GeomBuilder();
  g.box(0, 0, 0, 0, 0, 0.44, 0, 0.46, 0.08, 0.44, color);          // seat
  g.box(0, 0, 0, 0, 0, 0.74, 0.21, 0.46, 0.56, 0.07, color);       // back (behind the sitter = +z, the chair faces -z)
  if (fixed) g.box(0, 0, 0, 0, 0, 0.2, 0.05, 0.3, 0.4, 0.3, '#2b2f36');
  else for (const [x, z] of [[-0.19, -0.18], [0.19, -0.18], [-0.19, 0.2], [0.19, 0.2]]) g.box(0, 0, 0, 0, x, 0.2, z, 0.04, 0.4, 0.04, '#2b2f36');
  return g.build();
}

function deskGeometry(): THREE.BufferGeometry {
  const g = new GeomBuilder();
  g.box(0, 0, 0, 0, 0, 0.72, 0, 0.8, 0.05, 0.5, C.desk);
  for (const x of [-0.36, 0.36]) g.box(0, 0, 0, 0, x, 0.35, 0, 0.04, 0.7, 0.44, '#4a4f57');
  return g.build();
}

/**
 * What the interior system needs from a walk-in room scene. RoomScene (classrooms, generic rooms) and the
 * dedicated landmark rooms (classroom/landmarkRoom.ts) implement it; scene ids are roomSceneId(info.key).
 */
export interface WalkInRoom extends GameScene {
  readonly info: RoomInfo;
  readonly layout: RoomLayout;
  readonly panels: PhotoPanel[];
  readonly spawn: { x: number; z: number; yaw: number };
  readonly loadedPhotos: number;
  groundAt(x: number, z: number): number;
}

/** Finish palettes for RoomLayout.style: [hard floor, carpet, accent band on the front wall]. Index 0 is the standard look. */
const STYLES: Array<[string, string, string | null]> = [
  ['#a79f8e', '#4b6078', null],
  ['#b3a28a', '#5a4a6e', '#2774ae'],
  ['#9aa3a0', '#3f6659', '#ffd100'],
  ['#b9ae9c', '#6e4a3f', '#8bb8e8'],
];

export class RoomScene implements WalkInRoom {
  readonly id: string;
  readonly scene = new THREE.Scene();
  readonly collider = new RoomCollider();
  readonly bounds: SceneBounds;
  readonly panels: PhotoPanel[] = [];
  /** Spawn position (just inside the door) and the heading that faces the front of the room. */
  readonly spawn: { x: number; z: number; yaw: number };
  private loader = new THREE.TextureLoader();
  private disposed = false;
  private requested = false;
  private root = new THREE.Group();
  private projection: THREE.Mesh | null = null;

  constructor(readonly info: RoomInfo, readonly layout: RoomLayout, private interactions: InteractionSystem) {
    this.id = roomSceneId(info.key);
    this.scene.name = this.id;
    this.scene.background = new THREE.Color('#1a1f27');
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#8a8473', 1.9));
    const sun = new THREE.DirectionalLight('#fff4dc', 1.1);
    sun.position.set(-0.4, 1, 0.5);
    this.scene.add(sun, this.root);
    const l = layout, hw = l.width / 2, D = l.depth, H = l.height;
    this.bounds = { minX: -hw, maxX: hw, minZ: 0, maxZ: D };
    this.spawn = { x: l.spawn.x, z: l.spawn.z, yaw: 0 };
    this.collider.ceilY = H;
    const gb = new GeomBuilder(), glow = new GeomBuilder();
    const topY = layoutGroundAt(l, 0, D);

    // ---- shell ----
    const st = STYLES[l.style % STYLES.length] ?? STYLES[0];
    gb.box(0, 0, D / 2, 0, 0, -0.1, 0, l.width, 0.2, D, l.kind === 'auditorium' || l.kind === 'lounge' || l.kind === 'unit' || l.kind === 'pods' ? st[1] : st[0]);
    if (st[2]) gb.box(0, 0, 0, 0, 0, 0.5, 0.02, l.width, 1.0, 0.03, st[2]); // dado band on the teaching wall
    gb.box(0, 0, D / 2, 0, 0, H + 0.1, 0, l.width, 0.2, D, C.ceiling);
    const wall = (minX: number, maxX: number, minZ: number, maxZ: number): void => {
      gb.box((minX + maxX) / 2, 0, (minZ + maxZ) / 2, 0, 0, H / 2, 0, maxX - minX, H, maxZ - minZ, C.wall);
      this.collider.addRect(minX, maxX, minZ, maxZ, -1, H + 1);
    };
    wall(-hw - WALL_T, hw + WALL_T, -WALL_T, 0);
    wall(-hw - WALL_T, hw + WALL_T, D, D + WALL_T);
    wall(-hw - WALL_T, -hw, 0, D);
    wall(hw, hw + WALL_T, 0, D);
    for (let z = 2; z < D - 0.5; z += 3.6) for (let x = -hw + 1.8; x < hw - 0.6; x += 3.6) glow.box(x, 0, z, 0, 0, H - 0.03, 0, 1.3, 0.05, 0.6, '#fffbe8');

    // ---- tiers ----
    if (l.tiers) {
      const t = l.tiers;
      for (let r = 1; r <= t.rows; r++) {
        const z0 = t.z0 + r * t.rowDepth, z1 = r === t.rows ? D : z0 + t.rowDepth, h = r * t.rise;
        gb.box(0, 0, (z0 + z1) / 2, 0, 0, h / 2, 0, l.width, h, z1 - z0, r % 2 ? C.tier : '#9a9383');
        glow.box(0, 0, z0, 0, 0, h - 0.01, 0.03, l.width, 0.02, 0.05, C.gold); // step nosing
      }
    }

    // ---- teaching wall ----
    if (l.teaching && l.boardWidth > 0) {
      const bw = l.boardWidth, big = l.kind === 'auditorium';
      const by = big ? 2.3 : 1.65, bh = big ? 2.6 : 1.25;
      gb.box(0, 0, 0, 0, 0, by, 0.03, bw + 0.14, bh + 0.14, 0.05, C.boardFrame);
      glow.box(0, 0, 0, 0, 0, by, 0.06, bw, bh, 0.02, big ? C.screen : C.board);
      gb.box(0, 0, 0, 0, 0, by - bh / 2 - 0.08, 0.1, bw * 0.8, 0.04, 0.12, C.boardFrame); // tray
      gb.box(0, 0, big ? 3.6 : 2.4, 0, 0, H - 0.25, 0, 0.4, 0.22, 0.45, '#2b2f36');       // ceiling projector
      if (info.photos.length) {
        // the ceiling projector shows the room's first photo on the board / screen
        const phh = bh * 0.94, pww = Math.min(bw * 0.94, phh * 4 / 3);
        this.projection = new THREE.Mesh(new THREE.PlaneGeometry(pww, phh), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
        this.projection.position.set(0, by, 0.075);
        this.projection.name = 'projection'; this.projection.visible = false;
        this.root.add(this.projection);
      }
    }

    // ---- furniture ----
    for (const b of l.boxes) gb.box(b.x, b.y, b.z, 0, 0, 0, 0, b.sx, b.sy, b.sz, b.color);
    for (const s of l.solids) this.collider.addRect(s.minX, s.maxX, s.minZ, s.maxZ, s.bottom - 0.05, s.top);
    const instanced = (geo: THREE.BufferGeometry, items: { x: number; y: number; z: number; rot: number }[]): void => {
      if (!items.length) { geo.dispose(); return; }
      const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }), items.length);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
      items.forEach((s, i) => { q.setFromAxisAngle(up, s.rot); m.compose(p.set(s.x, s.y, s.z), q, one); mesh.setMatrixAt(i, m); });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.name = 'instances';
      this.root.add(mesh);
    };
    instanced(chairGeometry(l.kind === 'auditorium' ? C.seatAud : C.seat, l.kind === 'auditorium'), l.seats);
    instanced(deskGeometry(), l.desks);

    // ---- door (back wall) ----
    const dx = l.spawn.x;
    gb.box(dx, topY, D, 0, 0, 1.12, -0.03, 1.3, 2.24, 0.06, C.frame);
    gb.box(dx, topY, D, 0, 0, 1.06, -0.07, 1.08, 2.12, 0.05, C.door);
    gb.box(dx - 0.4, topY, D, 0, 0, 1.05, -0.11, 0.08, 0.16, 0.05, C.gold);
    const exitSign = signMesh(signTexture([{ text: 'EXIT', size: 54, color: '#ffffff', wrap: false, align: 'center', weight: 800 }], { width: 192, height: 80, background: '#2f7d46', vcenter: true }), 0.8, 0.33);
    exitSign.position.set(dx, topY + 2.5, D - 0.02); exitSign.rotation.y = faceYaw(0, -1); this.root.add(exitSign);

    // ---- photo panels (left wall, then right wall) and the info plaque (right wall, front) ----
    const frontLen = l.tiers ? l.tiers.z0 - 0.6 : Math.min(D - 2, 9);
    const pw = Math.min(2.6, Math.max(1.5, frontLen - 0.8)), ph = pw * 0.75;
    const photos = info.photos.slice(0, 4);
    photos.forEach((url, i) => {
      const left = i % 2 === 0, row = i >> 1;
      const z = 0.5 + pw / 2 + (left ? 0 : 1.5) + row * (pw + 0.4);
      const x = left ? -hw : hw, n = left ? 1 : -1;
      gb.box(x, 0, z, 0, n * 0.03, 1.95, 0, 0.06, ph + 0.18, pw + 0.18, '#2b2118');
      const mat = new THREE.MeshBasicMaterial({ color: '#c9ccd2' });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), mat);
      mesh.position.set(x + n * 0.07, 1.95, z); mesh.rotation.y = faceYaw(n, 0); mesh.name = `photo:${i}`;
      this.root.add(mesh);
      const cap = signMesh(signTexture([{ text: `${info.title} — photo © UC Regents (dts.ucla.edu)`, size: 24, color: '#ffffff', wrap: false, align: 'center' }], { width: 640, height: 44, background: '#12304d', vcenter: true }), pw, pw * 44 / 640);
      cap.position.set(x + n * 0.07, 1.95 - ph / 2 - 0.2, z); cap.rotation.y = faceYaw(n, 0); this.root.add(cap);
      this.panels.push({ url, mesh, loaded: false, failed: false, x: x + n * 0.9, z });
    });
    if (!photos.length && info.classroom) {
      const m = signMesh(signTexture([
        { text: 'No photo published', size: 52, weight: 800, color: '#12304d', align: 'center' },
        { text: 'UCLA publishes photos only for general assignment classrooms. This room\'s layout is a procedural stand-in.', size: 28, weight: 500, gap: 14, align: 'center' },
      ], { width: 640, height: 480, background: '#e9e4d6', border: '#8b8f96', vcenter: true }), Math.min(pw, 2), Math.min(pw, 2) * 0.75);
      m.position.set(-hw + 0.02, 1.9, 0.5 + pw / 2); m.rotation.y = faceYaw(1, 0); m.name = 'no-photo-placard'; this.root.add(m);
    }
    {
      const c = info.classroom;
      const lines: SignLine[] = [
        { text: info.title, size: 50, weight: 800, color: '#ffffff' },
        { text: info.subtitle, size: 28, color: C.gold, gap: 4 },
      ];
      if (c) {
        lines.push({ text: l.capacityKnown ? `Capacity: ${c.capacity} seats` : `Capacity not published (${l.capacity} seats shown)`, size: 26, color: '#e8eef5', gap: 10 });
        lines.push({ text: c.generalAssignment ? 'General assignment classroom' : 'Departmental room (Schedule of Classes)', size: 26, color: '#e8eef5' });
        lines.push({ text: 'EQUIPMENT & FEATURES', size: 22, color: C.gold, gap: 14 });
        if (c.features.length) {
          const max = 11;
          c.features.slice(0, max).forEach((f) => lines.push({ text: `• ${f}`, size: 24, weight: 500, color: '#ffffff', wrap: false, gap: 3 }));
          if (c.features.length > max) lines.push({ text: `+ ${c.features.length - max} more (press P)`, size: 22, color: '#b9c7d6', gap: 3 });
        } else lines.push({ text: 'No equipment list published for this room.', size: 24, weight: 500, color: '#ffffff' });
      }
      for (const n of info.notes) lines.push({ text: n, size: 21, weight: 500, color: '#b9c7d6', gap: 10 });
      const plW = Math.min(2.0, Math.max(1.2, frontLen - 0.6)), plH = Math.min(2.5, plW * 1.3);
      const m = signMesh(signTexture(lines, { width: 600, height: Math.round(600 * plH / plW), background: '#12304d', accent: C.gold, padding: 28 }), plW, plH);
      m.position.set(hw - 0.02, 1.7, (photos.length > 1 ? 0.5 + pw + 1.9 : 0.4) + plW / 2); m.rotation.y = faceYaw(-1, 0); m.name = 'plaque';
      // with two or more photos the right wall also carries a photo; keep the plaque clear of it
      if (photos.length > 1 && m.position.z + plW / 2 > D - 0.3) m.position.z = D - 0.3 - plW / 2;
      this.root.add(m);
    }

    const lit = new THREE.Mesh(gb.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
    lit.name = 'room-shell';
    this.root.add(lit, new THREE.Mesh(glow.build(), new THREE.MeshBasicMaterial({ vertexColors: true })));
    this.root.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
  }

  groundAt(x: number, z: number): number { return layoutGroundAt(this.layout, x, z); }

  /** Number of photo textures currently on the GPU. */
  get loadedPhotos(): number { return this.panels.filter((p) => p.loaded).length; }

  private loadPhotos(): void {
    if (this.requested) return;
    this.requested = true;
    for (const p of this.panels) {
      this.loader.load(p.url, (tex) => {
        if (this.disposed) { tex.dispose(); return; }
        tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
        const mat = p.mesh.material as THREE.MeshBasicMaterial;
        mat.map = tex; mat.color.set('#ffffff'); mat.needsUpdate = true;
        // keep the photo's aspect ratio inside the frame
        const img = tex.image as { width: number; height: number };
        if (img?.width && img?.height) { const a = (img.width / img.height) / (4 / 3); p.mesh.scale.set(Math.min(1, a), Math.min(1, 1 / a), 1); p.mesh.updateMatrix(); }
        p.loaded = true;
        if (p === this.panels[0] && this.projection) {
          const pm = this.projection.material as THREE.MeshBasicMaterial;
          pm.map = tex; pm.needsUpdate = true; this.projection.visible = true;
        }
      }, undefined, () => { p.failed = true; });
    }
  }

  enter(): void {
    this.loadPhotos();
    const l = this.layout;
    this.interactions.add({ id: `${this.id}:exit`, kind: 'room:exit', owner: this.id, x: l.spawn.x, z: l.depth - 0.7, radius: 1.5, prompt: 'Leave the room', data: { key: this.info.key } });
    this.panels.forEach((p, i) => this.interactions.add({ id: `${this.id}:photo${i}`, kind: 'room:photo', owner: this.id, x: p.x, z: p.z, radius: 2.2, prompt: 'View photo', data: { key: this.info.key, index: i } }));
  }

  exit(): void { this.interactions.removeByOwner(this.id); }

  update(): void { /* static scene */ }

  dispose(): void {
    this.disposed = true;
    this.interactions.removeByOwner(this.id);
    this.scene.remove(this.root);
    disposeTree(this.root);
    for (const p of this.panels) p.loaded = false;
  }
}
