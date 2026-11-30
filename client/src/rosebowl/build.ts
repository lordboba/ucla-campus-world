// Rose Bowl stadium meshes: tiered elliptical bowl, rim concourse, facade, tunnels, field stairs,
// football field (yard lines, numbers, end zones), goal posts, scoreboards and the marquee sign.
// Everything is generated from StadiumModel (rosebowl/model.ts); no external assets.

import * as THREE from 'three';
import { GeomBuilder } from '../world/geomBuilder.ts';
import { makeTextSprite, type TextSprite } from '../world/textSprite.ts';
import {
  FIELD_LEN, FIELD_WID, MOUTH_ROW, MOUTH_T, RAIL, RIM_H, ROW0_H, ROWS, SEAT_END, SEGMENTS, STAIR_STEPS, STAIR_T,
  StadiumModel, TUNNEL_CEIL, TUNNEL_CENTRES, TUNNEL_NAMES, TUNNEL_TOP, YARD, rowHeight, rowT, segmentKind,
} from './model.ts';

export interface StadiumMeshes {
  group: THREE.Group;
  triangles: number;
  /** Hide the floating name label while the player is inside the bowl. */
  setLabelVisible(v: boolean): void;
  dispose(): void;
}

type V3 = [number, number, number];
const FIELD_PAD = 8; // metres of apron included in the field texture on every side

// ------------------------------------------------------------------ textures
function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!];
}

