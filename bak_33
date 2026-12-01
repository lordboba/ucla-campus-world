// Character customisation model (pure): validation, unlock filtering, randomise, versioned local storage and the
// "outfit plan" — a list of primitive pieces + colour assignments that outfit.ts turns into meshes.
import {
  APPEARANCE_VERSION, BOTTOM_IDS, DEFAULT_APPEARANCE, GLASSES_IDS, HAIR_PALETTE, HAT_IDS, PACK_IDS, TONE_PALETTE, TOP_IDS,
  decodeAppearance, encodeAppearance, isRewardPiece, normalizeHex,
  type Appearance, type HatId,
} from '../../../shared/social.ts';

export type { Appearance } from '../../../shared/social.ts';

/** Suggested swatches for the two free colours (any '#rrggbb' is accepted). */
export const BODY_SWATCHES = ['#2774ae', '#ffd100', '#005587', '#8bb8e8', '#e4572e', '#2f8f6a', '#6a4bb3', '#e77fb0', '#f4f1e8', '#30343c', '#d9a441', '#3bb6c9'] as const;

export const PIECE_LABELS: Record<string, string> = {
  tee: 'Tee', hoodie: 'Hoodie', jacket: 'Jacket', varsity: 'Varsity', vest: 'Puffer vest', 'stripe-tee': 'Striped tee',
  pants: 'Pants', shorts: 'Shorts', joggers: 'Joggers',
  none: 'None', daypack: 'Daypack', satchel: 'Satchel', drawstring: 'Drawstring bag', 'roll-top': 'Roll-top pack',
  beanie: 'Beanie', cap: 'Cap', visor: 'Visor', 'grad-cap': 'Graduation cap', headphones: 'Headphones',
  'acc-viewfinder': 'Viewfinder Visor', 'acc-scantron-crown': 'Bubble Sheet Crown', 'acc-foam-paw': 'Foam Paw', 'acc-desk-fort': 'Desk Fort Hat',
  'acc-cardboard-box': 'Moving Box Helmet', 'acc-hard-hat-lamp': 'Survey Lamp Cap', 'acc-compass-beanie': 'Compass Beanie',
  round: 'Round', square: 'Square', shades: 'Shades',
};

export type IsUnlocked = (id: string) => boolean;

/** Hats the player may pick: every free hat plus the reward pieces `isUnlocked` allows. */
export function availableHats(isUnlocked: IsUnlocked = () => false): HatId[] {
  return HAT_IDS.filter((h) => !isRewardPiece(h) || isUnlocked(h));
}

const pick = <T>(list: readonly T[], v: unknown, fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);
const index = (v: unknown, n: number, fallback: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < n ? v + 0 : fallback);   // + 0: never -0

/**
 * Coerce anything (old save, hand-edited JSON, partial object) into a valid Appearance: unknown ids and
 * out-of-range indices fall back to the defaults, colours are normalised, locked reward pieces are removed
 * when `isUnlocked` is given. Never throws.
 */
export function sanitizeAppearance(raw: unknown, isUnlocked?: IsUnlocked): Appearance {
  const d = DEFAULT_APPEARANCE;
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  let hat = pick(HAT_IDS, r.hat, d.hat);
  if (isUnlocked && isRewardPiece(hat) && !isUnlocked(hat)) hat = 'none';
  return {
    v: APPEARANCE_VERSION,
    body: normalizeHex(r.body) ?? d.body, secondary: normalizeHex(r.secondary) ?? d.secondary,
    tone: index(r.tone, TONE_PALETTE.length, d.tone), hair: index(r.hair, HAIR_PALETTE.length, d.hair),
    top: pick(TOP_IDS, r.top, d.top), bottom: pick(BOTTOM_IDS, r.bottom, d.bottom), pack: pick(PACK_IDS, r.pack, d.pack),
    hat, glasses: pick(GLASSES_IDS, r.glasses, d.glasses),
  };
}

export function appearanceEquals(a: Appearance, b: Appearance): boolean { return encodeAppearance(a) === encodeAppearance(b); }

