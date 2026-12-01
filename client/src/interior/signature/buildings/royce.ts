// ROYCE HALL (way/422876632) — signature interior.
//
// Built from the reference dossier data/interiors/refs/royce.json (Wikipedia, UCLA Magazine
// "Royce Revived" 1998 and "Written in Stone" 2017, CAP UCLA, UCLA DTS classroom pages, and
// Wikimedia Commons photos studied in data/raw/interiors/royce/). No floor plan of Royce Hall
// was reachable, so positions of corridors, stairs and rooms are informed estimates fitted to
// the OSM footprint; spaces without photos are labelled "approx." and say so on entry.
//
// Local frame: metres, x = east, z = SOUTH (north is -z), y up. Origin ≈ world (167.6, -205):
// the south (front) facade with the arcaded loggia is at z ≈ +34..41, the auditorium runs north
// from the lobby (z 26) to the proscenium (z -10), the stage house to z -22, and the rear
// (Royce Drive, lower grade) entrance is at the basement level at z -32.8 — exactly where the
// game's only Royce door is (world (187, -237.8) → local (19.4, -32.8)).
//
// Storeys: 0 basement (y -4.5) · 1 main floor (y 0; the house floor rakes from y -3.1 at the
// stage to 0 at the rear) · 2 balcony level (y 5) · 3 third floor (y 10, Royce 362).
//
// All geometry and textures are original and procedural. The painted porch / loggia ceilings
// ("12 professions", "Instruction of the World") are NOT reproduced: the vaults carry an
// original abstract geometric pattern and plaques name the real works.

import type * as T from 'three';
import { defineSignature, type Author } from '../author.ts';
import { arcPoints, poly, rect, type Vec2 } from '../geom.ts';
import type { Batch } from '../render/batch.ts';
import type { MaterialKit } from '../render/materials.ts';
import type { Fact, SpaceRec } from '../types.ts';

// ------------------------------------------------------------------ sources (dossier)
const WIKI = 'https://en.wikipedia.org/wiki/Royce_Hall';
const REVIVED = 'https://newsroom.ucla.edu/magazine/royce-hall-revived-renovations';
const STONE = 'https://newsroom.ucla.edu/magazine/ucla-campus-building-inscriptions';
const SECRETS = 'https://newsroom.ucla.edu/magazine/campus-buildings-secrets-royce-hall';
const CAP = 'https://cap.ucla.edu/royce-hall/';
const CAP_VISIT = 'https://cap.ucla.edu/plan-your-visit/';
const DTS362 = 'https://dts.ucla.edu/classroom/royce-362';
const ORGAN = 'https://newsroom.ucla.edu/dept/faculty/christoff-bull-performs-pipe-organ-for-ghostbusters-soundtrack';
const COMMONS = 'https://commons.wikimedia.org/wiki/Category:Royce_Hall';

// ------------------------------------------------------------------ levels and palette
const F2 = 5, F3 = 10, FB = -4.5;
/** House floor at the stage end (it rakes up to 0 at the rear cross-aisle). */
const HY = -3.1;
const HOUSE_H = 18.2;
/** Underside of the coffer ribs and the coffer back (absolute y). */
const CEIL = HY + HOUSE_H; // 15.1: top of the walls, foot of the cove
const RIB_Y = CEIL + 0.75, BACK_Y = RIB_Y + 0.7;

const C = {
  cream: '#efe4cc', stone: '#e0cfae', castStone: '#e6d6b6', brick: '#b4553f', brickDark: '#8f4331', terra: '#c98a5e',
  ochre: '#cf9a66', blue: '#4f78a8', gold: '#b8893a', walnut: '#5a3b28', oak: '#b9814b', seat: '#a88a63',
  pale: '#dcc6a0', iron: '#2b2622',
};

/**
 * Spaces built without a plan or photo (dossier confidence "low" or unknown): simpler, plausible versions.
 * Each is named "… (approx.)" in the HUD and carries an "Approximate space" fact shown on entry.
 */
export const APPROXIMATE: Readonly<Record<string, string>> = {
  lobby: 'only the painted faux-wood beams are documented',
  west_lobby: 'documented (1998 doors to the Ahmanson terrace) but not its layout',
  wing1w: 'rooms 148-160 are real; corridor position estimated',
  wing1e: 'rooms 162-190 are real; corridor position estimated',
  stair_e: 'stair and elevator positions are not published',
  backstage: 'stage door and backstage not documented',
  rear_hall: 'rear (Royce Drive) entrance hall estimated; B100 = CAP UCLA offices',
  foyer2: 'humanities reception room (1998) placed on this floor by assumption',
  side_e2: 'balcony access corridor estimated',
  wing2e: 'department rooms 236-280A: no plan or photos',
  wing3e: 'department rooms 306-342: no plan or photos',
  pass3: 'third-floor circulation estimated',
};

const approx = (what: string): Fact => ({
  title: 'Approximate space',
  text: `${what} No floor plan or interior photo of this part of Royce Hall was found, so its shape and finishes are an informed estimate.`,
  source: WIKI,
});

// ------------------------------------------------------------------ custom-part helpers (browser only)
type Kit = { THREE: typeof T; batch: Batch; kit: MaterialKit; space: SpaceRec };
type Painter = (g: CanvasRenderingContext2D, n: number, r: () => number) => void;
const custom = (b: Author, space: string, fn: (k: Kit) => T.Object3D | void): void => { b.customPart(space, (k) => fn(k as Kit)); };

/** Merge a box (centre, size, yaw) into the batch with a plain colour. */
function box(k: Kit, x: number, y: number, z: number, sx: number, sy: number, sz: number, color: string, yaw = 0, mat?: string): void {
  const g = new k.THREE.BoxGeometry(sx, sy, sz);
  k.batch.add(mat ?? k.kit.plain(), g, { m: new k.THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z), color, ao: null });
}

/** Grid surface (u, v in 0..1) → BufferGeometry with the given uv function. */
function surface(k: Kit, nu: number, nv: number, pos: (u: number, v: number) => [number, number, number], uv: (u: number, v: number) => [number, number]): T.BufferGeometry {
  const P: number[] = [], U: number[] = [], I: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const u = i / nu, v = j / nv; P.push(...pos(u, v)); U.push(...uv(u, v)); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b2 = a + 1, c = a + nu + 1, d = c + 1; I.push(a, c, b2, b2, c, d); }
  const g = new k.THREE.BufferGeometry();
  g.setAttribute('position', new k.THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new k.THREE.Float32BufferAttribute(U, 2));
  g.setIndex(I); g.computeVertexNormals();
  return g;
}

/** A flat quad p0..p3 (counter-clockwise seen from the front) with uv 0..1 (or scaled). */
function quad(k: Kit, p: [number, number, number][], uMax = 1, vMax = 1): T.BufferGeometry {
  const g = new k.THREE.BufferGeometry();
  g.setAttribute('position', new k.THREE.Float32BufferAttribute([...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]], 3));
  g.setAttribute('uv', new k.THREE.Float32BufferAttribute([0, 0, uMax, 0, uMax, vMax, 0, 0, uMax, vMax, 0, vMax], 2));
  g.computeVertexNormals();
  return g;
}

/** Canvas texture of any aspect (inscriptions, backdrop). Owned by the returned mesh (disposeTree frees it). */
function canvasMesh(k: Kit, w: number, h: number, px: number, py: number, draw: (g: CanvasRenderingContext2D, W: number, H: number) => void, lit = true): T.Mesh {
  const c = document.createElement('canvas');
  c.width = px; c.height = py;
  draw(c.getContext('2d')!, px, py);
  const tex = new k.THREE.CanvasTexture(c);
  tex.colorSpace = k.THREE.SRGBColorSpace; tex.anisotropy = 4;
  const mat = lit ? new k.THREE.MeshLambertMaterial({ map: tex }) : new k.THREE.MeshBasicMaterial({ map: tex, toneMapped: false, fog: false });
  return new k.THREE.Mesh(new k.THREE.PlaneGeometry(w, h), mat);
}

