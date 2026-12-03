// ACKERMAN UNION WALK-IN INTERIOR (way/422876518; dossier data/interiors/refs/ackerman.json).
//
// Three storeys of the student union, reached from the Bruin Plaza doors (A-Level) and the Westwood Plaza doors
// (1st Floor), wired in by app/features/ackermanInterior.ts as an AltInterior provider:
//   B-Level    UCLA Store: BearWear apparel (hoodie racks, hat wall), Computer Store, School Supplies, checkout
//   A-Level    BookZone and Textbooks side by side; the Bruins Esports & Gaming Lounge (Alienware: 30 PCs plus PS5,
//              Xbox Series X and Switch stations, as published); U.S. Post Office Express; quick bites (Bruin Buzz,
//              Taco Bell, Carl's Jr., Kikka Sushi)
//   1st Floor  the food court (Panda Express, Epicuria, Veggie Grill, Jamba) with open dining tables under a golden
//              folded-plate ceiling and skylight (dossier: "double-height lounge with folded ochre ceiling panels"),
//              the wall for 'The Black Experience' mural next to Panda Express, and the door to the upper floors
//              (Grand Ballroom, meeting rooms and the building's classroom: the generic interior)
//
// The layout is an approximation scaled to the game, not the real floor plan (which is not published). Everything
// below the "layout data" line is pure data + pure functions (unit tested, client/tests/ackermanInterior.test.ts);
// the scene class turns it into ONE merged mesh + one glow mesh + one sign-atlas mesh per floor. Only the active
// floor is shown and collided with: three draw calls for the room.
import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import type { GameScene, SceneBounds } from '../core/sceneManager.ts';
import type { Interactable, InteractionSystem } from '../player/interaction.ts';
import { CollisionGrid } from '../world/collision.ts';
import { GeoBatch, canvasTexture } from './_rooms_util.ts';

export const ACKERMAN_BUILDING_ID = 'way/422876518';
export const ACKERMAN_TITLE = 'Ackerman Union';

// ------------------------------------------------------------------ layout data (pure)

/** Interior size of every floor (metres; origin at the north-west inner corner, +x east, +z south). */
export const ACK_W = 56;
export const ACK_D = 40;
/** Wall thickness of the shell. */
export const ACK_WALL = 0.3;

/** [x0, z0, x1, z1], x0 < x1, z0 < z1. */
export type Rect = readonly [number, number, number, number];
/** Side of a rect / wall: n = -z, s = +z, e = +x, w = -x. */
export type Side = 'n' | 's' | 'e' | 'w';
/** Storey in plan numbering: 0 = B-Level, 1 = A-Level (entry floor, Bruin Plaza), 2 = 1st Floor. */
export type AckFloorId = 0 | 1 | 2;
export type ShopKind = 'apparel' | 'tech' | 'supplies' | 'checkout' | 'books' | 'textbooks' | 'esports' | 'post' | 'food';

export interface Spot { x: number; z: number; yaw: number }

export interface AckFloor {
  floor: AckFloorId;
  /** HUD / floor picker label. */
  label: string;
  /** Big wall sign text. */
  sign: string;
  /** Floor picker note line. */
  note: string;
  ceiling: number;
  floorColor: number;
  wallColor: number;
}

export interface AckShop {
  id: string;
  name: string;
  /** Second line of the storefront sign. */
  sub: string;
  floor: AckFloorId;
  rect: Rect;
  /** The side that opens onto the walkway (sign above it, E spot in front of it). */
  front: Side;
  kind: ShopKind;
  color: number;
  signBg: string;
  signFg: string;
  /** "E: <prompt>". */
  prompt: string;
  /** Toast after using it. */
  toast: string;
  /** Extra map-directory search words. */
  hay: string;
}

export interface AckStair {
  id: string;
  from: AckFloorId;
  to: AckFloorId;
  /** Stair / escalator core (solid on every floor it serves). */
  rect: Rect;
  /** E spot to go up (on `from`) and to go down (on `to`). */
  upSpot: XZ;
  downSpot: XZ;
  /** Where the player stands after taking it (either way). */
  arrive: Spot;
}

export interface AckExit {
  id: 'bruin-plaza' | 'westwood-plaza' | 'upper-floors';
  floor: AckFloorId;
  /** 'street' leaves the building, 'upper' opens the generic interior (Grand Ballroom, meeting rooms, classrooms). */
  kind: 'street' | 'upper';
  side: Side;
  /** Door opening along the wall (x for n/s walls, z for e/w walls). */
  span: readonly [number, number];
  label: string;
  prompt: string;
  /** E spot inside the door. */
  spot: XZ;
  /** Where the player appears when coming in through this door. */
  spawn: Spot;
}

const YAW_S = Math.PI;        // facing +z
const YAW_E = -Math.PI / 2;   // facing +x
const YAW_W = Math.PI / 2;    // facing -x

export const ACK_FLOORS: readonly AckFloor[] = [
  { floor: 0, label: 'B-Level', sign: 'B-LEVEL', note: 'UCLA Store: BearWear, Computer Store, School Supplies', ceiling: 4.2, floorColor: 0xc9ccd1, wallColor: 0xe9e4da },
  { floor: 1, label: 'A-Level', sign: 'A-LEVEL', note: 'BookZone, Textbooks, Esports Lounge, Post Office, quick bites', ceiling: 4.2, floorColor: 0xb9b2a6, wallColor: 0xd8cdb6 },
  { floor: 2, label: '1st Floor', sign: '1ST FLOOR', note: 'Food court: Panda Express, Epicuria, Veggie Grill, Jamba', ceiling: 7.2, floorColor: 0xc2b59b, wallColor: 0xcbbfa6 },
];
export const ACK_ENTRY_FLOOR: AckFloorId = 1;