function toTexture(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function drawRose(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.save(); g.translate(x, y);
  g.fillStyle = '#2f7d3a';
  for (const s of [-1, 1]) { g.beginPath(); g.ellipse(s * r * 0.95, r * 0.55, r * 0.6, r * 0.26, s * 0.5, 0, Math.PI * 2); g.fill(); }
  g.fillStyle = '#b3162c'; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#7d0d1e'; g.lineWidth = Math.max(2, r * 0.09);
  for (let i = 0; i < 4; i++) {
    g.beginPath(); g.arc(0, 0, r * (0.82 - i * 0.19), i * 1.3, i * 1.3 + Math.PI * 1.45); g.stroke();
  }
  g.restore();
}

/** Field incl. FIELD_PAD of apron; canvas x runs along the long axis. */
function fieldTexture(): THREE.CanvasTexture {
  const W = 2048, H = 1024;
  const [c, g] = makeCanvas(W, H);
  const lenM = FIELD_LEN + FIELD_PAD * 2, widM = FIELD_WID + FIELD_PAD * 2;
  const sx = W / lenM, sy = H / widM;
  const X = (m: number): number => (m + FIELD_PAD) * sx, Y = (m: number): number => (m + FIELD_PAD) * sy;
  g.fillStyle = '#4a8a40'; g.fillRect(0, 0, W, H);
  // mowing stripes every 5 yards between the goal lines
  for (let i = 0; i < 20; i++) {
    g.fillStyle = i % 2 ? '#3f8f3c' : '#368536';
    g.fillRect(X((10 + i * 5) * YARD), Y(0), 5 * YARD * sx + 1, FIELD_WID * sy);
  }
  // end zones
  const zone = (x0: number, color: string, text: string, textColor: string, flip: boolean): void => {
    g.fillStyle = color; g.fillRect(X(x0), Y(0), 10 * YARD * sx, FIELD_WID * sy);
    g.save();
    g.translate(X(x0 + 5 * YARD), Y(FIELD_WID / 2)); g.rotate(flip ? Math.PI / 2 : -Math.PI / 2);
    g.fillStyle = textColor; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `900 ${Math.floor(7.2 * YARD * sx)}px "Arial Black", Impact, system-ui, sans-serif`;
    g.fillText(text, 0, 4, FIELD_WID * sy * 0.86);
    g.restore();
  };
  zone(0, '#8c1d2c', 'ROSE BOWL', '#ffffff', false);
  zone(110 * YARD, '#2774ae', 'BRUINS', '#ffd100', true);
  // lines
  g.strokeStyle = '#ffffff'; g.fillStyle = '#ffffff';
  g.lineWidth = Math.max(3, 0.35 * sx);
  g.strokeRect(X(0), Y(0), FIELD_LEN * sx, FIELD_WID * sy);
  g.lineWidth = Math.max(2, 0.14 * sx);
  for (let yd = 10; yd <= 110; yd += 5) {
    g.beginPath(); g.moveTo(X(yd * YARD), Y(0)); g.lineTo(X(yd * YARD), Y(FIELD_WID)); g.stroke();
  }
  // hash marks every yard (college: 60 ft from each sideline) and at the sidelines
  for (let yd = 11; yd < 110; yd++) {
    if (yd % 5 === 0) continue;
    const x = X(yd * YARD);
    for (const m of [0.3, 18.29 - 0.3, FIELD_WID - 18.29 - 0.3, FIELD_WID - 0.9]) g.fillRect(x - 1, Y(m), 2, 0.6 * sy);
  }
  // yard numbers, readable from each sideline
  g.font = `700 ${Math.floor(2.4 * sy)}px system-ui, "Segoe UI", Arial, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let yd = 20; yd <= 100; yd += 10) {
    const n = String(yd <= 60 ? yd - 10 : 110 - yd).split('').join(' ');
    for (const [m, rot] of [[FIELD_WID - 9.5, 0], [9.5, Math.PI]] as const) {
      g.save(); g.translate(X(yd * YARD), Y(m)); g.rotate(rot); g.fillText(n, 0, 0); g.restore();
    }
  }
  // midfield logo
  drawRose(g, X(60 * YARD), Y(FIELD_WID / 2), 4.2 * sy);
  return toTexture(c);
}

function scoreboardTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(1024, 384);
  g.fillStyle = '#0c1118'; g.fillRect(0, 0, 1024, 384);
  g.strokeStyle = '#ffd100'; g.lineWidth = 8; g.strokeRect(8, 8, 1008, 368);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#ffffff'; g.font = '700 58px system-ui, "Segoe UI", Arial, sans-serif';
  g.fillText('ROSE BOWL STADIUM', 512, 62);
  g.fillStyle = '#9fb4c8'; g.font = '600 26px system-ui, "Segoe UI", Arial, sans-serif';
  g.fillText('PASADENA · CALIFORNIA', 512, 112);
  const team = (x: number, name: string, color: string, score: string): void => {
    g.fillStyle = color; g.fillRect(x - 190, 150, 380, 70);
    g.fillStyle = '#ffffff'; g.font = '800 46px system-ui, "Segoe UI", Arial, sans-serif'; g.fillText(name, x, 187);
    g.fillStyle = '#ffb000'; g.font = '700 110px "Courier New", ui-monospace, monospace'; g.fillText(score, x, 295);
  };
  team(250, 'UCLA', '#2774ae', '00');
  team(774, 'VISITOR', '#8c1d2c', '00');
  g.fillStyle = '#ffb000'; g.font = '700 54px "Courier New", ui-monospace, monospace';
  g.fillText('15:00', 512, 250);
  g.fillStyle = '#9fb4c8'; g.font = '600 26px system-ui, "Segoe UI", Arial, sans-serif';
  g.fillText('QTR 1', 512, 310);
  return toTexture(c);
}

function marqueeTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(1024, 320);
  g.fillStyle = '#f4efe2'; g.fillRect(0, 0, 1024, 320);
  g.strokeStyle = '#1f5a34'; g.lineWidth = 12; g.strokeRect(10, 10, 1004, 300);
  g.fillStyle = '#1f5a34'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = 'italic 700 170px Georgia, "Times New Roman", serif';
  g.fillText('Rose', 300, 165); g.fillText('Bowl', 760, 165);
  drawRose(g, 528, 150, 52);
  return toTexture(c);
}

function tunnelSignTexture(name: string): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 96);
  g.fillStyle = '#1f5a34'; g.fillRect(0, 0, 512, 96);
  g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '700 50px system-ui, "Segoe UI", Arial, sans-serif';
  g.fillText(`${name.toUpperCase()} TUNNEL`, 256, 50, 480);
  return toTexture(c);
}

// ------------------------------------------------------------------ geometry helpers
function quad(gb: GeomBuilder, a: V3, b: V3, c: V3, d: V3, col: THREE.Color): void {
  gb.tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], col.r, col.g, col.b);
  gb.tri(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], col.r, col.g, col.b);
}

/** Textured rectangle facing `n` (outward normal in XZ); the image's left edge is at the viewer's left. */
function signPlane(cx: number, cy: number, cz: number, nx: number, nz: number, w: number, h: number, tex: THREE.Texture, lit = false): THREE.Mesh {
  const rx = nz, rz = -nx; // viewer's right when looking along -n
  const g = new THREE.BufferGeometry();
  const x0 = cx - rx * w / 2, z0 = cz - rz * w / 2, x1 = cx + rx * w / 2, z1 = cz + rz * w / 2;
  g.setAttribute('position', new THREE.Float32BufferAttribute([x0, cy - h / 2, z0, x1, cy - h / 2, z1, x1, cy + h / 2, z1, x0, cy + h / 2, z0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([nx, 0, nz, nx, 0, nz, nx, 0, nz, nx, 0, nz], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const mat = lit ? new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }) : new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
  const m = new THREE.Mesh(g, mat);
  m.matrixAutoUpdate = false;
  return m;
}

// ------------------------------------------------------------------ build
export function buildStadium(model: StadiumModel): StadiumMeshes {
  const group = new THREE.Group();
  group.name = 'rose-bowl-stadium';
  const f = model.f;
  const P = (t: number, phi: number, y: number): V3 => { const p = model.point(t, phi); return [p[0], y, p[1]]; };
  const gb = new GeomBuilder();     // opaque, vertex coloured
  const glass = new GeomBuilder();  // translucent railings
  const col = new THREE.Color();
  const C = (hex: string, k = 1): THREE.Color => col.set(hex).multiplyScalar(k);

  const CONCRETE = '#b9b5ab', FACADE_A = '#ece5d3', FACADE_B = '#dfd7c2', BLUE = '#2774ae', GOLD = '#ffd100', BENCH = '#c9ccd2';
  const top = RIM_H + RAIL + 0.1;

  for (let i = 0; i < SEGMENTS; i++) {
    const kind = segmentKind(i), p0 = StadiumModel.edgePhi(i), p1 = StadiumModel.edgePhi(i + 1);
    const section = Math.floor(i / 8), shade = section % 2 ? 1 : 0.9;
    const walk = kind === 'aisle' || kind === 'stairs';
    const first = kind === 'tunnel' ? MOUTH_ROW : 0;
    for (let k = first; k < ROWS; k++) {
      const t0 = rowT(k), t1 = rowT(k + 1), h = rowHeight(k);
      const below = k === first ? (kind === 'tunnel' ? TUNNEL_CEIL : 0) : rowHeight(k - 1);
      if (!(kind === 'stairs' && k === 0)) {
        const riser = walk ? C('#d9d5cc') : k === 0 ? C('#f2efe8') : k >= 18 && k <= 20 ? C(GOLD, shade) : C(BLUE, shade * (k > 20 ? 0.82 : 1));
        quad(gb, P(t0, p0, below), P(t0, p1, below), P(t0, p1, h), P(t0, p0, h), riser);
      }
      quad(gb, P(t0, p0, h), P(t0, p1, h), P(t1, p1, h), P(t1, p0, h), walk ? C('#a39f96') : C(BENCH, 0.92 + 0.08 * ((k + section) % 2)));
    }
    // step up to the rim concourse + concourse deck
    quad(gb, P(SEAT_END, p0, rowHeight(ROWS - 1)), P(SEAT_END, p1, rowHeight(ROWS - 1)), P(SEAT_END, p1, RIM_H), P(SEAT_END, p0, RIM_H), C(CONCRETE, 0.9));
    quad(gb, P(SEAT_END, p0, RIM_H), P(SEAT_END, p1, RIM_H), P(1, p1, RIM_H), P(1, p0, RIM_H), C(CONCRETE, i % 2 ? 1 : 0.96));
    // facade with pilasters every 4th segment and a darker cornice
    const base = kind === 'tunnel' ? TUNNEL_CEIL : 0;
    quad(gb, P(1, p0, base), P(1, p1, base), P(1, p1, top - 1.4), P(1, p0, top - 1.4), C(i % 4 === 2 ? FACADE_B : FACADE_A));
    quad(gb, P(1, p0, top - 1.4), P(1, p1, top - 1.4), P(1, p1, top), P(1, p0, top), C('#c9bf9f'));
    if (kind !== 'tunnel') quad(gb, P(1.004, p0, 0), P(1.004, p1, 0), P(1.004, p1, 1.2), P(1.004, p0, 1.2), C('#a89f88'));
    // field wall railing (translucent so the front rows stay visible from the field)
    if (kind === 'seats' || kind === 'aisle') quad(glass, P(0, p0, ROW0_H), P(0, p1, ROW0_H), P(0, p1, ROW0_H + RAIL), P(0, p0, ROW0_H + RAIL), C('#ffffff'));

    if (kind === 'stairs') {
      for (let j = 0; j < STAIR_STEPS; j++) {
        const tA = STAIR_T * (1 - j / STAIR_STEPS), tB = STAIR_T * (1 - (j + 1) / STAIR_STEPS);
        const h0 = (j * ROW0_H) / STAIR_STEPS, h1 = ((j + 1) * ROW0_H) / STAIR_STEPS;
        quad(gb, P(tA, p0, h0), P(tA, p1, h0), P(tA, p1, h1), P(tA, p0, h1), C('#d9d5cc'));
        quad(gb, P(tA, p0, h1), P(tA, p1, h1), P(tB, p1, h1), P(tB, p0, h1), C('#a39f96'));
        for (const p of [p0, p1]) quad(gb, P(tA, p, 0), P(tB, p, 0), P(tB, p, h1), P(tA, p, h1), C('#c9c5bb'));
      }
    }
  }

  // tunnels: floor, side walls, ceiling, portal frame, parapet over the open cut
  const signs: THREE.Mesh[] = [];
  const textures: THREE.Texture[] = [];
  TUNNEL_CENTRES.forEach((c, ti) => {
    const lo = StadiumModel.edgePhi(c - 1), hi = StadiumModel.edgePhi(c + 2), mid = StadiumModel.centrePhi(c);
    quad(gb, P(-0.01, lo, 0.03), P(-0.01, hi, 0.03), P(1.03, hi, 0.03), P(1.03, lo, 0.03), C('#8b8880'));
    for (const p of [lo, hi]) {
      quad(gb, P(0, p, 0), P(1, p, 0), P(1, p, TUNNEL_CEIL), P(0, p, TUNNEL_CEIL), C('#d6d0c0'));
      quad(gb, P(0, p, TUNNEL_CEIL), P(MOUTH_T, p, TUNNEL_CEIL), P(MOUTH_T, p, TUNNEL_TOP), P(0, p, TUNNEL_TOP), C('#d6d0c0'));
      quad(gb, P(0, p, 1.0), P(1, p, 1.0), P(1, p, 1.25), P(0, p, 1.25), C(BLUE)); // painted stripe
    }
    quad(gb, P(MOUTH_T, lo, TUNNEL_CEIL), P(MOUTH_T, hi, TUNNEL_CEIL), P(1, hi, TUNNEL_CEIL), P(1, lo, TUNNEL_CEIL), C('#77746c'));
    quad(glass, P(MOUTH_T, lo, rowHeight(MOUTH_ROW)), P(MOUTH_T, hi, rowHeight(MOUTH_ROW)), P(MOUTH_T, hi, rowHeight(MOUTH_ROW) + RAIL), P(MOUTH_T, lo, rowHeight(MOUTH_ROW) + RAIL), C('#ffffff'));
    // dark portal lintel outside + sign
    quad(gb, P(1.006, lo, TUNNEL_CEIL), P(1.006, hi, TUNNEL_CEIL), P(1.006, hi, TUNNEL_CEIL + 0.5), P(1.006, lo, TUNNEL_CEIL + 0.5), C('#2b2f36'));
    const out = model.point(1.012, mid), inner = model.point(0.9, mid);
    const nl = Math.hypot(out[0] - inner[0], out[1] - inner[1]) || 1;
    const nx = (out[0] - inner[0]) / nl, nz = (out[1] - inner[1]) / nl;
    const tex = tunnelSignTexture(TUNNEL_NAMES[ti]); textures.push(tex);
    signs.push(signPlane(out[0], TUNNEL_CEIL + 1.6, out[1], nx, nz, 8, 1.5, tex, true));
    // the same sign above the mouth, facing the field
    const mp = model.point(MOUTH_T - 0.004, mid);
    signs.push(signPlane(mp[0], rowHeight(MOUTH_ROW) - 0.55, mp[1], -nx, -nz, 4.4, 0.8, tex, true));
  });

  // goal posts (gooseneck), local frame: x = short axis, z = long axis
  const rot = Math.atan2(f.lx, f.lz);
  for (const s of [-1, 1]) {
    const z = s * (FIELD_LEN / 2);
    gb.box(f.cx, 0, f.cz, rot, 0, 1.5, z + s * 1.6, 0.22, 3.0, 0.22, GOLD);
    gb.box(f.cx, 0, f.cz, rot, 0, 3.0, z + s * 0.8, 0.2, 0.2, 1.8, GOLD);
    gb.box(f.cx, 0, f.cz, rot, 0, 3.05, z, 5.64, 0.16, 0.16, GOLD);
    for (const x of [-2.82, 2.82]) gb.box(f.cx, 0, f.cz, rot, x, 3.05 + 4.6, z, 0.14, 9.2, 0.14, GOLD);
  }
  // team benches along both sidelines
  for (const s of [-1, 1]) {
    gb.box(f.cx, 0, f.cz, rot, s * (FIELD_WID / 2 + 5), 0.45, 0, 0.6, 0.1, 36, '#d0d4d8');
    gb.box(f.cx, 0, f.cz, rot, s * (FIELD_WID / 2 + 5.3), 0.75, 0, 0.08, 0.5, 36, s > 0 ? BLUE : '#8c1d2c');
  }

  // scoreboards on the rim at both ends (posts + cabinet), faces added below
  const sbTex = scoreboardTexture(); textures.push(sbTex);
  for (const s of [-1, 1]) {
    const z = s * model.a(0.93);
    for (const x of [-9, 9]) gb.box(f.cx, 0, f.cz, rot, x, RIM_H + 2.5, z, 0.9, 5, 0.9, '#4a4f57');
    gb.box(f.cx, 0, f.cz, rot, 0, RIM_H + 10, z, 28, 10.6, 1.2, '#1b2029');
    const face = model.toWorld(z - s * 0.63, 0);
    signs.push(signPlane(face[0], RIM_H + 10, face[1], -s * f.lx, -s * f.lz, 26.6, 9.9, sbTex));
  }
  // marquee on the south facade
  const mq = marqueeTexture(); textures.push(mq);
  const mpos = model.toWorld(f.A + 0.35, 0);
  signs.push(signPlane(mpos[0], 12.5, mpos[1], f.lx, f.lz, 30, 9.4, mq, true));
  gb.box(f.cx, 0, f.cz, rot, 0, 12.5, f.A + 0.1, 31, 10.4, 0.4, '#1f5a34');

  const solidMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const solid = new THREE.Mesh(gb.build(), solidMat);
  solid.name = 'stadium-structure'; solid.matrixAutoUpdate = false;
  const glassMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false });
  const rails = new THREE.Mesh(glass.build(), glassMat);
  rails.name = 'stadium-rails'; rails.matrixAutoUpdate = false; rails.renderOrder = 2;

  // flat layers (drawn like the exterior ground: no depth, fixed order above paths/decals)
  const fan = (t: number, color: string, order: number, name: string): THREE.Mesh => {
    const pos: number[] = [];
    for (let i = 0; i < SEGMENTS; i++) {
      const a = model.point(t, StadiumModel.edgePhi(i)), b = model.point(t, StadiumModel.edgePhi(i + 1));
      pos.push(f.cx, 0, f.cz, a[0], 0, a[1], b[0], 0, b[1]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    m.renderOrder = order; m.name = name; m.matrixAutoUpdate = false;
    return m;
  };
  const baseDisc = fan(1.0, '#8d8a84', -9, 'stadium-base');
  const apron = fan(0, '#4a8a40', -8, 'stadium-apron');
  const fTex = fieldTexture(); textures.push(fTex);
  const hl = FIELD_LEN / 2 + FIELD_PAD, hw = FIELD_WID / 2 + FIELD_PAD;
  const fg = new THREE.BufferGeometry();
  const corner = (u: number, v: number): number[] => { const p = model.toWorld(u, v); return [p[0], 0, p[1]]; };
  fg.setAttribute('position', new THREE.Float32BufferAttribute([...corner(-hl, -hw), ...corner(hl, -hw), ...corner(hl, hw), ...corner(-hl, hw)], 3));
  fg.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  fg.setIndex([0, 1, 2, 0, 2, 3]);
  fg.computeBoundingSphere();
  const field = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ map: fTex, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
  field.renderOrder = -7; field.name = 'stadium-field'; field.matrixAutoUpdate = false;

  const label: TextSprite = makeTextSprite('Rose Bowl Stadium', { accent: '#b3162c' });
  label.sprite.position.set(f.cx, RIM_H + 24, f.cz);
  label.sprite.scale.set(9 * label.aspect, 9, 1);

  group.add(baseDisc, apron, field, solid, rails, ...signs, label.sprite);
  const triangles = gb.vertexCount / 3 + glass.vertexCount / 3 + SEGMENTS * 2 + 2 + signs.length * 2;

  return {
    group, triangles,
    setLabelVisible(v) { label.sprite.visible = v; },
    dispose() {
      group.removeFromParent();
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material && !(m as unknown as THREE.Sprite).isSprite) (m.material as THREE.Material).dispose();
      });
      for (const t of textures) t.dispose();
      label.dispose();
    },
  };
}