/** Deterministic PRNG (mulberry32) so "randomise" is testable. */
export function rng32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function randomAppearance(rand: () => number = Math.random, isUnlocked: IsUnlocked = () => false): Appearance {
  const of = <T>(list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
  const body = of(BODY_SWATCHES);
  let secondary = of(BODY_SWATCHES);
  if (secondary === body) secondary = BODY_SWATCHES[(BODY_SWATCHES.indexOf(body) + 1 + Math.floor(rand() * (BODY_SWATCHES.length - 1))) % BODY_SWATCHES.length];
  const hats = availableHats(isUnlocked);
  return {
    v: APPEARANCE_VERSION, body, secondary, tone: Math.floor(rand() * TONE_PALETTE.length) % TONE_PALETTE.length, hair: Math.floor(rand() * HAIR_PALETTE.length) % HAIR_PALETTE.length,
    top: of(TOP_IDS), bottom: of(BOTTOM_IDS), pack: rand() < 0.45 ? 'none' : of(PACK_IDS), hat: rand() < 0.3 ? 'none' : of(hats),
    glasses: rand() < 0.6 ? 'none' : of(GLASSES_IDS),
  };
}

// ---------------------------------------------------------------- storage
export const APPEARANCE_STORAGE_KEY = 'ucw.social.appearance';
export interface StorageLike { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem?(key: string): void }
/** localStorage when usable (private mode / node: null). */
export function safeLocalStorage(): StorageLike | null {
  try { const s = (globalThis as { localStorage?: StorageLike }).localStorage; if (!s) return null; s.getItem('ucw.probe'); return s; } catch { return null; }
}

interface StoredV1 { v: 1; a: string }
/** Old saves are migrated here: v0 (pre-release) stored the raw object under { color, accent, hat }. */
export function migrateStoredAppearance(parsed: unknown): Appearance | null {
  if (typeof parsed !== 'object' || parsed === null) return null;
  const o = parsed as Record<string, unknown>;
  if (o.v === 1 && typeof o.a === 'string') return decodeAppearance(o.a);
  if (o.v === undefined || o.v === 0) {
    if (o.color === undefined && o.accent === undefined && o.hat === undefined) return null;
    return sanitizeAppearance({ body: o.color, secondary: o.accent, hat: o.hat });
  }
  return null;   // written by a newer build: do not guess
}

export function loadAppearance(storage: StorageLike | null = safeLocalStorage(), isUnlocked?: IsUnlocked): Appearance {
  try {
    const raw = storage?.getItem(APPEARANCE_STORAGE_KEY);
    if (raw) { const a = migrateStoredAppearance(JSON.parse(raw)); if (a) return sanitizeAppearance(a, isUnlocked); }
  } catch { /* corrupt entry: fall through to the default */ }
  return { ...DEFAULT_APPEARANCE };
}

export function saveAppearance(a: Appearance, storage: StorageLike | null = safeLocalStorage()): boolean {
  try { if (!storage) return false; const rec: StoredV1 = { v: 1, a: encodeAppearance(a) }; storage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(rec)); return true; } catch { return false; }
}

// ---------------------------------------------------------------- colour helpers
export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const h2 = (v: number): string => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
/** Multiply towards black (k < 1) or mix towards white (k > 1, e.g. 1.3 = 30 % of the way). */
export function shade(hex: string, k: number): string {
  const [r, g, b] = hexToRgb(hex);
  if (k <= 1) return '#' + h2(r * k) + h2(g * k) + h2(b * k);
  const m = k - 1;
  return '#' + h2(r + (255 - r) * m) + h2(g + (255 - g) * m) + h2(b + (255 - b) * m);
}
export function luminance(hex: string): number { const [r, g, b] = hexToRgb(hex); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; }
/** A trim colour that is visible against `on` (falls back to a darker / lighter shade of itself). */
export function contrastTrim(trim: string, on: string): string {
  return Math.abs(luminance(trim) - luminance(on)) >= 0.12 ? trim : luminance(on) > 0.5 ? shade(trim, 0.55) : shade(trim, 1.5);
}

// ---------------------------------------------------------------- outfit plan
export type ShapeId = 'box' | 'sphere' | 'dome' | 'cyl' | 'ring' | 'arch' | 'cone';
export interface PieceSpec {
  /** 'head' = head group (origin at the head centre), 'body' = body group (origin at the feet). */
  attach: 'head' | 'body';
  shape: ShapeId;
  pos: [number, number, number];
  scale: [number, number, number];
  rot?: [number, number, number];
  color: string;
}
export interface OutfitPlan {
  shirt: string;
  /** Limb segment colours; null = keep the base avatar's material. */
  armUpper: string | null; armLower: string | null; legUpper: string | null; legLower: string | null;
  tone: string; hair: string;
  /** The hat covers the hair completely (the base hair mesh is hidden so it cannot poke through). */
  hideHair: boolean;
  pieces: PieceSpec[];
}