export const ACK_SHOPS: readonly AckShop[] = [
  // ---- B-Level: the UCLA Store
  {
    id: 'bearwear', name: 'UCLA Store BearWear', sub: 'UCLA APPAREL · HOODIES · HATS', floor: 0, rect: [1, 1, 20, 18], front: 'e', kind: 'apparel',
    color: 0x2774ae, signBg: '#2774ae', signFg: '#ffd100',
    prompt: 'Browse BearWear hoodies and hats', toast: 'You try on a blue UCLA hoodie and a gold Bruins cap. Very Westwood.',
    hay: 'ucla store bearwear apparel hoodie hoodies hats sweatshirt clothing bruin gear',
  },
  {
    id: 'tech', name: 'Computer Store', sub: 'LAPTOPS · TABLETS · TECH ACCESSORIES', floor: 0, rect: [23, 1, 42, 14], front: 's', kind: 'tech',
    color: 0x3a3f47, signBg: '#1d2129', signFg: '#7fd3ff',
    prompt: 'Check out laptops and tech', toast: 'You test a laptop with a student discount sticker and a stack of USB-C chargers.',
    hay: 'ucla store computer store tech technology laptop tablet electronics chargers',
  },
  {
    id: 'supplies', name: 'School Supplies', sub: 'NOTEBOOKS · BLUE BOOKS · SCANTRONS · PENS', floor: 0, rect: [1, 22, 20, 39], front: 'e', kind: 'supplies',
    color: 0xe0b430, signBg: '#ffd100', signFg: '#13294b',
    prompt: 'Grab school supplies', toast: 'Picked up two blue books, a Scantron and a fresh pack of pens. Midterm ready.',
    hay: 'ucla store school supplies notebooks blue books scantron pens stationery',
  },
  {
    id: 'checkout', name: 'Checkout', sub: 'REGISTERS · BRUINCARD ACCEPTED', floor: 0, rect: [26, 27, 44, 34], front: 'n', kind: 'checkout',
    color: 0x2774ae, signBg: '#13294b', signFg: '#ffffff',
    prompt: 'Pay at the checkout counter', toast: 'BruinCard accepted. Thanks for shopping at the UCLA Store!',
    hay: 'ucla store checkout registers cashier pay',
  },
  // ---- A-Level
  {
    id: 'bookzone', name: 'BookZone', sub: 'BESTSELLERS · UCLA AUTHORS · GIFTS', floor: 1, rect: [1, 1, 13, 18], front: 's', kind: 'books',
    color: 0x7a4a2a, signBg: '#3b2416', signFg: '#f6e7c8',
    prompt: 'Browse BookZone', toast: 'You flip through a bestseller and a book by a UCLA professor.',
    hay: 'bookzone book zone books bestsellers reading general books',
  },
  {
    id: 'textbooks', name: 'Textbooks', sub: 'COURSE MATERIALS · RENTALS · USED BOOKS', floor: 1, rect: [13, 1, 25, 18], front: 's', kind: 'textbooks',
    color: 0x2774ae, signBg: '#2774ae', signFg: '#ffffff',
    prompt: 'Look up your course textbooks', toast: 'Found your course reader on the shelf. Renting the used copy saves a lot.',
    hay: 'textbooks textbook course materials rental used books course reader',
  },
  {
    id: 'esports', name: 'Bruins Esports & Gaming Lounge', sub: 'PRESENTED BY ALIENWARE · 30 PCS · PS5 · XBOX · SWITCH', floor: 1, rect: [1, 23, 30, 39], front: 'n', kind: 'esports',
    color: 0x1b1530, signBg: '#120d24', signFg: '#38e8ff',
    prompt: 'Enter the Bruins Esports & Gaming Lounge', toast: 'Welcome to the Bruins Esports & Gaming Lounge: 30 gaming PCs plus PS5, Xbox Series X and Nintendo Switch stations.',
    hay: 'esports gaming lounge alienware pc pcs ps5 xbox switch video games bruins esports',
  },
  {
    id: 'post-office', name: 'U.S. Post Office Express', sub: 'STAMPS · PACKAGES · MAIL', floor: 1, rect: [33, 31, 45, 39], front: 'n', kind: 'post',
    color: 0x1f3f7a, signBg: '#ffffff', signFg: '#1f3f7a',
    prompt: 'Mail a package', toast: 'You mail a care package home. The clerk stamps it with a smile.',
    hay: 'post office usps us postal service mail stamps packages shipping',
  },
  {
    id: 'bruin-buzz', name: 'Bruin Buzz', sub: 'COFFEE · SMOOTHIES · GRAB AND GO', floor: 1, rect: [47, 14, 55, 20.5], front: 'w', kind: 'food',
    color: 0x6b4226, signBg: '#2a1a10', signFg: '#ffd100',
    prompt: 'Order a coffee at Bruin Buzz', toast: 'Iced latte in hand. Bruin Buzz keeps the A-Level awake.',
    hay: 'bruin buzz coffee espresso latte smoothie cafe',
  },
  {
    id: 'taco-bell', name: 'Taco Bell', sub: 'TACOS · BURRITOS · NACHOS', floor: 1, rect: [47, 20.5, 55, 27], front: 'w', kind: 'food',
    color: 0x6a2c91, signBg: '#3b1458', signFg: '#ffffff',
    prompt: 'Order at Taco Bell', toast: 'A crunchy taco and a burrito between classes.',
    hay: 'taco bell tacos burrito nachos mexican fast food',
  },
  {
    id: 'carls-jr', name: "Carl's Jr.", sub: 'BURGERS · FRIES · SHAKES', floor: 1, rect: [47, 27, 55, 33.5], front: 'w', kind: 'food',
    color: 0xd7262e, signBg: '#ffd200', signFg: '#c4121a',
    prompt: "Order at Carl's Jr.", toast: 'A charbroiled burger and fries. Classic A-Level lunch.',
    hay: 'carls jr carl burger burgers fries shakes fast food',
  },
  {
    id: 'kikka', name: 'Kikka Sushi', sub: 'SUSHI · ROLLS · BENTO', floor: 1, rect: [47, 33.5, 55, 39], front: 'w', kind: 'food',
    color: 0x1f6b52, signBg: '#f4efe4', signFg: '#b3261e',
    prompt: 'Pick up sushi at Kikka', toast: 'A California roll and a spicy tuna roll from the Kikka case.',
    hay: 'kikka sushi japanese rolls bento',
  },
  // ---- 1st Floor food court
  {
    id: 'panda', name: 'Panda Express', sub: 'ORANGE CHICKEN · CHOW MEIN', floor: 2, rect: [1, 33, 12, 39], front: 'n', kind: 'food',
    color: 0xc8102e, signBg: '#c8102e', signFg: '#ffffff',
    prompt: 'Order at Panda Express', toast: 'Orange chicken over chow mein, the Ackerman classic.',
    hay: 'panda express orange chicken chow mein chinese food court',
  },
  {
    id: 'epicuria', name: 'Epicuria at Ackerman', sub: 'MEDITERRANEAN · BOWLS · FLATBREADS', floor: 2, rect: [12.5, 33, 23.5, 39], front: 'n', kind: 'food',
    color: 0x8a5a2b, signBg: '#24352b', signFg: '#e9d8a6',
    prompt: 'Order at Epicuria', toast: 'A Mediterranean bowl with hummus and a warm flatbread.',
    hay: 'epicuria ackerman mediterranean bowl flatbread food court',
  },
  {
    id: 'veggie-grill', name: 'Veggie Grill', sub: 'PLANT-BASED BURGERS AND BOWLS', floor: 2, rect: [24, 33, 34.5, 39], front: 'n', kind: 'food',
    color: 0x4c8c2b, signBg: '#2f5d1a', signFg: '#ffffff',
    prompt: 'Order at Veggie Grill', toast: 'A plant-based burger with sweet potato fries.',
    hay: 'veggie grill vegan vegetarian plant based burger food court',
  },
  {
    id: 'jamba', name: 'Jamba', sub: 'SMOOTHIES · JUICES · BOWLS', floor: 2, rect: [35, 33, 44, 39], front: 'n', kind: 'food',
    color: 0xf08a24, signBg: '#f08a24', signFg: '#ffffff',
    prompt: 'Order a smoothie at Jamba', toast: 'A mango smoothie to power through the afternoon.',
    hay: 'jamba juice smoothie smoothies bowls food court',
  },
];

/** Published facts of the esports lounge (dossier: UCLA Newsroom). */
export const ESPORTS_LOUNGE = { pcs: 30, consoles: ['PS5', 'Xbox Series X', 'Nintendo Switch'] as const };

/** One stair and escalator core in the north-east corner, the same on every floor. */
const CORE: Rect = [47, 1, 55, 12];
export const ACK_STAIRS: readonly AckStair[] = [
  { id: 'b-a', from: 0, to: 1, rect: CORE, upSpot: [45.3, 3.4], downSpot: [45.3, 9.6], arrive: { x: 44.2, z: 6.5, yaw: YAW_W } },
  { id: 'a-1', from: 1, to: 2, rect: CORE, upSpot: [45.3, 3.4], downSpot: [45.3, 9.6], arrive: { x: 44.2, z: 6.5, yaw: YAW_W } },
];

