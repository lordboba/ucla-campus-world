// KERCKHOFF HALL (1931; Allison & Allison, supervising architects) — signature interior.
//
// Built from the reference dossier data/interiors/refs/kerckhoff.json: UCLA Newsroom / UCLA Magazine
// articles and event photos (Grand Salon stage photos, the ofrenda photo of the oak-panelled foyer, the
// late-1970s Coffee House photo, the BBRC photo, the patio photo) plus the Commons exterior views.
// Reference photos are study material only and stay in data/raw/. Everything here is original
// procedural geometry and canvas painting: the window roundels and the five college seals are generic
// original medallions, and the BBRC mural is an abstract placeholder with a label naming the real work.
//
// Coordinates: the GAME'S WORLD FRAME of zone 'ucla' (metres, x = east, z = SOUTH), so the plan can be
// checked directly against the OSM footprint of way/422876581 (x 16.8..68.3, z 33.6..90.6). Bruin Walk
// and the lawn are to the north (z < 33). Game entrances: [0] (34.7, 36.4) = the triple pointed-arch
// porch under the four-spired tower on the north front; [1] (65.1, 52.1) = the east door.
//
// Storeys (registrar-style numbering, rooms 1xx / 3xx are real): 1 main floor (y 0), 2 meeting rooms
// (y 4.5), 3 study lounge + student government (y 9), 4 tower room (y 13.5).
//
// Confidence (dossier): Grand Salon finishes (photos), Coffee House finishes (1970s photo), the tower
// porch (exterior photos) and the study-lounge bay window (published description) are the sourced
// moments. Their POSITIONS inside the building and every other room are estimates: those spaces are
// listed in APPROXIMATE and carry an "Approximate layout" fact.

import type * as THREE_NS from 'three';
import { defineSignature, type Author } from '../author.ts';
import { inwardNormal, nearestEdge, poly, rect, type Vec2 } from '../geom.ts';
import type { Batch } from '../render/batch.ts';
import type { MaterialKit } from '../render/materials.ts';
import type { Fact, SpaceRec } from '../types.ts';

// ------------------------------------------------------------------ sources
const SECRETS = 'https://newsroom.ucla.edu/magazine/campus-buildings-secrets-royce-hall';
const BENEFACTORS = 'https://newsroom.ucla.edu/magazine/benefactors-entrepreneurs-philanthropists';
const MOVING = 'https://newsroom.ucla.edu/stories/ucla-moments-moving-to-westwood';
const ALLISON = 'https://en.wikipedia.org/w/index.php?title=Allison_%26_Allison&action=raw';
const NAMES = 'https://newsroom.ucla.edu/magazine/ucla-building-name-origins';
const ACKERMAN50 = 'https://newsroom.ucla.edu/magazine/ackerman-student-union-50th-birthday';
const SEISMIC = 'https://newsroom.ucla.edu/releases/ucla-nears-completion-of-comprehensive-249736';
const YOUNG = 'https://newsroom.ucla.edu/stories/charles-e-young-former-ucla-chancellor-has-died';
const SHAKESPEARE = 'https://newsroom.ucla.edu/magazine/shakespeare-reading-and-performing-group-hobart';
const CLUBS = 'https://newsroom.ucla.edu/magazine/club-life';
const MONTANEZ = 'https://newsroom.ucla.edu/stories/ucla-alumnus-cindy-montanez-remembered-for-championing-environmental-justice';
const ELECTION = 'https://newsroom.ucla.edu/releases/guide-california-2025-special-election-proposition-50-redistricting';
const CUISINE = 'https://newsroom.ucla.edu/magazine/ucla-cuisine-past-and-present';
const FINDLEY = 'https://newsroom.ucla.edu/stories/in-memoriam:-donald-findley-led-transformation-of-asucla-facilities-at-ucla';
const ROCK = 'https://newsroom.ucla.edu/magazine/rock-and-roll-music-history';
const BBRC_CREATE = 'https://newsroom.ucla.edu/stories/ucla-creates-black-bruin-resource-center';
const BBRC_MURAL = 'https://newsroom.ucla.edu/magazine/black-bruin-resource-center-mural';
const TRANSFER = 'https://newsroom.ucla.edu/stories/transfer-bruins-helping-transfer-bruins';
const TRANSFER_FITOUT = 'https://newsroom.ucla.edu/stories/ucla-staffer-wins-national-award-for-work-helping-transfer-students';
const ROOM128 = 'https://newsroom.ucla.edu/releases/ucla-packs-in-events-to-welcome-more-than-9-000-new-bruins-to-campus';
const ROOMS2016 = 'https://newsroom.ucla.edu/stories/campus-hosts-post-election-events-to-support-students';
const OUTWRITE = 'https://newsroom.ucla.edu/stories/queer-magazine-outwrite-bright-future-lgbtq';
const DAILY_BRUIN = 'https://newsroom.ucla.edu/magazine/daily-bruin';
const COMMONS = 'https://commons.wikimedia.org/wiki/Category:Kerckhoff_Hall';

/** Space ids built as plausible approximations (no plan or photo of the real room was found). */
export const APPROXIMATE: readonly string[] = [
  'foyer', 'corridor1', 'gallery', 'stair', 'coffee', 'patio', 'corridorS', 'room109', 'transfer', 'bbrc', 'media',
  'corridor2', 'meeting2', 'clubs2', 'corridor3', 'lounge', 'usac', 'tower3', 'tower4',
];

const approx = (what: string): Fact => ({
  title: 'Approximate layout',
  text: `${what} No floor plan of Kerckhoff Hall was found, so this part is a plausible reconstruction, not a survey.`,
  source: COMMONS,
});

// ------------------------------------------------------------------ levels and palette
const F1 = 0, F2 = 4.5, F3 = 9, F4 = 13.5;
const C = {
  oak: '#4a3c2e', oakMid: '#5c4c3c', oakDark: '#30271e', castStone: '#d9c9a8', stoneShadow: '#c8b48e', ashlar: '#e3d3ae',
  cream: '#ece4d2', brick: '#8e5440', mortar: '#d2c6b0', gold: '#b8862e', goldDark: '#8a6220', pewter: '#9a9892', iron: '#2b2724',
  beam: '#3b2a1e', popcorn: '#ece8de', pier: '#f2efe8', brass: '#b08d57', navy: '#2b3446', mustard: '#e8b72a', moss: '#6f9a3a',
  ucla: '#2774ae', gold2: '#f2c94c',
};

// ------------------------------------------------------------------ custom-part plumbing (browser only)
type Three = typeof THREE_NS;
interface Kit { THREE: Three; batch: Batch; kit: MaterialKit; space: SpaceRec }
type Painter = (g: CanvasRenderingContext2D, n: number, r: () => number) => void;
const custom = (b: Author, space: string, fn: (k: Kit) => void): void => b.customPart(space, (k) => { fn(k as Kit); return undefined; });
const paint = (k: Kit, key: string, p: Painter, opts: { unlit?: boolean; back?: boolean; n?: number } = {}): string =>
  k.kit.painted(`kerckhoff:${key}`, p, opts.n ?? 256, { side: opts.back ? k.THREE.BackSide : k.THREE.DoubleSide, unlit: opts.unlit });

/** The wall of `space` nearest `at`: the point on the outline, the unit vector along it and the inward normal. */
function wallAt(b: Author, space: string, at: Vec2): { o: Vec2; u: Vec2; n: Vec2; wallT: number; y: number } {
  const s = b.get(space), e = nearestEdge(s.pts, at[0], at[1]);
  const a = s.pts[e.index], c = s.pts[(e.index + 1) % s.pts.length], len = e.len || 1;
  const u: Vec2 = [(c[0] - a[0]) / len, (c[1] - a[1]) / len];
  return { o: [a[0] + u[0] * e.s, a[1] + u[1] * e.s], u, n: inwardNormal(a, c), wallT: s.wallT, y: s.y };
}
/** Wall frame: x along the wall, y up from the space floor, z = inward normal; origin on the outline. */
function wallM(T: Three, w: { o: Vec2; u: Vec2; n: Vec2; y: number }): THREE_NS.Matrix4 {
  return new T.Matrix4().makeBasis(new T.Vector3(w.u[0], 0, w.u[1]), new T.Vector3(0, 1, 0), new T.Vector3(w.n[0], 0, w.n[1])).setPosition(w.o[0], w.y, w.o[1]);
}
const at3 = (T: Three, M: THREE_NS.Matrix4, x: number, y: number, z: number): THREE_NS.Matrix4 => M.clone().multiply(new T.Matrix4().makeTranslation(x, y, z));
/** Point `d` metres in front of the wall face of `space` nearest `at` (plaques, signs). */
function onWall(b: Author, space: string, at: Vec2, d = 0.05): Vec2 {
  const w = wallAt(b, space, at);
  return [w.o[0] + w.n[0] * (w.wallT + d), w.o[1] + w.n[1] * (w.wallT + d)];
}