const INK = '#22252b', CARD = '#b88a55', PAPER = '#f4f1e8', LENS = '#9fd0f5';

function hatPieces(hat: HatId, body: string, sec: string, out: PieceSpec[]): boolean {
  const H = (shape: ShapeId, pos: [number, number, number], scale: [number, number, number], color: string, rot?: [number, number, number]): void => {
    out.push(rot ? { attach: 'head', shape, pos, scale, color, rot } : { attach: 'head', shape, pos, scale, color });
  };
  const beanie = (c: string, cuff: string): void => {
    H('dome', [0, 0.045, 0.012], [0.178, 0.185, 0.182], c);
    H('cyl', [0, 0.06, 0.012], [0.183, 0.065, 0.187], cuff);
  };
  switch (hat) {
    case 'none': return false;
    case 'beanie': beanie(body, sec); H('sphere', [0, 0.25, 0.012], [0.045, 0.045, 0.045], sec); return true;
    case 'cap':
      H('dome', [0, 0.06, 0.012], [0.176, 0.16, 0.18], body);
      H('box', [0, 0.075, -0.235], [0.2, 0.016, 0.15], sec);
      H('sphere', [0, 0.222, 0.012], [0.02, 0.012, 0.02], sec);
      return true;
    case 'visor':
      H('cyl', [0, 0.085, 0.012], [0.172, 0.05, 0.178], body);
      H('box', [0, 0.07, -0.23], [0.21, 0.014, 0.15], sec, [0.12, 0, 0]);
      return false;
    case 'grad-cap':
      H('cyl', [0, 0.16, 0.012], [0.15, 0.09, 0.155], INK);
      H('box', [0, 0.215, 0.012], [0.44, 0.02, 0.44], INK, [0, Math.PI / 4, 0]);
      H('sphere', [0, 0.23, 0.012], [0.022, 0.012, 0.022], sec);
      H('box', [0.1, 0.228, 0.012], [0.2, 0.008, 0.012], sec);
      H('box', [0.2, 0.15, 0.012], [0.02, 0.15, 0.02], sec);
      return false;
    case 'headphones':
      H('arch', [0, 0.03, 0.01], [0.185, 0.195, 0.2], INK);
      H('cyl', [-0.168, -0.005, 0.01], [0.062, 0.045, 0.062], body, [0, 0, Math.PI / 2]);
      H('cyl', [0.168, -0.005, 0.01], [0.062, 0.045, 0.062], body, [0, 0, Math.PI / 2]);
      H('cyl', [-0.196, -0.005, 0.01], [0.04, 0.012, 0.04], sec, [0, 0, Math.PI / 2]);
      H('cyl', [0.196, -0.005, 0.01], [0.04, 0.012, 0.04], sec, [0, 0, Math.PI / 2]);
      return false;
    case 'acc-viewfinder': {
      H('cyl', [0, 0.085, 0.012], [0.172, 0.045, 0.178], CARD);
      // flip-up cardboard frame
      const y = 0.2, z = -0.2, w = 0.2, h = 0.13, t = 0.022, r: [number, number, number] = [0.35, 0, 0];
      H('box', [0, y + h / 2, z - 0.024], [w, t, 0.02], CARD, r); H('box', [0, y - h / 2, z + 0.024], [w, t, 0.02], CARD, r);
      H('box', [-w / 2 + t / 2, y, z], [t, h, 0.02], CARD, r); H('box', [w / 2 - t / 2, y, z], [t, h, 0.02], CARD, r);
      H('box', [0, 0.11, -0.19], [0.03, 0.06, 0.02], shade(CARD, 0.7));
      return false;
    }
    case 'acc-scantron-crown': {
      H('cyl', [0, 0.13, 0.012], [0.172, 0.07, 0.178], PAPER);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        H('cone', [Math.sin(a) * 0.165, 0.2, 0.012 + Math.cos(a) * 0.17], [0.045, 0.08, 0.02], PAPER, [0, a, 0]);
        H('sphere', [Math.sin(a + 0.52) * 0.176, 0.13, 0.012 + Math.cos(a + 0.52) * 0.182], [0.016, 0.016, 0.016], i % 2 ? INK : '#5a7fb5');
      }
      return false;
    }
    case 'acc-foam-paw': {
      const c = sec;
      H('cyl', [0, 0.17, 0.012], [0.11, 0.05, 0.11], shade(c, 0.75));
      H('sphere', [0, 0.36, 0.012], [0.2, 0.19, 0.07], c);
      for (let i = 0; i < 4; i++) H('sphere', [-0.165 + i * 0.11, 0.56 - Math.abs(i - 1.5) * 0.035, 0.012], [0.06, 0.085, 0.06], c);
      H('sphere', [0, 0.35, -0.05], [0.1, 0.085, 0.03], shade(c, 0.7));
      return false;
    }
    case 'acc-desk-fort': {
      const wood = '#c69a5f', steel = '#8a9099';
      H('cyl', [0, 0.16, 0.012], [0.13, 0.06, 0.13], shade(wood, 0.7));
      H('box', [0, 0.2, 0.012], [0.42, 0.03, 0.3], wood);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) H('box', [sx * 0.18, 0.33, 0.012 + sz * 0.12], [0.022, 0.24, 0.022], steel);
      return false;
    }
    case 'acc-cardboard-box':
      H('box', [0, 0.03, 0.01], [0.42, 0.42, 0.42], CARD);
      H('box', [0, 0.245, 0.01], [0.44, 0.012, 0.1], shade(CARD, 1.25));
      H('box', [-0.08, 0.04, -0.205], [0.075, 0.06, 0.02], INK); H('box', [0.08, 0.04, -0.205], [0.075, 0.06, 0.02], INK);
      H('box', [0, -0.08, -0.206], [0.12, 0.014, 0.02], shade(CARD, 0.65));
      return true;
    case 'acc-hard-hat-lamp':
      H('dome', [0, 0.065, 0.012], [0.182, 0.17, 0.188], '#e9b233');
      H('cyl', [0, 0.07, -0.01], [0.215, 0.018, 0.225], '#d19a22');
      H('box', [0, 0.16, 0.012], [0.04, 0.16, 0.34], '#d19a22');
      H('cyl', [0, 0.14, -0.185], [0.04, 0.03, 0.04], INK, [Math.PI / 2, 0, 0]);
      H('cyl', [0, 0.14, -0.203], [0.03, 0.01, 0.03], '#fff6c4', [Math.PI / 2, 0, 0]);
      return true;
    case 'acc-compass-beanie':
      beanie('#2f8f6a', PAPER);
      H('cyl', [0, 0.1, -0.178], [0.05, 0.014, 0.05], PAPER, [Math.PI / 2, 0, 0]);
      H('box', [0, 0.115, -0.188], [0.012, 0.04, 0.008], '#d23c2a'); H('box', [0, 0.083, -0.188], [0.012, 0.03, 0.008], INK);
      H('sphere', [0, 0.25, 0.012], [0.04, 0.04, 0.04], PAPER);
      return true;
  }
}