export const ACK_EXITS: readonly AckExit[] = [
  {
    id: 'bruin-plaza', floor: 1, kind: 'street', side: 'n', span: [27, 33], label: 'BRUIN PLAZA',
    prompt: 'Exit to Bruin Plaza', spot: [30, 1.3], spawn: { x: 30, z: 3.2, yaw: YAW_S },
  },
  {
    id: 'westwood-plaza', floor: 2, kind: 'street', side: 'e', span: [21, 27], label: 'WESTWOOD PLAZA',
    prompt: 'Exit to Westwood Plaza', spot: [54.7, 24], spawn: { x: 52.6, z: 24, yaw: YAW_W },
  },
  {
    id: 'upper-floors', floor: 2, kind: 'upper', side: 'w', span: [6.5, 9.5], label: 'UPPER FLOORS',
    prompt: 'Upper floors: Grand Ballroom, meeting rooms and classrooms', spot: [1.3, 8], spawn: { x: 3, z: 8, yaw: YAW_E },
  },
];

/** 'The Black Experience' (1970, 10 ft x 27 ft) on the 1st floor wall next to Panda Express (dossier). */
export const BLACK_EXPERIENCE_MURAL = {
  floor: 2 as AckFloorId, wallX: ACK_WALL + 0.04, z0: 23.5, z1: 31.7, y0: 0.9, y1: 3.95,
  spot: [1.6, 27.6] as XZ,
  text: "'The Black Experience' (1970), a 10 ft by 27 ft mural painted by seven African American art students, is on this wall next to Panda Express. A false wall hid it from 1992 until its restoration in 2013 and 2014.",
};

export function floorById(f: number): AckFloor | undefined { return ACK_FLOORS.find((x) => x.floor === f); }
export function shopsOn(f: number): AckShop[] { return ACK_SHOPS.filter((s) => s.floor === f); }
export function exitsOn(f: number): AckExit[] { return ACK_EXITS.filter((e) => e.floor === f); }
export function shopById(id: string): AckShop | undefined { return ACK_SHOPS.find((s) => s.id === id); }

/** Stairs reachable on floor f: { dir, to, spot } for each flight that starts or ends here. */
export function stairSpotsOn(f: number): Array<{ stair: AckStair; dir: 'up' | 'down'; to: AckFloorId; spot: XZ }> {
  const out: Array<{ stair: AckStair; dir: 'up' | 'down'; to: AckFloorId; spot: XZ }> = [];
  for (const s of ACK_STAIRS) {
    if (s.from === f) out.push({ stair: s, dir: 'up', to: s.to, spot: s.upSpot });
    if (s.to === f) out.push({ stair: s, dir: 'down', to: s.from, spot: s.downSpot });
  }
  return out;
}

/** The E spot in front of a shop (1.4 m outside the middle of its front edge). */
export function shopSpot(s: AckShop): XZ {
  const [x0, z0, x1, z1] = s.rect, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  if (s.front === 'n') return [cx, z0 - 1.4];
  if (s.front === 's') return [cx, z1 + 1.4];
  if (s.front === 'e') return [x1 + 1.4, cz];
  return [x0 - 1.4, cz];
}

/** Yaw that makes a plane's +z normal point to `side` (signs face out of a shop front). */
export function sideYaw(side: Side): number {
  return side === 's' ? 0 : side === 'n' ? Math.PI : side === 'e' ? Math.PI / 2 : -Math.PI / 2;
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a[0] < b[2] - 1e-6 && b[0] < a[2] - 1e-6 && a[1] < b[3] - 1e-6 && b[1] < a[3] - 1e-6;
}

/** Floor reached by going from `from` towards `to` one flight at a time (null when already there or no flight). */
export function nextFlight(from: number, to: number): { stair: AckStair; dir: 'up' | 'down'; to: AckFloorId; spot: XZ } | null {
  if (from === to) return null;
  return stairSpotsOn(from).find((s) => (to > from ? s.dir === 'up' : s.dir === 'down')) ?? null;
}

/**
 * Pick the Ackerman entrances (indices into Building.entrances) for the two street doors, from the map data:
 * Bruin Plaza = the entrance nearest the UCLA Store stair plaza (the manifest's ramps, client/src/world/landmarks/
 * ackerman_union.json), Westwood Plaza = the easternmost entrance (Westwood Plaza runs along the east side).
 */
export function streetEntrances(entrances: ReadonlyArray<XZ>, ramps: ReadonlyArray<{ x0: number; x1: number; z0: number; z1: number }>): { bruinPlaza: number; westwoodPlaza: number } {
  if (!entrances.length) return { bruinPlaza: 0, westwoodPlaza: 0 };
  let cx = 0, cz = 0;
  for (const r of ramps) { cx += (r.x0 + r.x1) / 2; cz += (r.z0 + r.z1) / 2; }
  if (ramps.length) { cx /= ramps.length; cz /= ramps.length; }
  let bruin = 0, bd = Infinity, west = 0, wx = -Infinity;
  entrances.forEach((e, i) => {
    const d = Math.hypot(e[0] - cx, e[1] - cz);
    if (d < bd) { bd = d; bruin = i; }
    if (e[0] > wx) { wx = e[0]; west = i; }
  });
  return { bruinPlaza: bruin, westwoodPlaza: west === bruin ? bruin : west };
}

// ------------------------------------------------------------------ furniture (pure)

/** A box of the furniture list: centre (x, y, z), size (w along x, h, d along z). */
export interface AckBox {
  x: number; y: number; z: number; w: number; h: number; d: number;
  color: number;
  /** Collides (axis-aligned footprint, floor to top). */
  solid?: boolean;
  /** Drawn unlit / bright (screens, menu boards, skylight). */
  glow?: boolean;
  /** Counted by tests ('pc', 'console', 'table', 'counter', 'shelf' ...). */
  tag?: string;
}

const box = (out: AckBox[], x: number, y: number, z: number, w: number, h: number, d: number, color: number, extra: Partial<AckBox> = {}): void => {
  out.push({ x, y, z, w, h, d, color, ...extra });
};
/** Box standing on the floor from rect corners. */
const block = (out: AckBox[], x0: number, z0: number, x1: number, z1: number, h: number, color: number, extra: Partial<AckBox> = {}): void => {
  out.push({ x: (x0 + x1) / 2, y: h / 2, z: (z0 + z1) / 2, w: x1 - x0, h, d: z1 - z0, color, ...extra });
};

const STOCK = [0x2774ae, 0xffd100, 0xffffff, 0x8a8f98, 0x13294b, 0xc8102e, 0x3eb489, 0xf08a24];

function apparel(s: AckShop, out: AckBox[]): void {
  const [x0, z0, , z1] = s.rect;
  // hat wall along the back (west) wall, three shelves of caps
  block(out, x0 + 0.1, z0 + 1, x0 + 0.7, z1 - 1, 2.3, 0xe8e2d4, { solid: true, tag: 'shelf' });
  for (let k = 0; k < 3; k++) for (let i = 0; i < 12; i++) box(out, x0 + 0.85, 0.9 + k * 0.55, z0 + 1.7 + i * 1.2, 0.3, 0.18, 0.34, STOCK[(i + k) % 4]!);
  // four long hoodie racks
  for (let r = 0; r < 4; r++) {
    const rx = x0 + 4 + r * 3.6, za = z0 + 2.5, zb = z1 - 2.5;
    block(out, rx - 0.25, za, rx + 0.25, zb, 1.65, 0x3b424d, { solid: true, tag: 'rack' });
    for (let i = 0; za + 0.4 + i * 0.5 < zb; i++) {
      const c = STOCK[(i + r) % 5]!;
      box(out, rx - 0.38, 1.05, za + 0.45 + i * 0.5, 0.22, 0.9, 0.42, c);
      box(out, rx + 0.38, 1.05, za + 0.45 + i * 0.5, 0.22, 0.9, 0.42, c);
    }
  }
}

