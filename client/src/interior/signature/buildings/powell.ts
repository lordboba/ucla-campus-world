// POWELL LIBRARY (formerly College Library, 1926-29; George W. Kelham) — signature interior.
//
// Built from the reference dossier data/interiors/refs/powell.json (HABS CA-2678-A photos of 1994,
// the 1930 Architect & Engineer photo, colour photos of 2006 / 2012, UCLA Library pages). Reference
// photos are study material only and stay in data/raw/; everything here is original procedural
// geometry and canvas painting (no reproduction of the real ceiling paintings or mosaics).
//
// Local plan coordinates (metres): x = east, z = SOUTH. Origin = the main north portal, which is the
// game entrance [168.2, -100.7] of way/422876626; so world ≈ (168 + x, -100.7 + z). The front block
// (Main Reading Room over the entrance floor) is z 0..15.5; the octagonal Rotunda sits behind it at
// (0, 33); the rear wings run south to z ≈ 76 (footprint 67.5 m × 76 m).
//
// Storeys (registrar numbering): 0 basement (y -4.5), 1 entrance floor (y 0), 2 main floor (y 6:
// Rotunda + Main Reading Room), 3 rear upper floor (y 10.5). A lower stand-in level is added only when
// the game hosts a classroom with floor < 0 here (CLARK-B10 today).
//
// Confidence (dossier): Rotunda, Main Reading Room (crossing + wings), triple arcade = high (photos);
// grand staircase plan, entrance hall, Night Powell study hall, group rooms, CLICC, Rose Gilbert,
// circulation hall, game room, upper floors and basement = low/medium -> built simpler and flagged
// "approximate" (APPROXIMATE below + an "Approximate layout" fact on each of those spaces).

import type * as THREE_NS from 'three';
import type { Classroom } from '../../../../../shared/types.ts';
import { defineSignature, type Author } from '../author.ts';
import { octagon, rect, type Vec2 } from '../geom.ts';
import type { Batch } from '../render/batch.ts';
import type { MaterialKit } from '../render/materials.ts';
import type { Fact, SpaceRec } from '../types.ts';

// ------------------------------------------------------------------ sources
const WIKI = 'https://en.wikipedia.org/wiki/Powell_Library';
const LIB = 'https://www.library.ucla.edu/visit/locations/powell-library/';
const NIGHT = 'https://www.library.ucla.edu/help/services-resources/overnight-study-space/';
const GAME = 'https://www.library.ucla.edu/help/services-resources/powell-library-game-room/';
const IML = 'https://www.library.ucla.edu/help/services-resources/instructional-media-lab';
const NEWS17 = 'https://newsroom.ucla.edu/stories/17-places-you-won-t-see-on-the-official-ucla-campus-tour';
const HABS_CAT = 'https://commons.wikimedia.org/wiki/Category:Interior_of_Powell_Library';
const HABS_A3 = 'https://commons.wikimedia.org/wiki/File:Powell_Library_second_floor_Rotunda,_entry_to_main_reading_room,_facing_north._-_University_of_California_Los_Angeles,_Powell_Library,_Westwood,_Los_Angeles,_Los_Angeles_County,_CA_HABS_CA-2678-A-3.tif';
const HABS_A9 = 'https://commons.wikimedia.org/wiki/File:View_of_Powell_Library_main_reading_room_ceiling_rotunda,_facing_south._-_University_of_California_Los_Angeles,_Powell_Library,_Westwood,_Los_Angeles,_Los_Angeles_County,_CA_HABS_CA-2678-A-9.tif';
const HABS_A41 = 'https://commons.wikimedia.org/wiki/File:View_of_Powell_Library_main_reading_room_ceiling,_suspension_system_above_ceiling._-_University_of_California_Los_Angeles,_Powell_Library,_Westwood,_Los_Angeles,_Los_Angeles_County,_HABS_CA-2678-A-41.tif';
const AE1930 = 'https://commons.wikimedia.org/wiki/File:Architect_and_engineer_(1930)_(14589680719).jpg';

/** Space ids built as plausible approximations (no plan / photo of the real room was found). */
export const APPROXIMATE: readonly string[] = [
  'entry', 'stairhall', 'study', 'gcorr', 'clicc', 'rear', 'bstair', 'bcorr', 'game', 'circ', 'wing2', 'rose', 'wstair', 'landing3', 'hall3', 'wing3',
];

// ------------------------------------------------------------------ levels and palette
const Y0 = -4.5, Y1 = 0, Y2 = 6, Y3 = 10.5;
const ROT_C: Vec2 = [0, 33];
const ROT_W = 18; // across the flats (estimate: central block of the footprint is 18.4 m wide)
const ROT_H = 11.5; // to the springing of the vault
const RR_H = 11; // Main Reading Room wing walls (to the cornice)
const CR_H = 14; // crossing walls under the octagonal ceiling
const TAN8 = Math.tan(Math.PI / 8);

const C = {
  brick: '#c7a27a', mortar: '#ddd0b4', brickDark: '#8a5a3a', tileDark: '#2a2522', ochre: '#c9a24a', gold: '#d9b77a',
  red: '#9c3b2a', blue: '#3d5a80', green: '#4f6b4a', wood: '#4a3020', woodMid: '#6b4a2e', plaster: '#eadcb8', cream: '#efe4cc',
};

const approx = (what: string): Fact => ({ title: 'Approximate layout', text: `${what} No floor plan of this part of Powell was found, so this room is a plausible reconstruction, not a survey.`, source: 'https://commons.wikimedia.org/wiki/Category:Powell_Library' });

// ------------------------------------------------------------------ custom-part plumbing (browser only)
type Three = typeof THREE_NS;
interface Kit { THREE: Three; batch: Batch; kit: MaterialKit; space: SpaceRec }
type Painter = (g: CanvasRenderingContext2D, n: number, r: () => number) => void;
const custom = (b: Author, space: string, fn: (k: Kit) => void): void => b.customPart(space, (k) => { fn(k as Kit); return undefined; });

/** Lit, double-sided painted material (cached by key in the interior's MaterialKit). */
const paintMat = (k: Kit, key: string, p: Painter, n = 256): string => k.kit.painted(`powell:${key}`, p, n, { side: k.THREE.DoubleSide });

/** Basis matrix of a wall face: x along the wall (u), y up, z = inward normal (n); origin at `o`, floor y0. */
function wallM(T: Three, o: Vec2, u: Vec2, y0: number): THREE_NS.Matrix4 {
  const n: Vec2 = [-u[1], u[0]]; // left of u = inside for counter-clockwise outlines
  return new T.Matrix4().makeBasis(new T.Vector3(u[0], 0, u[1]), new T.Vector3(0, 1, 0), new T.Vector3(n[0], 0, n[1])).setPosition(o[0], y0, o[1]);
}
/** Inner face of the Rotunda octagon whose outward normal has angle `phi` (0 = east, PI/2 = south); local x = 0 at the face centre. */
function rotFace(T: Three, phi: number, inset = 0.31): THREE_NS.Matrix4 {
  const ap = ROT_W / 2 - inset, o: Vec2 = [ROT_C[0] + Math.cos(phi) * ap, ROT_C[1] + Math.sin(phi) * ap];
  return wallM(T, o, [-Math.sin(phi), Math.cos(phi)], Y2);
}
function geo(T: Three, P: number[], U: number[], Col?: number[]): THREE_NS.BufferGeometry {
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(U, 2));
  if (Col) g.setAttribute('color', new T.Float32BufferAttribute(Col, 3));
  g.computeVertexNormals();
  return g;
}
type V3 = [number, number, number];
/** Two triangles a b c / a c d with uvs. */
function quad(P: number[], U: number[], a: V3, b: V3, c: V3, d: V3, ua: [number, number], ub: [number, number], uc: [number, number], ud: [number, number]): void {
  P.push(...a, ...b, ...c, ...a, ...c, ...d); U.push(...ua, ...ub, ...uc, ...ua, ...uc, ...ud);
}
/** Round-headed arch outline (local x centred on 0, from y0 to the crown at y1). */
function archShape(T: Three, w: number, y0: number, y1: number): THREE_NS.Shape {
  const r = w / 2, spring = y1 - r, s = new T.Shape();
  s.moveTo(-r, y0); s.lineTo(r, y0); s.lineTo(r, spring); s.absarc(0, spring, r, 0, Math.PI, false); s.lineTo(-r, y0);
  return s;
}
/** Alternating red / buff voussoirs round an arch head (local wall frame; centre x, springing y, inner radius r). */
function voussoirs(k: Kit, M: THREE_NS.Matrix4, x: number, spring: number, r: number, depth = 0.42, z = 0.025, cols = ['#9a4f36', '#dcc7a0']): void {
  const T = k.THREE, n = Math.max(7, Math.round((Math.PI * r) / 0.32)), P: number[] = [], U: number[] = [], Col: number[] = [];
  const c = cols.map((h) => new T.Color(h));
  for (let i = 0; i < n; i++) {
    const a0 = Math.PI * (1 - i / n), a1 = Math.PI * (1 - (i + 1) / n), R = r + depth;
    const p = (a: number, rr: number): V3 => [x + rr * Math.cos(a), spring + rr * Math.sin(a), z];
    quad(P, U, p(a0, r), p(a1, r), p(a1, R), p(a0, R), [0, 0], [1, 0], [1, 1], [0, 1]);
    const cc = c[i % c.length];
    for (let j = 0; j < 6; j++) Col.push(cc.r, cc.g, cc.b);
  }
  k.batch.add(k.kit.plain(T.DoubleSide), geo(T, P, U, Col), { m: M, ao: null });
}

// ------------------------------------------------------------------ painters (original patterns)
const ring = (g: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string | null, stroke: string | null, lw = 2): void => {
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
};
const star8 = (g: CanvasRenderingContext2D, x: number, y: number, r: number): void => {
  g.beginPath();
  for (let i = 0; i < 16; i++) { const a = (i * Math.PI) / 8, rr = i % 2 ? r * 0.62 : r; g.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a)); }
  g.closePath();
};
const speckle = (g: CanvasRenderingContext2D, n: number, r: () => number, a: number, count = n * n * 0.05): void => {
  for (let i = 0; i < count; i++) { const v = r() < 0.5 ? 0 : 255; g.fillStyle = `rgba(${v},${v},${v},${a * r()})`; g.fillRect(r() * n, r() * n, 2, 2); }
};