/** Carved-stone inscription panel (Roman capitals, auto-fitted to one or two lines). */
function inscription(k: Kit, at: [number, number, number], yaw: number, w: number, h: number, lines: string[], o: { bg?: string; ink?: string; sub?: string } = {}): T.Mesh {
  const PXM = 160, W = Math.min(4096, Math.round(w * PXM)), H = Math.max(64, Math.round((h * W) / w));
  const m = canvasMesh(k, w, h, W, H, (g) => {
    g.fillStyle = o.bg ?? '#e3d5b8'; g.fillRect(0, 0, W, H);
    // weathered stone mottling
    for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(${i % 2 ? '255,250,235' : '120,100,70'},0.05)`; g.fillRect(((i * 7919) % W), ((i * 104729) % H), 3 + (i % 5), 2 + (i % 3)); }
    g.strokeStyle = 'rgba(90,70,45,0.55)'; g.lineWidth = Math.max(2, H * 0.03); g.strokeRect(H * 0.05, H * 0.05, W - H * 0.1, H - H * 0.1);
    const n = lines.length + (o.sub ? 0.6 : 0);
    let size = (H * 0.72) / n;
    g.font = `600 ${size}px Georgia, 'Times New Roman', serif`;
    const widest = Math.max(...lines.map((l) => g.measureText(l).width));
    if (widest > W * 0.94) size *= (W * 0.94) / widest;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    lines.forEach((l, i) => {
      const y = H * 0.5 + (i - (lines.length - 1) / 2) * size * 1.12 - (o.sub ? size * 0.3 : 0);
      g.font = `600 ${size}px Georgia, 'Times New Roman', serif`;
      g.fillStyle = 'rgba(255,250,235,0.55)'; g.fillText(l, W / 2 + 1.5, y + 1.5); // light catch of the carved edge
      g.fillStyle = o.ink ?? '#4a3b2a'; g.fillText(l, W / 2, y);
    });
    if (o.sub) { g.font = `italic 500 ${size * 0.5}px Georgia, serif`; g.fillStyle = o.ink ?? '#4a3b2a'; g.fillText(o.sub, W / 2, H * 0.5 + (lines.length / 2) * size * 1.1); }
  });
  m.position.set(at[0], at[1], at[2]); m.rotation.y = yaw;
  return m;
}

// ------------------------------------------------------------------ original painted patterns
/** Loggia / porch vault: ochre ground, cream hexagonal medallion frames with abstract fills, scroll borders. One tile = one bay. */
const vaultPainter = (ground: string, frame: string, fills: string[]): Painter => (g, n, r) => {
  g.fillStyle = ground; g.fillRect(0, 0, n, n);
  for (let i = 0; i < 1400; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '255,240,215' : '110,60,35'},0.06)`; g.fillRect(r() * n, r() * n, 2 + r() * 4, 2 + r() * 4); }
  // scroll borders at both bay edges (u = 0 and 1 → x = 0, n) and a central band
  g.strokeStyle = frame; g.lineWidth = n * 0.012;
  for (const x0 of [n * 0.04, n * 0.96]) { g.beginPath(); for (let y = 0; y <= n; y += 4) g.lineTo(x0 + Math.sin(y / n * Math.PI * 16) * n * 0.018, y); g.stroke(); }
  // three medallions across the vault (v = 0.2, 0.5, 0.8): hexagon frames with an original abstract fill
  const hex = (cx: number, cy: number, rx: number, ry: number): void => { g.beginPath(); for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2 + Math.PI / 6; g.lineTo(cx + rx * Math.cos(a), cy + ry * Math.sin(a)); } g.closePath(); };
  [[0.5, 0.2, 0], [0.5, 0.5, 1], [0.5, 0.8, 2]].forEach(([u, v, f]) => {
    const cx = u * n, cy = v * n, rx = n * 0.2, ry = n * 0.11;
    hex(cx, cy, rx * 1.12, ry * 1.12); g.fillStyle = frame; g.fill();
    hex(cx, cy, rx, ry); g.fillStyle = fills[f % fills.length]; g.fill();
    g.strokeStyle = 'rgba(70,45,30,0.6)'; g.lineWidth = 2; hex(cx, cy, rx * 0.82, ry * 0.82); g.stroke();
    // abstract fill: concentric lozenge and dots (no figures — placeholder for the real paintings)
    g.fillStyle = 'rgba(240,225,190,0.55)'; g.beginPath(); g.moveTo(cx, cy - ry * 0.6); g.lineTo(cx + rx * 0.45, cy); g.lineTo(cx, cy + ry * 0.6); g.lineTo(cx - rx * 0.45, cy); g.closePath(); g.fill();
    g.fillStyle = 'rgba(70,45,30,0.5)'; for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; g.beginPath(); g.arc(cx + Math.cos(a) * rx * 0.62, cy + Math.sin(a) * ry * 0.62, n * 0.008, 0, 7); g.fill(); }
  });
  // cream strapwork lattice between the medallions and scroll tendrils
  g.strokeStyle = frame; g.lineWidth = n * 0.006;
  for (const v of [0.08, 0.92]) { g.beginPath(); g.moveTo(n * 0.1, v * n); g.lineTo(n * 0.9, v * n); g.stroke(); }
  for (const [u, v] of [[0.15, 0.35], [0.85, 0.35], [0.15, 0.65], [0.85, 0.65]]) { g.beginPath(); g.arc(u * n, v * n, n * 0.05, 0, 7); g.stroke(); }
  g.lineWidth = n * 0.008;
  for (const v of [0.35, 0.65]) { g.beginPath(); for (let x = n * 0.12; x <= n * 0.88; x += 3) g.lineTo(x, v * n + Math.sin((x / n) * Math.PI * 6) * n * 0.025); g.stroke(); }
};

/** Royce house coffer (after photo 08): bronze-gold stepped mouldings with egg-and-dart and red/cream dentils,
 *  a smaller pale-blue back pierced by dark-blue oval petals, and a large bronze rosette. Original drawing. */
const cofferPainter: Painter = (g, n) => {
  const ring = (inset: number, color: string): void => { g.fillStyle = color; g.fillRect(inset, inset, n - 2 * inset, n - 2 * inset); };
  ring(0, '#e9dcbc'); ring(n * 0.025, '#6e4f2c');
  ring(n * 0.04, '#8a6a3a');
  for (let x = n * 0.05; x < n * 0.95; x += n * 0.035) for (const [px, py, w, h] of [[x, n * 0.045, n * 0.022, n * 0.03], [x, n * 0.925, n * 0.022, n * 0.03], [n * 0.045, x, n * 0.03, n * 0.022], [n * 0.925, x, n * 0.03, n * 0.022]]) { g.fillStyle = '#c9a25a'; g.beginPath(); g.ellipse(px + w / 2, py + h / 2, w / 2, h / 2, 0, 0, 7); g.fill(); }
  ring(n * 0.085, '#d2b06a'); ring(n * 0.1, '#efe3c4');
  const d0 = n * 0.115, dw = n * 0.028;
  ring(d0, '#5c4026');
  for (let x = d0; x < n - d0; x += dw) {
    g.fillStyle = Math.round((x - d0) / dw) % 2 ? '#9b3a2a' : '#efe2c2';
    g.fillRect(x, d0, dw * 0.75, n * 0.04); g.fillRect(x, n - d0 - n * 0.04, dw * 0.75, n * 0.04);
    g.fillRect(d0, x, n * 0.04, dw * 0.75); g.fillRect(n - d0 - n * 0.04, x, n * 0.04, dw * 0.75);
  }
  ring(n * 0.165, '#a07a3e'); ring(n * 0.18, '#5c4026'); ring(n * 0.2, '#c9a25a'); ring(n * 0.215, '#6e4f2c');
  ring(n * 0.23, '#7a5a32');
  g.fillStyle = '#d8b86e';
  for (let x = n * 0.25; x < n * 0.75; x += n * 0.05) for (const [px, py] of [[x, n * 0.245], [x, n * 0.735]]) { g.beginPath(); g.moveTo(px, py + n * 0.02); g.lineTo(px + n * 0.015, py); g.lineTo(px + n * 0.03, py + n * 0.02); g.closePath(); g.fill(); }
  ring(n * 0.27, '#e9dcbc');
  ring(n * 0.28, '#9fb4c8');
  const c = n / 2;
  for (let i = 0; i < 16; i++) {
    g.save(); g.translate(c, c); g.rotate((i / 16) * Math.PI * 2);
    g.fillStyle = '#efe7d2'; g.beginPath(); g.ellipse(0, -n * 0.15, n * 0.03, n * 0.075, 0, 0, 7); g.fill();
    g.fillStyle = '#2f4a73'; g.beginPath(); g.ellipse(0, -n * 0.15, n * 0.02, n * 0.06, 0, 0, 7); g.fill();
    g.restore();
  }
  g.fillStyle = '#5e4424'; g.beginPath(); g.arc(c, c, n * 0.115, 0, 7); g.fill();
  for (let i = 0; i < 12; i++) { g.save(); g.translate(c, c); g.rotate((i / 12) * Math.PI * 2); g.fillStyle = i % 2 ? '#9a7640' : '#b48d4c'; g.beginPath(); g.ellipse(0, -n * 0.065, n * 0.03, n * 0.06, 0, 0, 7); g.fill(); g.restore(); }
  g.fillStyle = '#c9a25a'; g.beginPath(); g.arc(c, c, n * 0.03, 0, 7); g.fill();
};

/** Coffer rib soffit: cream ground with lilac-blue and terracotta arabesques between gilt edges (original motif). */
const ribPainter: Painter = (g, n) => {
  g.fillStyle = '#e8dcc0'; g.fillRect(0, 0, n, n);
  g.fillStyle = '#b08a48'; g.fillRect(n * 0.06, 0, n * 0.035, n); g.fillRect(n * 0.905, 0, n * 0.035, n);
  for (let y = 0; y < n; y += n / 3) {
    g.fillStyle = '#7d86b0'; g.beginPath(); g.ellipse(n / 2, y + n / 6, n * 0.24, n * 0.1, 0, 0, 7); g.fill();
    g.fillStyle = '#b5643f'; g.beginPath(); g.ellipse(n / 2, y + n / 6, n * 0.13, n * 0.06, 0, 0, 7); g.fill();
    g.fillStyle = '#e8dcc0'; g.beginPath(); g.arc(n / 2, y + n / 6, n * 0.03, 0, 7); g.fill();
    g.strokeStyle = '#6f78a3'; g.lineWidth = n * 0.02; g.beginPath(); g.moveTo(n * 0.25, y); g.quadraticCurveTo(n / 2, y + n * 0.1, n * 0.75, y); g.stroke();
    g.fillStyle = '#a3503a'; for (const x of [0.22, 0.78]) { g.beginPath(); g.arc(n * x, y + n * 0.3, n * 0.03, 0, 7); g.fill(); }
  }
};

/** Stone floor medallion (compass-like disc of the loggia paving). */
const medallionPainter: Painter = (g, n) => {
  g.fillStyle = '#cfc3a6'; g.fillRect(0, 0, n, n);
  const c = n / 2;
  g.fillStyle = '#e8dfc8'; g.beginPath(); g.arc(c, c, n * 0.48, 0, 7); g.fill();
  g.strokeStyle = '#9c8f74'; g.lineWidth = n * 0.012;
  for (const r of [0.47, 0.36, 0.18]) { g.beginPath(); g.arc(c, c, n * r, 0, 7); g.stroke(); }
  g.fillStyle = '#d6c79f';
  for (let i = 0; i < 8; i++) { g.save(); g.translate(c, c); g.rotate((i / 8) * Math.PI * 2); g.beginPath(); g.moveTo(0, -n * 0.36); g.lineTo(n * 0.05, -n * 0.18); g.lineTo(-n * 0.05, -n * 0.18); g.closePath(); g.fill(); g.restore(); }
  g.fillStyle = '#b9ab8a'; g.beginPath(); g.arc(c, c, n * 0.08, 0, 7); g.fill();
};

/** Painted barrel-vault overlay following the framework's barrel (axis x) of a rect space. */
function paintedVault(b: Author, space: string, x0: number, x1: number, z0: number, z1: number, top: number, rise: number, tile: number, key: string, painter: Painter): void {
  custom(b, space, (k) => {
    const mat = k.kit.painted(key, painter, 512, { side: k.THREE.DoubleSide });
    const span = z1 - z0, L = x1 - x0, nu = Math.max(4, Math.round(L / 0.8));
    const g = surface(k, nu, 20, (u, v) => [x0 + u * L, top + (rise - 0.04) * Math.sqrt(Math.max(0, 1 - (2 * v - 1) ** 2)) - 0.02, z0 + 0.03 + v * (span - 0.06)], (u, v) => [(u * L) / tile, v]);
    k.batch.add(mat, g, { ao: null });
  });
}