// ------------------------------------------------------------------ painters (original patterns)
/** One light of a leaded window in an atlas cell (x0, y0, size n): small grey-green diamond quarries. */
function quarryCell(g: CanvasRenderingContext2D, x0: number, y0: number, n: number, r: () => number): void {
  g.save(); g.beginPath(); g.rect(x0, y0, n, n); g.clip(); g.translate(x0, y0);
  g.fillStyle = '#b7c3b4'; g.fillRect(0, 0, n, n);
  for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '255,255,240' : '80,100,92'},${0.05 + r() * 0.09})`; g.fillRect(r() * n, r() * n, n * 0.12, n * 0.1); }
  g.strokeStyle = 'rgba(40,42,40,0.8)'; g.lineWidth = Math.max(1.5, n / 140);
  const s = n / 6;
  for (let i = -8; i < 14; i++) {
    g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s + n * 0.62, n); g.stroke();
    g.beginPath(); g.moveTo(i * s + n * 0.62, 0); g.lineTo(i * s, n); g.stroke();
  }
  g.restore();
}
/** Small painted roundel in the centre of a light (generic original motifs, muted amber / olive / grey as in the photos). */
function roundelCell(g: CanvasRenderingContext2D, x0: number, y0: number, n: number, kind: number): void {
  const c = [x0 + n / 2, y0 + n / 2] as const, R = n * 0.17;
  const fields = ['#c4ad78', '#a9a27e', '#b9a98a'], motifs = ['#6b4a22', '#5a4a2a', '#4a4a3a'];
  g.beginPath(); g.arc(c[0], c[1], R, 0, 7); g.fillStyle = fields[kind]; g.fill();
  g.lineWidth = n * 0.022; g.strokeStyle = '#6a5a3a'; g.stroke();
  g.fillStyle = motifs[kind]; g.strokeStyle = motifs[kind]; g.lineWidth = n * 0.016;
  if (kind === 0) for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2; g.beginPath(); g.arc(c[0] + Math.cos(a) * R * 0.34, c[1] + Math.sin(a) * R * 0.34, R * 0.28, 0, 7); g.fill(); }
  else if (kind === 1) { for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; g.beginPath(); g.moveTo(c[0], c[1]); g.lineTo(c[0] + Math.cos(a) * R * 0.8, c[1] + Math.sin(a) * R * 0.8); g.stroke(); } g.beginPath(); g.arc(c[0], c[1], R * 0.25, 0, 7); g.fill(); }
  else { g.beginPath(); g.moveTo(c[0] - R * 0.5, c[1] - R * 0.55); g.lineTo(c[0] + R * 0.5, c[1] - R * 0.55); g.lineTo(c[0] + R * 0.5, c[1]); g.quadraticCurveTo(c[0] + R * 0.45, c[1] + R * 0.55, c[0], c[1] + R * 0.7); g.quadraticCurveTo(c[0] - R * 0.45, c[1] + R * 0.55, c[0] - R * 0.5, c[1]); g.closePath(); g.fill(); }
}
/**
 * The five college "seals" of the Study Lounge bay window — ORIGINAL generic heraldic roundels (one
 * colour scheme and charge each), NOT reproductions of the real seals of Elmira, Bryn Mawr, Vassar,
 * Mount Holyoke and Wellesley. A plaque names the real colleges.
 */
const SEAL_COLOURS: [string, string, string][] = [
  ['#5a2a6b', '#e8d48a', '#f4efe0'], ['#7a1f24', '#e3c36a', '#f1ead8'], ['#6b1d2a', '#d9c27a', '#efe6d0'], ['#1f3f6b', '#d8c070', '#efe9da'], ['#20406a', '#e0cf8a', '#f3eee2'],
];
function sealCell(g: CanvasRenderingContext2D, x0: number, y0: number, n: number, i: number): void {
  const [field, gold, light] = SEAL_COLOURS[i];
  const c = [x0 + n / 2, y0 + n / 2] as const, R = n * 0.36, cx = c[0], cy = c[1];
  g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fillStyle = light; g.fill(); g.lineWidth = n * 0.05; g.strokeStyle = gold; g.stroke();
  g.beginPath(); g.arc(cx, cy, R * 0.78, 0, 7); g.fillStyle = field; g.fill();
  // shield with a different simple charge each (chevron / cross / bend / pale / three roundels)
  g.save(); g.beginPath(); g.moveTo(cx - R * 0.45, cy - R * 0.5); g.lineTo(cx + R * 0.45, cy - R * 0.5); g.lineTo(cx + R * 0.45, cy + R * 0.05); g.quadraticCurveTo(cx + R * 0.4, cy + R * 0.5, cx, cy + R * 0.62); g.quadraticCurveTo(cx - R * 0.4, cy + R * 0.5, cx - R * 0.45, cy + R * 0.05); g.closePath();
  g.fillStyle = light; g.fill(); g.clip();
  g.fillStyle = gold; g.strokeStyle = field; g.lineWidth = R * 0.16;
  if (i === 0) { g.beginPath(); g.moveTo(cx - R * 0.5, cy + R * 0.3); g.lineTo(cx, cy - R * 0.15); g.lineTo(cx + R * 0.5, cy + R * 0.3); g.stroke(); }
  else if (i === 1) { g.fillStyle = field; g.fillRect(cx - R * 0.08, cy - R * 0.6, R * 0.16, R * 1.3); g.fillRect(cx - R * 0.5, cy - R * 0.15, R, R * 0.16); }
  else if (i === 2) { g.beginPath(); g.moveTo(cx - R * 0.5, cy - R * 0.5); g.lineTo(cx + R * 0.5, cy + R * 0.5); g.stroke(); }
  else if (i === 3) { g.fillStyle = field; g.fillRect(cx - R * 0.13, cy - R * 0.6, R * 0.26, R * 1.3); }
  else { g.fillStyle = field; for (const [x, y] of [[-0.2, -0.22], [0.2, -0.22], [0, 0.18]]) { g.beginPath(); g.arc(cx + x * R, cy + y * R, R * 0.13, 0, 7); g.fill(); } }
  g.restore();
}
/** Glass atlas, 3 x 3 cells: 0 plain quarries, 1-3 quarries with a roundel, 4-8 the five seals. One material for every window. */
const GLASS_ATLAS: Painter = (g, n, r) => {
  const s = n / 3;
  for (let k = 0; k < 9; k++) {
    const x0 = (k % 3) * s, y0 = Math.floor(k / 3) * s;
    quarryCell(g, x0, y0, s, r);
    if (k >= 1 && k <= 3) roundelCell(g, x0, y0, s, k - 1);
    if (k >= 4) sealCell(g, x0, y0, s, k - 4);
  }
};
/** Gold velvet pleats (vertical shading bands). */
const VELVET: Painter = (g, n) => {
  for (let x = 0; x < n; x++) { const t = 0.72 + 0.28 * Math.sin((x / n) * Math.PI * 16); g.fillStyle = `rgb(${Math.round(196 * t)},${Math.round(146 * t)},${Math.round(56 * t)})`; g.fillRect(x, 0, 1, n); }
};
/** Popcorn plaster ceiling. */
const POPCORN: Painter = (g, n, r) => {
  g.fillStyle = C.popcorn; g.fillRect(0, 0, n, n);
  for (let i = 0; i < n * n * 0.25; i++) { const v = r() < 0.5 ? 205 : 250; g.fillStyle = `rgba(${v},${v},${v - 6},${0.35 * r()})`; g.fillRect(r() * n, r() * n, 2, 2); }
};
/** Pierced tracery for the Gothic lanterns (frosted panel behind a pointed-arch fretwork). */
const LANTERN_PANEL: Painter = (g, n) => {
  g.fillStyle = '#fff1cf'; g.fillRect(0, 0, n, n);
  g.fillStyle = '#4a4740';
  g.fillRect(0, 0, n * 0.12, n); g.fillRect(n * 0.88, 0, n * 0.12, n); g.fillRect(0, 0, n, n * 0.08); g.fillRect(0, n * 0.92, n, n * 0.08);
  g.beginPath(); g.moveTo(n * 0.12, n * 0.08); g.lineTo(n * 0.88, n * 0.08); g.lineTo(n * 0.88, n * 0.3); g.quadraticCurveTo(n * 0.88, n * 0.12, n * 0.5, n * 0.1); g.quadraticCurveTo(n * 0.12, n * 0.12, n * 0.12, n * 0.3); g.closePath(); g.fill();
  for (const y of [0.45, 0.7]) { g.fillRect(n * 0.12, n * y, n * 0.76, n * 0.035); }
  for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(n * (0.3 + i * 0.2), n * 0.58, n * 0.05, 0, 7); g.fill(); }
};

// ------------------------------------------------------------------ custom parts
interface TudorOpts {
  w: number; h: number; sill: number; cols: number; rows: number;
  /** Which lights carry a painted medallion: 'upper' (all but the bottom row), 'none', or the five seals. */
  medallions?: 'upper' | 'none' | 'seals';
  /** Show the framework window (cut + glass) too; false when the opening already exists. */
  cut?: boolean;
}
/**
 * Tudor-Gothic mullioned window: a window cut plus cast-stone mullions and transoms and leaded diamond
 * quarries in every light, optionally with painted roundels (the Grand Salon windows).
 */
function tudorWindow(b: Author, space: string, at: Vec2, o: TudorOpts): void {
  if (o.cut !== false) b.window(space, at, { width: o.w, height: o.h, sill: o.sill, glass: 'clear' });
  const w = wallAt(b, space, at);
  custom(b, space, (k) => {
    const T = k.THREE, M = wallM(T, w), mw = 0.1, stone = k.kit.plain();
    const lw = (o.w - (o.cols + 1) * mw) / o.cols, lh = (o.h - (o.rows + 1) * mw) / o.rows;
    const glass = paint(k, 'glassAtlas', GLASS_ATLAS, { unlit: true, n: 768 });
    for (let i = 0; i < o.cols; i++) for (let j = 0; j < o.rows; j++) {
      const x = -o.w / 2 + mw + lw / 2 + i * (lw + mw), y = o.sill + mw + lh / 2 + j * (lh + mw);
      let cell = 0;
      if (o.medallions === 'seals' && j === Math.floor(o.rows / 2)) cell = 4 + (i % 5);
      else if ((o.medallions ?? 'upper') === 'upper' && j > 0 && o.rows > 1) cell = 1 + ((i + j) % 3);
      const g = new T.PlaneGeometry(lw, lh), uv = g.getAttribute('uv') as THREE_NS.BufferAttribute;
      const u0 = (cell % 3) / 3, v0 = 1 - (Math.floor(cell / 3) + 1) / 3; // canvas rows run top-down, uv v runs bottom-up
      for (let q = 0; q < uv.count; q++) uv.setXY(q, u0 + (uv.getX(q) * 0.98 + 0.01) / 3, v0 + (uv.getY(q) * 0.98 + 0.01) / 3);
      k.batch.add(glass, g, { m: at3(T, M, x, y, w.wallT * 0.45), color: '#f4f2ea', ao: null });
    }
    const zc = w.wallT * 0.62, dz = w.wallT * 0.5;
    for (let i = 0; i <= o.cols; i++) k.batch.add(stone, new T.BoxGeometry(mw, o.h, dz), { m: at3(T, M, -o.w / 2 + mw / 2 + i * (lw + mw), o.sill + o.h / 2, zc), color: C.castStone });
    for (let j = 0; j <= o.rows; j++) k.batch.add(stone, new T.BoxGeometry(o.w, mw, dz), { m: at3(T, M, 0, o.sill + mw / 2 + j * (lh + mw), zc), color: C.castStone });
    // cast-stone surround on the inner face
    const f = 0.16, z = w.wallT + 0.03;
    k.batch.add(stone, new T.BoxGeometry(o.w + 2 * f, f, 0.08), { m: at3(T, M, 0, o.sill + o.h + f / 2, z), color: C.stoneShadow });
    for (const sx of [-1, 1]) k.batch.add(stone, new T.BoxGeometry(f, o.h, 0.08), { m: at3(T, M, sx * (o.w / 2 + f / 2), o.sill + o.h / 2, z), color: C.stoneShadow });
  });
}

/** Heavy gold velvet drapes either side of a window (and a valance), hanging to the floor. */
function drapes(b: Author, space: string, at: Vec2, o: { w: number; top: number; floor?: number }): void {
  const w = wallAt(b, space, at);
  custom(b, space, (k) => {
    const T = k.THREE, M = wallM(T, w), mat = paint(k, 'velvet', VELVET), y0 = o.floor ?? 0, h = o.top - y0;
    for (const sx of [-1, 1]) {
      const pw = 1.15, g = new T.PlaneGeometry(pw, h, 18, 1), p = g.getAttribute('position') as THREE_NS.BufferAttribute;
      for (let i = 0; i < p.count; i++) p.setZ(i, 0.07 * Math.sin((p.getX(i) / pw) * Math.PI * 8));
      g.computeVertexNormals();
      k.batch.add(mat, g, { m: at3(T, M, sx * (o.w / 2 + pw / 2 - 0.15), y0 + h / 2, w.wallT + 0.22), color: '#ffffff' });
    }
    k.batch.add(k.kit.plain(), new T.BoxGeometry(o.w + 2.5, 0.06, 0.06), { m: at3(T, M, 0, o.top + 0.08, w.wallT + 0.24), color: C.goldDark });
    k.batch.add(mat, new T.BoxGeometry(o.w + 2.4, 0.45, 0.08), { m: at3(T, M, 0, o.top - 0.1, w.wallT + 0.3), color: '#ffffff' });
  });
}

/** Wall-mounted Gothic pierced-metal lantern (hexagonal pewter cage with frosted panels, pointed cap). */
function gothicLantern(b: Author, space: string, at: Vec2, y: number, o: { light?: boolean; scale?: number } = {}): void {
  const w = wallAt(b, space, at), s = o.scale ?? 1;
  custom(b, space, (k) => {
    const T = k.THREE, M = wallM(T, w), pm = k.kit.plain(), z = w.wallT + 0.32 * s;
    const panel = paint(k, 'lanternPanel', LANTERN_PANEL, { unlit: true, n: 128 });
    k.batch.add(pm, new T.BoxGeometry(0.16 * s, 0.32 * s, 0.04), { m: at3(T, M, 0, y + 0.1 * s, w.wallT + 0.02), color: C.pewter });
    k.batch.add(pm, new T.BoxGeometry(0.04 * s, 0.04 * s, 0.3 * s), { m: at3(T, M, 0, y + 0.32 * s, w.wallT + 0.16 * s), color: C.pewter });
    const body = new T.CylinderGeometry(0.15 * s, 0.13 * s, 0.5 * s, 6, 1, true);
    k.batch.add(panel, body, { m: at3(T, M, 0, y, z), color: '#ffffff', ao: null });
    k.batch.add(pm, new T.CylinderGeometry(0.2 * s, 0.17 * s, 0.1 * s, 6), { m: at3(T, M, 0, y + 0.3 * s, z), color: C.pewter });
    k.batch.add(pm, new T.ConeGeometry(0.19 * s, 0.38 * s, 6), { m: at3(T, M, 0, y + 0.54 * s, z), color: '#7c7a74' });
    k.batch.add(pm, new T.CylinderGeometry(0.15 * s, 0.11 * s, 0.08 * s, 6), { m: at3(T, M, 0, y - 0.29 * s, z), color: C.pewter });
    k.batch.add(pm, new T.ConeGeometry(0.06 * s, 0.18 * s, 6).rotateX(Math.PI), { m: at3(T, M, 0, y - 0.42 * s, z), color: '#7c7a74' });
  });
  if (o.light) {
    const p = onWall(b, space, at, 0.6);
    b.light(space, p, w.y + y, { intensity: 10, range: 8 });
  }
}

/** Hanging Gothic lantern on a chain (corridors, porch). */
function hangingLantern(b: Author, space: string, at: Vec2, o: { drop?: number; light?: boolean; intensity?: number } = {}): void {
  const s = b.get(space), top = s.y + s.height, y = top - (o.drop ?? 1.2);
  custom(b, space, (k) => {
    const T = k.THREE, pm = k.kit.plain(), panel = paint(k, 'lanternPanel', LANTERN_PANEL, { unlit: true, n: 128 });
    k.batch.beam(pm, new T.Vector3(at[0], top, at[1]), new T.Vector3(at[0], y + 0.6, at[1]), 0.03, 0.03, C.iron);
    const m = (dy: number): THREE_NS.Matrix4 => new T.Matrix4().makeTranslation(at[0], y + dy, at[1]);
    k.batch.add(panel, new T.CylinderGeometry(0.2, 0.17, 0.62, 6, 1, true), { m: m(0), color: '#ffffff', ao: null });
    k.batch.add(pm, new T.CylinderGeometry(0.26, 0.22, 0.1, 6), { m: m(0.36), color: C.pewter });
    k.batch.add(pm, new T.ConeGeometry(0.24, 0.42, 6), { m: m(0.62), color: '#6f6d68' });
    k.batch.add(pm, new T.CylinderGeometry(0.2, 0.12, 0.1, 6), { m: m(-0.36), color: C.pewter });
  });
  if (o.light !== false) b.light(space, at, y - 0.3, { intensity: o.intensity ?? 16, range: 11 });
}

/** Pointed carved stone hood round a doorway (the Hollywood-"Harvard" doorway of the patio). */
function pointedSurround(b: Author, space: string, at: Vec2, o: { w: number; h: number; crockets?: boolean }): void {
  const w = wallAt(b, space, at);
  custom(b, space, (k) => {
    const T = k.THREE, M = wallM(T, w), pm = k.kit.plain(), z = w.wallT + 0.1;
    const half = o.w / 2, rise = o.w * 0.75, spring = o.h - rise;
    const c = (rise * rise - half * half) / o.w, R = c + half;
    for (const band of [0.12, 0.32]) {
      for (const side of [-1, 1]) {
        // arc centred at (-side*c, spring) through the springer (side*half) and the apex (0, o.h)
        const cx = -side * c, a0 = side > 0 ? 0 : Math.PI, a1 = Math.atan2(rise, -cx);
        const pts: Vec2[] = Array.from({ length: 9 }, (_, i) => { const t = a0 + ((a1 - a0) * i) / 8; return [cx + (R + band) * Math.cos(t), spring + (R + band) * Math.sin(t)]; });
        for (let i = 0; i < pts.length - 1; i++) {
          const p = new T.Vector3(pts[i][0], pts[i][1], z).applyMatrix4(M), q = new T.Vector3(pts[i + 1][0], pts[i + 1][1], z).applyMatrix4(M);
          k.batch.beam(pm, p, q, 0.2, 0.2, band < 0.2 ? C.castStone : C.stoneShadow);
          if (o.crockets && band > 0.2 && i % 2 === 1) k.batch.add(pm, new T.IcosahedronGeometry(0.11, 0), { m: new T.Matrix4().makeTranslation(q.x, q.y, q.z), color: C.stoneShadow });
        }
        // jambs with attached shafts
        k.batch.add(pm, new T.BoxGeometry(0.24, spring, 0.24), { m: at3(T, M, side * (half + 0.12 + band * 0.5), spring / 2, z), color: band < 0.2 ? C.castStone : C.stoneShadow });
      }
    }
    k.batch.add(pm, new T.ConeGeometry(0.14, 0.5, 4), { m: at3(T, M, 0, o.h + 0.62, z), color: C.castStone });
  });
}

/** Ceiling fan with a schoolhouse-globe light (Coffee House photo). */
function ceilingFan(b: Author, space: string, at: Vec2): void {
  const s = b.get(space), top = s.y + s.height;
  custom(b, space, (k) => {
    const T = k.THREE, pm = k.kit.plain(), y = top - 0.55;
    k.batch.beam(pm, new T.Vector3(at[0], top, at[1]), new T.Vector3(at[0], y, at[1]), 0.04, 0.04, C.brass);
    k.batch.add(pm, new T.CylinderGeometry(0.16, 0.13, 0.16, 12), { m: new T.Matrix4().makeTranslation(at[0], y, at[1]), color: C.brass });
    for (let i = 0; i < 4; i++) k.batch.add(pm, new T.BoxGeometry(1.15, 0.02, 0.16), { m: new T.Matrix4().makeRotationY(i * Math.PI / 4 + 0.3).multiply(new T.Matrix4().makeTranslation(0.62, 0, 0)).premultiply(new T.Matrix4().makeTranslation(at[0], y - 0.02, at[1])), color: '#4a3424' });
    k.batch.add(k.kit.glow(), new T.SphereGeometry(0.17, 12, 8), { m: new T.Matrix4().makeTranslation(at[0], y - 0.24, at[1]), color: '#fff3dc' });
  });
}

/** Milk-glass globe lamp on a turned post (the two at the Coffee House counter). */
function globePost(b: Author, space: string, at: Vec2, base: number): void {
  const s = b.get(space);
  custom(b, space, (k) => {
    const T = k.THREE, pm = k.kit.plain(), y = s.y + base;
    k.batch.add(pm, new T.CylinderGeometry(0.05, 0.08, 0.9, 10), { m: new T.Matrix4().makeTranslation(at[0], y + 0.45, at[1]), color: '#d8d0c0' });
    k.batch.add(pm, new T.TorusGeometry(0.07, 0.025, 6, 12).rotateX(Math.PI / 2), { m: new T.Matrix4().makeTranslation(at[0], y + 0.6, at[1]), color: '#c8bfae' });
    k.batch.add(k.kit.glow(), new T.SphereGeometry(0.2, 14, 10), { m: new T.Matrix4().makeTranslation(at[0], y + 1.08, at[1]), color: '#fff5e0' });
  });
}

/** Patio umbrella (movable café furniture). */
function umbrella(b: Author, space: string, at: Vec2, color: string): void {
  const s = b.get(space);
  custom(b, space, (k) => {
    const T = k.THREE, pm = k.kit.plain(T.DoubleSide);
    k.batch.add(pm, new T.CylinderGeometry(0.03, 0.03, 2.4, 6), { m: new T.Matrix4().makeTranslation(at[0], s.y + 1.2, at[1]), color: '#d8d4cc' });
    k.batch.add(pm, new T.ConeGeometry(1.25, 0.45, 8, 1, true), { m: new T.Matrix4().makeTranslation(at[0], s.y + 2.35, at[1]), color });
  });
}

/**
 * Outdoor backdrop seen from the open-air patio and through the porch arches: vertical planes painted
 * with lawn, distant trees and sky (horizon at eye height), plus an optional sky ceiling and lawn floor.
 * Kept local (not a sky sphere) so it never shows through the seams of the closed rooms.
 */
function backdrop(b: Author, space: string, o: { walls: [Vec2, Vec2][]; y0: number; y1: number; top?: [number, number, number, number]; ground?: [number, number, number, number][] }): void {
  custom(b, space, (k) => {
    const T = k.THREE, mat = paint(k, 'backdrop', BACKDROP(o.y0, o.y1), { unlit: true, n: 512 });
    const quad = (P: number[], U: number[]): void => {
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(U, 2)); g.computeVertexNormals();
      k.batch.add(mat, g, { color: '#ffffff', ao: null });
    };
    for (const [a, c] of o.walls) {
      quad([a[0], o.y0, a[1], c[0], o.y0, c[1], c[0], o.y1, c[1], a[0], o.y0, a[1], c[0], o.y1, c[1], a[0], o.y1, a[1]], [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]);
    }
    if (o.top) { const [x0, z0, x1, z1] = o.top, y = o.y1; quad([x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z0, x1, y, z1, x0, y, z1], [0.5, 0.995, 0.5, 0.995, 0.5, 0.995, 0.5, 0.995, 0.5, 0.995, 0.5, 0.995]); }
    for (const [x0, z0, x1, z1] of o.ground ?? []) { const y = -0.04; quad([x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z0, x1, y, z1, x0, y, z1], [0.3, 0.01, 0.3, 0.01, 0.3, 0.01, 0.3, 0.01, 0.3, 0.01, 0.3, 0.01]); }
  });
}
/** Backdrop texture for a plane from y0 to y1: lawn below eye height, a band of distant trees, sky above. */
const BACKDROP = (y0: number, y1: number): Painter => (g, n, r) => {
  const hz = n * (1 - (1.5 - y0) / (y1 - y0)); // canvas row of the horizon (canvas y runs top-down)
  const sky = g.createLinearGradient(0, 0, 0, hz);
  sky.addColorStop(0, '#6a98cf'); sky.addColorStop(0.8, '#b3cde6'); sky.addColorStop(1, '#e2e8e4');
  g.fillStyle = sky; g.fillRect(0, 0, n, hz);
  const lawn = g.createLinearGradient(0, hz, 0, n);
  lawn.addColorStop(0, '#8fae6a'); lawn.addColorStop(1, '#5a7a3c');
  g.fillStyle = lawn; g.fillRect(0, hz, n, n - hz);
  for (let i = 0; i < 70; i++) { // distant tree canopies (original blobs)
    const x = r() * n, rr = n * (0.015 + r() * 0.03);
    g.fillStyle = ['#3f5f34', '#4b6e3a', '#365430'][(r() * 3) | 0];
    g.beginPath(); g.arc(x, hz - rr * 0.6, rr, 0, 7); g.fill();
  }
  g.fillStyle = 'rgba(200,190,170,0.9)'; g.fillRect(0, hz + n * 0.004, n, n * 0.006); // a paved path
};

// ------------------------------------------------------------------ the building
export default defineSignature({
  key: 'kerckhoff',
  buildingId: 'way/422876581',
  title: 'Kerckhoff Hall',
  summary: "UCLA's original student union (1931): Tudor Gothic tower, the Charles E. Young Grand Salon and the Kerckhoff Coffee House.",
  sources: [
    { label: 'UCLA Magazine: campus building secrets (Kerckhoff Hall)', url: SECRETS },
    { label: 'UCLA Magazine: benefactors (dedication, gift)', url: BENEFACTORS },
    { label: 'UCLA moments: moving to Westwood (Tudor Gothic spires)', url: MOVING },
    { label: 'Wikipedia: Allison & Allison', url: ALLISON },
    { label: 'UCLA Magazine: building name origins', url: NAMES },
    { label: 'UCLA Magazine: Ackerman Union at 50', url: ACKERMAN50 },
    { label: 'UCLA Newsroom: seismic program (spires)', url: SEISMIC },
    { label: 'UCLA Newsroom: Charles E. Young (Grand Salon)', url: YOUNG },
    { label: 'UCLA Newsroom: Grand Salon event photos', url: MONTANEZ },
    { label: 'UCLA Magazine: Shakespeare readings in the Grand Salon', url: SHAKESPEARE },
    { label: 'UCLA Magazine: club life (swing dancing in the Grand Salon)', url: CLUBS },
    { label: 'UCLA Newsroom: 2025 election guide (Grand Salon polling place, Coffee House Patio)', url: ELECTION },
    { label: 'UCLA Magazine: rock and roll history (Coffee House shows)', url: ROCK },
    { label: 'UCLA Newsroom: Transfer Student Center fit-out', url: TRANSFER_FITOUT },
    { label: 'UCLA Newsroom: room 128 (2017)', url: ROOM128 },
    { label: 'UCLA Newsroom: OutWrite (student media wing)', url: OUTWRITE },
    { label: 'UCLA Magazine: Tastes of UCLA (Coffee House photo)', url: CUISINE },
    { label: 'UCLA Newsroom: Donald Findley (Coffee House)', url: FINDLEY },
    { label: 'UCLA Magazine: BBRC mural', url: BBRC_MURAL },
    { label: 'UCLA Newsroom: Black Bruin Resource Center', url: BBRC_CREATE },
    { label: 'UCLA Newsroom: Transfer Student Center', url: TRANSFER },
    { label: 'UCLA Newsroom: rooms 109 and 313', url: ROOMS2016 },
    { label: 'UCLA Magazine: the Daily Bruin', url: DAILY_BRUIN },
    { label: 'Wikimedia Commons: Kerckhoff Hall (exterior photos)', url: COMMONS },
  ],
  floorLabels: { 1: 'Main floor · Grand Salon, Coffee House', 2: 'Second floor · meeting rooms', 3: 'Third floor · Study Lounge, USAC', 4: 'Tower room' },
  build(b) {
    // ================================================================ floor 1 — north range
    // Tower porch: three equal pointed arches at the base of the spired tower (exterior photos).
    b.space('porch', {
      name: 'Tower Porch', shape: rect(29.8, 37.4, 40.8, 41.6), floor: 1, y: F1, height: 5,
      floorMat: { kind: 'stone', color: '#cfc6b2', color2: '#a89e88' }, wallMat: { kind: 'stone', color: C.castStone, color2: '#b3a17e' },
      ceiling: { kind: 'rib', bay: 3.6, rise: 0.9, color: '#e2d6bc', ribColor: '#c2b08c' }, light: 1.1,
      facts: [{ title: 'The spired tower', text: 'Tudor Gothic spires were chosen so Kerckhoff would stand out among the Romanesque buildings of the new Westwood campus.', source: MOVING }],
    });
    b.entrance('porch', [35.3, 37.4], 's', { label: 'Exit to the lawn and Bruin Walk', entrances: [0], width: 2.7, height: 4.1, top: 'pointed' });
    for (const x of [31.65, 38.95]) {
      b.opening('porch', [x, 37.4], { width: 2.7, height: 3.1, sill: 1.0, top: 'pointed' });
      b.rail('porch', [x - 1.3, 37.85], [x + 1.3, 37.85], { style: 'metal', color: C.iron, height: 1.0 });
    }
    hangingLantern(b, 'porch', [35.3, 39.6], { drop: 1.5, intensity: 14 });
    backdrop(b, 'porch', { walls: [[[24, 33.4], [47, 33.4]]], y0: -4, y1: 12 });

    // Tower foyer: full-height dark oak raised panelling, Gothic wall lanterns and herringbone parquet
    // (the ofrenda photo of the Grand Salon event: probably the salon's foyer).
    b.space('foyer', {
      name: 'Tower Foyer', shape: rect(29.8, 41.6, 40.8, 50.5), floor: 1, y: F1, height: 5.6,
      floorMat: { kind: 'parquet', color: '#6b4a2e', color2: '#4a3422' }, wallMat: { kind: 'panel', color: '#66553f', color2: '#3c3126' },
      ceiling: { kind: 'beamed', spacing: 2.2, dir: 'x', depth: 0.35, color: '#d8c49a', beamColor: C.oak }, light: 1.7,
      facts: [approx('Event photos show a room with full-height oak panelling, Gothic lanterns and parquet; placing it in the tower is an estimate.')],
    });
    b.door('porch', 'foyer', [35.3, 41.6], { width: 2.6, height: 3.6, top: 'pointed', leaves: C.oak, frame: C.castStone });
    for (const z of [44, 48]) for (const x of [30.1, 40.5]) gothicLantern(b, 'foyer', [x, z], 2.5, { light: x < 35 && z === 44 });
    gothicLantern(b, 'foyer', [33, 50.5], 2.5, { light: true });
    b.rug('foyer', rect(32.6, 43.5, 38, 48.8), { color: '#6e2b24', color2: '#c9a45c' });
    b.plaque('foyer', onWall(b, 'foyer', [37.8, 41.6]), 's', {
      title: 'Kerckhoff Hall, dedicated 20 January 1931',
      text: "UCLA's original student union. Louise Kerckhoff gave $815,000 in memory of her husband William G. Kerckhoff: $715,000 for the building and $100,000 for its furnishings.",
      source: BENEFACTORS,
    });

    // Charles E. Young Grand Salon: long double-height hall behind the north front, two projecting
    // window bays on the lawn, the stage window at the east end (photos: leaded diamond panes with
    // painted roundels, gold drapes, ~2 m dark oak wainscot below cream ashlar, herringbone parquet).
    b.space('salon', {
      name: 'Charles E. Young Grand Salon', shape: rect(40.8, 37.8, 65.5, 50.5), floor: 1, y: F1, height: 8,
      floorMat: { kind: 'parquet', color: '#7a5434', color2: '#4e3420', scale: 1.6 }, wallMat: { kind: 'stone', color: C.ashlar, color2: '#c9b48c' },
      wainscot: { height: 2.0, kind: 'wood', color: C.oak, rail: C.oakDark },
      ceiling: { kind: 'beamed', spacing: 3.1, dir: 'z', depth: 0.55, color: '#e0cfaa', beamColor: C.oak }, light: 1.25,
      facts: [
        { title: 'Charles E. Young Grand Salon', text: 'The salon is named for Chancellor Charles E. Young. It hosts receptions, lectures, swing dances and standing-room Shakespeare readings, and has served as a polling place.', source: YOUNG },
        { title: 'What is known about this room', text: 'Event photos show its tall leaded windows, gold drapes, oak wainscot and parquet. Its ceiling was not photographed and its size is not published, so both are estimates here.', source: MONTANEZ },
      ],
    });
    b.door('foyer', 'salon', [40.8, 46], { width: 2.2, height: 3.0, leaves: C.oak, frame: C.oakDark });
    // north bays (match the two projecting window bays of the facade) and the windows between them
    for (const x of [48.75, 57.95]) {
      tudorWindow(b, 'salon', [x, 37.8], { w: 2.7, h: 5.4, sill: 2.1, cols: 3, rows: 4 });
      drapes(b, 'salon', [x, 37.8], { w: 2.7, top: 7.7 });
    }
    for (const x of [44.0, 53.35, 62.4]) tudorWindow(b, 'salon', [x, 37.8], { w: 2.0, h: 3.9, sill: 2.6, cols: 3, rows: 3 });
    // the stage window: four lights wide, four tiers high, framed by gold drapes
    tudorWindow(b, 'salon', [65.5, 44.15], { w: 4.2, h: 5.5, sill: 2.1, cols: 4, rows: 4 });
    drapes(b, 'salon', [65.5, 44.15], { w: 4.2, top: 7.6 });
    // portable black stage, 0.5 m high (a step up), with speakers and a lectern
    b.space('stage', {
      name: 'Grand Salon stage', shape: rect(60.8, 38.1, 65.2, 50.2), floor: 1, y: F1 + 0.5, height: 7.5, edges: 'open', ceiling: { kind: 'none' }, hud: false,
      floorMat: { kind: 'concrete', color: '#1d1c1b', color2: '#151414' },
    });
    b.box('salon', [60.83, 44.15], { w: 0.06, d: 12.1, h: 0.5, color: '#121212', solid: false });
    for (const z of [39.4, 48.9]) b.box('stage', [64.3, z], { w: 0.6, d: 0.6, h: 1.0, color: '#1a1a1a' });
    b.box('stage', [62.2, 41.2], { w: 0.6, d: 0.5, h: 1.15, color: C.oakDark });
    // Gothic wall lanterns on the oak-panelled south wall, round banquet tables, open dance floor
    for (const x of [43.5, 52.5, 55.5, 61.5]) gothicLantern(b, 'salon', [x, 50.5], 2.9, { light: x === 52.5 || x === 61.5, scale: 1.25 });
    for (const z of [40.5, 48]) gothicLantern(b, 'salon', [40.8, z], 2.9, { scale: 1.25 });
    b.light('salon', [46, 44], 6.2, { intensity: 34, range: 16 });
    b.light('salon', [56, 44], 6.2, { intensity: 30, range: 16 });
    for (const [x, z] of [[44.2, 41.0], [44.2, 46.6], [48.6, 43.8], [53.0, 41.0], [53.0, 46.6]] as Vec2[]) b.table('salon', [x, z], { round: true, length: 1.7, width: 1.7, color: '#efe9dc', chairs: true });
    b.plaque('salon', onWall(b, 'salon', [50.1, 50.5]), 'n', {
      title: 'Charles E. Young Grand Salon',
      text: 'Named for Charles E. Young, UCLA chancellor 1968-1997. The salon is a venue for receptions, lectures, swing dancing (Hepcats Bruin Dance Club), staged Shakespeare readings and, in 2025, in-person voting.',
      source: YOUNG,
    });

    // Art gallery: west wing beside the tower (the source says only "an art gallery").
    b.space('gallery', {
      name: 'Kerckhoff Art Gallery', shape: rect(19.5, 34, 29.8, 50.5), floor: 1, y: F1, height: 4.4,
      floorMat: { kind: 'wood', color: '#a0784e', color2: '#7a5634' }, wallMat: { kind: 'plaster', color: '#f2efe8' },
      ceiling: { kind: 'flat', color: '#f4f2ec' }, light: 1.2,
      facts: [approx('Kerckhoff has a student art gallery; its name, size and position are not published. The canvases are original abstract placeholders.')],
    });
    tudorWindow(b, 'gallery', [24.65, 34], { w: 2.4, h: 2.6, sill: 1.0, cols: 3, rows: 2, medallions: 'none' });
    const pal = [['#f2efe8', '#2774ae', '#f2c94c', '#3a3a3a'], ['#efe9dc', '#9a5a44', '#6f9a3a', '#2b3446'], ['#f4f1e8', '#c94c4c', '#4c7ac9', '#e8b72a']];
    b.artwork('gallery', onWall(b, 'gallery', [19.5, 40]), 'e', { w: 2.4, h: 1.6, y: 1.8, title: 'Student work (placeholder)', credit: 'Original abstract canvas', palette: pal[0] });
    b.artwork('gallery', onWall(b, 'gallery', [19.5, 46]), 'e', { w: 1.6, h: 2.0, y: 1.8, title: 'Student work (placeholder)', credit: 'Original abstract canvas', palette: pal[1] });
    b.artwork('gallery', onWall(b, 'gallery', [29.8, 38]), 'w', { w: 2.0, h: 1.5, y: 1.8, title: 'Student work (placeholder)', credit: 'Original abstract canvas', palette: pal[2] });
    b.artwork('gallery', onWall(b, 'gallery', [29.8, 45]), 'w', { w: 2.6, h: 1.8, y: 1.8, title: 'Student work (placeholder)', credit: 'Original abstract canvas', palette: pal[0] });
    b.box('gallery', [24.65, 42.5], { w: 1.2, d: 1.2, h: 0.9, color: '#f4f2ec', mat: 'plaster' });
    b.light('gallery', [24.65, 42], 3.9, { intensity: 16, range: 11, color: '#fff2dc' });

    // ================================================================ floor 1 — main corridor and the south half
    b.space('corridor1', {
      name: 'Main Corridor', shape: rect(19.5, 50.5, 65.2, 54.5), floor: 1, y: F1, height: 4.0,
      floorMat: { kind: 'tile', color: '#8f5f48', color2: '#5e3e30' }, wallMat: { kind: 'plaster', color: C.cream },
      wainscot: { height: 1.3, kind: 'wood', color: C.oak, rail: C.oakDark }, ceiling: { kind: 'beamed', spacing: 2.4, dir: 'z', depth: 0.3, color: '#e9dfc8', beamColor: '#6b4a2e' },
      facts: [approx('The ground floor is reached from the tower porch and an east door; the corridor joining the rooms is estimated.')],
    });
    b.entrance('corridor1', [65.2, 52.5], 'w', { label: 'Exit (east door)', entrances: [1], width: 2.2, height: 3.0 });
    b.door('foyer', 'corridor1', [35.3, 50.5], { width: 2.6, height: 3.2, top: 'pointed', frame: C.castStone });
    b.door('gallery', 'corridor1', [24.65, 50.5], { width: 2.2, height: 2.9 });
    for (const x of [46.5, 57.0]) b.door('salon', 'corridor1', [x, 50.5], { width: 2.2, height: 3.0, leaves: C.oak, frame: C.oakDark });
    for (const x of [24, 40, 56]) hangingLantern(b, 'corridor1', [x, 52.5], { drop: 1.0, intensity: 12 });
    b.lift('corridor1', [30.5, 52.5], 'e');
    b.sign('corridor1', onWall(b, 'corridor1', [50.5, 50.5]), 's', 'GRAND SALON', { y: 3.3, w: 2.2, h: 0.36, background: C.oakDark, color: '#e8d9b0' });

    // Main stair: dog-leg flights with half landings, linking floors 1-3 (position and design estimated).
    b.space('stair', {
      name: 'Main Stair', shape: rect(30.5, 54.5, 36.5, 66), floor: 1, y: F1, height: F3 + 4.5,
      floorMat: { kind: 'tile', color: '#8f5f48', color2: '#5e3e30' }, wallMat: { kind: 'plaster', color: C.cream },
      wainscot: { height: 1.3, kind: 'wood', color: C.oak, rail: C.oakDark }, ceiling: { kind: 'beamed', spacing: 2, dir: 'x', color: '#e9dfc8', beamColor: '#6b4a2e' },
      facts: [approx('The building has three public floors above the lawn; the position and design of its stairs are not published.')],
    });
    b.door('corridor1', 'stair', [33.5, 54.5], { width: 2.4, height: 3.0, top: 'pointed', frame: C.castStone });
    const galleryShape = rect(30.5, 54.5, 36.5, 57.6), halfLanding = rect(30.8, 61.8, 36.2, 65.7);
    const flight = { width: 2.2, steps: 14, run: 0.3, style: 'stone', balustrade: 'metal', color: C.castStone } as const;
    b.landing('stair_h1', halfLanding, 1, F1 + 2.25);
    b.space('stair_g2', { name: 'Main Stair · floor 2', shape: galleryShape, floor: 2, y: F2, height: 4.5, edges: { 0: 'open', 1: 'open', 2: 'rail', 3: 'open' }, ceiling: { kind: 'none' }, floorMat: { kind: 'tile', color: '#8f5f48', color2: '#5e3e30' } });
    b.landing('stair_h2', halfLanding, 2, F2 + 2.25);
    b.space('stair_g3', { name: 'Main Stair · floor 3', shape: galleryShape, floor: 3, y: F3, height: 4.5, edges: { 0: 'open', 1: 'open', 2: 'rail', 3: 'open' }, ceiling: { kind: 'none' }, floorMat: { kind: 'tile', color: '#8f5f48', color2: '#5e3e30' } });
    b.stair({ from: 'stair', to: 'stair_h1', start: [32.0, 57.6], dir: 's', ...flight });
    b.stair({ from: 'stair_h1', to: 'stair_g2', start: [35.0, 61.8], dir: 'n', ...flight });
    b.stair({ from: 'stair_g2', to: 'stair_h2', start: [32.0, 57.6], dir: 's', ...flight });
    b.stair({ from: 'stair_h2', to: 'stair_g3', start: [35.0, 61.8], dir: 'n', ...flight });
    hangingLantern(b, 'stair', [33.5, 60], { drop: 3.0, intensity: 22 });
    b.window('stair', [30.5, 63.7], { width: 1.2, height: 2.6, sill: 3.4, glass: 'leaded' });
    b.window('stair', [30.5, 63.7], { width: 1.2, height: 2.6, sill: 7.9, glass: 'leaded' });

    // Kerckhoff Coffee House (1976, in a former ticket office): square white piers carry a dark timber
    // beam grid on corbels under a popcorn ceiling; counter with globe lamps on posts; ceiling fans;
    // brass queue rail; round café tables (late-1970s photo). Opens onto the patio.
    b.space('coffee', {
      name: 'Kerckhoff Coffee House', shape: rect(36.5, 54.5, 47.7, 70), floor: 1, y: F1, height: 3.8,
      floorMat: { kind: 'wood', color: '#5a4636', color2: '#3b2a1e' }, wallMat: { kind: 'plaster', color: '#f2efe8' },
      wainscot: { height: 0.9, kind: 'wood', color: '#5a4636', rail: C.beam },
      ceiling: { kind: 'flat', color: C.popcorn }, light: 1.15,
      facts: [
        { title: 'Kerckhoff Coffee House', text: 'Opened in 1976 in an old ticket office. It first served crepes and ice cream as well as coffee, and bands played weekly shows here.', source: FINDLEY },
        approx('Finishes follow a late-1970s photo; the cafe\'s position in the building and today\'s fit-out are estimated.'),
      ],
    });
    b.door('corridor1', 'coffee', [42.1, 54.5], { width: 2.8, height: 3.0, frame: C.beam });
    const piers: Vec2[] = [[40.2, 59.6], [44.0, 59.6], [40.2, 64.6], [44.0, 64.6]];
    b.columns('coffee', piers, { order: 'square', radius: 0.36, color: C.pier, capitalColor: C.pier });
    custom(b, 'coffee', (k) => {
      const T = k.THREE, pm = k.kit.plain(), top = 3.8, pop = paint(k, 'popcorn', POPCORN);
      k.batch.add(pop, new T.PlaneGeometry(11.0, 15.3).rotateX(Math.PI / 2), { m: new T.Matrix4().makeTranslation(42.1, top - 0.01, 62.25), color: '#ffffff', ao: null });
      const beam = (x0: number, z0: number, x1: number, z1: number, w: number, d: number): void => {
        k.batch.add(pm, new T.BoxGeometry(Math.abs(x1 - x0) || w, d, Math.abs(z1 - z0) || w), { m: new T.Matrix4().makeTranslation((x0 + x1) / 2, top - d / 2, (z0 + z1) / 2), color: C.beam });
      };
      for (const z of [59.6, 64.6]) beam(36.8, z, 47.4, z, 0.38, 0.46);
      for (const x of [40.2, 44.0]) beam(x, 54.8, x, 69.7, 0.38, 0.46);
      for (const z of [57.1, 62.1, 67.1]) beam(36.8, z, 47.4, z, 0.24, 0.28);
      for (const x of [38.3, 42.1, 45.9]) beam(x, 54.8, x, 69.7, 0.24, 0.28);
      // stepped corbels under the beams at every pier face
      for (const [px, pz] of piers) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        for (let i = 0; i < 3; i++) {
          const L = 0.18 + i * 0.12, y = top - 0.46 - 0.12 - i * 0.12;
          k.batch.add(pm, new T.BoxGeometry(dx ? L : 0.3, 0.12, dz ? L : 0.3), { m: new T.Matrix4().makeTranslation(px + dx * (0.36 + L / 2), y, pz + dz * (0.36 + L / 2)), color: '#4a3626' });
        }
      }
      // deep beam with dentil blocks over the counter
      k.batch.add(pm, new T.BoxGeometry(10.6, 0.55, 0.45), { m: new T.Matrix4().makeTranslation(42.1, top - 0.3, 67.6), color: C.beam });
      for (let x = 37.2; x < 47.1; x += 0.45) k.batch.add(pm, new T.BoxGeometry(0.2, 0.16, 0.14), { m: new T.Matrix4().makeTranslation(x, top - 0.64, 67.33), color: '#4a3626' });
      // plant shelf behind the counter
      k.batch.add(pm, new T.BoxGeometry(6, 0.06, 0.35), { m: new T.Matrix4().makeTranslation(41.6, 2.1, 69.5), color: '#5a4636' });
      for (let x = 39; x < 44.5; x += 1.1) k.batch.add(pm, new T.IcosahedronGeometry(0.2, 0), { m: new T.Matrix4().makeTranslation(x, 2.3, 69.5), color: '#4f7d3f' });
    });
    b.counter('coffee', [37.4, 68.7], [46.8, 68.7], { color: '#5a4636', top: '#3b2a1e', height: 1.05, depth: 0.75 });
    for (const x of [39.4, 44.9]) globePost(b, 'coffee', [x, 68.45], 1.05);
    b.box('coffee', [43.2, 69.45], { w: 0.7, d: 0.4, h: 0.55, y: 1.05, color: '#b8b4ac', solid: false }); // espresso machine
    b.box('coffee', [45.8, 69.45], { w: 0.4, d: 0.4, h: 0.6, y: 1.05, color: '#9a968e', solid: false }); // urn
    b.sign('coffee', onWall(b, 'coffee', [40.5, 70], 0.08), 'n', 'COFFEE · ESPRESSO · TEA', { sub: 'pastries · crepes', y: 2.55, w: 2.4, h: 0.7, background: '#2e2a26', color: '#f1e6cc' });
    b.sign('coffee', onWall(b, 'coffee', [44.6, 70], 0.08), 'n', 'KERCKHOFF COFFEE HOUSE', { sub: 'since 1976', y: 2.55, w: 2.4, h: 0.7, background: '#f1e6cc', color: '#2e2a26' });
    b.rail('coffee', [45.9, 66.3], [45.9, 61.2], { style: 'metal', color: C.brass, height: 0.95 });
    b.cafeTables('coffee', [[37.9, 57.0], [37.9, 60.6], [37.9, 64.2], [42.1, 57.0], [42.1, 62.1], [46.0, 57.0], [39.3, 66.4], [42.1, 65.6]], { color: '#e8e2d4' });
    for (const p of [[42.1, 57.1], [42.1, 62.1], [38.3, 62.1]] as Vec2[]) ceilingFan(b, 'coffee', p);
    b.sconces('coffee', [36.5, 62], 3, { height: 2.2, color: C.brass });
    b.light('coffee', [42.1, 59], 3.0, { intensity: 16, range: 10 });
    b.light('coffee', [42.1, 66.5], 3.0, { intensity: 16, range: 10 });
    tudorWindow(b, 'coffee', [47.7, 58.0], { w: 2.0, h: 2.5, sill: 0.9, cols: 3, rows: 2, medallions: 'none' });
    tudorWindow(b, 'coffee', [47.7, 66.2], { w: 2.0, h: 2.5, sill: 0.9, cols: 3, rows: 2, medallions: 'none' });
    b.plaque('coffee', onWall(b, 'coffee', [36.5, 57.4]), 'e', {
      title: 'Kerckhoff Coffee House, since 1976',
      text: 'ASUCLA director Donald Findley turned an old ticket office into the Coffee House, which first served crepes and ice cream as well as coffee. Bands later played weekly shows here.',
      source: FINDLEY,
    });

    // Kerckhoff Patio: paved terrace in the east bay of the footprint, enclosed by brick walls with
    // cast-stone trim, mullioned windows and a carved pointed-arch doorway (side not verified).
    b.space('patio', {
      name: 'Kerckhoff Patio', shape: poly([[47.7, 54.5], [65.2, 54.5], [65.2, 70], [52.1, 70], [47.7, 70]]), floor: 1, y: F1, height: 12.5,
      floorMat: { kind: 'stone', color: '#cdc7ba', color2: '#a8a294', scale: 1.5 }, wallMat: { kind: 'brick', color: C.brick, color2: C.mortar },
      wainscot: { height: 0.6, kind: 'stone', color: C.castStone }, ceiling: { kind: 'none' }, edges: { 1: 'rail', 2: 'rail' }, light: 1.6,
      facts: [
        { title: 'A film-famous patio', text: "Kerckhoff's patio stood in for Harvard in Legally Blonde and appears in Oppenheimer; the Coffee House was a Scream 2 location.", source: SECRETS },
        approx('Events use the "Kerckhoff Coffee House Patio"; which side of the building it is on was not verified.'),
      ],
    });
    b.door('patio', 'coffee', [47.7, 62.1], { width: 1.9, height: 3.0, top: 'pointed', leaves: C.oak, frame: C.castStone });
    b.door('patio', 'corridor1', [56.5, 54.5], { width: 2.0, height: 3.2, top: 'pointed', leaves: C.oak, frame: C.castStone });
    backdrop(b, 'patio', { walls: [[[80, 54.5], [80, 88]], [[80, 88], [44, 88]]], y0: -2, y1: 12.9, top: [47.7, 54.5, 80, 88], ground: [[65.2, 54.5, 80, 88], [47.7, 70, 65.2, 88]] });
    pointedSurround(b, 'patio', [56.5, 54.5], { w: 2.0, h: 3.2, crockets: true });
    pointedSurround(b, 'patio', [47.7, 62.1], { w: 1.9, h: 3.0 });
    for (const x of [51.3, 61.5]) tudorWindow(b, 'patio', [x, 54.5], { w: 2.0, h: 2.6, sill: 1.0, cols: 3, rows: 2, medallions: 'none' });
    for (const x of [50.5, 56.5, 62.5]) tudorWindow(b, 'patio', [x, 54.5], { w: 2.0, h: 2.6, sill: 5.8, cols: 3, rows: 2, medallions: 'none' });
    for (const x of [51.3, 61.5]) tudorWindow(b, 'patio', [x, 54.5], { w: 1.6, h: 1.8, sill: 9.9, cols: 2, rows: 2, medallions: 'none' });
    for (const z of [58.0, 66.2]) tudorWindow(b, 'patio', [47.7, z], { w: 2.0, h: 2.5, sill: 0.9, cols: 3, rows: 2, medallions: 'none' });
    for (const z of [58.0, 66.2]) tudorWindow(b, 'patio', [47.7, z], { w: 2.0, h: 2.6, sill: 5.8, cols: 3, rows: 2, medallions: 'none' });
    // cast-stone string courses on the brick walls
    custom(b, 'patio', (k) => {
      const T = k.THREE, pm = k.kit.plain();
      for (const y of [4.3, 8.8, 12.2]) {
        k.batch.add(pm, new T.BoxGeometry(17.2, 0.22, 0.12), { m: new T.Matrix4().makeTranslation(56.45, y, 54.86), color: C.castStone });
        k.batch.add(pm, new T.BoxGeometry(0.12, 0.22, 15.2), { m: new T.Matrix4().makeTranslation(48.06, y, 62.25), color: C.castStone });
      }
    });
    for (const x of [53.5, 59.5]) gothicLantern(b, 'patio', [x, 54.5], 3.2, { light: x === 53.5 });
    b.cafeTables('patio', [[52.0, 58.5], [55.0, 60.5], [58.5, 58.6], [61.6, 61.2], [52.5, 64.8], [56.4, 66.0], [60.6, 66.4]], { color: '#5a5a58' });
    for (const [p, c] of [[[55.0, 60.5], '#3f6b4a'], [[61.6, 61.2], '#3f6b4a'], [[56.4, 66.0], '#8a2f2a']] as [Vec2, string][]) umbrella(b, 'patio', p, c);
    custom(b, 'patio', (k) => { // clipped hedge along the open east and south-east sides (as along the north front)
      const T = k.THREE, pm = k.kit.plain();
      k.batch.add(pm, new T.BoxGeometry(0.8, 1.15, 15.4), { m: new T.Matrix4().makeTranslation(65.55, 0.575, 62.25), color: '#4b6e3a' });
      k.batch.add(pm, new T.BoxGeometry(13.5, 1.15, 0.8), { m: new T.Matrix4().makeTranslation(58.65, 0.575, 70.35), color: '#4b6e3a' });
    });
    b.plaque('patio', onWall(b, 'patio', [49.6, 54.5]), 's', {
      title: 'Kerckhoff Patio on film',
      text: 'The patio stood in for Harvard in Legally Blonde and is crossed in the rain in Oppenheimer; the Coffee House appears in Scream 2.',
      source: SECRETS,
    });

    // West half of the ground floor: a north-south corridor with room 109, the Transfer Student Center
    // (room 128 hosted its 2017 party), the Black Bruin Resource Center and the student media wing.
    b.space('corridorS', {
      name: 'West Corridor', shape: rect(26.5, 54.5, 30.5, 86.5), floor: 1, y: F1, height: 3.6,
      floorMat: { kind: 'tile', color: '#8f5f48', color2: '#5e3e30' }, wallMat: { kind: 'plaster', color: C.cream },
      wainscot: { height: 1.3, kind: 'wood', color: C.oak, rail: C.oakDark }, ceiling: { kind: 'flat', color: '#ece4d2' },
      facts: [approx('Rooms 109 and 128, the Transfer Student Center, the BBRC and the student media wing are all in Kerckhoff; their floors and positions are estimates.')],
    });
    b.door('corridor1', 'corridorS', [28.5, 54.5], { width: 3.0, height: 3.0 });
    for (const z of [62, 76]) hangingLantern(b, 'corridorS', [28.5, z], { drop: 0.9, intensity: 10 });

    b.space('room109', {
      name: 'Kerckhoff 109', shape: rect(19.3, 54.5, 26.5, 62), floor: 1, y: F1, height: 3.4,
      floorMat: { kind: 'carpet', color: '#5a5f6b', color2: '#3f434c' }, wallMat: { kind: 'plaster', color: '#efe9dc' }, ceiling: { kind: 'flat' },
      facts: [{ title: 'Kerckhoff 109', text: 'In 2016 the Office of Fraternity and Sorority Life used room 109.', source: ROOMS2016 }, approx('Only the room number is known.')],
    });
    b.door('corridorS', 'room109', [26.5, 58.2], { width: 1.4, height: 2.5, leaves: C.oak });
    b.sign('corridorS', onWall(b, 'corridorS', [26.5, 60]), 'e', '109', { y: 2.1, w: 0.5, h: 0.3, background: C.oakDark, color: '#efe2c0' });
    b.table('room109', [22.9, 58.3], { length: 3.6, width: 1.3, chairs: true, color: C.oakMid });
    tudorWindow(b, 'room109', [19.3, 58.3], { w: 1.8, h: 2.2, sill: 1.0, cols: 3, rows: 2, medallions: 'none' });
    b.chandelier('room109', [22.9, 58.3], { style: 'pendant', radius: 0.35, drop: 0.6, intensity: 10, range: 8 });

    b.space('transfer', {
      name: 'Transfer Student Center', shape: rect(19.3, 62, 26.5, 72), floor: 1, y: F1, height: 3.4,
      floorMat: { kind: 'wood', color: '#b08a60', color2: '#8a6844' }, wallMat: { kind: 'tile', color: '#f6f6f2', color2: '#d8d8d2' }, ceiling: { kind: 'flat', color: '#f6f6f2' }, light: 1.2,
      facts: [
        { title: 'Transfer Student Center', text: 'A service window opens onto the hallway under a blue "I (heart) Transfers" sign. Inside: barn doors, West Elm furniture and whiteboard walls. Writing Center appointments are held here too.', source: TRANSFER },
        approx('Room 128 hosted a Transfer Student Center party in 2017; the room layout is estimated.'),
      ],
    });
    b.door('corridorS', 'transfer', [26.5, 69.6], { width: 1.6, height: 2.6 });
    b.door('corridorS', 'transfer', [26.5, 65.3], { width: 1.8, height: 1.1, sill: 1.0 }); // service window
    b.counter('transfer', [25.9, 64.3], [25.9, 66.3], { color: '#f4f4f2', top: '#d8d2c4', height: 0.95, depth: 0.5 });
    b.sign('corridorS', onWall(b, 'corridorS', [26.5, 65.3]), 'e', 'I ♥ TRANSFERS', { y: 2.55, w: 2.0, h: 0.5, background: '#2f6db5', color: '#ffffff' });
    b.sign('corridorS', onWall(b, 'corridorS', [26.5, 71.2]), 'e', '128', { y: 2.1, w: 0.5, h: 0.3, background: C.oakDark, color: '#efe2c0' });
    custom(b, 'corridorS', (k) => { // sliding barn door on its rail beside the doorway
      const T = k.THREE, pm = k.kit.plain();
      k.batch.add(pm, new T.BoxGeometry(0.06, 0.06, 3.6), { m: new T.Matrix4().makeTranslation(26.85, 2.75, 69.6), color: C.iron });
      k.batch.add(pm, new T.BoxGeometry(0.05, 2.55, 1.0), { m: new T.Matrix4().makeTranslation(26.86, 1.35, 68.2), color: '#8a6844' });
      for (const y of [0.5, 1.35, 2.2]) k.batch.add(pm, new T.BoxGeometry(0.06, 0.08, 0.98), { m: new T.Matrix4().makeTranslation(26.9, y, 68.2), color: '#6b4e30' });
    });
    b.sofa('transfer', [21.2, 67], { rot: -Math.PI / 2, color: '#3f6f8a' });
    b.table('transfer', [23.2, 64.5], { round: true, length: 1.1, width: 1.1, color: '#e9e2d2', chairs: true });
    b.table('transfer', [23.2, 69.6], { round: true, length: 1.1, width: 1.1, color: '#e9e2d2', chairs: true });
    b.light('transfer', [22.9, 67], 3.0, { intensity: 12, range: 9, color: '#fff3e2' });

    // Black Bruin Resource Center: 1,500 sq ft (~139 m2, built 9.4 x 14.7 m) "living room": navy
    // ceiling with linear LED strips, a curved mustard-and-green modular sofa, white tables, and the
    // 18 x 7 ft mural wall (abstract placeholder, not the real mural).
    b.space('bbrc', {
      name: 'Black Bruin Resource Center', shape: rect(17.1, 72, 26.5, 86.7), floor: 1, y: F1, height: 3.3,
      floorMat: { kind: 'wood', color: '#9a7a58', color2: '#7a5c40' }, wallMat: { kind: 'plaster', color: '#f4f4f2' }, ceiling: { kind: 'flat', color: '#3d4a6a' }, light: 1.25,
      facts: [
        { title: 'Black Bruin Resource Center', text: 'Opened 27 September 2021: a 1,500 sq ft space with meeting and program space, computers, a printing station and couches, meant to feel like a living room.', source: BBRC_CREATE },
        approx('The BBRC is in Kerckhoff Hall; its floor and position are not published.'),
      ],
    });
    b.door('corridorS', 'bbrc', [26.5, 75.2], { width: 1.8, height: 2.6 });
    b.artwork('bbrc', onWall(b, 'bbrc', [17.1, 79.4]), 'e', {
      w: 5.5, h: 2.1, y: 1.75, title: 'BBRC mural (18 x 7 ft) — placeholder',
      credit: 'Original abstract panel standing in for the real mural of Black Bruins past and present',
      palette: ['#2b3446', '#e8b72a', '#c9762e', '#6f9a3a', '#f4efe0', '#8a3a2a'],
    });
    b.fact('bbrc', { title: 'The mural wall', text: 'An 18 x 7 ft mural of Black Bruins past and present is the room\'s visual focus. In the game it is represented by an abstract placeholder.', source: BBRC_MURAL });
    for (const [i, a] of [-0.9, -0.45, 0, 0.45, 0.9].entries()) {
      const r = 3.2, cx = 23.6, cz = 79.4, p: Vec2 = [cx - r * Math.cos(a), cz + r * Math.sin(a)];
      b.sofa('bbrc', p, { rot: Math.atan2(-Math.cos(a), Math.sin(a)), length: 1.3, color: [C.mustard, C.moss, '#4a4a4a', C.moss, C.mustard][i] });
    }
    b.table('bbrc', [22.2, 74.0], { length: 2.4, width: 0.9, color: '#f4f4f2', chairs: true });
    b.table('bbrc', [24.6, 84.6], { length: 2.4, width: 0.9, color: '#f4f4f2', chairs: true });
    for (const x of [23.9, 25.3]) b.box('bbrc', [x, 84.6], { w: 0.5, d: 0.06, h: 0.35, y: 0.78, color: '#1d1f24', solid: false });
    b.box('bbrc', [25.9, 73.0], { w: 0.8, d: 0.7, h: 1.0, color: '#e6e6e2' }); // printing station
    custom(b, 'bbrc', (k) => { // linear LED strips on the navy ceiling
      const T = k.THREE;
      for (const z of [74.5, 78, 81.5, 85]) k.batch.add(k.kit.glow(), new T.BoxGeometry(7.6, 0.05, 0.12), { m: new T.Matrix4().makeTranslation(21.9, 3.27, z), color: '#f6f8ff' });
    });
    b.light('bbrc', [21.8, 76], 3.0, { intensity: 14, range: 9, color: '#f2f4ff', kind: 'cool' });
    b.light('bbrc', [21.8, 83], 3.0, { intensity: 14, range: 9, color: '#f2f4ff', kind: 'cool' });

    // Student media wing: Daily Bruin newsroom and the publications of ASUCLA Student Media (OutWrite ...).
    b.space('media', {
      name: 'Student Media Wing · Daily Bruin', shape: rect(30.5, 72, 47.7, 87.2), floor: 1, y: F1, height: 3.6,
      floorMat: { kind: 'carpet', color: '#4a4f5a', color2: '#383c45' }, wallMat: { kind: 'plaster', color: '#eeeae0' }, ceiling: { kind: 'flat', color: '#efefe9' },
      facts: [
        { title: 'Student media', text: 'The Daily Bruin newsroom has long been in Kerckhoff Hall, and OutWrite Newsmagazine has an office in its student media wing.', source: DAILY_BRUIN },
        approx('The floor and layout of the newsroom are not published.'),
      ],
    });
    b.door('corridorS', 'media', [30.5, 80.0], { width: 1.8, height: 2.6 });
    b.sign('media', onWall(b, 'media', [39, 72]), 's', 'DAILY BRUIN', { sub: 'newsroom', y: 2.4, w: 3.2, h: 0.7, background: '#ffffff', color: '#1b1b1b' });
    b.sign('media', onWall(b, 'media', [47.7, 82]), 'w', 'OutWrite', { sub: 'newsmagazine', y: 2.2, w: 1.6, h: 0.5, background: '#3a2a52', color: '#ffffff' });
    for (const [x, z] of [[34.5, 76.2], [39.5, 76.2], [44.0, 76.2], [34.5, 80.6], [39.5, 80.6], [44.0, 80.6], [37.0, 84.8], [42.5, 84.8]] as Vec2[]) {
      b.table('media', [x, z], { length: 3.0, width: 1.0, chairs: true, color: '#d8d2c4' });
      for (const dx of [-0.8, 0.8]) b.box('media', [x + dx, z - 0.15], { w: 0.55, d: 0.05, h: 0.38, y: 0.78, color: '#1d1f24', solid: false });
    }
    b.box('media', [46.9, 74.0], { w: 0.9, d: 0.5, h: 1.0, color: '#7a7a72' }); // back-issue file cabinet
    tudorWindow(b, 'media', [39, 87.2], { w: 2.0, h: 2.2, sill: 1.0, cols: 3, rows: 2, medallions: 'none' });
    b.light('media', [36, 79], 3.2, { intensity: 14, range: 10, color: '#fff6e8' });
    b.light('media', [43, 79], 3.2, { intensity: 14, range: 10, color: '#fff6e8' });

    // ================================================================ floor 2 — meeting rooms and club offices (no sourced content)
    b.space('corridor2', {
      name: 'Second-floor Corridor', shape: rect(19.5, 50.5, 65.2, 54.5), floor: 2, y: F2, height: 3.5,
      floorMat: { kind: 'tile', color: '#8f5f48', color2: '#5e3e30' }, wallMat: { kind: 'plaster', color: C.cream },
      wainscot: { height: 1.2, kind: 'wood', color: C.oak, rail: C.oakDark }, ceiling: { kind: 'flat', color: '#ece4d2' },
      facts: [approx('The second floor holds meeting rooms and student organisation offices; nothing more specific was found.')],
    });
    b.door('corridor2', 'stair_g2', [33.5, 54.5], { width: 2.4, height: 2.9, top: 'pointed', frame: C.castStone });
    b.lift('corridor2', [30.5, 52.5], 'e');
    for (const x of [26, 46]) hangingLantern(b, 'corridor2', [x, 52.5], { drop: 0.9, intensity: 10 });
    b.space('meeting2', {
      name: 'ASUCLA Meeting Room', shape: rect(19.5, 34, 29.8, 50.5), floor: 2, y: F2, height: 3.6,
      floorMat: { kind: 'carpet', color: '#6b2f35', color2: '#4a2026' }, wallMat: { kind: 'plaster', color: '#efe7d6' },
      wainscot: { height: 1.0, kind: 'wood', color: C.oakMid }, ceiling: { kind: 'beamed', spacing: 2.2, dir: 'x', color: '#e9dfc8', beamColor: '#6b4a2e' },
      facts: [approx('A generic meeting room on the second floor.')],
    });
    b.door('corridor2', 'meeting2', [24.65, 50.5], { width: 1.6, height: 2.6, leaves: C.oak });
    b.table('meeting2', [24.65, 42], { length: 6, width: 1.6, chairs: true, color: C.oakMid, rot: Math.PI / 2 });
    tudorWindow(b, 'meeting2', [24.65, 34], { w: 2.4, h: 2.2, sill: 1.05, cols: 3, rows: 2, medallions: 'none' });
    b.chandelier('meeting2', [24.65, 42], { style: 'lantern', radius: 0.4, drop: 1.0, intensity: 14, range: 10 });
    b.space('clubs2', {
      name: 'Student Organisation Offices', shape: rect(36.5, 54.5, 47.7, 70), floor: 2, y: F2, height: 3.4,
      floorMat: { kind: 'carpet', color: '#545a64', color2: '#3f444c' }, wallMat: { kind: 'plaster', color: '#efe9dc' }, ceiling: { kind: 'flat' },
      facts: [approx('ASUCLA clubs and student government have offices in Kerckhoff; this open office is a stand-in.')],
    });
    b.door('corridor2', 'clubs2', [42.1, 54.5], { width: 1.8, height: 2.6 });
    for (const [x, z] of [[39.5, 59], [44.5, 59], [39.5, 65], [44.5, 65]] as Vec2[]) b.table('clubs2', [x, z], { length: 2.6, width: 1.0, chairs: true, color: '#d8d2c4' });
    for (const z of [58, 66]) tudorWindow(b, 'clubs2', [47.7, z], { w: 2.0, h: 2.6, sill: 1.3, cols: 3, rows: 2, medallions: 'none' });
    b.light('clubs2', [42.1, 62], 3.0, { intensity: 14, range: 10 });

    // ================================================================ floor 3 — study lounge and student government
    b.space('corridor3', {
      name: 'Third-floor Corridor', shape: rect(19.5, 50.5, 62, 54.5), floor: 3, y: F3, height: 3.5,
      floorMat: { kind: 'tile', color: '#8f5f48', color2: '#5e3e30' }, wallMat: { kind: 'plaster', color: C.cream },
      wainscot: { height: 1.2, kind: 'wood', color: C.oak, rail: C.oakDark }, ceiling: { kind: 'flat', color: '#ece4d2' },
      facts: [approx('Room 313 and the Louise Kerckhoff Study Lounge are on the third floor; the corridor is estimated.')],
    });
    b.door('corridor3', 'stair_g3', [33.5, 54.5], { width: 2.4, height: 2.9, top: 'pointed', frame: C.castStone });
    b.lift('corridor3', [30.5, 52.5], 'e');
    for (const x of [26, 46]) hangingLantern(b, 'corridor3', [x, 52.5], { drop: 0.9, intensity: 10 });

    // Louise Kerckhoff Study Lounge (the former "Women's Smoking Room") with its bay window of five
    // stained-glass college seals (original generic roundels here).
    b.space('lounge', {
      name: 'Louise Kerckhoff Study Lounge',
      shape: poly([[47.5, 38], [52, 38], [52.6, 36.6], [56.4, 36.6], [57, 38], [61.5, 38], [61.5, 50.5], [47.5, 50.5]]), floor: 3, y: F3, height: 3.8,
      floorMat: { kind: 'parquet', color: '#7a5434', color2: '#4e3420' }, wallMat: { kind: 'plaster', color: '#efe4cc' },
      wainscot: { height: 1.3, kind: 'wood', color: C.oak, rail: C.oakDark }, ceiling: { kind: 'beamed', spacing: 2.0, dir: 'z', depth: 0.3, color: '#e9dcc0', beamColor: C.oak }, light: 1.2,
      facts: [
        { title: "Once the Women's Smoking Room", text: 'The co-ed Louise Kerckhoff Study Lounge was the Women\'s Smoking Room. Its bay window keeps stained-glass seals of Elmira, Bryn Mawr, Vassar, Mount Holyoke and Wellesley.', source: SECRETS },
        approx('The lounge and its bay window are documented in words only; size, finishes and furniture are estimated.'),
      ],
    });
    b.door('corridor3', 'lounge', [54.5, 50.5], { width: 1.8, height: 2.6, leaves: C.oak, frame: C.oakDark });
    tudorWindow(b, 'lounge', [54.5, 36.6], { w: 3.4, h: 2.2, sill: 1.35, cols: 5, rows: 3, medallions: 'seals' });
    for (const p of [[52.3, 37.3], [56.7, 37.3]] as Vec2[]) tudorWindow(b, 'lounge', p, { w: 1.0, h: 2.2, sill: 1.35, cols: 1, rows: 3, medallions: 'none' });
    tudorWindow(b, 'lounge', [49.6, 38], { w: 1.8, h: 2.1, sill: 1.35, cols: 3, rows: 2, medallions: 'none' });
    tudorWindow(b, 'lounge', [59.4, 38], { w: 1.8, h: 2.1, sill: 1.35, cols: 3, rows: 2, medallions: 'none' });
    b.box('lounge', [54.5, 37.55], { w: 3.6, d: 0.7, h: 0.48, color: C.oakMid, mat: 'wood' }); // window seat
    b.readingTables('lounge', 48.8, 41.5, 60.2, 48.5, 3, 2, { length: 2.2, width: 1.0, lamps: 1, chairs: true, color: C.oakMid });
    b.sofa('lounge', [50.0, 40.0], { rot: Math.PI, color: '#6b2f35' });
    b.sofa('lounge', [59.0, 40.0], { rot: Math.PI, color: '#6b2f35' });
    b.rug('lounge', rect(52.3, 38.5, 56.7, 41.0), { color: '#5a2a2a', color2: '#c9a45c' });
    gothicLantern(b, 'lounge', [47.5, 44], 2.3, { light: true });
    gothicLantern(b, 'lounge', [61.5, 44], 2.3, { light: true });
    b.plaque('lounge', onWall(b, 'lounge', [50.6, 38]), 's', {
      title: 'The college seals of the bay window',
      text: "This was the Women's Smoking Room. Its bay window keeps stained-glass seals of Elmira, Bryn Mawr, Vassar, Mount Holyoke and Wellesley colleges (shown here as generic medallions, not copies of the seals).",
      source: SECRETS,
    }, { y: 1.55 });

    b.space('usac', {
      name: 'USAC Offices · Kerckhoff 313', shape: rect(19.5, 34, 29.8, 50.5), floor: 3, y: F3, height: 3.4,
      floorMat: { kind: 'carpet', color: '#2f4a6b', color2: '#22374f' }, wallMat: { kind: 'plaster', color: '#efe9dc' }, ceiling: { kind: 'flat' },
      facts: [
        { title: 'Kerckhoff 313', text: "In 2016 room 313, the office of the USA Transfer Student Representative, was opened as a safe space. Third-floor offices look out over the campus.", source: ROOMS2016 },
        approx('Student government offices are in Kerckhoff; the suite shown is a stand-in.'),
      ],
    });
    b.door('corridor3', 'usac', [24.65, 50.5], { width: 1.6, height: 2.6, leaves: C.oak });
    b.sign('corridor3', onWall(b, 'corridor3', [22.6, 50.5]), 's', '313', { sub: 'USAC', y: 2.1, w: 0.6, h: 0.42, background: C.ucla, color: '#ffffff' });
    for (const [x, z] of [[22.5, 38], [27, 38], [22.5, 43], [27, 43]] as Vec2[]) b.table('usac', [x, z], { length: 2.2, width: 1.0, chairs: true, color: '#d8d2c4' });
    tudorWindow(b, 'usac', [22.5, 34], { w: 1.8, h: 2.2, sill: 1.0, cols: 3, rows: 2, medallions: 'none' });
    tudorWindow(b, 'usac', [27.0, 34], { w: 1.8, h: 2.2, sill: 1.0, cols: 3, rows: 2, medallions: 'none' });
    b.light('usac', [24.65, 42], 3.0, { intensity: 14, range: 10 });

    // ================================================================ tower: stair hall on floor 3, tower room on floor 4
    b.space('tower3', {
      name: 'Tower Stair', shape: rect(29.8, 38, 40.8, 50.5), floor: 3, y: F3, height: 8,
      floorMat: { kind: 'stone', color: '#cfc6b2', color2: '#a89e88' }, wallMat: { kind: 'stone', color: C.castStone, color2: '#b3a17e' }, ceiling: { kind: 'rib', bay: 3.6, rise: 1.0, color: '#e2d6bc', ribColor: '#c2b08c' },
      facts: [approx('The upper rooms of the tower are not publicly documented.')],
    });
    b.door('corridor3', 'tower3', [37.8, 50.5], { width: 1.8, height: 2.8, top: 'pointed', frame: C.castStone });
    b.space('tower4', {
      name: 'Tower Room', shape: rect(29.8, 38, 40.8, 42.05), floor: 4, y: F4, height: 3.5, edges: { 0: 'open', 1: 'open', 2: 'rail', 3: 'open' }, ceiling: { kind: 'none' },
      floorMat: { kind: 'wood', color: '#7a5434', color2: '#5a3e28' },
      facts: [approx('A gallery inside the tower, under the four spires.')],
    });
    b.stair({ from: 'tower3', to: 'tower4', start: [31.6, 48.8], dir: 'n', width: 1.4, steps: 27, run: 0.25, style: 'wood', balustrade: 'balusters', color: '#6a5a48' });
    b.lift('tower4', [36.5, 40.2], 'n');
    for (const x of [32.6, 35.3, 38.0]) tudorWindow(b, 'tower3', [x, 38], { w: 1.1, h: 2.8, sill: 5.0, cols: 2, rows: 3, medallions: 'none' });
    for (const x of [33.5, 37.5]) tudorWindow(b, 'tower3', [x, 38], { w: 1.4, h: 2.4, sill: 1.0, cols: 2, rows: 2, medallions: 'none' });
    for (const z of [42, 46]) tudorWindow(b, 'tower3', [40.8, z], { w: 1.1, h: 2.4, sill: 1.2, cols: 2, rows: 2, medallions: 'none' });
    hangingLantern(b, 'tower3', [35.8, 45.5], { drop: 2.8, intensity: 20 });
    b.light('tower4', [35.3, 40.2], F4 + 2.6, { intensity: 10, range: 8 });
    b.plaque('tower4', onWall(b, 'tower3', [40.8, 40.2]), 'w', {
      title: 'The four spires',
      text: 'In the 1994 Northridge earthquake the four spires atop Kerckhoff Hall rotated six inches. They were removed, repaired and set back in place by crane.',
      source: SEISMIC,
    });
  },
});