/** Ceiling boards between the joists: dark stained planks with a faint stencilled border. */
const P_BOARDS: Painter = (g, n, r) => {
  g.fillStyle = '#5e3e28'; g.fillRect(0, 0, n, n);
  for (let i = 0; i < 16; i++) { g.fillStyle = `rgba(0,0,0,${0.08 + r() * 0.12})`; g.fillRect((i * n) / 16, 0, 2, n); }
  g.strokeStyle = 'rgba(156,59,42,0.55)'; g.lineWidth = 6; g.strokeRect(n * 0.1, n * 0.1, n * 0.8, n * 0.8);
  g.fillStyle = 'rgba(201,162,74,0.5)';
  for (let i = 0; i < 8; i++) { g.beginPath(); g.arc(n * 0.1 + (i * n * 0.8) / 7, n * 0.1, 5, 0, 7); g.fill(); g.beginPath(); g.arc(n * 0.1 + (i * n * 0.8) / 7, n * 0.9, 5, 0, 7); g.fill(); }
  speckle(g, n, r, 0.08);
};
/** Pierced strapwork / interlace on beams and purlins: an eight-point star lattice (generic geometric ornament). */
const P_STRAP: Painter = (g, n) => {
  g.fillStyle = '#3a2618'; g.fillRect(0, 0, n, n);
  g.lineJoin = 'round';
  for (const [x, y, s] of [[n / 2, n / 2, n * 0.36], [0, 0, n * 0.36], [n, 0, n * 0.36], [0, n, n * 0.36], [n, n, n * 0.36]] as const) {
    star8(g, x, y, s); g.fillStyle = '#5a3424'; g.fill(); g.strokeStyle = '#a98446'; g.lineWidth = n * 0.03; g.stroke();
    star8(g, x, y, s * 0.55); g.strokeStyle = '#a7783c'; g.lineWidth = n * 0.02; g.stroke();
    ring(g, x, y, s * 0.16, C.blue, '#d8b56a', n * 0.012);
  }
  g.strokeStyle = 'rgba(201,162,74,0.65)'; g.lineWidth = n * 0.02;
  g.beginPath(); g.moveTo(0, n / 2); g.lineTo(n * 0.14, n / 2); g.moveTo(n * 0.86, n / 2); g.lineTo(n, n / 2); g.moveTo(n / 2, 0); g.lineTo(n / 2, n * 0.14); g.moveTo(n / 2, n * 0.86); g.lineTo(n / 2, n); g.stroke();
};
/** The octagonal 'ceiling rotunda': 16 radiating ribs to a central star, interlace bands and rosettes (original design in the spirit of HABS A-6). */
const P_STAR_CEILING: Painter = (g, n, r) => {
  const c = n / 2;
  g.fillStyle = '#4e3220'; g.fillRect(0, 0, n, n);
  for (let i = 0; i < 32; i++) {
    const a0 = (i * Math.PI) / 16 - Math.PI / 32, a1 = a0 + Math.PI / 16;
    g.beginPath(); g.moveTo(c, c); g.arc(c, c, n, a0, a1); g.closePath(); g.fillStyle = i % 2 ? '#6b4428' : '#5a3822'; g.fill();
  }
  // painted arabesque between the ribs
  for (let i = 0; i < 16; i++) for (const rr of [0.17, 0.25, 0.33]) {
    const a = ((i + 0.5) * Math.PI) / 8, x = c + Math.cos(a) * n * rr, y = c + Math.sin(a) * n * rr;
    ring(g, x, y, n * 0.018, rr === 0.25 ? C.blue : '#7a2e22', C.ochre, 3);
    ring(g, x, y, n * 0.006, '#e8d29a', null);
  }
  // 16-point star polygon through the ribs (the "rays")
  g.strokeStyle = '#c9a24a'; g.lineWidth = 5;
  for (const R of [0.3, 0.4]) {
    g.beginPath();
    for (let i = 0; i <= 16; i++) { const a = ((i * 7) % 16) * (Math.PI / 8); g.lineTo(c + Math.cos(a) * n * R, c + Math.sin(a) * n * R); }
    g.stroke();
  }
  // interlace band near the edge (overlapping rings on red)
  g.lineWidth = n * 0.055; g.strokeStyle = '#7a2e22'; ring(g, c, c, n * 0.445, null, '#7a2e22', n * 0.055);
  for (let i = 0; i < 64; i++) { const a = (i * Math.PI) / 32; ring(g, c + Math.cos(a) * n * 0.445, c + Math.sin(a) * n * 0.445, n * 0.024, null, C.ochre, 3); }
  ring(g, c, c, n * 0.418, null, '#d8b56a', 4); ring(g, c, c, n * 0.472, null, '#d8b56a', 4);
  // the ribs
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8;
    g.beginPath(); g.moveTo(c, c); g.lineTo(c + Math.cos(a) * n * 0.72, c + Math.sin(a) * n * 0.72);
    g.strokeStyle = '#24160d'; g.lineWidth = 16; g.stroke(); g.strokeStyle = '#d4ad5c'; g.lineWidth = 7; g.stroke();
  }
  // small round vents
  g.fillStyle = '#15100b';
  for (let i = 0; i < 16; i++) { const a = ((i + 0.5) * Math.PI) / 8; g.beginPath(); g.arc(c + Math.cos(a) * n * 0.37, c + Math.sin(a) * n * 0.37, 5, 0, 7); g.fill(); }
  // central star
  g.beginPath();
  for (let i = 0; i < 32; i++) { const a = (i * Math.PI) / 16, rr = i % 2 ? n * 0.045 : n * 0.1; g.lineTo(c + rr * Math.cos(a), c + rr * Math.sin(a)); }
  g.closePath(); g.fillStyle = '#e0bd6a'; g.fill(); g.strokeStyle = '#5a3822'; g.lineWidth = 3; g.stroke();
  ring(g, c, c, n * 0.035, C.red, '#f0d898', 4);
  speckle(g, n, r, 0.06, n * n * 0.02);
};
/** Drum of the octagonal ceiling: one blind arch on colonnettes with a lattice-stencilled tympanum (tile = one arch). */
const P_DRUM: Painter = (g, n) => {
  g.fillStyle = '#3a2516'; g.fillRect(0, 0, n, n);
  const x0 = n * 0.16, x1 = n * 0.84, r = (x1 - x0) / 2, spring = n * 0.42;
  g.save(); g.beginPath(); g.moveTo(x0, n * 0.95); g.lineTo(x0, spring); g.arc(n / 2, spring, r, Math.PI, 0); g.lineTo(x1, n * 0.95); g.closePath();
  g.fillStyle = '#7a2e22'; g.fill(); g.clip();
  g.strokeStyle = C.ochre; g.lineWidth = 3;
  for (let i = -8; i < 16; i++) { g.beginPath(); g.moveTo(i * n * 0.1, 0); g.lineTo(i * n * 0.1 + n, n); g.stroke(); g.beginPath(); g.moveTo(i * n * 0.1 + n, 0); g.lineTo(i * n * 0.1, n); g.stroke(); }
  g.restore();
  g.strokeStyle = '#d4ad5c'; g.lineWidth = 6; g.beginPath(); g.arc(n / 2, spring, r + 3, Math.PI, 0); g.stroke();
  g.fillStyle = '#b08a4a'; g.fillRect(n * 0.06, spring, n * 0.08, n * 0.55); g.fillRect(n * 0.86, spring, n * 0.08, n * 0.55);
  g.fillStyle = '#d4ad5c'; g.fillRect(n * 0.03, spring - n * 0.06, n * 0.14, n * 0.07); g.fillRect(n * 0.83, spring - n * 0.06, n * 0.14, n * 0.07);
  ring(g, n / 2, n * 0.93, n * 0.05, '#a7783c', '#2e1d12', 3); // head corbel
};
/** Star-coffered pendentive panels (8-point stars in a hexagon lattice). */
const P_COFFER: Painter = (g, n) => {
  g.fillStyle = '#3e2818'; g.fillRect(0, 0, n, n);
  for (const [x, y] of [[n / 2, n / 2], [0, 0], [n, 0], [0, n], [n, n]] as const) {
    star8(g, x, y, n * 0.3); g.fillStyle = '#6e3a26'; g.fill(); g.strokeStyle = C.ochre; g.lineWidth = 6; g.stroke();
    ring(g, x, y, n * 0.07, C.blue, '#e0c27a', 3);
  }
  g.strokeStyle = 'rgba(201,162,74,0.6)'; g.lineWidth = 4;
  g.beginPath(); g.moveTo(n / 2, 0); g.lineTo(n / 2, n * 0.18); g.moveTo(n / 2, n * 0.82); g.lineTo(n / 2, n); g.moveTo(0, n / 2); g.lineTo(n * 0.18, n / 2); g.moveTo(n * 0.82, n / 2); g.lineTo(n, n / 2); g.stroke();
};
/** Rotunda diaper band: buff brick with dark lozenges laid in the bond. */
const P_DIAPER: Painter = (g, n, r) => {
  g.fillStyle = C.mortar; g.fillRect(0, 0, n, n);
  const rows = 12, h = n / rows, w = n / 4;
  for (let i = 0; i < rows; i++) for (let x = (i % 2) * (-w / 2); x < n; x += w) { g.fillStyle = shade(C.brick, 0.82 + r() * 0.3); g.fillRect(x + 1.5, i * h + 1.5, w - 3, h - 3); }
  g.strokeStyle = 'rgba(110,62,38,0.85)'; g.lineWidth = h * 0.8;
  for (const s of [0, n]) { g.beginPath(); g.moveTo(s - n / 2, 0); g.lineTo(s, n / 2); g.lineTo(s - n / 2, n); g.stroke(); g.beginPath(); g.moveTo(s + n / 2, 0); g.lineTo(s, n / 2); g.lineTo(s + n / 2, n); g.stroke(); }
  g.fillStyle = 'rgba(110,62,38,0.9)'; g.fillRect(n / 2 - h, n / 2 - h, 2 * h, 2 * h);
};
/** Dark patterned tile band (the band at about 1.2 m and under the clerestory). */
const P_TILEBAND: Painter = (g, n) => {
  g.fillStyle = C.tileDark; g.fillRect(0, 0, n, n);
  for (let i = 0; i < 4; i++) { g.fillStyle = i % 2 ? '#b98a62' : '#5f7f8f'; g.save(); g.translate((i + 0.5) * n / 4, n / 2); g.rotate(Math.PI / 4); g.fillRect(-n * 0.07, -n * 0.07, n * 0.14, n * 0.14); g.restore(); }
  g.fillStyle = '#b98a62'; g.fillRect(0, 0, n, n * 0.06); g.fillRect(0, n * 0.94, n, n * 0.06);
};
/** Stencilled frieze under the vault. */
const P_FRIEZE: Painter = (g, n) => {
  g.fillStyle = '#b48a4a'; g.fillRect(0, 0, n, n);
  g.fillStyle = '#7a2e22'; g.fillRect(0, n * 0.08, n, n * 0.1); g.fillRect(0, n * 0.82, n, n * 0.1);
  for (let i = 0; i < 4; i++) { ring(g, (i + 0.5) * n / 4, n / 2, n * 0.1, C.blue, '#e8d29a', 4); g.strokeStyle = '#5a3822'; g.lineWidth = 4; g.beginPath(); g.arc((i + 1) * n / 4, n / 2, n * 0.12, Math.PI, 0); g.stroke(); }
};
/** Pierced geometric tile grille filling the diagonal arches of the Rotunda. */
const P_GRILLE: Painter = (g, n) => {
  g.fillStyle = '#e2d6bd'; g.fillRect(0, 0, n, n);
  const k = 4, s = n / k;
  for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
    const x = (i + 0.5) * s, y = (j + 0.5) * s;
    star8(g, x, y, s * 0.42); g.fillStyle = '#17130f'; g.fill();
    ring(g, x, y, s * 0.16, (i + j) % 2 ? '#3d6a80' : '#4f6b4a', '#e2d6bd', 3);
    ring(g, i * s, j * s, s * 0.08, '#17130f', null);
  }
  g.strokeStyle = '#9a7a52'; g.lineWidth = 3;
  for (let i = 0; i <= k; i++) { g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s, n); g.moveTo(0, i * s); g.lineTo(n, i * s); g.stroke(); }
};
/** Polychrome relief tiles on the arcade piers (vine roundels). */
const P_PIERTILE: Painter = (g, n) => {
  g.fillStyle = '#e4d8bf'; g.fillRect(0, 0, n, n);
  ring(g, n / 2, n / 2, n * 0.34, '#3f5560', '#6e3a26', n * 0.06);
  ring(g, n / 2, n / 2, n * 0.16, '#a24a32', '#d8b56a', n * 0.03);
  g.strokeStyle = '#4f6b4a'; g.lineWidth = n * 0.04;
  for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2 + Math.PI / 4; g.beginPath(); g.arc(n / 2 + Math.cos(a) * n * 0.25, n / 2 + Math.sin(a) * n * 0.25, n * 0.08, 0, 7); g.stroke(); }
  g.strokeStyle = '#9a8a6a'; g.lineWidth = 2; g.strokeRect(1, 1, n - 2, n - 2);
};
/** Skeleton clock: separate Roman numerals and hands on the brick, no dial face (1930 photo). Transparent canvas. */
const P_CLOCK: Painter = (g, n) => {
  const c = n / 2, num = ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
  g.fillStyle = '#15110f'; g.font = `bold ${Math.round(n * 0.12)}px Georgia, serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    g.save(); g.translate(c + Math.sin(a) * n * 0.4, c - Math.cos(a) * n * 0.4); g.rotate(a); g.fillText(num[i], 0, 0); g.restore();
  }
  g.strokeStyle = '#1b1715'; g.lineCap = 'round';
  g.lineWidth = n * 0.03; g.beginPath(); g.moveTo(c, c); g.lineTo(c + Math.sin(-0.9) * n * 0.2, c - Math.cos(-0.9) * n * 0.2); g.stroke();
  g.lineWidth = n * 0.02; g.beginPath(); g.moveTo(c, c); g.lineTo(c + Math.sin(2.1) * n * 0.32, c - Math.cos(2.1) * n * 0.32); g.stroke();
  ring(g, c, c, n * 0.035, '#1b1715', null);
};
/** Opal-glass underside of the Rotunda drum chandelier with radial spokes (unlit glow). */
const P_SPOKES: Painter = (g, n) => {
  const c = n / 2;
  g.fillStyle = '#fff1cf'; g.fillRect(0, 0, n, n);
  g.strokeStyle = '#3a2f26'; g.lineWidth = n * 0.018;
  for (let i = 0; i < 16; i++) { const a = (i * Math.PI) / 8; g.beginPath(); g.moveTo(c + Math.cos(a) * n * 0.12, c + Math.sin(a) * n * 0.12); g.lineTo(c + Math.cos(a) * n * 0.5, c + Math.sin(a) * n * 0.5); g.stroke(); }
  ring(g, c, c, n * 0.3, null, '#3a2f26', n * 0.02); ring(g, c, c, n * 0.13, '#2a221c', null);
};
/** Linen-fold of opal glass on the drum's side (unlit). */
const P_OPAL: Painter = (g, n) => {
  g.fillStyle = '#fff3d8'; g.fillRect(0, 0, n, n);
  g.fillStyle = '#3a2f26'; g.fillRect(0, 0, n, n * 0.1); g.fillRect(0, n * 0.9, n, n * 0.1);
  for (let i = 0; i < 4; i++) g.fillRect((i * n) / 4, 0, n * 0.03, n);
};

function shade(hex: string, k: number): string {
  const v = parseInt(hex.slice(1), 16), f = (x: number): number => Math.max(0, Math.min(255, Math.round(x * k)));
  return `rgb(${f((v >> 16) & 255)},${f((v >> 8) & 255)},${f(v & 255)})`;
}

/** Small-pane steel sash bars over an arched window (2012 photo): `a` = centre on the wall line, u along the wall, n inward. */
function sashBars(k: Kit, a: Vec2, u: Vec2, n: Vec2, y0: number, sill: number, w: number, h: number, depth = 0.17): void {
  const T = k.THREE, b = k.batch, r = w / 2, spring = sill + h - r, m = k.kit.plain(), col = '#4b4239';
  const P = (s: number, y: number, dz = 0): THREE_NS.Vector3 => new T.Vector3(a[0] + u[0] * s + n[0] * (depth + dz), y0 + y, a[1] + u[1] * s + n[1] * (depth + dz));
  const bw = 0.09;
  for (const s of [-r / 2, 0, r / 2]) b.beam(m, P(s, sill), P(s, spring + Math.sqrt(Math.max(0, r * r - s * s))), bw, bw, col);
  for (let y = sill + 0.58; y < spring; y += 0.58) b.beam(m, P(-r, y), P(r, y), bw, bw, col);
  for (let i = 0; i < 6; i++) { const t0 = (Math.PI * i) / 6, t1 = (Math.PI * (i + 1)) / 6; b.beam(m, P(r * 0.55 * Math.cos(t0), spring + r * 0.55 * Math.sin(t0)), P(r * 0.55 * Math.cos(t1), spring + r * 0.55 * Math.sin(t1)), bw, bw, col); }
  b.beam(m, P(-r - 0.05, sill + 0.02, 0.05), P(r + 0.05, sill + 0.02, 0.05), 0.12, 0.08, '#d9cfbb');
}

// ------------------------------------------------------------------ signature parts
/**
 * Canted open-timber ceiling of a reading-room wing (HABS A-4/A-5/A-28): two sloping sides and a flat centre
 * strip of boards, closely spaced joists, deep strapwork box beams and purlins at the bends.
 */
function cantedCeiling(k: Kit, x0: number, x1: number): void {
  const T = k.THREE, b = k.batch, zi0 = 0.3, zi1 = 15.2, yw = Y2 + RR_H, yt = yw + 2.4, run = 3.6;
  const boards = paintMat(k, 'boards', P_BOARDS), strap = paintMat(k, 'strap', P_STRAP), plain = k.kit.plain();
  const prof: [number, number][] = [[zi0, yw], [zi0 + run, yt], [zi1 - run, yt], [zi1, yw]];
  const P: number[] = [], U: number[] = [];
  for (let i = 0; i < 3; i++) {
    const [za, ya] = prof[i], [zb, yb] = prof[i + 1], L = Math.hypot(zb - za, yb - ya);
    quad(P, U, [x0, ya + 0.12, za], [x1, ya + 0.12, za], [x1, yb + 0.12, zb], [x0, yb + 0.12, zb], [x0 / 2, 0], [x1 / 2, 0], [x1 / 2, L / 2], [x0 / 2, L / 2]);
  }
  b.add(boards, geo(T, P, U), { color: '#ffffff', ao: null });
  const V = (x: number, z: number, y: number): THREE_NS.Vector3 => new T.Vector3(x, y, z);
  // joists every 0.55 m following the profile
  for (let x = x0 + 0.3; x < x1 - 0.1; x += 0.55) for (let i = 0; i < 3; i++) b.beam(plain, V(x, prof[i][0], prof[i][1]), V(x, prof[i + 1][0], prof[i + 1][1]), 0.11, 0.2, '#6a4a30');
  // strapwork box beams every ~4 m
  const nb = Math.max(2, Math.round((x1 - x0) / 4));
  for (let j = 0; j <= nb; j++) {
    const x = x0 + 0.25 + ((x1 - x0 - 0.5) * j) / nb;
    for (let i = 0; i < 3; i++) b.beam(strap, V(x, prof[i][0], prof[i][1] - 0.22), V(x, prof[i + 1][0], prof[i + 1][1] - 0.22), 0.42, 0.5, '#ffffff');
  }
  // purlins at both bends and the central spine, cornice / wall plates
  for (const [z, y, w, h] of [[zi0 + run, yt - 0.25, 0.8, 0.5], [zi1 - run, yt - 0.25, 0.8, 0.5], [(zi0 + zi1) / 2, yt - 0.18, 0.6, 0.36], [zi0 + 0.25, yw - 0.1, 0.5, 0.7], [zi1 - 0.25, yw - 0.1, 0.5, 0.7]] as const) {
    b.add(strap, boxGeo(T, x1 - x0, h, w), { m: new T.Matrix4().setPosition((x0 + x1) / 2, y, z), color: '#ffffff', uvScale: 0.8 });
  }
}
/** Minimal uv-in-metres box (render/batch boxGeo is not importable without pulling the renderer into this chunk). */
function boxGeo(T: Three, sx: number, sy: number, sz: number): THREE_NS.BufferGeometry {
  const g = new T.BoxGeometry(sx, sy, sz), uv = g.getAttribute('uv'), nrm = g.getAttribute('normal');
  for (let i = 0; i < uv.count; i++) {
    const ax = Math.abs(nrm.getX(i)), ay = Math.abs(nrm.getY(i));
    const [w, h] = ax > 0.5 ? [sz, sy] : ay > 0.5 ? [sx, sz] : [sx, sy];
    uv.setXY(i, uv.getX(i) * w, uv.getY(i) * h);
  }
  return g;
}

/**
 * The crossing's suspended octagonal ceiling (HABS A-6/A-9/A-20): sloping star-coffered pendentives, a drum
 * ringed by blind arches, a dentil cornice and the shallow 16-ribbed octagon with its central star.
 */
function crossingCeiling(k: Kit): void {
  const T = k.THREE, b = k.batch;
  const sx = 7.5, cz = 7.75, sz = 7.45, yw = Y2 + CR_H, yd = yw + 1.5, yc = yd + 2.0, ya = yc + 1.3;
  const ax = sx * TAN8, az = sz * TAN8;
  // octagon vertices, counter-clockwise from the east flat
  const O: Vec2[] = [[sx, cz - az], [sx, cz + az], [ax, cz + sz], [-ax, cz + sz], [-sx, cz + az], [-sx, cz - az], [-ax, cz - sz], [ax, cz - sz]];
  const coffer = paintMat(k, 'coffer', P_COFFER), strap = paintMat(k, 'strap', P_STRAP), drum = paintMat(k, 'drum', P_DRUM), star = paintMat(k, 'star', P_STAR_CEILING, 1024);
  // pendentive triangles (corner at the wall top, octagon vertices at the drum base)
  const corners: [Vec2, Vec2, Vec2][] = [[[sx, cz + sz], O[1], O[2]], [[-sx, cz + sz], O[3], O[4]], [[-sx, cz - sz], O[5], O[6]], [[sx, cz - sz], O[7], O[0]]];
  let P: number[] = [], U: number[] = [];
  for (const [c, p, q] of corners) {
    P.push(c[0], yw, c[1], p[0], yd, p[1], q[0], yd, q[1]);
    U.push(0, 0, 2.6, 2.2, -2.6 + 5.2, 2.2);
  }
  b.add(coffer, geo(T, P, U), { color: '#ffffff', ao: null });
  // flat faces between pendentives (wall top up to the drum base)
  P = []; U = [];
  const sides: [Vec2, Vec2, Vec2, Vec2][] = [
    [[sx, cz - sz], [sx, cz + sz], O[1], O[0]], [[sx, cz + sz], [-sx, cz + sz], O[3], O[2]], [[-sx, cz + sz], [-sx, cz - sz], O[5], O[4]], [[-sx, cz - sz], [sx, cz - sz], O[7], O[6]],
  ];
  for (const [a, c, d, e] of sides) {
    const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
    quad(P, U, [a[0], yw, a[1]], [c[0], yw, c[1]], [d[0], yd, d[1]], [e[0], yd, e[1]], [0, 0], [L / 0.8, 0], [L / 0.8 - (L - 2 * ax) / 1.6, 1.9], [(L - 2 * ax) / 1.6, 1.9]);
  }
  b.add(strap, geo(T, P, U), { color: '#ffffff', ao: null });
  // drum: 8 faces of blind arches (9 per face)
  P = []; U = [];
  for (let i = 0; i < 8; i++) {
    const p = O[i], q = O[(i + 1) % 8];
    quad(P, U, [p[0], yd, p[1]], [q[0], yd, q[1]], [q[0], yc, q[1]], [p[0], yc, p[1]], [0, 0], [9, 0], [9, 1], [0, 1]);
  }
  b.add(drum, geo(T, P, U), { color: '#ffffff', ao: null });
  // dentil cornices at the drum base and top
  for (let i = 0; i < 8; i++) {
    const p = O[i], q = O[(i + 1) % 8];
    b.beam(k.kit.plain(), new T.Vector3(p[0], yd, p[1]), new T.Vector3(q[0], yd, q[1]), 0.3, 0.22, '#8a4a2a');
    b.beam(strap, new T.Vector3(p[0], yc, p[1]), new T.Vector3(q[0], yc, q[1]), 0.45, 0.3, '#ffffff');
  }
  // the 16-ribbed octagon (shallow pyramid; planar uv over the octagon's square)
  P = []; U = [];
  const uvOf = (x: number, z: number): [number, number] => [(x + sx) / (2 * sx), (z - (cz - sz)) / (2 * sz)];
  for (let i = 0; i < 8; i++) {
    const p = O[i], q = O[(i + 1) % 8];
    P.push(0, ya, cz, p[0], yc, p[1], q[0], yc, q[1]);
    U.push(...uvOf(0, cz), ...uvOf(p[0], p[1]), ...uvOf(q[0], q[1]));
  }
  b.add(star, geo(T, P, U), { color: '#ffffff', ao: null });
  // pendant boss at the centre
  b.add(k.kit.plain(), new T.ConeGeometry(0.35, 0.7, 16), { m: new T.Matrix4().makeRotationX(Math.PI).setPosition(0, ya - 0.35, cz), color: '#d4ad5c', ao: null });
  // transverse frames to the canted wing ceilings (x = ±7.5)
  for (const x of [-sx, sx]) {
    const sh = new T.Shape([new T.Vector2(0.3, Y2 + RR_H), new T.Vector2(3.9, Y2 + RR_H + 2.4), new T.Vector2(11.6, Y2 + RR_H + 2.4), new T.Vector2(15.2, Y2 + RR_H), new T.Vector2(15.2, yw), new T.Vector2(0.3, yw)]);
    const g = new T.ShapeGeometry(sh), pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) { const zz = pos.getX(i), yy = pos.getY(i); pos.setXYZ(i, x, yy, zz); }
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 0.8, uv.getY(i) / 0.8);
    g.computeVertexNormals();
    b.add(strap, g, { color: '#ffffff', ao: null });
    // a moulded arch beam along the profile
    const prof: [number, number][] = [[0.3, Y2 + RR_H], [3.9, Y2 + RR_H + 2.4], [11.6, Y2 + RR_H + 2.4], [15.2, Y2 + RR_H]];
    for (let i = 0; i < 3; i++) b.beam(strap, new T.Vector3(x, prof[i][1] - 0.2, prof[i][0]), new T.Vector3(x, prof[i + 1][1] - 0.2, prof[i + 1][0]), 0.6, 0.45, '#ffffff');
  }
}

/** Rotunda dressing: tile and diaper bands, frieze, arch rings, tile grilles, tiled piers, skeleton clock, star medallion, drum chandelier. */
function rotundaDressing(k: Kit, arches: { phi: number; w: number; top: number; kind: 'door' | 'grille' | 'triple' }[]): void {
  const T = k.THREE, b = k.batch;
  const diaper = paintMat(k, 'diaper', P_DIAPER), band = paintMat(k, 'tileband', P_TILEBAND, 128), frieze = paintMat(k, 'frieze', P_FRIEZE), grille = paintMat(k, 'grille', P_GRILLE), pier = paintMat(k, 'piertile', P_PIERTILE, 128);
  const half = (ROT_W / 2 - 0.31) * TAN8;
  for (let f = 0; f < 8; f++) {
    const phi = (f * Math.PI) / 4, M = rotFace(T, phi, 0.32);
    const strip = (mat: string, y0: number, y1: number, rep: number): void => {
      const P: number[] = [], U: number[] = [];
      quad(P, U, [-half, y0, 0], [half, y0, 0], [half, y1, 0], [-half, y1, 0], [0, 0], [(2 * half) / rep, 0], [(2 * half) / rep, (y1 - y0) / rep], [0, (y1 - y0) / rep]);
      b.add(mat, geo(T, P, U), { m: M, color: '#ffffff', ao: null });
    };
    strip(diaper, 6.55, 7.75, 0.6);
    strip(band, 7.8, 8.15, 0.35);
    strip(frieze, 11.05, 11.5, 0.45);
  }
  for (const a of arches) {
    const M = rotFace(T, a.phi, 0.32);
    if (a.kind === 'triple') {
      // three arches on two tile-faced piers with terracotta impost capitals (1930 photo)
      const w = 1.8, top = a.top, spring = top - w / 2;
      for (const x of [-2.3, 0, 2.3]) voussoirs(k, M, x, spring, w / 2 + 0.02, 0.38);
      for (const x of [-1.15, 1.15]) {
        for (const side of [0, 1]) {
          const Mp = side ? M : rotFace(T, a.phi, 0.92).multiply(new T.Matrix4().makeRotationY(Math.PI));
          const P: number[] = [], U: number[] = [], xx = side ? x : -x;
          quad(P, U, [xx - 0.25, 0.45, 0.03], [xx + 0.25, 0.45, 0.03], [xx + 0.25, spring - 0.45, 0.03], [xx - 0.25, spring - 0.45, 0.03], [0, 0], [1, 0], [1, (spring - 0.9) / 0.5], [0, (spring - 0.9) / 0.5]);
          b.add(pier, geo(T, P, U), { m: Mp, color: '#ffffff', ao: null });
        }
        b.add(k.kit.plain(), boxGeo(T, 0.85, 0.5, 0.82), { m: M.clone().multiply(new T.Matrix4().makeTranslation(x, spring - 0.25, -0.28)), color: '#c58a5c', ao: null });
        b.add(k.kit.plain(), boxGeo(T, 0.62, 0.45, 0.66), { m: M.clone().multiply(new T.Matrix4().makeTranslation(x, 0.22, -0.28)), color: '#2b2420', ao: null });
      }
      // skeleton clock above the centre arch
      const clock = k.kit.painted('powell:clock', P_CLOCK, 512, { transparent: true, side: T.DoubleSide });
      b.add(clock, new T.PlaneGeometry(2.3, 2.3), { m: M.clone().multiply(new T.Matrix4().makeTranslation(0, 6.95, 0.06)), color: '#ffffff', ao: null });
      continue;
    }
    const spring = a.top - a.w / 2;
    voussoirs(k, M, 0, spring, a.w / 2 + 0.02, 0.45);
    if (a.kind === 'grille') {
      const g = new T.ShapeGeometry(archShape(T, a.w, 0.05, a.top), 12), uv = g.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 0.9, uv.getY(i) / 0.9);
      b.add(grille, g, { m: M.clone().multiply(new T.Matrix4().makeTranslation(0, 0, 0.03)), color: '#ffffff', ao: null });
      // the arch reveal (shows the brick depth around the grille)
      for (const x of [-a.w / 2 - 0.05, a.w / 2 + 0.05]) b.add(k.kit.plain(), boxGeo(T, 0.1, spring, 0.16), { m: M.clone().multiply(new T.Matrix4().makeTranslation(x, spring / 2, 0.08)), color: '#a8805a', ao: null });
    }
  }
  // clerestory window rings (alternating red / buff voussoirs, 2012 photo)
  for (let f = 0; f < 8; f++) {
    const M = rotFace(T, (f * Math.PI) / 4, 0.32);
    for (const x of [-1.25, 1.25]) voussoirs(k, M, x, 8.4 + 2.5 - 0.55, 0.57, 0.3);
  }
  // gilded star medallion at the crown of the vault
  const sh = new T.Shape();
  for (let i = 0; i < 24; i++) { const a = (i * Math.PI) / 12, r = i % 2 ? 0.75 : 1.9; const p = new T.Vector2(Math.cos(a) * r, Math.sin(a) * r); if (i) sh.lineTo(p.x, p.y); else sh.moveTo(p.x, p.y); }
  b.add(k.kit.plain(T.DoubleSide), new T.ShapeGeometry(sh).rotateX(Math.PI / 2), { m: new T.Matrix4().setPosition(ROT_C[0], Y2 + ROT_H + 5.4 - 0.08, ROT_C[1]), color: '#e3bd5e', ao: null });
  // drum chandelier: opal glass drum, spoked underside, dark rims, long rods to the crown
  const cx = ROT_C[0], cz = ROT_C[1], y = Y2 + 6.6, R = 1.45, H = 0.75, glowSpokes = k.kit.painted('powell:spokes', P_SPOKES, 256, { unlit: true, side: T.DoubleSide }), opal = k.kit.painted('powell:opal', P_OPAL, 128, { unlit: true, side: T.DoubleSide });
  const cyl = new T.CylinderGeometry(R, R, H, 32, 1, true), uv = cyl.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 8, uv.getY(i));
  b.add(opal, cyl, { m: new T.Matrix4().setPosition(cx, y + H / 2, cz), color: '#ffe9c0', ao: null });
  b.add(glowSpokes, new T.CircleGeometry(R, 32).rotateX(Math.PI / 2), { m: new T.Matrix4().setPosition(cx, y, cz), color: '#ffe2b0', ao: null });
  b.add(glowSpokes, new T.CircleGeometry(R * 0.45, 24).rotateX(Math.PI / 2), { m: new T.Matrix4().setPosition(cx, y - 0.32, cz), color: '#ffe2b0', ao: null });
  for (const yy of [y, y + H]) b.add(k.kit.plain(), new T.TorusGeometry(R, 0.05, 6, 40).rotateX(Math.PI / 2), { m: new T.Matrix4().setPosition(cx, yy, cz), color: '#2a221c', ao: null });
  b.add(k.kit.plain(), new T.TorusGeometry(R * 0.45, 0.04, 6, 24).rotateX(Math.PI / 2), { m: new T.Matrix4().setPosition(cx, y - 0.32, cz), color: '#2a221c', ao: null });
  b.add(k.kit.plain(), new T.ConeGeometry(0.18, 0.4, 8).rotateX(Math.PI), { m: new T.Matrix4().setPosition(cx, y - 0.55, cz), color: '#2a221c', ao: null });
  const crown = Y2 + ROT_H + 5.4;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    b.beam(k.kit.plain(), new T.Vector3(cx + Math.cos(a) * R * 0.9, y + H, cz + Math.sin(a) * R * 0.9), new T.Vector3(cx + Math.cos(a) * 0.15, crown - 6.5, cz + Math.sin(a) * 0.15), 0.035, 0.035, '#2a221c');
  }
  b.beam(k.kit.plain(), new T.Vector3(cx, crown - 6.5, cz), new T.Vector3(cx, crown, cz), 0.06, 0.06, '#2a221c');
}

/**
 * Arcaded parapet of the grand stair (1930 photo: a low solid wall pierced by small round arches on colonnettes):
 * dark arch openings on both faces of the flight's solid balustrade (centre line `off` from the flight axis).
 */
function arcadedParapet(k: Kit, x0: number, x1: number, zAxis: number, off: number, y0: number, y1: number): void {
  const T = k.THREE, b = k.batch, L = Math.abs(x1 - x0), dx = Math.sign(x1 - x0), n = Math.max(4, Math.round(L / 0.55));
  const g0 = new T.ShapeGeometry(archShape(T, 0.26, 0, 0.5), 6);
  const shaft = boxGeo(T, 0.09, 0.42, 0.24);
  for (const side of [-1, 1]) for (const face of [-1, 1]) {
    const z = zAxis + side * off + face * 0.102;
    const M0 = new T.Matrix4().makeRotationY(face > 0 ? 0 : Math.PI);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, x = x0 + dx * L * t, y = y0 + (y1 - y0) * t + 0.22;
      b.add(k.kit.plain(T.DoubleSide), g0.clone(), { m: new T.Matrix4().setPosition(x, y, z).multiply(M0), color: '#2a2018', ao: null });
      if (i) b.add(k.kit.plain(), shaft.clone(), { m: new T.Matrix4().setPosition(x - dx * L / n / 2, y + 0.18, z), color: '#e2d3b2', ao: null });
    }
  }
  g0.dispose(); shaft.dispose();
}

// ------------------------------------------------------------------ the building
export default defineSignature({
  key: 'powell',
  buildingId: 'way/422876626',
  title: 'Powell Library',
  summary: 'Powell Library (College Library, 1926-29): up the grand staircase to the octagonal brick Rotunda and the Main Reading Room under its painted octagonal ceiling.',
  sources: [
    { label: 'Powell Library — Wikipedia', url: WIKI },
    { label: 'Powell Library — UCLA Library location page', url: LIB },
    { label: 'Night Powell — UCLA Library', url: NIGHT },
    { label: 'Powell Library Game Room — UCLA Library', url: GAME },
    { label: 'Instructional Media Lab — UCLA Library', url: IML },
    { label: '17 places you won’t see on the official UCLA campus tour — UCLA Newsroom', url: NEWS17 },
    { label: 'HABS CA-2678-A interior photographs (1994, public domain) — Wikimedia Commons', url: HABS_CAT },
    { label: 'HABS CA-2678-A-3: Rotunda facing north', url: HABS_A3 },
    { label: 'HABS CA-2678-A-9: reading-room ceiling rotunda facing south', url: HABS_A9 },
    { label: 'Architect and Engineer (1930) — Rotunda arcade photo', url: AE1930 },
    { label: 'George W. Kelham — Wikipedia', url: 'https://en.wikipedia.org/wiki/George_W._Kelham' },
  ],
  floorLabels: { 0: 'Basement', 1: 'Entrance floor · Night Powell', 2: 'Rotunda & Main Reading Room', 3: 'Third floor' },
  build(b, env) {
    const rooms = env.classrooms;
    const onFloor = (f: number): Classroom[] => rooms.filter((c) => Math.round(c.floor) === f);
    const brick = { kind: 'brick' as const, color: C.brick, color2: C.mortar };
    const paleTile = { kind: 'tile' as const, color: '#e3d8c2', color2: '#b5a68a', scale: 1.4 };

    // ================================================================ FLOOR 1 — entrance floor (y 0)
    b.space('entry', {
      name: 'Entrance Hall', shape: rect(-7, 0, 7, 15.5), floor: 1, y: Y1, height: 5.4, wallT: 0.5,
      floorMat: paleTile, wallMat: brick, wainscot: { height: 1.0, kind: 'tile', color: '#3a302a' },
      ceiling: { kind: 'beamed', dir: 'x', spacing: 2.2, depth: 0.5, painted: true, color: '#d8b97a', beamColor: '#9c3b2a', accent: '#3d5a80' },
      facts: [approx('Entrance hall under the reading-room crossing; the brick walls and painted beam ceiling follow a 2006 colour photo whose room is not identified.')],
    });
    b.entrance('entry', [0, 0], 's', { label: 'Exit to Dickson Plaza', entrances: [0], width: 2.6, height: 4.2, top: 'round' });
    b.chandelier('entry', [0, 4.5], { style: 'pendant', radius: 0.5, drop: 1.5, intensity: 26, range: 12 });
    b.chandelier('entry', [0, 11], { style: 'pendant', radius: 0.5, drop: 1.5, intensity: 26, range: 12 });
    b.artwork('entry', [-4.1, 0.56], 's', { w: 3.2, h: 2.0, y: 2.3, title: 'Placeholder for the entrance mosaics (two scholars holding a book inscribed with Cicero’s “Haec studia adulescentiam alunt…”)', credit: 'Original abstract pattern, not a reproduction', palette: ['#c9a24a', '#3d5a80', '#9c3b2a', '#e6dcc8', '#4f6b4a'] });
    b.plaque('entry', [4.2, 0.56], 's', { title: 'College Library, 1926–29', text: 'Built 1926–29 as the College Library, one of the original four buildings of the Westwood campus. Its Romanesque Revival design, like Royce Hall opposite, takes Milan’s Basilica of Sant’Ambrogio as its model. The portal mosaics quote Cicero: “Haec studia adulescentiam alunt, senectutem oblectant.”', source: WIKI });
    b.counter('entry', [-5.4, 3.0], [-5.4, 5.2], { depth: 0.6, color: '#5a3a22', top: '#cfc6b4' });
    b.sign('entry', [-6.45, 8], 'e', 'NIGHT POWELL', { sub: 'BruinCard check after midnight', y: 3.55, w: 2.2, h: 0.5, background: '#1f2b3a', color: '#f2d27a' });
    b.lift('entry', [4.5, 12.5], 's');
    custom(b, 'entry', (k) => {
      const T = k.THREE;
      for (const [x, u] of [[-6.5, [0, -1]], [6.5, [0, 1]]] as const) {
        const M = wallM(T, [x, x < 0 ? 15.5 : 0], u as unknown as Vec2, Y1);
        for (const c of [3.0, 12.5]) {
          // blind arch: a shallow recessed panel in brick with a ring of voussoirs, on piers with carved capitals
          const w = 2.6, top = 4.3, spring = top - w / 2;
          voussoirs(k, M, c, spring, w / 2, 0.36, 0.04, ['#9a5a3e', '#b07050']);
          for (const px of [c - w / 2 - 0.2, c + w / 2 + 0.2]) {
            k.batch.add(k.kit.plain(), boxGeo(T, 0.4, spring - 1.0, 0.12), { m: M.clone().multiply(new T.Matrix4().makeTranslation(px, 1.0 + (spring - 1.0) / 2, 0.06)), color: '#b9885e', ao: null });
            k.batch.add(k.kit.plain(), boxGeo(T, 0.62, 0.42, 0.26), { m: M.clone().multiply(new T.Matrix4().makeTranslation(px, spring - 0.21, 0.13)), color: '#c58a5c', ao: null });
          }
        }
      }
    });

    // grand stair hall: two flights rising to the vestibule landing between the reading room and the Rotunda
    b.space('stairhall', {
      name: 'Grand Staircase', shape: rect(-16.5, 15.5, 16.5, 24), floor: 1, y: Y1, height: 12, wallT: 0.3,
      floorMat: paleTile, wallMat: brick, wainscot: { height: 1.0, kind: 'tile', color: '#3a302a' },
      ceiling: { kind: 'beamed', dir: 'z', spacing: 2.4, depth: 0.55, painted: true, color: '#d8b97a', beamColor: '#9c3b2a', accent: '#3d5a80' },
      facts: [approx('The real stair’s plan is not published. The 1930 photo shows it arriving beside the Rotunda’s north arcade behind an arcaded parapet; here two flights climb to that landing.')],
    });
    for (const x of [-2.4, 0, 2.4]) b.door('entry', 'stairhall', [x, 15.5], { width: 1.8, height: 4.0, top: 'round', frame: '#b07a52' });
    b.chandelier('stairhall', [-9, 16.9], { style: 'lantern', radius: 0.35, drop: 3.2, intensity: 22, range: 12 });
    b.chandelier('stairhall', [9, 22.6], { style: 'lantern', radius: 0.35, drop: 3.2, intensity: 22, range: 12 });
    b.windows('stairhall', [-16.5, 19.75], 1, { width: 1.4, height: 3.4, sill: 7, top: 'round', glass: 'leaded', margin: 0.5 });
    b.windows('stairhall', [16.5, 19.75], 1, { width: 1.4, height: 3.4, sill: 7, top: 'round', glass: 'leaded', margin: 0.5 });
    custom(b, 'stairhall', (k) => {
      for (const [x0, x1] of [[-14.5, -3.7], [14.5, 3.7]] as const) arcadedParapet(k, x0, x1, 19.75, 1.3, Y1, Y2);
    });

    // Night Powell: the First Floor Study Hall under the west reading-room wing
    b.space('study', {
      name: 'Powell First Floor Study Hall (Night Powell)', shape: rect(-31.5, 0, -7, 15.5), floor: 1, y: Y1, height: 5.4, wallT: 0.5,
      floorMat: { kind: 'carpet', color: '#3f4a5c', color2: '#7d8aa0' }, wallMat: { kind: 'plaster', color: '#ece2cc' }, wainscot: { height: 0.9, kind: 'wood', color: '#6b4a2e' },
      ceiling: { kind: 'coffered', cell: 3, depth: 0.3, color: '#efe6d2', accent: '#b9975a' },
      facts: [
        { title: 'Night Powell', text: 'The First Floor Study Hall is Powell’s overnight study space. During Night Powell all other floors are closed and a physical BruinCard must be shown to the CSOs at the door.', source: NIGHT },
        approx('Where on the first floor the study hall lies is not published; it is placed under the west wing of the reading room.'),
      ],
    });
    b.door('entry', 'study', [-7, 8], { width: 2.4, height: 3.2, top: 'round', leaves: true });
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) b.table('study', [-27.5 + i * 5.2, 5.0 + j * 5.6], { length: 3.4, width: 1.1, lamps: 2, chairs: true });
    for (let i = 0; i < 5; i++) for (const dx of [-0.75, 0.75]) b.window('study', [-28 + i * 4.6 + dx, 0], { width: 1.0, height: 1.9, sill: 1.6, top: 'round', glass: 'clear' });
    b.box('study', [-30.2, 13.0], { w: 0.9, d: 0.7, h: 1.1, color: '#d9d6cf' });
    b.box('study', [-30.2, 11.6], { w: 0.9, d: 0.7, h: 1.1, color: '#d9d6cf' });
    b.sign('study', [-30.8, 12.3], 'e', 'WEPA PRINTING', { y: 2.0, w: 1.4, h: 0.3, background: '#2774ae', color: '#ffffff' });
    b.plaque('study', [-7.55, 3.2], 'w', { title: 'Open all night', text: 'Night Powell offers self-service overnight: 2 Wepa printers, 1 scanner/copier, 6 group study rooms, access to the book stacks and an overnight book return.', source: NIGHT });
    b.chandelier('study', [-23, 7.75], { style: 'pendant', radius: 0.6, drop: 1.4, intensity: 30, range: 14 });
    b.chandelier('study', [-13, 7.75], { style: 'pendant', radius: 0.6, drop: 1.4, intensity: 30, range: 14 });

    // six group study rooms "by the first floor reading room"
    b.space('gcorr', {
      name: 'Group Study Rooms', shape: rect(-28.5, 15.5, -25.5, 28.5), floor: 1, y: Y1, height: 3.2,
      floorMat: { kind: 'carpet', color: '#3f4a5c', color2: '#7d8aa0' }, wallMat: { kind: 'plaster', color: '#ece2cc' }, ceiling: { kind: 'flat' },
      facts: [{ title: 'Group study rooms', text: 'Six bookable group rooms by the first floor reading room, each with seating, power and a screen for up to eight people.', source: LIB }, approx('Their exact positions are not published.')],
    });
    b.door('study', 'gcorr', [-27, 15.5], { width: 2.0, height: 2.7 });
    b.chandelier('gcorr', [-27, 22], { style: 'pendant', radius: 0.3, drop: 0.5, intensity: 10, range: 8 });
    const groupZ = [[15.5, 19.8], [19.8, 24.1], [24.1, 28.4]];
    groupZ.forEach(([z0, z1], i) => {
      for (const [side, x0, x1] of [[0, -32, -28.5], [1, -25.5, -22]] as const) {
        const id = `group${i * 2 + side + 1}`;
        b.space(id, { name: `Group Study Room ${i * 2 + side + 1}`, shape: rect(x0, z0, x1, z1), floor: 1, y: Y1, height: 3.0, floorMat: { kind: 'carpet', color: '#4a5568' }, wallMat: { kind: 'plaster', color: '#e9e4d8' }, ceiling: { kind: 'flat' }, light: 1.3, hud: true });
        const wallX = side ? -25.5 : -28.5;
        b.door('gcorr', id, [wallX, (z0 + z1) / 2], { width: 1.1, height: 2.4 });
        const cx = (x0 + x1) / 2;
        b.table(id, [cx, (z0 + z1) / 2 + 0.5], { rot: Math.PI / 2, length: 1.8, width: 0.9, chairs: false, color: '#c9b79a' });
        b.box(id, [side ? x1 - 0.35 : x0 + 0.35, (z0 + z1) / 2 + 0.5], { w: 0.06, d: 1.4, h: 0.85, y: 1.2, color: '#15181c', solid: false });
      }
    });

    // CLICC lab (floor not verified) under the east wing, with the floor-1 classroom door(s)
    b.space('clicc', {
      name: 'CLICC Lab', shape: rect(7, 0, 31.5, 15.5), floor: 1, y: Y1, height: 5.4, wallT: 0.5,
      floorMat: { kind: 'carpet', color: '#2f4f6b', color2: '#8aa0b8' }, wallMat: { kind: 'plaster', color: '#ece2cc' }, wainscot: { height: 0.9, kind: 'wood', color: '#6b4a2e' },
      ceiling: { kind: 'coffered', cell: 3, depth: 0.3, color: '#efe6d2', accent: '#b9975a' },
      facts: [approx('Powell hosts a CLICC computer lab, but the UCLA Library pages checked do not say on which floor; it is placed here.')],
    });
    b.door('entry', 'clicc', [7, 8], { width: 2.4, height: 3.2, top: 'round', leaves: true });
    b.entrance('clicc', [31.5, 9], 'w', { label: 'Exit (east side door)', entrances: [1], width: 2.0, height: 3.0 });
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) {
      const at: Vec2 = [11.5 + i * 5.6, 4.6 + j * 6.0];
      b.table('clicc', at, { length: 3.6, width: 1.2, chairs: true, color: '#d8d2c4' });
      for (const dx of [-1.2, 0, 1.2]) b.box('clicc', [at[0] + dx, at[1]], { w: 0.5, d: 0.05, h: 0.35, y: 0.78, color: '#111418', solid: false });
    }
    for (let i = 0; i < 5; i++) for (const dx of [-0.75, 0.75]) b.window('clicc', [10.5 + i * 4.6 + dx, 0], { width: 1.0, height: 1.9, sill: 1.6, top: 'round', glass: 'clear' });
    b.sign('clicc', [19, 0.56], 's', 'CLICC', { sub: 'Computer lab · laptops · printing', y: 3.6, w: 2.0, h: 0.5, background: '#2774ae', color: '#ffffff' });
    b.chandelier('clicc', [14, 7.75], { style: 'pendant', radius: 0.6, drop: 1.4, intensity: 28, range: 14 });
    b.chandelier('clicc', [25, 7.75], { style: 'pendant', radius: 0.6, drop: 1.4, intensity: 28, range: 14 });
    onFloor(1).forEach((c, i) => b.classroomDoor('clicc', c, [29.5 - i * 2.4, 15.5]));

    // rear corridor to the south court door
    b.space('rear', {
      name: 'Rear corridor', shape: rect(8.5, 24, 11.5, 59.4), floor: 1, y: Y1, height: 3.5,
      floorMat: { kind: 'terrazzo', color: '#cbbfa6' }, wallMat: { kind: 'plaster', color: '#ece2cc' }, wainscot: { height: 1.1, kind: 'wood', color: '#6b4a2e' }, ceiling: { kind: 'flat' },
      facts: [approx('Service corridor to the rear court door (a game entrance on the footprint; its real use was not verified).')],
    });
    b.door('stairhall', 'rear', [10, 24], { width: 2.0, height: 2.8 });
    b.entrance('rear', [10, 59.4], 'n', { label: 'Exit to the rear court', entrances: [2, 3], width: 2.0, height: 2.8 });
    for (const z of [28, 40, 52]) b.chandelier('rear', [10, z], { style: 'globe', radius: 0.3, drop: 0.6, intensity: 10, range: 9 });

    // ================================================================ FLOOR 0 — basement (y -4.5)
    b.space('bstair', {
      name: 'Basement stairs', shape: rect(-29.5, 28.5, -24.5, 38.6), floor: 0, y: Y0, height: 7.4,
      floorMat: { kind: 'concrete', color: '#9d988e' }, wallMat: { kind: 'plaster', color: '#e2ddd0' }, ceiling: { kind: 'flat' }, light: 1.2,
      facts: [approx('Stair from the group-study corridor down to the basement.')],
    });
    b.door('bstair', 'gcorr', [-27, 28.5], { width: 2.2, height: 2.7 });
    b.stair({ from: 'bstair', to: 'gcorr', start: [-27, 36.55], dir: 'n', width: 2.0, style: 'concrete', balustrade: 'metal' });
    b.chandelier('bstair', [-25.6, 34], { style: 'globe', radius: 0.3, drop: 0.6, intensity: 10, range: 9 });

    b.space('bcorr', {
      name: 'Basement · Office of Instructional Development', shape: rect(-24.5, 31, -10, 35), floor: 0, y: Y0, height: 3.0,
      floorMat: { kind: 'tile', color: '#9a9488', color2: '#6f6a60' }, wallMat: { kind: 'plaster', color: '#e2ddd0' }, ceiling: { kind: 'flat', color: '#f2f0ea' }, light: 1.2,
      facts: [{ title: 'Room 60', text: 'A sign at basement room 60 marks the old typing room where Ray Bradbury wrote “The Fireman”, later Fahrenheit 451.', source: NEWS17 }, approx('Basement plan unknown: a corridor of offices.')],
    });
    b.door('bstair', 'bcorr', [-24.5, 33], { width: 1.6, height: 2.6 });
    b.plaque('bcorr', [-15.5, 34.64], 'n', { title: 'Fahrenheit 451 was typed here', text: 'In 1950 and 1953 Ray Bradbury came to the typewriter room in Powell’s basement with a bag of dimes for the rental typewriters and typed “The Fireman” — later Fahrenheit 451 — in nine days, for a total of $9.80. A sign marks room 60.', source: NEWS17 }, { w: 1.0, h: 0.7 });
    b.sign('bcorr', [-18.5, 34.66], 'n', 'ROOM 60', { sub: 'Office of Instructional Development', y: 2.2, w: 1.6, h: 0.4, background: '#2b2b2b', color: '#f2f0ea' });
    for (const x of [-21.5, -12.5]) b.box('bcorr', [x, 34.62], { w: 1.0, d: 0.06, h: 2.2, color: '#6b4a2e', solid: false });
    b.box('bcorr', [-16.8, 31.95], { w: 0.9, d: 0.6, h: 0.75, color: '#5a5650' });
    b.box('bcorr', [-16.8, 31.95], { w: 0.45, d: 0.35, h: 0.18, y: 0.75, color: '#222222', solid: false });
    for (const x of [-21, -14]) b.chandelier('bcorr', [x, 33], { style: 'pendant', radius: 0.4, drop: 0.3, intensity: 9, range: 8 });
    b.lift('bcorr', [-13, 32], 'w');

    // ================================================================ FLOOR 2 — Rotunda and Main Reading Room (y 6)
    b.space('landing', {
      name: 'Vestibule (top of the grand staircase)', shape: rect(-ROT_W / 2 * TAN8, 15.5, ROT_W / 2 * TAN8, ROT_C[1] - ROT_W / 2), floor: 2, y: Y2, height: 6,
      edges: { 0: 'open', 1: 'rail', 2: 'open', 3: 'rail' }, ceiling: { kind: 'none' }, floorMat: paleTile, hud: true,
    });
    b.stair({ from: 'stairhall', to: 'landing', start: [-14.5, 19.75], dir: 'e', width: 2.4, style: 'stone', balustrade: 'solid', color: '#d9c9a8' });
    b.stair({ from: 'stairhall', to: 'landing', start: [14.5, 19.75], dir: 'w', width: 2.4, style: 'stone', balustrade: 'solid', color: '#d9c9a8' });
    b.chandelier('landing', [-2.3, 23.2], { style: 'lantern', radius: 0.26, drop: 3.1, intensity: 16, range: 10 });
    b.chandelier('landing', [2.3, 23.2], { style: 'lantern', radius: 0.26, drop: 3.1, light: false });

    // the crossing under the octagonal painted ceiling (behind the facade's triple window)
    b.space('crossing', {
      name: 'Main Reading Room', shape: rect(-7.5, 0, 7.5, 15.5), floor: 2, y: Y2, height: CR_H, edges: { 1: 'open', 3: 'open' },
      floorMat: { kind: 'checker', color: '#8e3b2e', color2: '#1f2b24', scale: 1.1 }, wallMat: { kind: 'plaster', color: C.plaster },
      wainscot: { height: 1.0, kind: 'wood', color: '#4a3020' }, ceiling: { kind: 'none' }, light: 1.1,
      facts: [{ title: 'Printers’ marks', text: 'Renaissance printers’ marks decorate the ceiling of the Main Reading Room on the second floor.', source: WIKI }],
    });
    for (const x of [-2.3, 0, 2.3]) b.door('landing', 'crossing', [x, 15.5], { width: 1.7, height: 4.2, top: 'round', frame: '#9a4f36' });
    for (const x of [-2.9, 0, 2.9]) b.window('crossing', [x, 0], { width: 2.25, height: 7.6, sill: 3.4, top: 'round', glass: 'clear', shaft: true });
    custom(b, 'crossing', (k) => { for (const x of [-2.9, 0, 2.9]) sashBars(k, [x, 0], [1, 0], [0, 1], Y2, 3.4, 2.25, 7.6); });
    custom(b, 'crossing', (k) => {
      crossingCeiling(k);
      const T = k.THREE, M = wallM(T, [7.5, 15.2], [-1, 0], Y2);
      const clock = k.kit.painted('powell:clock', P_CLOCK, 512, { transparent: true, side: T.DoubleSide });
      k.batch.add(clock, new T.PlaneGeometry(1.1, 1.1), { m: M.clone().multiply(new T.Matrix4().makeTranslation(7.5, 9.6, 0.04)), color: '#ffffff', ao: null });
      for (const x of [-2.3, 0, 2.3]) voussoirs(k, M, 7.5 - x, 4.2 - 0.85, 0.87, 0.4, 0.025, ['#8e5238', '#a5674a', '#7f4a33']);
      // colonnettes between the three lights of the triple window
      const N = wallM(T, [-7.5, 0.3], [1, 0], Y2);
      for (const x of [7.5 - 1.45, 7.5 + 1.45]) {
        k.batch.add(k.kit.plain(), new T.CylinderGeometry(0.16, 0.16, 5.0, 12), { m: N.clone().multiply(new T.Matrix4().makeTranslation(x, 3.4 + 2.5, 0.12)), color: '#d9c9a8', ao: null });
        k.batch.add(k.kit.plain(), boxGeo(T, 0.5, 0.35, 0.4), { m: N.clone().multiply(new T.Matrix4().makeTranslation(x, 3.4 + 5.15, 0.12)), color: '#c58a5c', ao: null });
      }
    });
    b.light('crossing', [0, 7.75], Y2 + 9, { intensity: 50, range: 18 });
    b.plaque('crossing', [-5.4, 15.14], 'n', { title: 'A suspended painted ceiling', text: 'The octagonal “ceiling rotunda” over the centre of the Main Reading Room — 16 ribs meeting in a star above a drum of small blind arches — is a decorative ceiling hung from a steel suspension system in the roof above, photographed by HABS in 1994.', source: HABS_A41 });
    for (const x of [-4.4, 4.4]) b.table('crossing', [x, 7.2], { rot: Math.PI / 2, length: 5.2, width: 1.25, lamps: 3, chairs: true, color: '#3b2716', lampColor: '#2f6b3a' });

    // the two wings of the reading room
    const wing = (id: string, x0: number, x1: number, openEdge: number, name: string): void => {
      b.space(id, {
        name, shape: rect(x0, 0, x1, 15.5), floor: 2, y: Y2, height: RR_H, edges: { [openEdge]: 'open' },
        floorMat: { kind: 'checker', color: '#8e3b2e', color2: '#1f2b24', scale: 1.1 }, wallMat: { kind: 'plaster', color: C.plaster },
        wainscot: { height: 1.0, kind: 'wood', color: '#4a3020' }, ceiling: { kind: 'none' },
        facts: [{ title: 'Main Reading Room', text: 'The Main Reading Room on the second floor holds the Powell Community Collections (recent fiction, science fiction and fantasy, video games and more).', source: 'https://www.library.ucla.edu/collections/powell-community-collections' }],
      });
      const xa = Math.min(x0, x1), xb = Math.max(x0, x1), endX = x0 < 0 ? x0 : x1;
      const north = Array.from({ length: 6 }, (_, i) => xa + 0.9 + ((xb - xa - 1.8) * (i + 0.5)) / 6);
      for (const x of north) b.window(id, [x, 0], { width: 2.25, height: 7.0, sill: 3.4, top: 'round', glass: 'clear', shaft: true });
      const ends = [7.75 - 2.6, 7.75 + 2.6];
      for (const z of ends) b.window(id, [endX, z], { width: 2.0, height: 6.0, sill: 3.8, top: 'round', glass: 'clear' });
      custom(b, id, (k) => {
        for (const x of north) sashBars(k, [x, 0], [1, 0], [0, 1], Y2, 3.4, 2.25, 7.0);
        for (const z of ends) sashBars(k, [endX, z], [0, 1], [endX < 0 ? 1 : -1, 0], Y2, 3.8, 2.0, 6.0);
      });
      custom(b, id, (k) => cantedCeiling(k, x0 < 0 ? x0 + 0.3 : 7.5, x0 < 0 ? -7.5 : x1 - 0.3));
      // bookcases under the windows and along the south wall (no doorways there except the game room)
      const inner = x0 < 0 ? [xa + 0.6, xb - 0.4] : [xa + 0.4, xb - 0.6];
      b.bookshelves(id, [inner[0], 0.52], [inner[1], 0.52], { height: 2.1, color: '#3b2716' });
      for (let i = 0; i < 7; i++) {
        const x = x0 < 0 ? -29.2 + i * 3.25 : 9.7 + i * 3.25;
        b.table(id, [x, 7.9], { rot: Math.PI / 2, length: 5.4, width: 1.25, lamps: 3, chairs: true, color: '#3b2716', lampColor: '#2f6b3a' });
      }
      for (const t of [0.2, 0.5, 0.8]) b.chandelier(id, [xa + (xb - xa) * t, 7.75], { style: 'ring', radius: 1.0, drop: 4.2, intensity: 38, range: 15 });
      custom(b, id, (k) => { for (const t of [0.2, 0.5, 0.8]) k.batch.beam(k.kit.plain(), new k.THREE.Vector3(xa + (xb - xa) * t, Y2 + RR_H, 7.75), new k.THREE.Vector3(xa + (xb - xa) * t, Y2 + RR_H + 2.4, 7.75), 0.04, 0.04, '#2a221c'); });
    };
    wing('reading_w', -31.5, -7.5, 1, 'Main Reading Room (west wing)');
    wing('reading_e', 7.5, 31.5, 3, 'Main Reading Room (east wing)');
    b.bookshelves('reading_w', [-31.0, 15.0], [-22.2, 15.0], { height: 2.1, color: '#3b2716' });
    b.bookshelves('reading_w', [-18.6, 15.0], [-8.2, 15.0], { height: 2.1, color: '#3b2716' });
    b.bookshelves('reading_e', [8.2, 15.0], [31.0, 15.0], { height: 2.1, color: '#3b2716' });

    // Game Room 236A off the reading room
    b.space('game', {
      name: 'Powell Library Game Room (236A)', shape: rect(-24, 15.5, -17, 21.5), floor: 2, y: Y2, height: 3.6,
      floorMat: { kind: 'carpet', color: '#2d3a4a', color2: '#f2c14e' }, wallMat: { kind: 'plaster', color: '#e9e4d8' }, ceiling: { kind: 'flat' }, light: 1.2,
      facts: [{ title: 'Game Room', text: 'Powell 236A has video-game consoles and board games for in-house use; it is reached through the Main Reading Room, with the game shelves just to the right of its door.', source: GAME }, approx('Which side of the reading room it opens from is not stated.')],
    });
    b.door('reading_w', 'game', [-20.4, 15.5], { width: 1.6, height: 2.6, leaves: true });
    b.bookshelves('reading_w', [-22.0, 14.95], [-21.3, 14.95], { height: 1.6, color: '#2b2b2b' });
    b.box('game', [-20.5, 21.0], { w: 2.0, d: 0.1, h: 1.15, y: 0.9, color: '#0e1114', solid: false });
    b.box('game', [-20.5, 20.9], { w: 1.6, d: 0.4, h: 0.5, color: '#2a2a2a' });
    b.sofa('game', [-20.5, 17.6], { rot: Math.PI, length: 2.4, color: '#7a2f2a' });
    b.bookshelves('game', [-23.6, 16.2], [-23.6, 20.8], { height: 1.8, color: '#5b3a24' });
    b.rug('game', rect(-22.2, 18.2, -18.8, 20.2), { color: '#f2c14e', color2: '#2774ae' });
    b.sign('game', [-17.35, 18.5], 'w', 'GAME ROOM 236A', { y: 2.4, w: 1.6, h: 0.35, background: '#2774ae', color: '#ffd100' });
    b.chandelier('game', [-20.5, 18.5], { style: 'pendant', radius: 0.4, drop: 0.5, intensity: 12, range: 8 });

    // the Rotunda: octagonal brick hall, clerestory, gold vault
    const rot = octagon(ROT_C[0], ROT_C[1], ROT_W);
    b.space('rotunda', {
      name: 'Rotunda', shape: rot, floor: 2, y: Y2, height: ROT_H, wallT: 0.3,
      floorMat: paleTile, wallMat: brick, wainscot: { height: 1.15, kind: 'tile', color: '#2c2622' },
      ceiling: { kind: 'dome', rise: 5.4, color: '#e2c27e', pattern: 'plain' }, light: 1.15,
      facts: [{ title: 'The Rotunda', text: 'The second-floor Rotunda houses research help, the Undergraduate Writing Center and Cluster Program consultations, offers study space and hosts special events.', source: LIB }],
    });
    for (const x of [-2.3, 0, 2.3]) b.door('landing', 'rotunda', [x, ROT_C[1] - ROT_W / 2], { width: 1.8, height: 5.4, top: 'round', frame: '#c58a5c' });
    const face = (phi: number, s = 0): Vec2 => [ROT_C[0] + Math.cos(phi) * ROT_W / 2 - Math.sin(phi) * s, ROT_C[1] + Math.sin(phi) * ROT_W / 2 + Math.cos(phi) * s];
    for (let f = 0; f < 8; f++) for (const s of [-1.25, 1.25]) b.window('rotunda', face((f * Math.PI) / 4, s), { width: 1.1, height: 2.5, sill: 8.4, top: 'round', glass: 'leaded' });
    const arches: { phi: number; w: number; top: number; kind: 'door' | 'grille' | 'triple' }[] = [
      { phi: -Math.PI / 2, w: 1.8, top: 5.4, kind: 'triple' },
      { phi: 0, w: 3.0, top: 5.6, kind: 'door' }, { phi: Math.PI, w: 3.0, top: 5.6, kind: 'door' }, { phi: Math.PI / 2, w: 2.4, top: 4.2, kind: 'door' },
      { phi: -Math.PI / 4, w: 3.6, top: 6.0, kind: 'grille' }, { phi: (-3 * Math.PI) / 4, w: 3.6, top: 6.0, kind: 'grille' },
      { phi: Math.PI / 4, w: 3.6, top: 6.0, kind: 'grille' }, { phi: (3 * Math.PI) / 4, w: 3.6, top: 6.0, kind: 'grille' },
    ];
    custom(b, 'rotunda', (k) => rotundaDressing(k, arches));
    b.light('rotunda', ROT_C, Y2 + 6.2, { intensity: 85, range: 22 });
    for (const [x, dz] of [[-4.6, -3.9], [4.6, -3.9], [-4.6, 3.9], [4.6, 3.9]] as const) b.table('rotunda', [x, ROT_C[1] + dz], { length: 3.0, width: 1.1, lamps: 0, chairs: true, color: '#5a3a22' });
    b.sign('rotunda', face(Math.PI / 4, 0), 'nw', 'RESEARCH HELP · WRITING CENTER', { y: 7.0, w: 3.2, h: 0.4, background: '#2a2522', color: '#e8d29a' });
    b.plaque('rotunda', [2.75, ROT_C[1] + ROT_W / 2 - 0.36], 'n', { title: 'Heart of the library', text: 'The octagonal brick Rotunda at the top of the grand staircase is the vestibule to the Main Reading Room, which lies to the north through the triple arcade. Note the skeleton clock above it: Roman numerals and hands fixed straight onto the brick, as in a 1930 photograph.', source: AE1930 });

    // circulation / inquiry desk hall (east of the Rotunda) with the IML (270) door opposite the desk
    b.space('circ', {
      name: 'Circulation & Inquiry Desk', shape: rect(9, 26.5, 21, 39.5), floor: 2, y: Y2, height: 4.8,
      floorMat: { kind: 'terrazzo', color: '#cbbfa6' }, wallMat: { kind: 'plaster', color: '#ece2cc' }, wainscot: { height: 1.1, kind: 'wood', color: '#6b4a2e' },
      ceiling: { kind: 'beamed', dir: 'z', spacing: 2.4, depth: 0.4, painted: true, color: '#d8b97a', beamColor: '#9c3b2a', accent: '#3d5a80' },
      facts: [{ title: 'Circulation Desk', text: 'Check-out, questions and directions on the second floor; the desk also lends console controllers and board games.', source: LIB }, approx('The desk is placed toward the east wing because the Instructional Media Lab (room 270, east wing) is described as across from it.')],
    });
    b.door('rotunda', 'circ', face(0), { width: 3.0, height: 4.6, top: 'round', frame: '#c58a5c' });
    b.counter('circ', [11.8, 28.2], [18.6, 28.2], { color: '#5b3a24', top: '#d8d2c4' });
    b.sign('circ', [15.2, 26.86], 's', 'CIRCULATION · INQUIRY', { y: 2.7, w: 3.0, h: 0.45, background: '#2a2522', color: '#e8d29a' });
    b.chandelier('circ', [15, 33.5], { style: 'pendant', radius: 0.5, drop: 1.0, intensity: 22, range: 11 });
    const iml = onFloor(2).find((c) => c.room === '270');
    if (iml) b.classroomDoor('circ', iml, [15, 39.5]);
    b.classroomWing({ id: 'wing2', from: 'circ', floor: 2, start: [21, 33], dir: 'e', rooms: onFloor(2).filter((c) => c !== iml), name: 'East wing corridor', height: 3.6 });
    b.fact('wing2', approx('Classrooms 228, 238 and 285 are on the second floor (registrar); their positions in the rear wings are not published.'));

    // Rose Gilbert Reading Room "past the Rotunda"
    b.space('rose', {
      name: 'Rose Gilbert Reading Room', shape: rect(-7, 42, 7, 52.5), floor: 2, y: Y2, height: 4.5,
      floorMat: { kind: 'carpet', color: '#6b3a2e', color2: '#c9a55f' }, wallMat: { kind: 'plaster', color: '#efe4cc' }, wainscot: { height: 1.0, kind: 'wood', color: '#5b3a24' },
      ceiling: { kind: 'beamed', dir: 'x', spacing: 2.3, depth: 0.35, painted: true, color: '#e0c89a', beamColor: '#6b4a2e', accent: '#9c3b2a' },
      facts: [{ title: 'Rose Gilbert Reading Room', text: 'A quiet second-floor reading room past the Rotunda, with popular magazines, journals and zines, comfortable chairs and couches.', source: LIB }, approx('Its exact position behind the Rotunda is inferred from “past the Rotunda”.')],
    });
    b.door('rotunda', 'rose', face(Math.PI / 2), { width: 2.4, height: 4.2, top: 'round', frame: '#c58a5c' });
    b.sofa('rose', [-4.2, 47], { rot: Math.PI / 2, length: 2.4, color: '#556b3a' });
    b.sofa('rose', [4.2, 47], { rot: -Math.PI / 2, length: 2.4, color: '#556b3a' });
    for (const x of [-3.4, -1.2, 1.2, 3.4]) b.sofa('rose', [x, 51.2], { rot: 0, length: 1.0, color: '#7a2f2a' });
    b.bookshelves('rose', [-6.4, 43.5], [-6.4, 51.6], { height: 1.6, color: '#5b3a24' });
    b.bookshelves('rose', [6.4, 43.5], [6.4, 51.6], { height: 1.6, color: '#5b3a24' });
    b.displayCase('rose', [0, 47.4], { w: 1.6, d: 0.8, h: 1.1, color: '#5b3a24' });
    b.rug('rose', rect(-3, 44.8, 3, 49.8), { color: '#7a2e22', color2: '#c9a24a' });
    b.windows('rose', [0, 52.5], 3, { width: 1.4, height: 2.4, sill: 1.0, top: 'round', glass: 'clear', margin: 2 });
    
    b.sign('rose', [3.6, 42.36], 's', 'ZINES · MAGAZINES', { y: 3.2, w: 2.4, h: 0.4, background: '#5b3a24', color: '#f2e6c8' });
    b.chandelier('rose', [0, 47.4], { style: 'ring', radius: 0.8, drop: 1.0, intensity: 24, range: 12 });

    // west stair hall and elevator up to the third floor
    b.space('wstair', {
      name: 'West stairs & elevator', shape: rect(-21, 25, -9, 40), floor: 2, y: Y2, height: 8.1,
      floorMat: { kind: 'terrazzo', color: '#cbbfa6' }, wallMat: brick, wainscot: { height: 1.0, kind: 'tile', color: '#3a302a' }, ceiling: { kind: 'flat', color: '#efe6d2' },
      facts: [approx('Secondary stair and elevator to the upper floor of the rear wings (positions not published).')],
    });
    b.door('rotunda', 'wstair', face(Math.PI), { width: 3.0, height: 5.6, top: 'round', frame: '#c58a5c' });
    b.lift('wstair', [-11.2, 37], 'w');
    b.box('wstair', [-9.5, 37], { w: 0.2, d: 1.6, h: 2.6, color: '#8a8a86', solid: false });
    b.chandelier('wstair', [-13.5, 33.5], { style: 'globe', radius: 0.4, drop: 1.0, intensity: 16, range: 11 });

    // ================================================================ FLOOR 3 — rear upper floor (y 10.5)
    b.landing('landing3', rect(-21, 25, -9, 29.9), 3, Y3, { name: 'Third floor landing', edges: { 0: 'open', 1: 'open', 2: 'rail', 3: 'open' }, height: 3.4, floorMat: { kind: 'terrazzo', color: '#cbbfa6' } });
    b.stair({ from: 'wstair', to: 'landing3', start: [-18, 38], dir: 'n', width: 2.0, style: 'stone', balustrade: 'metal' });
    b.space('hall3', {
      name: 'Third floor hall', shape: rect(-27, 25, -21, 29.9), floor: 3, y: Y3, height: 3.4,
      floorMat: { kind: 'terrazzo', color: '#cbbfa6' }, wallMat: { kind: 'plaster', color: '#ece2cc' }, wainscot: { height: 1.1, kind: 'wood', color: '#6b4a2e' }, ceiling: { kind: 'flat' },
      facts: [approx('Upper-floor plan unknown; classrooms 3xx are placed along the west rear wing.')],
    });
    b.door('landing3', 'hall3', [-21, 27.5], { width: 1.8, height: 2.7 });
    b.lift('hall3', [-24, 26.5], 's');
    b.plaque('hall3', [-24.6, 25.36], 's', { title: 'Library school', text: 'For many years the Graduate School of Library (and Information) Service was housed in the south-western corner of Powell’s top floor.', source: WIKI });
    b.chandelier('hall3', [-24, 27.5], { style: 'pendant', radius: 0.35, drop: 0.5, intensity: 10, range: 8 });
    b.classroomWing({ id: 'wing3', from: 'hall3', floor: 3, start: [-24, 29.9], dir: 's', rooms: onFloor(3), name: 'Third floor classroom corridor', height: 3.2 });
    b.fact('wing3', { title: 'Powell 330', text: 'Powell 330 is an active-learning classroom with seven configurable tables for 28; it is open for study when not reserved.', source: LIB });
    b.fact('wing3', approx('Classrooms 307-330 are on the third floor (registrar); their positions are not published.'));

    // ================================================================ lower stand-in levels (only when the game hosts a classroom with floor < 0 here)
    const lower = [...new Set(rooms.map((c) => Math.round(c.floor)).filter((f) => f < 0))].sort((a, c) => c - a);
    let above = 'bcorr', aboveY = Y0, prevX = -10;
    for (const f of lower) {
      const y = aboveY - 4.0, id = `sub${-f}`;
      const sx0 = prevX, sx1 = prevX + 10.5;
      b.space(id, {
        name: `Lower level ${f} (game stand-in)`, shape: rect(sx0, 30.5, sx1, 35.5), floor: f, y, height: 4.0 + 2.8,
        floorMat: { kind: 'concrete', color: '#9d988e' }, wallMat: { kind: 'plaster', color: '#e2ddd0' }, ceiling: { kind: 'flat' }, light: 1.2,
        facts: [{ title: 'Stand-in level', text: 'Powell has a single basement. The game hosts classrooms of buildings it cannot model (here registrar floor ' + f + ') in a nearby building, so this lower level is a game convenience, not part of the real library.', source: 'https://commons.wikimedia.org/wiki/Category:Powell_Library' }],
      });
      b.door(id, above, [sx0, 33], { width: 2.2, height: 2.6 });
      b.stair({ from: id, to: above, start: [sx0 + 7.15, 33], dir: 'w', width: 2.0, style: 'concrete', balustrade: 'metal' });
      onFloor(f).forEach((c, i) => b.classroomDoor(id, c, [sx1 - 1.6 - (i % 3) * 2.2, i < 3 ? 35.5 : 30.5]));
      b.chandelier(id, [sx0 + 5, 33], { style: 'globe', radius: 0.3, drop: 0.6, intensity: 10, range: 9 });
      above = id; aboveY = y; prevX = sx1;
    }
  },
});