function tech(s: AckShop, out: AckBox[]): void {
  const [x0, z0, x1] = s.rect;
  block(out, x0 + 1, z0 + 0.1, x1 - 1, z0 + 0.7, 2.1, 0x2b2f36, { solid: true, tag: 'shelf' });
  for (let i = 0; i < 10; i++) box(out, x0 + 2 + i * 1.65, 1.5, z0 + 0.75, 1.1, 0.65, 0.05, 0x7fd3ff, { glow: true });
  for (const tz of [5.5, 9.8]) for (const tx of [x0 + 4.5, x0 + 9.5, x0 + 14.5]) {
    block(out, tx - 1.5, tz - 0.7, tx + 1.5, tz + 0.7, 0.9, 0xd9d4ca, { solid: true, tag: 'table' });
    for (const dx of [-1, 0, 1]) {
      box(out, tx + dx, 0.92, tz + 0.1, 0.5, 0.03, 0.36, 0x2b2f36);
      box(out, tx + dx, 1.08, tz - 0.08, 0.5, 0.32, 0.03, 0x9fe3ff, { glow: true });
    }
  }
}

function supplies(s: AckShop, out: AckBox[]): void {
  const [x0, z0, , z1] = s.rect;
  block(out, x0 + 0.1, z0 + 1, x0 + 0.7, z1 - 1, 2.0, 0xe8e2d4, { solid: true, tag: 'shelf' });
  for (let g = 0; g < 3; g++) {
    const gx = x0 + 5 + g * 4.5;
    block(out, gx - 0.5, z0 + 2.5, gx + 0.5, z1 - 2.5, 1.6, 0x5a6270, { solid: true, tag: 'shelf' });
    for (let k = 0; k < 3; k++) {
      box(out, gx - 0.53, 0.45 + k * 0.45, (z0 + z1) / 2, 0.06, 0.28, z1 - z0 - 5.4, STOCK[(g + k + 1) % STOCK.length]!);
      box(out, gx + 0.53, 0.45 + k * 0.45, (z0 + z1) / 2, 0.06, 0.28, z1 - z0 - 5.4, STOCK[(g + k + 3) % STOCK.length]!);
    }
  }
}

function checkout(s: AckShop, out: AckBox[]): void {
  const [x0, z0, x1, z1] = s.rect;
  for (let i = 0; i < 3; i++) {
    const cx = x0 + 3 + i * 6;
    block(out, cx - 2.2, z0 + 1.55, cx + 2.2, z0 + 2.45, 1.05, 0x2774ae, { solid: true, tag: 'counter' });
    box(out, cx - 0.8, 1.25, z0 + 2.0, 0.45, 0.36, 0.35, 0x2b2f36, { tag: 'register' });
    box(out, cx - 0.8, 1.45, z0 + 1.85, 0.4, 0.26, 0.03, 0x9fe3ff, { glow: true });
    box(out, cx + 0.9, 1.08, z0 + 2.0, 1.6, 0.04, 0.7, 0xffd100);
  }
  // bag and impulse-buy wall behind the registers
  block(out, x0 + 1, z1 - 0.7, x1 - 1, z1 - 0.1, 2.0, 0xe8e2d4, { solid: true, tag: 'shelf' });
  for (let i = 0; i < 14; i++) box(out, x0 + 1.6 + i * 1.15, 1.2, z1 - 0.8, 0.6, 0.5, 0.2, STOCK[i % 3]!);
}

function books(s: AckShop, out: AckBox[], textbooks: boolean): void {
  const [x0, z0, x1, z1] = s.rect;
  block(out, x0 + 0.5, z0 + 0.1, x1 - 0.5, z0 + 0.7, 2.4, 0x6b4a2f, { solid: true, tag: 'shelf' });
  for (let k = 0; k < 4; k++) box(out, (x0 + x1) / 2, 0.45 + k * 0.5, z0 + 0.74, x1 - x0 - 1.4, 0.32, 0.06, STOCK[(k + (textbooks ? 2 : 5)) % STOCK.length]!);
  if (textbooks) {
    // three tall rows of course shelves running north-south
    for (let r = 0; r < 3; r++) {
      const rx = x0 + 2.5 + r * 3.5;
      block(out, rx - 0.45, z0 + 2.2, rx + 0.45, z1 - 3.2, 2.2, 0x6b4a2f, { solid: true, tag: 'shelf' });
      for (let k = 0; k < 4; k++) {
        box(out, rx - 0.48, 0.4 + k * 0.48, (z0 + z1 - 1) / 2, 0.06, 0.3, z1 - z0 - 5.8, STOCK[(r + k) % STOCK.length]!);
        box(out, rx + 0.48, 0.4 + k * 0.48, (z0 + z1 - 1) / 2, 0.06, 0.3, z1 - z0 - 5.8, STOCK[(r + k + 4) % STOCK.length]!);
      }
    }
  } else {
    // side wall shelf and two display tables of bestsellers
    block(out, x0 + 0.1, z0 + 1.2, x0 + 0.7, z1 - 2, 2.4, 0x6b4a2f, { solid: true, tag: 'shelf' });
    for (const tz of [6.5, 12]) {
      block(out, x0 + 4, tz - 0.8, x0 + 8.5, tz + 0.8, 0.85, 0xa07850, { solid: true, tag: 'table' });
      for (let i = 0; i < 6; i++) box(out, x0 + 4.5 + i * 0.7, 0.95, tz, 0.5, 0.18, 0.7, STOCK[(i + 2) % STOCK.length]!);
    }
  }
}

function esports(s: AckShop, out: AckBox[]): void {
  const [x0, z0, x1, z1] = s.rect;
  // glass partition along the front with a 4 m opening in the middle (the lounge is its own room)
  const mid = (x0 + x1) / 2;
  block(out, x0, z0 - 0.08, mid - 2, z0 + 0.08, 2.6, 0x30384a, { solid: true, tag: 'partition' });
  block(out, mid + 2, z0 - 0.08, x1, z0 + 0.08, 2.6, 0x30384a, { solid: true, tag: 'partition' });
  box(out, (x0 + mid - 2) / 2, 2.45, z0, mid - 2 - x0, 0.08, 0.2, 0x38e8ff, { glow: true });
  box(out, (mid + 2 + x1) / 2, 2.45, z0, x1 - mid - 2, 0.08, 0.2, 0xb05cff, { glow: true });
  // side walls closing the lounge (east side; west and south are the building shell)
  block(out, x1 - 0.08, z0, x1 + 0.08, z1, 2.6, 0x30384a, { solid: true, tag: 'partition' });
  // 30 gaming PCs: three rows of ten stations on long desks
  for (let r = 0; r < 3; r++) {
    const dz = z0 + 4 + r * 3.5;
    block(out, x0 + 1.5, dz - 0.4, x0 + 15.5, dz + 0.4, 0.75, 0x1d1f26, { solid: true, tag: 'desk' });
    box(out, x0 + 8.5, 0.7, dz + 0.41, 14, 0.04, 0.02, r % 2 ? 0xb05cff : 0x38e8ff, { glow: true });
    for (let i = 0; i < 10; i++) {
      const px = x0 + 2.2 + i * 1.4;
      box(out, px, 1.08, dz + 0.1, 0.62, 0.38, 0.04, 0x5fd7ff, { glow: true, tag: 'pc' });
      box(out, px + 0.45, 0.99, dz + 0.15, 0.2, 0.45, 0.42, 0x2a2d36);
      box(out, px, 0.45, dz - 0.75, 0.5, 0.9, 0.5, 0x8c1d2e); // gaming chair (north side, facing the screen)
    }
  }
  // console stations on the back wall: PS5, Xbox Series X, Nintendo Switch
  ESPORTS_LOUNGE.consoles.forEach((_, i) => {
    const cx = x0 + 20 + i * 3.4;
    box(out, cx, 1.6, z1 - 0.12, 2.2, 1.25, 0.06, 0x67b7ff, { glow: true, tag: 'console' });
    block(out, cx - 0.9, z1 - 0.6, cx + 0.9, z1 - 0.2, 0.55, 0x1d1f26, { solid: true });
    block(out, cx - 1.1, z1 - 3.4, cx + 1.1, z1 - 2.5, 0.5, 0x2c2650, { solid: true, tag: 'couch' });
  });
}