/** Outdoor backdrop seen through the open arcades: sky, the quad's lawn and trees (original, unlit). */
function backdrop(b: Author, space: string, x0: number, x1: number, z: number, y0: number, y1: number, yaw = Math.PI): void {
  custom(b, space, (k) => {
    const m = canvasMesh(k, x1 - x0, y1 - y0, 1024, 256, (g, W, H) => {
      const sky = g.createLinearGradient(0, 0, 0, H * 0.62);
      sky.addColorStop(0, '#9cc3e6'); sky.addColorStop(1, '#e8f0f2');
      g.fillStyle = sky; g.fillRect(0, 0, W, H);
      // far brick block across the quad (Powell, abstracted) and tree masses
      g.fillStyle = '#c08a6a'; g.fillRect(W * 0.38, H * 0.42, W * 0.24, H * 0.2);
      g.fillStyle = '#b07a5c'; g.fillRect(W * 0.47, H * 0.3, W * 0.06, H * 0.14);
      for (let i = 0; i < 70; i++) { const x = ((i * 137) % 1000) / 1000 * W, r = H * (0.05 + ((i * 53) % 7) / 60); g.fillStyle = i % 3 ? '#5f7f4a' : '#4c6b3c'; g.beginPath(); g.arc(x, H * 0.6 - r * 0.3, r, 0, 7); g.fill(); }
      g.fillStyle = '#7fa35a'; g.fillRect(0, H * 0.6, W, H * 0.25);
      g.fillStyle = '#c9b79a'; g.fillRect(0, H * 0.85, W, H * 0.15);
    }, false);
    // default: a plane spanning x0..x1 at z facing north; with another yaw, x0..x1 are z bounds and `z` is x
    if (yaw === Math.PI) m.position.set((x0 + x1) / 2, (y0 + y1) / 2, z);
    else m.position.set(z, (y0 + y1) / 2, (x0 + x1) / 2);
    m.rotation.y = yaw;
    return m;
  });
}

/** Horizontal brick courses banding a cream stone wall (the Lombard banding of photo 10). */
function brickBands(b: Author, space: string, a: Vec2, c: Vec2, normal: Vec2, y0: number, y1: number, gaps: [number, number][], every = 1.05): void {
  custom(b, space, (k) => {
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]), ux = (c[0] - a[0]) / len, uz = (c[1] - a[1]) / len, yaw = -Math.atan2(uz, ux);
    const runs: [number, number][] = [];
    let s = 0;
    for (const [g0, g1] of [...gaps].sort((p, q) => p[0] - q[0])) { if (g0 > s) runs.push([s, g0]); s = Math.max(s, g1); }
    if (s < len) runs.push([s, len]);
    for (let y = y0; y <= y1; y += every) for (const [s0, s1] of runs) {
      if (s1 - s0 < 0.1) continue;
      const m = (s0 + s1) / 2;
      // a band of three brick courses with thin mortar lines (Lombard banding)
      for (let c = 0; c < 3; c++) box(k, a[0] + ux * m + normal[0] * 0.01, y + c * 0.085, a[1] + uz * m + normal[1] * 0.01, s1 - s0, 0.07, 0.025, c === 1 ? '#8f5242' : '#9c5c49', yaw);
    }
  });
}