/** Pure description of everything outfit.ts has to build for an appearance. */
export function planOutfit(a: Appearance): OutfitPlan {
  const body = a.body, sec = contrastTrim(a.secondary, a.body), tone = TONE_PALETTE[a.tone] ?? TONE_PALETTE[0], hair = HAIR_PALETTE[a.hair] ?? HAIR_PALETTE[0];
  const pieces: PieceSpec[] = [];
  const B = (shape: ShapeId, pos: [number, number, number], scale: [number, number, number], color: string, rot?: [number, number, number]): void => {
    pieces.push(rot ? { attach: 'body', shape, pos, scale, color, rot } : { attach: 'body', shape, pos, scale, color });
  };
  const plan: OutfitPlan = { shirt: body, armUpper: null, armLower: null, legUpper: null, legLower: null, tone, hair, hideHair: false, pieces };
  // torso box: centre y 1.18, 0.46 x 0.6 x 0.26; front is -z
  const FRONT = -0.134, BACK = 0.134, dark = shade(body, 0.72);
  switch (a.top) {
    case 'tee':
      B('box', [0, 1.455, 0], [0.2, 0.03, 0.2], sec);                         // collar
      break;
    case 'stripe-tee':
      B('box', [0, 1.3, 0], [0.47, 0.07, 0.27], sec); B('box', [0, 1.14, 0], [0.47, 0.07, 0.27], sec); B('box', [0, 0.98, 0], [0.47, 0.07, 0.27], sec);
      break;
    case 'hoodie':
      plan.armLower = body;
      B('sphere', [0, 1.49, 0.13], [0.2, 0.13, 0.13], dark);                  // hood resting on the back
      B('box', [0, 1.0, FRONT], [0.28, 0.13, 0.02], dark);                    // pouch pocket
      B('box', [-0.05, 1.36, FRONT], [0.014, 0.14, 0.012], sec); B('box', [0.05, 1.36, FRONT], [0.014, 0.14, 0.012], sec);   // drawstrings
      B('box', [0, 0.9, 0], [0.475, 0.05, 0.275], dark);                      // hem
      break;
    case 'jacket':
      plan.armLower = body;
      B('box', [0, 1.19, FRONT + 0.002], [0.13, 0.58, 0.012], sec);           // open front: inner layer
      B('box', [-0.085, 1.42, FRONT - 0.004], [0.06, 0.12, 0.02], dark, [0, 0, 0.35]); B('box', [0.085, 1.42, FRONT - 0.004], [0.06, 0.12, 0.02], dark, [0, 0, -0.35]);   // lapels
      B('box', [-0.15, 1.02, FRONT], [0.1, 0.02, 0.014], dark); B('box', [0.15, 1.02, FRONT], [0.1, 0.02, 0.014], dark);  // pocket flaps
      break;
    case 'varsity':
      plan.armUpper = sec; plan.armLower = sec;
      B('box', [0, 0.905, 0], [0.475, 0.06, 0.275], sec);                     // ribbed hem
      B('box', [0, 1.46, 0], [0.24, 0.035, 0.24], sec);                       // collar
      B('box', [0, 1.19, FRONT], [0.02, 0.5, 0.012], PAPER);                  // snap placket
      B('box', [-0.12, 1.32, FRONT], [0.09, 0.1, 0.012], sec);                // chest patch
      break;
    case 'vest':
      plan.armLower = body;
      for (let i = 0; i < 3; i++) B('box', [0, 1.0 + i * 0.18, 0], [0.5, 0.165, 0.3], sec);     // quilted tubes
      B('box', [0, 1.19, -0.152], [0.02, 0.52, 0.01], shade(sec, 0.6));       // zip
      B('box', [0, 1.47, 0.02], [0.3, 0.07, 0.24], sec);                      // collar
      break;
  }
  switch (a.bottom) {
    case 'pants': break;
    case 'shorts': plan.legUpper = shade(a.secondary, 0.5); plan.legLower = tone; break;
    case 'joggers': plan.legUpper = '#8d949e'; plan.legLower = '#8d949e'; break;
  }
  const strap = shade(sec, 0.6);
  switch (a.pack) {
    case 'none': break;
    case 'daypack':
      B('box', [0, 1.2, BACK + 0.085], [0.34, 0.44, 0.17], sec);
      B('box', [0, 1.1, BACK + 0.18], [0.24, 0.2, 0.04], strap);
      B('box', [-0.15, 1.24, FRONT - 0.004], [0.05, 0.46, 0.012], strap); B('box', [0.15, 1.24, FRONT - 0.004], [0.05, 0.46, 0.012], strap);
      B('box', [-0.15, 1.485, 0], [0.05, 0.012, 0.28], strap); B('box', [0.15, 1.485, 0], [0.05, 0.012, 0.28], strap);
      break;
    case 'satchel':
      B('box', [-0.27, 0.9, 0.02], [0.1, 0.22, 0.3], sec);
      B('box', [-0.325, 0.95, 0.02], [0.012, 0.12, 0.3], strap);
      B('box', [0, 1.2, FRONT - 0.004], [0.05, 0.72, 0.012], strap, [0, 0, 0.72]); B('box', [0, 1.2, BACK + 0.004], [0.05, 0.72, 0.012], strap, [0, 0, 0.72]);
      break;
    case 'drawstring':
      B('sphere', [0, 1.14, BACK + 0.07], [0.16, 0.2, 0.085], sec);
      B('box', [-0.1, 1.32, BACK + 0.008], [0.012, 0.3, 0.012], PAPER, [0, 0, -0.22]); B('box', [0.1, 1.32, BACK + 0.008], [0.012, 0.3, 0.012], PAPER, [0, 0, 0.22]);
      B('box', [-0.15, 1.3, FRONT - 0.004], [0.014, 0.36, 0.012], PAPER); B('box', [0.15, 1.3, FRONT - 0.004], [0.014, 0.36, 0.012], PAPER);
      break;
    case 'roll-top':
      B('box', [0, 1.17, BACK + 0.08], [0.31, 0.5, 0.16], sec);
      B('cyl', [0, 1.45, BACK + 0.08], [0.06, 0.34, 0.06], strap, [0, 0, Math.PI / 2]);
      B('box', [0, 1.2, BACK + 0.165], [0.04, 0.42, 0.012], PAPER);
      B('box', [-0.15, 1.24, FRONT - 0.004], [0.05, 0.46, 0.012], strap); B('box', [0.15, 1.24, FRONT - 0.004], [0.05, 0.46, 0.012], strap);
      B('box', [-0.15, 1.485, 0], [0.05, 0.012, 0.28], strap); B('box', [0.15, 1.485, 0], [0.05, 0.012, 0.28], strap);
      break;
  }
  plan.hideHair = hatPieces(a.hat, body, sec, pieces);
  const G = (shape: ShapeId, pos: [number, number, number], scale: [number, number, number], color: string, rot?: [number, number, number]): void => {
    pieces.push(rot ? { attach: 'head', shape, pos, scale, color, rot } : { attach: 'head', shape, pos, scale, color });
  };
  const boxed = a.hat === 'acc-cardboard-box';
  if (a.glasses !== 'none' && !boxed) {
    const y = 0.025, z = -0.152;
    G('box', [-0.158, y, -0.06], [0.01, 0.014, 0.19], INK); G('box', [0.158, y, -0.06], [0.01, 0.014, 0.19], INK);   // temples
    if (a.glasses === 'round') {
      G('ring', [-0.07, y, z], [0.05, 0.05, 0.05], INK, [Math.PI / 2, 0, 0]); G('ring', [0.07, y, z], [0.05, 0.05, 0.05], INK, [Math.PI / 2, 0, 0]);
      G('cyl', [-0.07, y, z + 0.004], [0.04, 0.006, 0.04], LENS, [Math.PI / 2, 0, 0]); G('cyl', [0.07, y, z + 0.004], [0.04, 0.006, 0.04], LENS, [Math.PI / 2, 0, 0]);
      G('box', [0, y + 0.005, z], [0.05, 0.012, 0.012], INK);
    } else if (a.glasses === 'square') {
      G('box', [-0.075, y, z], [0.115, 0.08, 0.014], INK); G('box', [0.075, y, z], [0.115, 0.08, 0.014], INK);
      G('box', [-0.075, y, z - 0.006], [0.085, 0.052, 0.008], LENS); G('box', [0.075, y, z - 0.006], [0.085, 0.052, 0.008], LENS);
      G('box', [0, y + 0.01, z], [0.04, 0.014, 0.012], INK);
    } else {
      G('box', [-0.078, y, z], [0.13, 0.07, 0.016], '#101114'); G('box', [0.078, y, z], [0.13, 0.07, 0.016], '#101114');
      G('box', [0, y + 0.02, z], [0.32, 0.018, 0.014], sec);
    }
  }
  return plan;
}

/** Loose bounding limits used by tests and as a guard: every piece stays near the avatar. */
export function pieceWithinBounds(p: PieceSpec): boolean {
  const r = Math.max(p.scale[0], p.scale[1], p.scale[2]);
  const [x, y, z] = p.pos;
  if (!(r > 0 && r <= 0.75)) return false;
  return p.attach === 'head'
    ? Math.abs(x) <= 0.4 && y >= -0.3 && y <= 0.75 && Math.abs(z) <= 0.4
    : Math.abs(x) <= 0.45 && y >= 0.7 && y <= 1.6 && Math.abs(z) <= 0.4;
}