function post(s: AckShop, out: AckBox[]): void {
  const [x0, z0, x1, z1] = s.rect;
  block(out, x0 + 1, z0 + 2.2, x1 - 1, z0 + 3.1, 1.1, 0xdfe3ea, { solid: true, tag: 'counter' });
  box(out, (x0 + x1) / 2, 1.12, z0 + 2.65, x1 - x0 - 2, 0.05, 0.9, 0x1f3f7a);
  // P.O. boxes wall
  block(out, x0 + 0.5, z1 - 0.7, x1 - 0.5, z1 - 0.1, 2.3, 0xa7adb6, { solid: true, tag: 'shelf' });
  for (let r = 0; r < 5; r++) for (let c = 0; c < 14; c++) box(out, x0 + 1 + c * 0.75, 0.5 + r * 0.38, z1 - 0.72, 0.6, 0.3, 0.02, 0xc9a24a);
}

function food(s: AckShop, out: AckBox[]): void {
  const [x0, z0, x1, z1] = s.rect;
  const c = s.color;
  // side partitions between stalls (perpendicular to the front)
  if (s.front === 'n' || s.front === 's') {
    block(out, x0, z0, x0 + 0.15, z1, 3.0, 0xd8cdb6, { solid: true });
    block(out, x1 - 0.15, z0, x1, z1, 3.0, 0xd8cdb6, { solid: true });
    const fz = s.front === 'n' ? z0 + 0.6 : z1 - 0.6, bz = s.front === 'n' ? z1 - 0.5 : z0 + 0.5, dir = s.front === 'n' ? 1 : -1;
    block(out, x0 + 0.6, fz - 0.45, x1 - 0.6, fz + 0.45, 1.1, c, { solid: true, tag: 'counter' });
    box(out, (x0 + x1) / 2, 1.13, fz, x1 - x0 - 1.2, 0.06, 0.95, 0xe6e1d6);
    box(out, (x0 + x1) / 2, 1.3, fz - dir * 0.1, x1 - x0 - 2, 0.3, 0.5, 0xcfe7f0); // sneeze guard / food case
    block(out, x0 + 0.5, bz - 0.4, x1 - 0.5, bz + 0.4, 0.95, 0x9aa0a8, { solid: true, tag: 'kitchen' });
    box(out, (x0 + x1) / 2, 2.55, bz + dir * 0.36, Math.min(x1 - x0 - 1.5, 7), 0.9, 0.05, 0xfff2d0, { glow: true, tag: 'menu' });
  } else {
    block(out, x0, z0, x1, z0 + 0.15, 3.0, 0xd8cdb6, { solid: true });
    block(out, x0, z1 - 0.15, x1, z1, 3.0, 0xd8cdb6, { solid: true });
    const fx = s.front === 'w' ? x0 + 0.6 : x1 - 0.6, bx = s.front === 'w' ? x1 - 0.5 : x0 + 0.5, dir = s.front === 'w' ? 1 : -1;
    block(out, fx - 0.45, z0 + 0.6, fx + 0.45, z1 - 0.6, 1.1, c, { solid: true, tag: 'counter' });
    box(out, fx, 1.13, (z0 + z1) / 2, 0.95, 0.06, z1 - z0 - 1.2, 0xe6e1d6);
    box(out, fx - dir * 0.1, 1.3, (z0 + z1) / 2, 0.5, 0.3, z1 - z0 - 2, 0xcfe7f0);
    block(out, bx - 0.4, z0 + 0.5, bx + 0.4, z1 - 0.5, 0.95, 0x9aa0a8, { solid: true, tag: 'kitchen' });
    box(out, bx + dir * 0.36, 2.55, (z0 + z1) / 2, 0.05, 0.9, Math.min(z1 - z0 - 1.5, 7), 0xfff2d0, { glow: true, tag: 'menu' });
  }
}

/** Dining table with four chairs (only the table collides, so seats never trap the player). */
function table(out: AckBox[], x: number, z: number, top = 0xe9e2d2): void {
  block(out, x - 0.6, z - 0.6, x + 0.6, z + 0.6, 0.76, top, { solid: true, tag: 'table' });
  box(out, x, 0.38, z, 0.12, 0.76, 0.12, 0x3b3f46);
  for (const [dx, dz] of [[-0.95, 0], [0.95, 0], [0, -0.95], [0, 0.95]] as const) box(out, x + dx, 0.24, z + dz, 0.42, 0.48, 0.42, 0x2774ae);
}

/** Furniture of one floor (shops + seating + the floor's own features). Deterministic. */
export function furnitureFor(f: number): AckBox[] {
  const out: AckBox[] = [];
  for (const s of shopsOn(f)) {
    if (s.kind === 'apparel') apparel(s, out);
    else if (s.kind === 'tech') tech(s, out);
    else if (s.kind === 'supplies') supplies(s, out);
    else if (s.kind === 'checkout') checkout(s, out);
    else if (s.kind === 'books') books(s, out, false);
    else if (s.kind === 'textbooks') books(s, out, true);
    else if (s.kind === 'esports') esports(s, out);
    else if (s.kind === 'post') post(s, out);
    else food(s, out);
  }
  if (f === 1) {
    // quick-bites seating between the food counters and the post office
    for (const x of [34, 38.5]) for (const z of [16, 20.5, 25]) table(out, x, z);
  }
  if (f === 2) {
    // open dining room of the food court
    for (let i = 0; i < 9; i++) for (let j = 0; j < 4; j++) table(out, 6 + i * 4.5, 12 + j * 4.5);
    // skylit lounge sofas along the north wall
    for (const x of [16, 22, 28]) {
      block(out, x - 1.6, 1.0, x + 1.6, 1.9, 0.48, 0x8c5a3c, { solid: true, tag: 'sofa' });
      block(out, x - 0.6, 2.6, x + 0.6, 3.3, 0.4, 0x6b4a2f, { solid: true, tag: 'table' });
    }
  }
  return out;
}

/** Collision footprints of one floor: the shell walls, the stair core and every solid furniture box. */
export function solidsFor(f: number): Rect[] {
  const t = ACK_WALL;
  const out: Rect[] = [
    [-t, -t, ACK_W + t, 0], [-t, ACK_D, ACK_W + t, ACK_D + t], [-t, 0, 0, ACK_D], [ACK_W, 0, ACK_W + t, ACK_D],
  ];
  for (const s of ACK_STAIRS) if ((s.from === f || s.to === f) && !out.some((r) => r === s.rect)) out.push(s.rect);
  for (const b of furnitureFor(f)) if (b.solid) out.push([b.x - b.w / 2, b.z - b.d / 2, b.x + b.w / 2, b.z + b.d / 2]);
  return out;
}

