// Nominal furniture sizes (metres) and gameplay flags. Single source for the generator
// (footprints) and the mesh prototypes (proportions).

import type { DormFurnitureKind } from './types.ts';

export interface FurnitureSpec {
  /** Across the front, front-to-back, height. */
  w: number; d: number; h: number;
  /** Blocks the player (collider) and may not overlap other solid furniture. */
  solid: boolean;
  /** Sleeping places. */
  sleeps?: number;
  /** Study places (a loft bed has a desk underneath). */
  desks?: number;
  /** Default mounting height for wall-mounted, non-solid things. */
  y?: number;
  /**
   * Level of detail (lived-in clutter): 0 = every preset, 1 = 'laptop' and 'desktop', 2 = 'desktop' only.
   * Detail > 0 kinds are never solid, so hiding them never changes collision or walkability.
   */
  detail?: 0 | 1 | 2;
  /** Self-lit (bulbs, sconces): drawn unlit so it glows at night. */
  glow?: boolean;
}

export const FURNITURE: Record<DormFurnitureKind, FurnitureSpec> = {
  // twin XL: 36" x 80" mattress (UCLA Housing, what to bring) on a frame ~2.05 x 0.97 m
  'bed': { w: 2.05, d: 0.97, h: 0.62, solid: true, sleeps: 1 },
  'bunk-bed': { w: 2.05, d: 1.0, h: 1.8, solid: true, sleeps: 2 },
  'loft-bed': { w: 2.05, d: 1.05, h: 1.95, solid: true, sleeps: 1, desks: 1 },
  'desk': { w: 1.1, d: 0.6, h: 1.3, solid: true, desks: 1 },
  'chair': { w: 0.46, d: 0.46, h: 0.88, solid: true },
  'wardrobe': { w: 0.9, d: 0.6, h: 1.95, solid: true },
  'fridge': { w: 0.52, d: 0.52, h: 1.25, solid: true },
  'ac-unit': { w: 0.9, d: 0.22, h: 0.3, solid: false, y: 2.2 },
  'rug': { w: 2.0, d: 1.4, h: 0.02, solid: false },
  'poster': { w: 0.6, d: 0.03, h: 0.8, solid: false, y: 1.25 },
  // trash + recycling pair (UCLA Housing provides both in every room)
  'bin': { w: 0.62, d: 0.3, h: 0.4, solid: false },
  'plant': { w: 0.5, d: 0.5, h: 1.35, solid: true },
  'bookshelf': { w: 0.9, d: 0.35, h: 1.8, solid: true },
  'sofa': { w: 2.0, d: 0.9, h: 0.82, solid: true },
  'armchair': { w: 0.9, d: 0.9, h: 0.82, solid: true },
  'coffee-table': { w: 1.1, d: 0.6, h: 0.42, solid: true },
  'tv-stand': { w: 1.5, d: 0.42, h: 1.45, solid: true },
  'game-table': { w: 2.7, d: 1.5, h: 0.95, solid: true },
  'front-desk': { w: 3.2, d: 0.8, h: 1.1, solid: true },
  'mailboxes': { w: 1.8, d: 0.35, h: 1.9, solid: true },
  'parcel-shelf': { w: 1.6, d: 0.5, h: 1.8, solid: true },
  'washer': { w: 0.7, d: 0.7, h: 0.95, solid: true },
  'dryer': { w: 0.7, d: 0.7, h: 1.9, solid: true },
  'folding-table': { w: 1.8, d: 0.8, h: 0.9, solid: true },
  'serving-counter': { w: 3.0, d: 0.9, h: 1.45, solid: true },
  'salad-bar': { w: 2.4, d: 1.1, h: 1.45, solid: true },
  'drink-station': { w: 1.6, d: 0.7, h: 1.6, solid: true },
  'tray-return': { w: 2.4, d: 0.8, h: 1.5, solid: true },
  'dining-set': { w: 2.0, d: 2.0, h: 0.9, solid: true },
  'cashier': { w: 1.2, d: 0.7, h: 1.15, solid: true },
  'study-set': { w: 2.4, d: 2.0, h: 0.9, solid: true },
  'whiteboard': { w: 1.8, d: 0.05, h: 1.0, solid: false, y: 0.95 },
  'toilet-stall': { w: 0.95, d: 1.5, h: 2.0, solid: true },
  'shower-stall': { w: 0.95, d: 0.95, h: 2.1, solid: true },
  'sink-counter': { w: 0.75, d: 0.55, h: 1.9, solid: true },
  'toilet': { w: 0.5, d: 0.7, h: 0.8, solid: true },
  'bench': { w: 1.4, d: 0.4, h: 0.46, solid: true },
  'kitchen-counter': { w: 1.2, d: 0.62, h: 2.15, solid: true },
  'stove': { w: 0.76, d: 0.62, h: 2.15, solid: true },
  'kitchen-sink': { w: 0.9, d: 0.62, h: 2.15, solid: true },
  'fridge-tall': { w: 0.76, d: 0.72, h: 1.8, solid: true },
  'dinette': { w: 1.5, d: 1.5, h: 0.9, solid: true },
  'stair-flight': { w: 2.4, d: 3.0, h: 2.7, solid: true },
  'elevator-door': { w: 1.7, d: 0.3, h: 2.25, solid: true },
  'shelf': { w: 1.2, d: 0.45, h: 1.8, solid: true },
  'boxes': { w: 0.8, d: 0.6, h: 0.75, solid: true },
  'plaque': { w: 0.9, d: 0.05, h: 0.6, solid: false, y: 1.15 },
  'notice-board': { w: 1.4, d: 0.05, h: 0.9, solid: false, y: 1.05 },
  'vending': { w: 0.95, d: 0.8, h: 1.85, solid: true },
  'dresser': { w: 0.8, d: 0.5, h: 0.85, solid: true },
  'vestibule': { w: 2.6, d: 1.4, h: 2.3, solid: false },
  'banner': { w: 2.4, d: 0.03, h: 0.6, solid: false, y: 1.75 },
  'sign-board': { w: 1.7, d: 0.04, h: 0.42, solid: false, y: 1.9 },
  'thermostat': { w: 0.1, d: 0.03, h: 0.14, solid: false, y: 1.35 },
  'laptop': { w: 0.34, d: 0.24, h: 0.23, solid: false, detail: 1 },
  'books': { w: 0.22, d: 0.17, h: 0.13, solid: false, detail: 1 },
  'desk-lamp': { w: 0.16, d: 0.16, h: 0.44, solid: false, detail: 1 },
  'mug': { w: 0.09, d: 0.09, h: 0.11, solid: false, detail: 2 },
  'plant-small': { w: 0.22, d: 0.22, h: 0.34, solid: false, detail: 1 },
  'shoes': { w: 0.5, d: 0.3, h: 0.12, solid: false, detail: 1 },
  'laundry-basket': { w: 0.52, d: 0.38, h: 0.42, solid: false, detail: 1 },
  'string-lights': { w: 1.9, d: 0.04, h: 0.12, solid: false, y: 2.32, detail: 1, glow: true },
  'door-deco': { w: 0.42, d: 0.02, h: 0.78, solid: false, y: 1.12, detail: 1 },
  'sconce': { w: 0.26, d: 0.12, h: 0.3, solid: false, y: 1.85, glow: true },
};

/** Clutter kinds placed on top of a desk (their `y` is the desk top). */
export const DESK_TOP_Y = 0.76;

export function isSolid(kind: DormFurnitureKind): boolean { return FURNITURE[kind].solid; }
export function sleepsOf(kind: DormFurnitureKind): number { return FURNITURE[kind].sleeps ?? 0; }
export function desksOf(kind: DormFurnitureKind): number { return FURNITURE[kind].desks ?? 0; }