export default defineSignature({
  key: 'royce',
  buildingId: 'way/422876632',
  title: 'Royce Hall',
  summary: 'Royce Hall (1929): the arcaded loggia, the 1,800-seat auditorium under its blue-and-gold coffered ceiling, and classrooms in the wings.',
  sources: [
    { label: 'Royce Hall — Wikipedia', url: WIKI },
    { label: 'Royce Revived (UCLA Magazine, 1998)', url: REVIVED },
    { label: 'Hail to the Hills: Written in Stone (UCLA Magazine, 2017)', url: STONE },
    { label: 'The Secret Lives of Campus Buildings (UCLA Magazine, 2023)', url: SECRETS },
    { label: 'Royce Hall — CAP UCLA', url: CAP },
    { label: 'Royce 362 — UCLA DTS', url: DTS362 },
    { label: 'Wikimedia Commons: Category Royce Hall (photos studied, not used in the game)', url: COMMONS },
  ],
  floorLabels: { 0: 'Basement', 1: 'Main floor', 2: 'Balcony level', 3: 'Third floor' },
  build(b, env) {
    const room = (r: string) => env.classrooms.find((c) => c.room.toUpperCase() === r);
    const floorRooms = (f: number) => env.classrooms.filter((c) => Math.round(c.floor) === f);

    // ================================================================ FLOOR 1 — south front
    // ---- Entrance porch between the towers (painted vault: "12 professions", represented abstractly)
    const PORCH_H = 3.6, PORCH_R = 1.3;
    b.space('porch', {
      name: 'Entrance Porch', shape: rect(-8, 34, 8, 41), floor: 1, y: 0, height: PORCH_H,
      floorMat: { kind: 'brick', color: '#94503e', color2: '#c9b597' }, wallMat: { kind: 'stone', color: '#efe3c8' }, light: 1.4,
      ceiling: { kind: 'barrel', axis: 'x', rise: PORCH_R, color: '#dcbba2', ribs: 4, accent: '#f0e6cf' },
      facts: [{ title: 'Over the main doors', text: 'Two inscriptions frame the entrance: Plato — "They should learn beforehand the knowledge which they will require for their art" — and Josiah Royce — "The world is a progressively realized community of interpretation."', source: STONE }],
    });
    b.entrance('porch', [0, 41], 'n', { label: 'Exit to Dickson Court (the quad)', width: 3, height: 3.3, top: 'round' });
    for (const x of [-5.2, 5.2]) b.opening('porch', [x, 41], { width: 2.4, height: 2.8, sill: 0.62, top: 'round', frame: '#d9c8a6' });
    paintedVault(b, 'porch', -7.85, 7.85, 34.15, 40.85, PORCH_H, PORCH_R, 3.9, 'royce:vault:porch', vaultPainter('#d6ae92', '#f2e8d2', ['#7f97a8', '#b97c66', '#a8997a']));
    b.chandelier('porch', [0, 37.5], { style: 'lantern', radius: 0.3, drop: 0.9, intensity: 18, range: 9 });
    custom(b, 'porch', (k) => {
      // the two entrance inscriptions flanking the main doors
      k.batch.group = 'f1';
      const g = new k.THREE.Group();
      g.add(inscription(k, [-4.55, 2.55, 34.33], 0, 4.4, 0.95, ['THEY SHOULD LEARN BEFOREHAND THE KNOWLEDGE', 'WHICH THEY WILL REQUIRE FOR THEIR ART'], { sub: 'Plato' }));
      g.add(inscription(k, [4.55, 2.55, 34.33], 0, 4.4, 0.95, ['THE WORLD IS A PROGRESSIVELY REALIZED', 'COMMUNITY OF INTERPRETATION'], { sub: 'Josiah Royce' }));
      return g;
    });
    b.plaque('porch', [-6.6, 34.36], 's', {
      title: 'Royce Hall, 1929',
      text: 'Designed by Allison & Allison and finished in 1929, Royce Hall is one of the four original buildings of the Westwood campus, in Lombard Romanesque brick and tile. Its twin towers abstractly recall Sant\'Ambrogio in Milan. It is named after the philosopher Josiah Royce.',
      source: WIKI,
    }, { y: 1.35, w: 1.0, h: 0.75 });

    // ---- Arcaded loggias either side (photo: painted barrel vaults, iron lanterns, banded columns, herringbone brick)
    const LOG_H = 4.6, LOG_R = 2.6, BAYS = 7;
    for (const side of [-1, 1] as const) {
      const id = side < 0 ? 'loggia_w' : 'loggia_e';
      const x0 = side < 0 ? -38 : 8, x1 = side < 0 ? -8 : 38, bay = (x1 - x0) / BAYS;
      b.space(id, {
        name: side < 0 ? 'West Loggia' : 'East Loggia', shape: rect(x0, 34, x1, 39.5), floor: 1, y: 0, height: LOG_H,
        floorMat: { kind: 'brick', color: '#94503e', color2: '#c9b597' }, wallMat: { kind: 'stone', color: '#efe3c8' }, light: 1.45,
        ceiling: { kind: 'barrel', axis: 'x', rise: LOG_R, color: '#dcbba2', ribs: BAYS, accent: '#f0e6cf' },
        facts: side < 0 ? [{ title: 'The loggia vaults', text: 'The vaults of the loggias carry mural paintings of the seals of ancient European universities and portraits of great thinkers, restored in the 1998 renovation. Here they are shown as original abstract medallions.', source: REVIVED }] : [],
      });
      b.door('porch', id, [side * 8, 36.75], { width: 3, height: 3.4, top: 'round', frame: '#d9c8a6' });
      // open arcade to the south: arched openings on a stone sill, paired cream columns on the piers
      const centres: Vec2[] = [], piers: Vec2[] = [];
      for (let i = 0; i < BAYS; i++) centres.push([x0 + bay * (i + 0.5), 39.5]);
      for (let i = 1; i < BAYS; i++) piers.push([x0 + bay * i, 38.82]);
      for (const c of centres) b.opening(id, c, { width: 3.0, height: 3.55, sill: 0.62, top: 'round', frame: '#d9c8a6' });
      b.columns(id, piers.flatMap((p) => [[p[0] - 0.36, p[1]], [p[0] + 0.36, p[1]]] as Vec2[]), { order: 'corinthian', radius: 0.23, height: 3.25, color: '#ebdfc6', capitalColor: '#e2d3b2' });
      paintedVault(b, id, x0 + 0.15, x1 - 0.15, 34.15, 39.35, LOG_H, LOG_R, bay, 'royce:vault:loggia', vaultPainter('#d8b398', '#f2e8d2', ['#8a9fae', '#b97c66', '#a8997a', '#b98f78']));
      // stone medallions in the herringbone paving and lanterns on chains at each bay centre
      custom(b, id, (k) => {
        const mat = k.kit.painted('royce:medallion', medallionPainter, 256);
        for (let i = 0; i < BAYS; i++) {
          const x = x0 + bay * (i + 0.5);
          const g = new k.THREE.CircleGeometry(0.95, 28).rotateX(-Math.PI / 2);
          k.batch.add(mat, g, { m: new k.THREE.Matrix4().setPosition(x, 0.012, 36.75), ao: null });
          // chain from the lantern to the crown of the vault
          k.batch.beam(k.kit.plain(), new k.THREE.Vector3(x, LOG_H - 1.25, 36.75), new k.THREE.Vector3(x, LOG_H + LOG_R - 0.1, 36.75), 0.025, 0.025, C.iron);
        }
      });
      centres.forEach((c, i) => b.chandelier(id, [c[0], 36.75], { style: 'lantern', radius: 0.32, drop: 1.55, intensity: 16, range: 8, light: i % 3 === 1 }));
      // built-in stone bench on a brick base along the inner wall, interrupted by the doorways
      const doorsX = side < 0 ? [-35, -20, -8] : [8, 17.5, 38];
      const runs: [number, number][] = [];
      let s = x0 + 0.6;
      for (const d of doorsX.filter((d) => d > x0 + 1 && d < x1 - 1).sort((p, q) => p - q)) { runs.push([s, d - 1.7]); s = d + 1.7; }
      runs.push([s, x1 - (side > 0 ? 0.6 : 2.2)]);
      for (const [r0, r1] of runs) if (r1 - r0 > 1) {
        b.box(id, [(r0 + r1) / 2, 34.58], { w: r1 - r0, d: 0.52, h: 0.3, color: C.brickDark });
        b.box(id, [(r0 + r1) / 2, 34.6], { w: r1 - r0 + 0.04, d: 0.58, h: 0.12, y: 0.3, color: '#e2d6bc', solid: false });
      }
      brickBands(b, id, [x0, 34.3], [x1, 34.3], [0, 1], 0.95, 4.3, doorsX.map((d) => [d - x0 - 1.7, d - x0 + 1.7] as [number, number]));
      // daylight at the far end of the vista (photo 12): an arch in the end wall
      const endX = side < 0 ? x0 : x1;
      b.opening(id, [endX, 36.75], { width: 2.8, height: 3.5, sill: 0.62, top: 'round', frame: '#d9c8a6' });
      backdrop(b, id, 33, 41, endX + side * 4, -1.5, 9, side < 0 ? Math.PI / 2 : -Math.PI / 2);
    }
    backdrop(b, 'porch', -46, 46, 45.5, -1.5, 13);

    // ---- Auditorium lobby (only the painted faux-wood beams are documented)
    b.space('lobby', {
      name: 'Auditorium Lobby (approx.)', shape: rect(-15, 26, 15, 34), floor: 1, y: 0, height: 4.6, light: 1.3,
      floorMat: { kind: 'tile', color: '#c7ad86', color2: '#8a5a3a' }, wallMat: { kind: 'plaster', color: '#eadcc0' }, wainscot: { height: 1.2, kind: 'stone', color: '#b39d7c' },
      ceiling: { kind: 'beamed', spacing: 2.5, dir: 'z', depth: 0.5, painted: true, color: '#a07a4c', beamColor: '#6b4a2e', accent: '#2f4f6a' },
      facts: [
        { title: 'Painted concrete beams', text: 'The concrete beams of Royce Hall are whitewashed everywhere except in the lobby, where they are painted to look like ornamented wood. There are few lobby spaces: new doors (1998) link the west lobby to the Ahmanson terrace.', source: REVIVED },
        approx('Only the painted beams of the lobby are documented.'),
      ],
    });
    b.door('porch', 'lobby', [0, 34], { width: 2.6, height: 3.1, top: 'round', leaves: '#5a3b28', frame: '#cbb994' });
    for (const x of [-9, 0, 9]) b.chandelier('lobby', [x, 30], { style: 'lantern', radius: 0.32, drop: 1.0, intensity: x === 0 ? 22 : 14, range: 9, light: x !== -9 });
    b.sign('lobby', [0, 26.33], 's', 'ROYCE HALL', { sub: 'Auditorium · orchestra level', y: 3.35, w: 3.2, h: 0.62, background: '#2f2418', color: '#e8d4a4' });
    b.counter('lobby', [-13.6, 27.0], [-10.2, 27.0], { color: '#5a3b28', top: '#d8cfba' });
    b.sign('lobby', [-11.9, 26.33], 's', 'BOX OFFICE', { y: 2.5, w: 1.6, h: 0.36, background: '#2f2418', color: '#e8d4a4' });
    b.lift('lobby', [12.3, 27.6], 'n');
    b.plaque('lobby', [-3.2, 33.66], 'n', {
      title: 'Earthquake and renovation',
      text: 'The 1994 Northridge earthquake badly damaged Royce Hall. A $70.5 million seismic renovation by Barton Phelps & Associates and Anshen + Allen, completed in 1998, added foot-thick concrete shear panels in the auditorium walls and new acoustic galleries.',
      source: WIKI,
    });

    b.space('west_lobby', {
      name: 'West Lobby (approx.)', shape: rect(-25, 26, -15, 34), floor: 1, y: 0, height: 4.6,
      floorMat: { kind: 'tile', color: '#c7ad86', color2: '#8a5a3a' }, wallMat: { kind: 'plaster', color: '#eadcc0' }, wainscot: { height: 1.2, kind: 'stone', color: '#b39d7c' },
      ceiling: { kind: 'beamed', spacing: 2.5, dir: 'z', depth: 0.5, painted: true, color: '#a07a4c', beamColor: '#6b4a2e', accent: '#2f4f6a' },
      facts: [approx('The west lobby and its 1998 doors to the Ahmanson terrace are documented, but not their layout.')],
    });
    b.door('lobby', 'west_lobby', [-15, 30], { width: 2.4, height: 3.0, top: 'round' });
    b.door('loggia_w', 'west_lobby', [-20, 34], { width: 2.2, height: 3.0, top: 'round', leaves: '#5a3b28' });
    b.entrance('west_lobby', [-25, 30], 'e', { label: 'Exit to the Ahmanson terrace (west)', width: 2.4, height: 3.0 });
    b.chandelier('west_lobby', [-20, 30], { style: 'lantern', radius: 0.3, drop: 1.0, intensity: 14, range: 8 });

    // ================================================================ the auditorium
    b.space('house', {
      name: 'Royce Hall Auditorium', shape: rect(-15, -10, 15, 26), floor: 1, y: HY, height: HOUSE_H,
      floorMat: { kind: 'wood', color: C.oak, color2: '#9a6a3e' }, wallMat: { kind: 'brick', color: '#a8654d', color2: '#cdb89c' },
      ceiling: { kind: 'none' }, light: 1.6,
      tiers: { kind: 'linear', origin: [0, -6], dir: 's', rowDepth: 0.95, rise: 0.1, rows: 31 },
      facts: [
        { title: 'Royce Hall auditorium', text: 'An acoustically celebrated hall of about 1,800 seats (UCLA Magazine counts 1,836). The 1998 renovation replaced the carpet with a resonant hardwood floor and chose seat fabric for acoustic transparency.', source: REVIVED },
      ],
    });
    // orchestra seating: central block and two side blocks, two main aisles, side aisles along the walls
    b.seating('house', { kind: 'linear', origin: [0, -6], dir: 's', width: 26.4, rows: 29, rowDepth: 0.95, aisles: [-6.5, 6.5], aisleWidth: 1.4 }, { color: C.seat });
    // ---- stage house
    b.space('stage', {
      name: 'Royce Hall Stage', shape: rect(-15, -22, 15, -10), floor: 1, y: -2.0, height: 14,
      floorMat: { kind: 'wood', color: '#5a4636', color2: '#3a2d22' }, wallMat: { kind: 'plaster', color: '#4a443d' }, ceiling: { kind: 'flat', color: '#1d1b19' }, light: 1.3,
      facts: [{ title: 'The university organist', text: "UCLA's university organist plays the 6,600-pipe Skinner organ in Royce Hall.", source: ORGAN }, { title: 'The stage inscription', text: '"Education is learning to use the tools which the race has found indispensable." — Ernest Carroll Moore; the inscription was transferred from the old Vermont Avenue campus.', source: STONE }],
    });
    for (const x of [-6.5, 6.5]) b.door('lobby', 'house', [x, 26], { width: 2.0, height: 2.7, leaves: '#5a3b28' });
    // proscenium: 16 m opening into the stage house, pale stone frame, flanking pilasters
    b.door('house', 'stage', [0, -10], { width: 16, height: 9.5 });
    b.proscenium('house', [-8, -9.2], [8, -9.2], { height: 10.6, depth: 1.0, color: '#e6d7b8' });
    b.pilasters('house', [-10.7, -9.55], [10.7, -9.55], 2, { width: 0.9, depth: 0.32, height: 11.9, order: 'square', color: '#e3d3b2' });
    for (const x of [-6.6, 6.6]) b.stair({ from: 'house', to: 'stage', start: [x, -7.9], dir: 'n', width: 1.4, steps: 7, run: 0.3, style: 'wood', balustrade: 'metal', color: '#6b4a2e', rails: 'both' });
    // clerestory openings of the acoustic galleries high on both side walls
    for (const x of [-15, 15]) b.windows('house', [x, 8], 8, { width: 3.2, height: 2.5, sill: 15.1, glass: 'clear', margin: 1.0 });
    for (const [x, z] of [[-7, 0], [7, 0], [-7, 17], [7, 17]] as Vec2[]) b.light('house', [x, z], 12.5, { intensity: 150, range: 30 });
    b.plaque('house', [-10, 25.66], 'n', {
      title: 'A ceiling from Rome',
      text: 'The Renaissance-style coffered ceiling was modelled on that of Santa Maria Maggiore in Rome. "The wood and exposed brick provide a foil to the blue and gold of the coffered ceiling."',
      source: REVIVED,
    }, { y: 4.4 });
    b.plaque('house', [10, 25.66], 'n', {
      title: 'The Skinner organ',
      text: 'Royce Hall houses a 6,600-pipe E. M. Skinner pipe organ, renovated and expanded in 1999 by Robert Turner. Its pipes speak through the openings above the stage inscription; the university organist plays it from a movable console.',
      source: WIKI,
    }, { y: 4.4 });

    // ---- the coffered ceiling (7 × 9 coffers), cove, stage-end wall, terra-cotta relief and balcony fascia
    custom(b, 'house', (k) => {
      const { THREE } = k, pm = k.kit.plain();
      k.batch.group = 'f1';
      const X0 = -13.4, X1 = 13.4, Z0 = -8.4, Z1 = 24.4, NX = 7, NZ = 9, cw = (X1 - X0) / NX, cd = (Z1 - Z0) / NZ;
      const back = k.kit.painted('royce:coffer', cofferPainter, 512);
      const rib = k.kit.painted('royce:rib', ribPainter, 256);
      for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++) {
        const cx = X0 + (i + 0.5) * cw, cz = Z0 + (j + 0.5) * cd;
        k.batch.add(back, new THREE.PlaneGeometry(cw, cd).rotateX(Math.PI / 2), { m: new THREE.Matrix4().setPosition(cx, BACK_Y, cz), ao: null });
        // two stepped moulding rings
        for (const [inset, yy, col] of [[0.26, RIB_Y + 0.22, '#e3d3ae'], [0.45, RIB_Y + 0.46, '#7a5a32']] as [number, number, string][]) {
          const w = cw - inset * 2, d = cd - inset * 2;
          box(k, cx, yy, cz - d / 2, w, 0.16, 0.12, col); box(k, cx, yy, cz + d / 2, w, 0.16, 0.12, col);
          box(k, cx - w / 2, yy, cz, 0.12, 0.16, d, col); box(k, cx + w / 2, yy, cz, 0.12, 0.16, d, col);
        }
      }
      // ribs (painted soffits) and gilt rosette bosses at every crossing
      const ribH = BACK_Y - RIB_Y, ribY = RIB_Y + ribH / 2;
      for (let i = 0; i <= NX; i++) for (let j = 0; j < NZ; j++) k.batch.add(rib, new THREE.BoxGeometry(0.46, ribH, cd), { m: new THREE.Matrix4().setPosition(X0 + i * cw, ribY, Z0 + (j + 0.5) * cd), ao: null });
      for (let j = 0; j <= NZ; j++) for (let i = 0; i < NX; i++) k.batch.add(rib, new THREE.BoxGeometry(0.46, ribH, cw).rotateY(Math.PI / 2), { m: new THREE.Matrix4().setPosition(X0 + (i + 0.5) * cw, ribY, Z0 + j * cd), ao: null });
      for (let i = 0; i <= NX; i++) for (let j = 0; j <= NZ; j++) {
        k.batch.add(pm, new THREE.CylinderGeometry(0.32, 0.36, 0.1, 12), { m: new THREE.Matrix4().setPosition(X0 + i * cw, RIB_Y - 0.03, Z0 + j * cd), color: '#8a6636', ao: null });
        k.batch.add(pm, new THREE.SphereGeometry(0.14, 8, 4), { m: new THREE.Matrix4().setPosition(X0 + i * cw, RIB_Y - 0.08, Z0 + j * cd), color: '#b48d4c', ao: null });
      }
      // perimeter cove (sloped band from the wall top to the coffer grid) with a gilt edge and a blue frieze
      const W0 = -14.7, W1 = 14.7, V0 = -9.7, V1 = 25.7;
      const cove = (a: [number, number, number], b2: [number, number, number], c: [number, number, number], d: [number, number, number]): void => k.batch.add(k.kit.plain(THREE.DoubleSide), quad(k, [a, b2, c, d]), { color: '#e8dcc0', ao: (_x, y) => 0.8 + 0.2 * Math.min(1, (y - CEIL) / 0.75) });
      cove([W0, CEIL, V0], [W1, CEIL, V0], [X1, RIB_Y, Z0], [X0, RIB_Y, Z0]);
      cove([W1, CEIL, V1], [W0, CEIL, V1], [X0, RIB_Y, Z1], [X1, RIB_Y, Z1]);
      cove([W0, CEIL, V1], [W0, CEIL, V0], [X0, RIB_Y, Z0], [X0, RIB_Y, Z1]);
      cove([W1, CEIL, V0], [W1, CEIL, V1], [X1, RIB_Y, Z1], [X1, RIB_Y, Z0]);
      for (const [x, z, sx, sz] of [[0, Z0, X1 - X0, 0.2], [0, Z1, X1 - X0, 0.2], [X0, (Z0 + Z1) / 2, 0.2, Z1 - Z0], [X1, (Z0 + Z1) / 2, 0.2, Z1 - Z0]] as [number, number, number, number][]) box(k, x, RIB_Y - 0.06, z, sx + 0.2, 0.14, sz + 0.2, '#c99a3e');
      for (const [x, z, sx, sz] of [[0, V0 + 0.32, W1 - W0 - 0.6, 0.06], [0, V1 - 0.32, W1 - W0 - 0.6, 0.06], [W0 + 0.32, 8, 0.06, V1 - V0 - 0.6], [W1 - 0.32, 8, 0.06, V1 - V0 - 0.6]] as [number, number, number, number][]) box(k, x, CEIL - 0.25, z, sx, 0.5, sz, '#6d84a3');

      // pale terra-cotta cladding over the brick (1998): block courses in three projections, string courses,
      // tall shallow pilaster strips between the clerestory openings
      const winZ = Array.from({ length: 8 }, (_, i) => -10 + 1.0 + ((36 - 2.0) * (i + 0.5)) / 8);
      const shadeOf = (h: number) => ['#dcc7a2', '#d5bf98', '#e2cfab'][((h % 3) + 3) % 3];
      const relief = (wall: 'w' | 'e' | 'n' | 's', s0: number, s1: number, y0: number, y1: number, skip: (s: number, y: number) => boolean): void => {
        const BW = 1.8, BH = 0.9;
        const put = (mid: number, y: number, len: number, hh: number, dep: number, col: string): void => {
          if (wall === 'w') box(k, -14.7 + dep / 2, y, mid, dep, hh, len, col);
          else if (wall === 'e') box(k, 14.7 - dep / 2, y, mid, dep, hh, len, col);
          else if (wall === 'n') box(k, mid, y, -9.7 + dep / 2, len, hh, dep, col);
          else box(k, mid, y, 25.7 - dep / 2, len, hh, dep, col);
        };
        for (let r = 0, y = y0; y < y1 - 0.05; r++, y += BH) {
          const hh = Math.min(BH, y1 - y);
          for (let s = s0 - (r % 2 ? BW / 2 : 0); s < s1; s += BW) {
            const a = Math.max(s, s0), c2 = Math.min(s + BW, s1);
            if (c2 - a < 0.05 || skip((a + c2) / 2, y + hh / 2)) continue;
            // three thicknesses in a regular rhythm: every third course projects, alternate blocks deeper
            const deep = r % 3 === 1 ? (Math.round(s / BW) % 2 ? 0.16 : 0.1) : 0.05;
            put((a + c2) / 2, y + hh / 2, c2 - a - 0.03, hh - 0.03, deep, shadeOf(r + Math.round(s / BW)));
          }
          if (r % 3 === 2 && y + BH < y1) put((s0 + s1) / 2, y + BH, s1 - s0, 0.12, 0.2, '#cdb58c');
        }
      };
      const winSkip = (s: number, y: number) => y > 11.9 && y < 14.8 && winZ.some((z) => Math.abs(z - s) < 1.85);
      relief('w', -9.7, 25.7, 6.4, CEIL, winSkip);
      relief('e', -9.7, 25.7, 6.4, CEIL, (s, y) => winSkip(s, y) || (y < 7.9 && s > 2.9 && s < 5.1));
      relief('s', -14.7, 14.7, 10.4, CEIL, () => false);
      relief('n', -14.7, -10.6, HY, CEIL, () => false);
      relief('n', 10.6, 14.7, HY, CEIL, () => false);
      relief('n', -10.6, -9.2, HY, 8.7, () => false);
      relief('n', 9.2, 10.6, HY, 8.7, () => false);
      relief('n', -10.6, 10.6, 13.9, CEIL, () => false);
      for (const sx of [-1, 1]) for (let i = 0; i <= 8; i++) {
        const z = -10 + 1.0 + ((36 - 2.0) * i) / 8;
        if (sx > 0 && z > 2.4 && z < 5.6) continue;
        box(k, sx * (14.7 - 0.13), (6.4 + CEIL) / 2, z, 0.26, CEIL - 6.4, 0.7, '#e6d5b2');
      }

      const out = new THREE.Group();
      // the stage inscription above the proscenium (carved band)
      out.add(inscription(k, [0, 9.3, -9.52], 0, 21.0, 0.95, ['EDUCATION IS LEARNING TO USE THE TOOLS WHICH THE RACE HAS FOUND INDISPENSABLE'], { bg: '#e2d3b3', ink: '#4f3f2c' }));
      box(k, 0, 8.76, -9.5, 21.6, 0.12, 0.22, '#d8c7a4'); box(k, 0, 9.84, -9.5, 21.6, 0.12, 0.22, '#d8c7a4');
      // organ gallery: six openings between square piers, silver pipes glimpsed in the dark chambers
      const OY0 = 10.15, OY1 = 13.7, n = 6, ow = 2.75, pier = 0.6, span = n * ow + (n + 1) * pier;
      box(k, 0, OY0 - 0.12, -9.45, span + 0.4, 0.24, 0.4, '#d8c7a4');
      for (let i = 0; i <= n; i++) box(k, -span / 2 + pier / 2 + i * (ow + pier), (OY0 + OY1) / 2, -9.5, pier, OY1 - OY0, 0.3, '#e7d9bb');
      box(k, 0, OY1 + 0.1, -9.5, span + 0.4, 0.2, 0.34, '#d8c7a4');
      for (let i = 0; i < n; i++) {
        const cx = -span / 2 + pier + ow / 2 + i * (ow + pier);
        box(k, cx, (OY0 + OY1) / 2, -9.66, ow, OY1 - OY0, 0.04, '#17130f');
        const np = 11;
        for (let p = 0; p < np; p++) {
          const px = cx - ow / 2 + 0.18 + (p * (ow - 0.36)) / (np - 1), len = 1.4 + 1.6 * (0.5 + 0.5 * Math.cos(((p - (np - 1) / 2) / np) * Math.PI * (i % 2 ? 1.4 : 0.8)));
          k.batch.add(pm, new THREE.CylinderGeometry(0.055, 0.055, len, 8), { m: new THREE.Matrix4().setPosition(px, OY0 + 0.15 + len / 2, -9.58), color: '#c3c7cc', ao: null });
          k.batch.add(pm, new THREE.ConeGeometry(0.055, 0.12, 8).rotateX(Math.PI), { m: new THREE.Matrix4().setPosition(px, OY0 + 0.09, -9.58), color: '#9fa4aa', ao: null });
        }
      }
      // stepped surround of the proscenium (its "pillow-like" modelling, simplified) and a dark wood stage apron
      for (const [inset, dep, col] of [[-0.55, 0.25, '#e2d2b0'], [-0.25, 0.45, '#ecdfc3']] as [number, number, string][]) {
        for (const x of [-8 + inset, 8 - inset]) box(k, x, (HY + 7.5 - inset) / 2, -8.62 + dep / 2, 0.3, 7.5 - inset - HY, dep, col);
        box(k, 0, 7.5 - inset, -8.62 + dep / 2, 16 - 2 * inset + 0.3, 0.3, dep, col);
      }
      for (const [x0, x1] of [[-8, -7.35], [-5.85, 5.85], [7.35, 8]]) box(k, (x0 + x1) / 2, (HY - 2.0) / 2, -9.66, x1 - x0, -2.0 - HY, 0.06, '#3a2a1e');
      return out;
    });

    b.light('stage', [0, -14], 7.5, { intensity: 140, range: 20 });
    b.light('stage', [0, -19], 6.5, { intensity: 40, range: 14 });
    // demountable orchestra enclosure (light wood shell), the Turner organ console, a concert grand, orchestra chairs
    custom(b, 'stage', (k) => {
      const { THREE } = k, pm = k.kit.plain(), Y = -2.0;
      k.batch.group = 'f1';
      for (let i = 0; i < 9; i++) box(k, -10 + i * 2.5, Y + 4, -21.45, 2.45, 8, 0.12, i % 2 ? '#c9a678' : '#d4b388');
      for (const sx of [-1, 1]) for (let i = 0; i < 2; i++) box(k, sx * (10.6 - i * 0.3), Y + 4, -20.2 + i * 2.5, 0.12, 8, 2.4, '#cfae82', sx * 0.12);
      // organ console (photo: wooden, five manuals, angled drawknob jambs, pedalboard)
      const cx = -5.2, cz = -13.5;
      for (let m = 0; m < 5; m++) { box(k, cx, Y + 0.82 + m * 0.085, cz + 0.32 - m * 0.075, 1.25, 0.03, 0.17, '#f1ece0'); box(k, cx, Y + 0.84 + m * 0.085, cz + 0.27 - m * 0.075, 1.25, 0.012, 0.05, '#1c1a18'); }
      for (const sx of [-1, 1]) {
        box(k, cx + sx * 0.8, Y + 1.05, cz + 0.05, 0.32, 0.6, 0.55, '#7a5230', sx * 0.6);
        for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) k.batch.add(pm, new THREE.CylinderGeometry(0.022, 0.022, 0.05, 8).rotateX(Math.PI / 2), { m: new THREE.Matrix4().setPosition(cx + sx * (0.74 + c * 0.06), Y + 0.88 + r * 0.11, cz + 0.33), color: '#f4f1ea', ao: null });
      }
      box(k, cx, Y + 1.32, cz - 0.05, 1.6, 0.06, 0.5, '#6b4528');
      box(k, cx, Y + 0.12, cz + 0.85, 1.4, 0.06, 0.7, '#8a6a44');
      box(k, cx, Y + 0.5, cz + 1.05, 1.1, 0.08, 0.36, '#3a2a1c');
      // concert grand (body + raised lid)
      const px = 3.6, pz = -14.2;
      box(k, px, Y + 0.72, pz, 1.5, 0.3, 2.7, '#121212', 0.35);
      box(k, px - 0.1, Y + 1.25, pz - 0.05, 0.05, 0.9, 2.3, '#1a1a1a', 0.35);
      for (const [lx, lz] of [[-0.6, -1.1], [0.6, -1.1], [0, 1.15]]) box(k, px + lx * Math.cos(0.35) + lz * Math.sin(0.35), Y + 0.3, pz - lx * Math.sin(0.35) + lz * Math.cos(0.35), 0.12, 0.6, 0.12, '#151515');
      // orchestra chairs and stands in arcs
      for (const [r, n] of [[4.2, 9], [5.8, 12], [7.4, 15]] as [number, number][]) for (let i = 0; i < n; i++) {
        const a = Math.PI * (0.18 + (0.64 * i) / (n - 1)), x = Math.cos(a) * r, z = -11.2 - Math.sin(a) * r;
        if (Math.abs(x - px) < 1.6 && Math.abs(z - pz) < 2.0) continue;
        if (Math.abs(x - cx) < 1.3 && Math.abs(z - cz) < 1.4) continue;
        const fl = Math.hypot(x, z + 11.2) || 1, fx = -x / fl, fz = -(z + 11.2) / fl, yaw = Math.atan2(fx, fz);
        box(k, x, Y + 0.46, z, 0.44, 0.05, 0.42, '#2a2622', yaw); box(k, x - fx * 0.2, Y + 0.72, z - fz * 0.2, 0.42, 0.45, 0.04, '#2a2622', yaw);
        box(k, x + fx * 0.55, Y + 0.6, z + fz * 0.55, 0.02, 1.2, 0.02, '#1a1a1a'); box(k, x + fx * 0.55, Y + 1.2, z + fz * 0.55, 0.5, 0.35, 0.02, '#1a1a1a', yaw);
      }
    });
    b.box('stage', [-5.2, -13.5], { w: 1.9, d: 1.3, h: 0.8, color: '#6b4528', mat: 'wood' });
    b.box('stage', [3.6, -14.2], { w: 1.5, d: 2.7, h: 0.57, rot: 0.35, color: '#121212', solid: true });

    // ================================================================ floor 1 — classroom wings and back of house
    const f1 = floorRooms(1);
    const westRooms = f1.slice(0, 6), eastRooms = f1.slice(6);
    b.classroomWing({ id: 'wing1w', name: 'West classroom corridor (approx.)', from: 'loggia_w', floor: 1, start: [-35, 34], dir: 'n', rooms: westRooms, pitch: 7, width: 3.2, wainscot: { height: 1.1, kind: 'wood', color: '#6b4a2e' } });
    b.fact('wing1w', approx('Rooms 148–160 exist on the first floor (UCLA DTS); the corridor layout is estimated.'));

    // ---- east stair hall: dog-leg stairs linking floors 1, 2 and 3 (positions estimated)
    b.space('stair_e', {
      name: 'East Stair Hall (approx.)', shape: rect(15, 22, 25, 34), floor: 1, y: 0, height: 15,
      floorMat: { kind: 'terrazzo', color: '#cbbfa6' }, wallMat: { kind: 'plaster', color: '#e6dbc4' }, wainscot: { height: 1.2, kind: 'stone', color: '#b39d7c' },
      ceiling: { kind: 'beamed', spacing: 2.5, dir: 'z', color: '#efe7d6', beamColor: '#e2d8c4' },
      facts: [approx('Royce Hall has stairs and elevators to its public floors 1–3, but their positions are not published.')],
    });
    b.door('loggia_e', 'stair_e', [17.5, 34], { width: 2.2, height: 3.0, top: 'round', leaves: '#5a3b28' });
    b.door('lobby', 'stair_e', [15, 31], { width: 2.4, height: 3.0, top: 'round' });
    const galleryPoly = poly([[15, 22], [19.6, 22], [19.6, 28.4], [25, 28.4], [25, 34], [15, 34]]);
    const half = rect(19.7, 22.3, 24.7, 23.9);
    b.landing('e_hl1', half, 1, 2.5);
    b.space('e_g2', { name: 'East Stair Hall · floor 2', shape: galleryPoly, floor: 2, y: F2, height: 4.8, edges: 'open', ceiling: { kind: 'none' }, floorMat: { kind: 'terrazzo', color: '#cbbfa6' } });
    b.edge('e_g2', [19.6, 25], 'rail'); b.edge('e_g2', [22, 28.4], 'rail');
    b.landing('e_hl2', half, 2, F2 + 2.5);
    b.space('e_g3', { name: 'East Stair Hall · floor 3', shape: galleryPoly, floor: 3, y: F3, height: 5, edges: 'open', ceiling: { kind: 'none' }, floorMat: { kind: 'terrazzo', color: '#cbbfa6' } });
    b.edge('e_g3', [19.6, 25], 'rail'); b.edge('e_g3', [22, 28.4], 'rail');
    const flight = { width: 2.2, steps: 15, style: 'stone', balustrade: 'metal', color: '#3f4448' } as const;
    b.stair({ from: 'stair_e', to: 'e_hl1', start: [21.0, 28.4], dir: 'n', ...flight });
    b.stair({ from: 'e_hl1', to: 'e_g2', start: [23.5, 23.9], dir: 's', ...flight });
    b.stair({ from: 'e_g2', to: 'e_hl2', start: [21.0, 28.4], dir: 'n', ...flight });
    b.stair({ from: 'e_hl2', to: 'e_g3', start: [23.5, 23.9], dir: 's', ...flight });
    b.chandelier('stair_e', [17.3, 26], { style: 'globe', radius: 0.5, drop: 2.0, intensity: 28, range: 14 });
    b.window('stair_e', [25, 25.2], { width: 1.1, height: 3.2, sill: 6.2, glass: 'clear' });

    // ---- east classroom corridor on floor 1 (162–190) running north beside the auditorium to the back of house
    b.classroomWing({ id: 'wing1e', name: 'East classroom corridor (approx.)', from: 'stair_e', floor: 1, start: [16.8, 22], dir: 'n', rooms: eastRooms, sides: 'right', pitch: 7, width: 3.6, wainscot: { height: 1.1, kind: 'wood', color: '#6b4a2e' } });
    b.fact('wing1e', approx('Rooms 162–190 exist on the first floor (UCLA DTS); the corridor layout is estimated.'));
    b.space('backstage', {
      name: 'Backstage Corridor (approx.)', shape: rect(15, -24, 27, -8.8), floor: 1, y: 0, height: 4,
      floorMat: { kind: 'concrete', color: '#8d877c' }, wallMat: { kind: 'plaster', color: '#d8d2c4' }, ceiling: { kind: 'flat', color: '#cfc9bc' },
      facts: [approx('The stage door and backstage areas are not documented.')],
    });
    b.door('wing1e', 'backstage', [16.8, -8.8], { width: 2.0, height: 2.7 });
    b.door('stage', 'backstage', [15, -16], { width: 1.6, height: 2.6 });
    b.stair({ from: 'stage', to: 'backstage', start: [11.4, -16], dir: 'e', width: 1.4, steps: 12, run: 0.3, style: 'concrete', balustrade: 'metal', color: '#3f4448' });
    b.chandelier('backstage', [21, -16], { style: 'pendant', radius: 0.35, drop: 0.4, intensity: 12, range: 10 });
    b.sign('backstage', [15.33, -20.5], 'e', 'STAGE', { sub: 'quiet please', y: 2.4, w: 1.2, h: 0.4, background: '#1d1b19', color: '#e8d4a4' });

    // ================================================================ floor 0 — rear entrance (Royce Drive, lower grade)
    b.space('rear_hall', {
      name: 'Rear Stair Hall · Royce Drive entrance (approx.)', shape: rect(15, -32.8, 27, -24), floor: 0, y: FB, height: 9,
      floorMat: { kind: 'terrazzo', color: '#bdb39e' }, wallMat: { kind: 'plaster', color: '#e3dac6' }, wainscot: { height: 1.2, kind: 'stone', color: '#a9967a' },
      ceiling: { kind: 'flat', color: '#efe8da' },
      facts: [
        { title: 'The back door', text: 'From Royce Drive and the lower lot visitors reach the back (north) of Royce Hall at a lower grade; the basement, home to the CAP UCLA offices (B100 Royce Hall), is at ground level on this side.', source: CAP },
        approx('The rear entrance hall is an estimate.'),
      ],
    });
    b.entrance('rear_hall', [19.4, -32.8], 's', { label: 'Exit to Royce Drive (rear, lower level)', entrances: [0], width: 2.2, height: 2.8 });
    b.door('rear_hall', 'backstage', [24.5, -24], { width: 2.4, height: 2.8 });
    b.stair({ from: 'rear_hall', to: 'backstage', start: [24.5, -31.29], dir: 's', width: 2.2, steps: 27, run: 0.27, style: 'stone', balustrade: 'metal', color: '#3f4448' });
    b.sign('rear_hall', [15.33, -28.5], 'e', 'B100 · CAP UCLA', { sub: 'Center for the Art of Performance offices', y: 2.3, w: 2.2, h: 0.55, background: '#2774ae', color: '#ffffff' });
    b.fact('rear_hall', { title: 'CAP UCLA', text: 'The office address of CAP UCLA, the arts presenter that programs Royce Hall, is B100 Royce Hall.', source: CAP_VISIT });
    b.chandelier('rear_hall', [18.5, -28.4], { style: 'globe', radius: 0.45, drop: 1.6, intensity: 26, range: 12 });
    b.lift('rear_hall', [16.6, -26.0], 'e');

    // ================================================================ FLOOR 2 — balcony, foyer, upper portico, classrooms
    b.space('foyer2', {
      name: 'Second-floor Reception Hall (approx.)', shape: rect(-15, 26, 15, 34), floor: 2, y: F2, height: 3.8,
      floorMat: { kind: 'parquet', color: '#9a6a3e' }, wallMat: { kind: 'plaster', color: '#ece2cd' }, wainscot: { height: 1.1, kind: 'wood', color: '#6b4a2e' },
      ceiling: { kind: 'beamed', spacing: 2.5, dir: 'x', depth: 0.35, color: '#f1ebde', beamColor: '#e8e0cf' },
      facts: [
        { title: 'Humanities reception room', text: 'The 1998 renovation created a humanities reception room opening onto a terrace within the south loggia that looks across to Powell Library, and consolidated the language-department libraries into one room.', source: REVIVED },
        approx('Its position on this floor is assumed.'),
      ],
    });
    b.door('foyer2', 'e_g2', [15, 30], { width: 2.2, height: 2.8 });
    b.lift('foyer2', [-12.3, 27.6], 'n');
    b.readingTables('foyer2', -12, 28.2, -4, 32.2, 2, 1, { length: 2.6, width: 1.0, lamps: 2 });
    b.bookshelves('foyer2', [-14.6, 27], [-14.6, 33], { height: 2.4 });
    b.sofa('foyer2', [6, 32.9], { rot: 0, color: '#6b3a2e' });
    b.sofa('foyer2', [10, 32.9], { rot: 0, color: '#6b3a2e' });
    b.chandelier('foyer2', [0, 30], { style: 'ring', radius: 0.8, drop: 0.9, intensity: 24, range: 12 });

    b.space('portico2', {
      name: 'Upper Portico', shape: rect(-8, 34, 8, 41), floor: 2, y: F2, height: 3.6,
      floorMat: { kind: 'tile', color: '#a65a42', color2: '#d2bf9e' }, wallMat: { kind: 'stone', color: C.castStone },
      ceiling: { kind: 'barrel', axis: 'x', rise: 1.3, color: '#c99a6e', ribs: 4, accent: '#e8d9b8' },
      facts: [{ title: 'Instruction of the World', text: 'The ceiling of the second-floor portico is painted with "Instruction of the World": twelve figures — four ancient, four medieval, four modern, among them Socrates, Petrarch and Einstein. The game shows original abstract medallions in their place.', source: STONE }],
    });
    b.door('foyer2', 'portico2', [0, 34], { width: 2.4, height: 3.0, top: 'round', leaves: '#5a3b28' });
    for (const x of [-5.2, 0, 5.2]) b.opening('portico2', [x, 41], { width: 2.6, height: 2.5, sill: 0.95, top: 'round', frame: '#d9c8a6' });
    b.columns('portico2', [[-7.2, 40.3], [-2.6, 40.3], [2.6, 40.3], [7.2, 40.3]].flatMap(([x, z]) => [[x - 0.3, z], [x + 0.3, z]] as Vec2[]), { order: 'corinthian', radius: 0.18, height: 2.9, color: '#ebdfc6', capitalColor: '#e2d3b2' });
    paintedVault(b, 'portico2', -7.85, 7.85, 34.15, 40.85, 3.6, 1.3, 2.6, 'royce:vault:portico', vaultPainter('#b9845d', '#efe2c6', ['#5d7c95', '#a9563c', '#7f6f4a', '#9b8a62']));
    b.artwork('portico2', [-4.2, 34.36], 's', { w: 2.6, h: 1.0, y: 2.25, title: 'Placeholder: "Instruction of the World" (portico ceiling)', credit: 'Original abstract pattern — the real painting is not reproduced', palette: ['#c98a5e', '#efe2c6', '#5d7c95', '#a9563c', '#7f6f4a'] });
    b.plaque('portico2', [4.2, 34.36], 's', {
      title: 'The painted porch ceilings',
      text: 'The lower porch ceiling paintings represent the "12 professions"; the second-floor portico ceiling depicts "Instruction of the World" with twelve figures, ancient to modern, including Socrates, Petrarch and Einstein.',
      source: STONE,
    }, { y: 1.5 });
    b.chandelier('portico2', [0, 37.5], { style: 'lantern', radius: 0.3, drop: 0.9, intensity: 14, range: 8 });

    // ---- balcony: U-shaped, curved lit front; rear block raked, side galleries flat
    const front: Vec2[] = [...arcPoints(-9.5, 9, 2, Math.PI, Math.PI / 2, 6), ...arcPoints(9.5, 9, 2, Math.PI / 2, 0, 6)];
    b.space('balcony', {
      name: 'Balcony', shape: poly([[-15, 26], [-15, 9], ...front, [15, 9], [15, 26]]), floor: 2, y: F2, height: CEIL - F2, edges: 'open', ceiling: { kind: 'none' },
      floorMat: { kind: 'wood', color: C.oak, color2: '#9a6a3e' },
      tiers: { kind: 'linear', origin: [0, 11.2], dir: 's', rowDepth: 1.0, rise: 0.3, rows: 15 },
      facts: [{ title: 'Acoustic galleries', text: 'The renovation added operable acoustic galleries in former rooftop areaways and new ceiling coves — 40,000 cubic feet of volume. For speech, gold cloth banners drop around the cove; for music they are withdrawn.', source: WIKI }],
    });
    for (const sx of [-1, 1]) {
      const id = sx < 0 ? 'balc_w' : 'balc_e';
      b.space(id, { name: 'Balcony · side gallery', shape: sx < 0 ? rect(-15, -4, -11.5, 9) : rect(11.5, -4, 15, 9), floor: 2, y: F2, height: CEIL - F2, edges: 'open', ceiling: { kind: 'none' }, floorMat: { kind: 'wood', color: C.oak, color2: '#9a6a3e' } });
      b.seating(id, { kind: 'linear', origin: [sx * 11.8, 2.5], dir: sx < 0 ? 'w' : 'e', width: 12, rows: 2, rowDepth: 0.9, aisles: [sx * 1.5], aisleWidth: 1.4 }, { color: C.seat });
      b.rail(id, [sx * 11.5, -4], [sx * 11.5, 9], { style: 'metal', height: 0.95, color: '#b8954a' });
      b.rail(id, [sx * 11.5, -4], [sx * 15, -4], { style: 'metal', height: 0.95, color: '#b8954a' });
    }
    for (let i = 0; i < front.length - 1; i++) b.rail('balcony', front[i], front[i + 1], { style: 'metal', height: 0.95, color: '#b8954a' });
    b.seating('balcony', { kind: 'linear', origin: [0, 11.2], dir: 's', width: 26.6, rows: 13, rowDepth: 1.0, aisles: [-6.5, 6.5], aisleWidth: 1.2 }, { color: C.seat });
    // the curved balcony fascia: gold-toned face with a lit edge (step lights) — whole U
    custom(b, 'balcony', (k) => {
      const line: Vec2[] = [[-15, -4], [-11.5, -4], [-11.5, 9], ...front, [11.5, 9], [11.5, -4], [15, -4]];
      const glow = k.kit.glow();
      for (let i = 0; i < line.length - 1; i++) {
        const a = line[i], c = line[i + 1], len = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (len < 0.01) continue;
        const ux = (c[0] - a[0]) / len, uz = (c[1] - a[1]) / len, mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2, yaw = -Math.atan2(uz, ux);
        box(k, mx, F2 - 0.45, mz, len + 0.02, 0.9, 0.12, '#c4a26a', yaw);
        box(k, mx, F2 - 0.86, mz, len + 0.02, 0.1, 0.2, '#8f7243', yaw);
        for (let s = 0.3; s < len; s += 0.7) k.batch.add(glow, new k.THREE.BoxGeometry(0.18, 0.04, 0.1), { m: new k.THREE.Matrix4().makeRotationY(yaw).setPosition(a[0] + ux * s, F2 + 0.02, a[1] + uz * s), color: '#fff4d6', ao: null });
      }
    });

    // ---- floor-2 side corridor to the balcony and the floor-2 classroom corridor
    b.space('side_e2', {
      name: 'Balcony Side Corridor (approx.)', shape: rect(15, 0, 18.6, 22), floor: 2, y: F2, height: 3.4,
      floorMat: { kind: 'terrazzo', color: '#c9c0ad' }, wallMat: { kind: 'plaster', color: '#ebe3d2' }, wainscot: { height: 1.1, kind: 'wood', color: '#6b4a2e' },
    });
    b.door('e_g2', 'side_e2', [16.8, 22], { width: 2.0, height: 2.7 });
    b.door('side_e2', 'balc_e', [15, 4], { width: 1.8, height: 2.6, leaves: '#5a3b28' });
    b.chandelier('side_e2', [16.8, 11], { style: 'pendant', radius: 0.35, drop: 0.5, intensity: 8, range: 9 });
    b.classroomWing({ id: 'wing2e', name: 'Second-floor corridor (approx.)', from: 'e_g2', floor: 2, start: [25, 31.2], dir: 'e', rooms: floorRooms(2), pitch: 4.4, width: 3.2, wainscot: { height: 1.1, kind: 'wood', color: '#6b4a2e' } });
    b.fact('wing2e', approx('Rooms 236, 246B, 268B, 276B and 280A are department rooms on the second floor with no published plan or photos.'));

    // ================================================================ FLOOR 3 — third-floor corridor and Royce 362
    const r362 = room('362');
    b.classroomWing({ id: 'wing3e', name: 'Third-floor corridor (approx.)', from: 'e_g3', floor: 3, start: [25, 31.2], dir: 'e', rooms: floorRooms(3).filter((c) => c !== r362), pitch: 4.4, width: 3.2, wainscot: { height: 1.1, kind: 'wood', color: '#6b4a2e' } });
    b.fact('wing3e', approx('Rooms 306, 332, 332C, 334C and 342 are department rooms on the third floor with no published plan or photos.'));
    b.space('pass3', {
      name: 'Third-floor Passage (approx.)', shape: rect(8, 29.6, 15, 32.8), floor: 3, y: F3, height: 3.4,
      floorMat: { kind: 'terrazzo', color: '#c9c0ad' }, wallMat: { kind: 'plaster', color: '#ebe3d2' }, wainscot: { height: 1.1, kind: 'wood', color: '#6b4a2e' },
    });
    b.door('e_g3', 'pass3', [15, 31.2], { width: 2.0, height: 2.7 });
    if (r362) b.classroomDoor('pass3', r362, [11.2, 29.6]);
    b.lift('pass3', [13.4, 32.0], 's');
    b.chandelier('pass3', [11.5, 31.2], { style: 'pendant', radius: 0.35, drop: 0.5, intensity: 8, range: 8 });

    // Royce 362: the lecture room under the roof (DTS photo: exposed dark timber roof, globe pendants, tall windows)
    const R0 = F3, RW = 4.6, RIDGE = 3.4;
    b.space('r362', {
      name: 'Royce 362 · lecture hall under the roof', shape: rect(-8, 26, 8, 38), floor: 3, y: R0, height: RW,
      floorMat: { kind: 'wood', color: '#7a5230', color2: '#5a3a22' }, wallMat: { kind: 'plaster', color: '#f4f1ea' }, wainscot: { height: 1.0, kind: 'wood', color: '#5a3a22' },
      ceiling: { kind: 'none' }, light: 1.8,
      tiers: { kind: 'linear', origin: [3.6, 32], dir: 'w', rowDepth: 0.95, rise: 0.15, rows: 11 },
      facts: [{ title: 'Royce 362', text: 'A 133-seat general-assignment lecture room with fixed seating (UCLA DTS) — the classroom with the most character in the building, under an exposed timber roof. Use the door marked 362 in the passage to take a seat in class.', source: DTS362 }],
    });
    b.door('pass3', 'r362', [8, 31.2], { width: 1.8, height: 2.7, leaves: '#3a2a1c' });
    b.seating('r362', { kind: 'linear', origin: [3.6, 32], dir: 'w', width: 10, rows: 10, rowDepth: 0.95, aisles: [0], aisleWidth: 1.2 }, { color: '#2c2c2c' });
    b.windows('r362', [0, 38], 5, { width: 1.1, height: 3.0, sill: 1.15, glass: 'clear', margin: 1.0 });
    b.windows('r362', [-8, 32], 2, { width: 1.1, height: 3.0, sill: 1.15, glass: 'clear', margin: 3.0 });
    b.pilasters('r362', [-7.0, 37.66], [7.0, 37.66], 6, { width: 0.32, depth: 0.16, height: RW, order: 'square', color: '#3e2a1a' });
    b.pilasters('r362', [-7.0, 26.34], [7.0, 26.34], 6, { width: 0.32, depth: 0.16, height: RW, order: 'square', color: '#3e2a1a' });
    for (const x of [-4.5, 1.5]) for (const z of [29.5, 34.5]) b.chandelier('r362', [x, z], { style: 'globe', radius: 0.5, drop: 0.4, intensity: 30, range: 12 });
    b.box('r362', [6.7, 29.2], { w: 0.7, d: 0.55, h: 1.1, color: '#6b4528', mat: 'wood' });
    custom(b, 'r362', (k) => {
      const { THREE } = k, wood = k.kit.wall({ kind: 'wood', color: '#7a5236', color2: '#5a3a22' }), dark = '#4a3020';
      k.batch.group = 'f3';
      const top = R0 + RW, x0 = -7.7, x1 = 7.7, zN = 26.3, zS = 37.7, zr = 32, ridge = top + RIDGE;
      // boarded roof planes (pitched about the long axis), gables in white plaster
      k.batch.add(wood.key, quad(k, [[x0, top, zN], [x1, top, zN], [x1, ridge, zr], [x0, ridge, zr]], (x1 - x0) / wood.size, 6 / wood.size), { ao: null, color: '#ffffff' });
      k.batch.add(wood.key, quad(k, [[x1, top, zS], [x0, top, zS], [x0, ridge, zr], [x1, ridge, zr]], (x1 - x0) / wood.size, 6 / wood.size), { ao: null, color: '#ffffff' });
      for (const x of [x0, x1]) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute([x, top, zN, x, top, zS, x, ridge, zr], 3));
        g.computeVertexNormals();
        k.batch.add(k.kit.plain(THREE.DoubleSide), g, { color: '#efeae0', ao: null });
      }
      // trusses: principal rafters, collar, curved braces springing from wall posts; purlins and ridge beam
      const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
      for (const x of [-7, -4.2, -1.4, 1.4, 4.2, 7]) {
        for (const zs of [zN, zS]) {
          k.batch.beam(k.kit.plain(), V(x, top - 0.15, zs), V(x, ridge - 0.2, zr), 0.22, 0.28, dark);
          const pts: T.Vector3[] = [];
          for (let i = 0; i <= 8; i++) { const t = i / 8, a = t * Math.PI / 2; pts.push(V(x, top - 1.6 + Math.sin(a) * 2.3, zs + (zr - zs) * (1 - Math.cos(a)) * 0.55)); }
          for (let i = 0; i < 8; i++) k.batch.beam(k.kit.plain(), pts[i], pts[i + 1], 0.18, 0.22, dark);
        }
        k.batch.beam(k.kit.plain(), V(x, top + 2.0, zr - 1.9), V(x, top + 2.0, zr + 1.9), 0.2, 0.24, dark);
      }
      for (const t of [0.3, 0.65]) for (const zs of [zN, zS]) k.batch.beam(k.kit.plain(), V(x0, top + RIDGE * t - 0.1, zs + (zr - zs) * t), V(x1, top + RIDGE * t - 0.1, zs + (zr - zs) * t), 0.16, 0.2, dark);
      k.batch.beam(k.kit.plain(), V(x0, ridge - 0.25, zr), V(x1, ridge - 0.25, zr), 0.24, 0.3, dark);
      // rods of the globe pendants up to the roof
      for (const gx of [-4.5, 1.5]) for (const gz of [29.5, 34.5]) k.batch.beam(k.kit.plain(), V(gx, top - 0.15, gz), V(gx, top + RIDGE * (1 - Math.abs(gz - zr) / (zr - zN)), gz), 0.03, 0.03, '#2a2622');
      // front wall (east): framed recess with chalkboards either side of the projection screen
      box(k, 7.62, R0 + 2.2, 32, 0.08, 2.9, 7.4, '#e9e3d6');
      for (const z of [29.6, 34.4]) box(k, 7.55, R0 + 1.9, z, 0.05, 1.4, 2.2, '#2f3a33');
      box(k, 7.55, R0 + 2.0, 32, 0.04, 1.8, 2.4, '#f6f6f2');
      box(k, 7.5, R0 + 0.95, 32, 0.12, 0.05, 7.2, '#7a4f2a');
    });

    // every approximate space says so on entry (the HUD name carries "(approx.)")
    for (const [id, why] of Object.entries(APPROXIMATE)) {
      if (!b.get(id).facts.some((f) => f.title === 'Approximate space')) b.fact(id, approx(`${why[0].toUpperCase()}${why.slice(1)}.`));
    }

  },
});