/** Every E spot on a floor (shop fronts, stairs, exits, extras) with its action. */
export type AckAction =
  | { type: 'shop'; shop: AckShop }
  | { type: 'stairs'; dir: 'up' | 'down'; to: AckFloorId }
  | { type: 'exit'; exit: AckExit }
  | { type: 'pc' } | { type: 'console' } | { type: 'mural' } | { type: 'directory' };

export interface AckSpot { id: string; x: number; z: number; radius: number; prompt: string; action: AckAction }

export function spotsFor(f: number): AckSpot[] {
  const out: AckSpot[] = [];
  const lbl = (to: number): string => floorById(to)?.label ?? `Floor ${to}`;
  for (const s of shopsOn(f)) { const [x, z] = shopSpot(s); out.push({ id: `shop:${s.id}`, x, z, radius: 2.2, prompt: s.prompt, action: { type: 'shop', shop: s } }); }
  for (const st of stairSpotsOn(f)) out.push({ id: `stairs:${st.stair.id}:${st.dir}`, x: st.spot[0], z: st.spot[1], radius: 2.0, prompt: `Stairs ${st.dir} to ${lbl(st.to)}`, action: { type: 'stairs', dir: st.dir, to: st.to } });
  for (const e of exitsOn(f)) out.push({ id: `exit:${e.id}`, x: e.spot[0], z: e.spot[1], radius: 2.4, prompt: e.prompt, action: { type: 'exit', exit: e } });
  if (f === 1) {
    const es = shopById('esports')!;
    out.push({ id: 'esports:pc', x: es.rect[0] + 8.5, z: es.rect[1] + 2.2, radius: 1.8, prompt: 'Play on an Alienware gaming PC', action: { type: 'pc' } });
    out.push({ id: 'esports:console', x: es.rect[0] + 23.4, z: es.rect[3] - 5.2, radius: 2.0, prompt: 'Pick up a controller at the console stations', action: { type: 'console' } });
  }
  if (f === BLACK_EXPERIENCE_MURAL.floor) {
    const [x, z] = BLACK_EXPERIENCE_MURAL.spot;
    out.push({ id: 'mural', x, z, radius: 2.0, prompt: "Read about 'The Black Experience' mural", action: { type: 'mural' } });
  }
  out.push({ id: 'directory', x: 45.3, z: 6.5, radius: 1.2, prompt: 'Read the Ackerman Union directory', action: { type: 'directory' } });
  return out;
}

/** The directory board lines, top floor first (board and 'directory' toast). */
export function directoryLines(): string[] {
  return [
    ...ACK_FLOORS.slice().reverse().map((f) => `${f.label}: ${shopsOn(f.floor).map((s) => s.name).join(', ')}`),
    'Upper floors: Grand Ballroom, meeting rooms',
  ];
}

// ------------------------------------------------------------------ signs (pure)

export interface AckSign { text: string; sub: string; bg: string; fg: string; x: number; y: number; z: number; w: number; h: number; yaw: number; rows: number }

/** Every sign of a floor: shop fronts, the floor label and directory at the stairs, exits, console labels. */
export function signsFor(f: number): AckSign[] {
  const fl = floorById(f)!, out: AckSign[] = [];
  const top = Math.min(fl.ceiling - 0.5, 3.3);
  for (const s of shopsOn(f)) {
    const [x0, z0, x1, z1] = s.rect, yaw = sideYaw(s.front);
    const along = s.front === 'n' || s.front === 's' ? x1 - x0 : z1 - z0;
    const w = Math.min(along - 0.8, 9), h = w / 8;
    const fx = s.front === 'e' ? x1 + 0.06 : s.front === 'w' ? x0 - 0.06 : (x0 + x1) / 2;
    const fz = s.front === 's' ? z1 + 0.06 : s.front === 'n' ? z0 - 0.06 : (z0 + z1) / 2;
    out.push({ text: s.name, sub: s.sub, bg: s.signBg, fg: s.signFg, x: fx, y: s.kind === 'esports' ? 2.95 : top, z: fz, w, h, yaw, rows: 1 });
  }
  // floor label and directory on the west face of the stair core
  const cx = CORE[0] - 0.04, cz = (CORE[1] + CORE[3]) / 2;
  const others = stairSpotsOn(f).map((s) => `Stairs ${s.dir}: ${floorById(s.to)!.label}`).join(' · ');
  out.push({ text: fl.sign, sub: others, bg: '#13294b', fg: '#ffd100', x: cx, y: top, z: cz, w: 6, h: 0.75, yaw: -Math.PI / 2, rows: 1 });
  out.push({ text: 'ACKERMAN UNION', sub: directoryLines().join('\n'), bg: '#f4efe4', fg: '#13294b', x: cx, y: 1.75, z: cz, w: 4.4, h: 1.65, yaw: -Math.PI / 2, rows: 3 });
  for (const e of exitsOn(f)) {
    const along = (e.span[0] + e.span[1]) / 2, y = 2.85;
    const p = e.side === 'n' ? { x: along, z: 0.06 } : e.side === 's' ? { x: along, z: ACK_D - 0.06 } : e.side === 'e' ? { x: ACK_W - 0.06, z: along } : { x: 0.06, z: along };
    const inward: Side = e.side === 'n' ? 's' : e.side === 's' ? 'n' : e.side === 'e' ? 'w' : 'e';
    out.push({ text: e.label, sub: e.kind === 'street' ? 'EXIT' : 'GRAND BALLROOM · MEETING ROOMS · CLASSROOMS', bg: e.kind === 'street' ? '#1f6b3a' : '#2774ae', fg: '#ffffff', ...p, y, w: 4, h: 0.5, yaw: sideYaw(inward), rows: 1 });
  }
  if (f === 1) {
    const es = shopById('esports')!;
    ESPORTS_LOUNGE.consoles.forEach((c, i) => {
      out.push({ text: c.toUpperCase(), sub: 'CONSOLE STATION', bg: '#120d24', fg: '#38e8ff', x: es.rect[0] + 20 + i * 3.4, y: 2.55, z: es.rect[3] - 0.1, w: 2.2, h: 0.275, yaw: Math.PI, rows: 1 });
    });
    out.push({ text: 'ALIENWARE', sub: '30 GAMING PCS', bg: '#120d24', fg: '#b05cff', x: es.rect[0] + 8.5, y: 2.6, z: es.rect[3] - 0.1, w: 4.8, h: 0.6, yaw: Math.PI, rows: 1 });
  }
  if (f === BLACK_EXPERIENCE_MURAL.floor) {
    const m = BLACK_EXPERIENCE_MURAL;
    out.push({ text: 'THE BLACK EXPERIENCE', sub: '1970 MURAL · PAINTED BY SEVEN UCLA ART STUDENTS · RESTORED 2014', bg: '#3a2a1e', fg: '#f6e7c8', x: m.wallX + 0.02, y: m.y1 + 0.35, z: (m.z0 + m.z1) / 2, w: 5.2, h: 0.65, yaw: Math.PI / 2, rows: 1 });
  }
  return out;
}

// ------------------------------------------------------------------ scene (three.js)

const ROW_H = 128, ATLAS_W = 1024;

function drawSign(g: CanvasRenderingContext2D, s: AckSign, y0: number): void {
  const h = ROW_H * s.rows;
  g.fillStyle = s.bg; g.fillRect(0, y0, ATLAS_W, h);
  g.strokeStyle = s.fg; g.globalAlpha = 0.5; g.lineWidth = 6; g.strokeRect(5, y0 + 5, ATLAS_W - 10, h - 10); g.globalAlpha = 1;
  g.fillStyle = s.fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  if (s.rows === 1) {
    g.font = `bold ${s.sub ? 58 : 76}px system-ui, sans-serif`;
    g.fillText(s.text, ATLAS_W / 2, y0 + (s.sub ? 48 : 64), ATLAS_W - 40);
    if (s.sub) { g.font = '600 26px system-ui, sans-serif'; g.fillText(s.sub, ATLAS_W / 2, y0 + 100, ATLAS_W - 40); }
    return;
  }
  g.font = 'bold 54px system-ui, sans-serif';
  g.fillText(s.text, ATLAS_W / 2, y0 + 50, ATLAS_W - 40);
  g.font = '600 25px system-ui, sans-serif'; g.textAlign = 'left';
  s.sub.split('\n').forEach((l, i) => g.fillText(l, 30, y0 + 110 + i * 62, ATLAS_W - 60));
}

/** The mural wall: an abstract colour-field stand-in (the artwork itself is not reproduced) in the glow batch. */
function muralPanel(glow: GeoBatch): void {
  const m = BLACK_EXPERIENCE_MURAL, cols = [0x7a3b1f, 0xc98a3a, 0x2f4f6f, 0x8f2d2d, 0xe0b45a, 0x3f6b3a, 0x5a3a6b];
  const n = 14, dz = (m.z1 - m.z0) / n;
  for (let i = 0; i < n; i++) {
    const hgt = (m.y1 - m.y0) * (0.55 + 0.45 * ((i * 7) % 5) / 4);
    glow.box(m.wallX, m.y0 + (m.y1 - m.y0) / 2, m.z0 + (i + 0.5) * dz, 0.04, m.y1 - m.y0, dz + 0.01, cols[i % cols.length]!);
    glow.box(m.wallX + 0.02, m.y0 + hgt / 2, m.z0 + (i + 0.5) * dz, 0.04, hgt, dz * 0.55, cols[(i + 3) % cols.length]!);
  }
}

export interface FloorBuild { group: THREE.Group; collider: CollisionGrid; triangles: number; drawCalls: number }

/** Build one floor: shell, stair core, furniture, ceiling, signs. Three meshes. */
export function buildFloor(f: AckFloorId): FloorBuild {
  const fl = floorById(f)!;
  const main = new GeoBatch(), glow = new GeoBatch();
  const H = fl.ceiling, W = ACK_W, D = ACK_D, t = ACK_WALL;
  // shell: slab, walls with the terracotta bands of the buff block walls (dossier colours), ceiling
  main.box(W / 2, -0.1, D / 2, W + 2 * t, 0.2, D + 2 * t, fl.floorColor);
  main.box(W / 2, H / 2, -t / 2, W + 2 * t, H, t, fl.wallColor);
  main.box(W / 2, H / 2, D + t / 2, W + 2 * t, H, t, fl.wallColor);
  main.box(-t / 2, H / 2, D / 2, t, H, D, fl.wallColor);
  main.box(W + t / 2, H / 2, D / 2, t, H, D, fl.wallColor);
  for (const y of [1.1, 2.9]) {
    main.box(W / 2, y, 0.02, W, 0.22, 0.06, 0xb5553f);
    main.box(W / 2, y, D - 0.02, W, 0.22, 0.06, 0xb5553f);
    main.box(0.02, y, D / 2, 0.06, 0.22, D, 0xb5553f);
    main.box(W - 0.02, y, D / 2, 0.06, 0.22, D, 0xb5553f);
  }
  // floor tiles: walkway band in Bruin blue towards the stairs
  main.box(W / 2 + 4, 0.005, 6.5, W - 16, 0.01, 2.4, 0xa9b4c2);
  if (f === 2) {
    // golden folded-plate ceiling over the dining room, with a skylight lantern down the middle
    const y0 = H - 0.9, y1 = H - 0.15, step = 2;
    for (let x = 4; x < 46; x += step) {
      const ya = ((x - 4) / step) % 2 === 0 ? y0 : y1, yb = ya === y0 ? y1 : y0;
      for (const [za, zb] of [[3, 17], [21, 31]] as const) main.quad([x, ya, za], [x + step, yb, za], [x + step, yb, zb], [x, ya, zb], 0, -1, 0, 0xc9962e);
    }
    glow.box(25, H - 0.05, 19, 42, 0.05, 4, 0xfdf6e0);
    main.box(W / 2, H, D / 2, W, 0.1, D, 0xe8dcc0);
    // glulam ribs under the folded plates
    for (let x = 6; x < 46; x += 8) main.box(x, H - 1.0, 17, 0.35, 0.3, 30, 0x9a6a3a);
  } else {
    main.box(W / 2, H, D / 2, W, 0.1, D, 0xf1efe9);
    for (let x = 6; x < W; x += 8) for (let z = 5; z < D; z += 8) glow.box(x, H - 0.06, z, 2.4, 0.04, 0.6, 0xffffff);
  }
  // stair core: open to the west, the up flight in the north half, the stairwell down in the south half
  const [cx0, cz0, cx1, cz1] = CORE, mz = cz0 + 5.5;
  main.box(cx1 - 0.15, H / 2, (cz0 + cz1) / 2, 0.3, H, cz1 - cz0, 0xbfb3a0);
  main.box((cx0 + cx1) / 2, H / 2, cz0 + 0.15, cx1 - cx0, H, 0.3, 0xbfb3a0);
  main.box((cx0 + cx1) / 2, H / 2, cz1 - 0.15, cx1 - cx0, H, 0.3, 0xbfb3a0);
  main.box((cx0 + cx1) / 2, H / 2, mz, cx1 - cx0, H, 0.25, 0xbfb3a0);
  main.box(cx0 + 0.2, H - 0.4, (cz0 + cz1) / 2, 0.4, 0.8, cz1 - cz0, 0xbfb3a0); // header over the opening
  const steps = 14, run = (cx1 - cx0 - 0.6) / steps, rise = (H - 0.9) / steps;
  if (stairSpotsOn(f).some((s) => s.dir === 'up')) {
    for (let i = 0; i < steps; i++) main.box(cx0 + (i + 0.5) * run, (i + 1) * rise / 2, (cz0 + mz) / 2, run, (i + 1) * rise, mz - cz0 - 0.5, i % 2 ? 0xd6d1c6 : 0xcbc6bc);
    main.box(cx0 + (cx1 - cx0) / 2, 0.9 + (H - 0.9) / 2, cz0 + 0.45, cx1 - cx0, 0.06, 0.06, 0x26292f, 0, 0, Math.atan2(H - 0.9, cx1 - cx0));
  } else main.box((cx0 + cx1) / 2, 0.01, (cz0 + mz) / 2, cx1 - cx0 - 0.4, 0.02, mz - cz0 - 0.4, 0x8d8578);
  if (stairSpotsOn(f).some((s) => s.dir === 'down')) {
    main.box((cx0 + cx1) / 2, 0.012, (mz + cz1) / 2, cx1 - cx0 - 0.4, 0.02, cz1 - mz - 0.4, 0x2b2824);
    main.box(cx0 + 0.05, 0.55, (mz + cz1) / 2, 0.05, 1.1, cz1 - mz - 0.3, 0x9fc6d8); // glass guard rail at the stairwell
    main.box(cx0 + 0.05, 1.12, (mz + cz1) / 2, 0.08, 0.05, cz1 - mz - 0.3, 0x26292f);
  } else main.box((cx0 + cx1) / 2, 0.01, (mz + cz1) / 2, cx1 - cx0 - 0.4, 0.02, cz1 - mz - 0.4, 0x8d8578);
  // fascia boards behind the shop-front signs
  for (const s of shopsOn(f)) {
    if (s.kind === 'esports') continue;
    const [x0, z0, x1, z1] = s.rect, y = Math.min(H - 0.5, 3.3);
    if (s.front === 'n' || s.front === 's') main.box((x0 + x1) / 2, y, s.front === 'n' ? z0 : z1, x1 - x0, 1.2, 0.1, s.color);
    else main.box(s.front === 'e' ? x1 : x0, y, (z0 + z1) / 2, 0.1, 1.2, z1 - z0, s.color);
  }
  // exit doors: glass panels in the wall
  for (const e of exitsOn(f)) {
    const a = (e.span[0] + e.span[1]) / 2, len = e.span[1] - e.span[0], col = e.kind === 'street' ? 0x9fd4ef : 0x2774ae;
    if (e.side === 'n') glow.box(a, 1.3, 0.04, len, 2.6, 0.05, col);
    else if (e.side === 's') glow.box(a, 1.3, D - 0.04, len, 2.6, 0.05, col);
    else if (e.side === 'e') glow.box(W - 0.04, 1.3, a, 0.05, 2.6, len, col);
    else glow.box(0.04, 1.3, a, 0.05, 2.6, len, col);
  }
  for (const b of furnitureFor(f)) (b.glow ? glow : main).box(b.x, b.y, b.z, b.w, b.h, b.d, b.color);
  if (f === BLACK_EXPERIENCE_MURAL.floor) muralPanel(glow);

  const group = new THREE.Group();
  group.name = `ackerman:floor:${f}`;
  const mainMesh = new THREE.Mesh(main.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.04 }));
  const glowMesh = new THREE.Mesh(glow.build(), new THREE.MeshBasicMaterial({ vertexColors: true }));
  group.add(mainMesh, glowMesh);
  const triangles = main.triangles + glow.triangles;

  // signs: one canvas atlas, one mesh
  const signs = signsFor(f);
  const rows = signs.reduce((n, s) => n + s.rows, 0), atlasH = Math.max(ROW_H, rows * ROW_H);
  const tex = canvasTexture(ATLAS_W, atlasH, (g) => { let y = 0; for (const s of signs) { drawSign(g, s, y); y += s.rows * ROW_H; } });
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  let row = 0;
  for (const s of signs) {
    const v1 = 1 - (row * ROW_H) / atlasH, v0 = 1 - ((row + s.rows) * ROW_H) / atlasH;
    row += s.rows;
    const rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw), nx = Math.sin(s.yaw), nz = Math.cos(s.yaw);
    const ox = s.x + nx * 0.02, oz = s.z + nz * 0.02, hw = s.w / 2, hh = s.h / 2, base = pos.length / 3;
    pos.push(ox - rx * hw, s.y - hh, oz - rz * hw, ox + rx * hw, s.y - hh, oz + rz * hw, ox + rx * hw, s.y + hh, oz + rz * hw, ox - rx * hw, s.y + hh, oz - rz * hw);
    uv.push(0, v0, 1, v0, 1, v1, 0, v1);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  sg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  sg.setIndex(idx);
  sg.computeVertexNormals();
  const signMesh = new THREE.Mesh(sg, new THREE.MeshBasicMaterial(tex ? { map: tex } : { color: 0x13294b }));
  signMesh.name = 'ackerman:signs';
  group.add(signMesh);

  const collider = new CollisionGrid(4);
  let ref = 0;
  for (const [x0, z0, x1, z1] of solidsFor(f)) collider.add([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], undefined, 0, 9, ref++);
  return { group, collider, triangles: triangles + signs.length * 2, drawCalls: 3 };
}

export const ACK_INTERACT_KIND = 'ackerman';
const OWNER = 'ackerman:interior';

/** The Ackerman Union walk-in interior: one scene, one floor shown (and collided with) at a time. */
export class AckermanInteriorScene implements GameScene {
  readonly id = 'interior:ackerman-union';
  readonly title = ACKERMAN_TITLE;
  readonly scene = new THREE.Scene();
  readonly bounds: SceneBounds = { minX: 0.4, maxX: ACK_W - 0.4, minZ: 0.4, maxZ: ACK_D - 0.4 };
  private floors = new Map<AckFloorId, FloorBuild>();
  private active = false;
  private spots: AckSpot[] = [];
  floor: AckFloorId;

  constructor(private readonly interactions: InteractionSystem, startFloor: AckFloorId = ACK_ENTRY_FLOOR) {
    this.floor = startFloor;
    this.scene.background = new THREE.Color(0xe9e4da);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7f70, 1.35));
    const sun = new THREE.DirectionalLight(0xfff4e0, 0.7);
    sun.position.set(20, 30, 10);
    this.scene.add(sun);
    this.show(startFloor);
  }

  get collider(): CollisionGrid { return this.build(this.floor).collider; }

  private build(f: AckFloorId): FloorBuild {
    let b = this.floors.get(f);
    if (!b) { b = buildFloor(f); this.floors.set(f, b); this.scene.add(b.group); }
    return b;
  }

  private show(f: AckFloorId): void {
    this.floor = f;
    this.build(f);
    for (const [k, b] of this.floors) b.group.visible = k === f;
    this.spots = spotsFor(f);
    if (this.active) this.register();
  }

  /** Switch floors (false for a floor this building does not have). */
  setFloor(f: number): boolean {
    if (!floorById(f)) return false;
    this.show(f as AckFloorId);
    return true;
  }

  /** E spots of the floor shown. */
  currentSpots(): readonly AckSpot[] { return this.spots; }

  private register(): void {
    this.interactions.removeByOwner(OWNER);
    for (const s of this.spots) this.interactions.add({ id: `ackerman:${s.id}`, kind: ACK_INTERACT_KIND, owner: OWNER, x: s.x, z: s.z, radius: s.radius, prompt: s.prompt, data: { id: s.id } });
  }

  /** The action behind an interactable of this scene (null: not ours). */
  actionOf(target: Interactable): AckAction | null {
    if (target.owner !== OWNER || target.kind !== ACK_INTERACT_KIND) return null;
    const id = (target.data as { id?: string } | undefined)?.id;
    return this.spots.find((s) => s.id === id)?.action ?? null;
  }

  /** Draw calls of the floor shown (tests and describe()). */
  stats(): { drawCalls: number; triangles: number } { const b = this.build(this.floor); return { drawCalls: b.drawCalls, triangles: b.triangles }; }

  enter(): void { this.active = true; this.register(); }
  exit(): void { this.active = false; this.interactions.removeByOwner(OWNER); }
  update(): void { /* static interior */ }
  groundAt(): number { return 0; }

  dispose(): void {
    this.interactions.removeByOwner(OWNER);
    for (const b of this.floors.values()) {
      b.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        const mat = m.material as THREE.MeshBasicMaterial;
        mat.map?.dispose();
        mat.dispose();
      });
    }
    this.floors.clear();
    this.scene.clear();
  }
}
