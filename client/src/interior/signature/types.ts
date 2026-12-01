// Data types of signature interiors. Everything here is plain data (JSON-like):
// the Author (author.ts) records it, nav.ts / validate.ts reason about it in
// node, and render/*.ts turns it into three.js meshes in the browser.

import type { Classroom } from '../../../../shared/types.ts';
import type { Dir, Shape, Vec2 } from './geom.ts';

export type { Dir, Shape, Vec2 } from './geom.ts';

// ------------------------------------------------------------------ materials
/** Floor finishes (procedural canvas textures). Colours are CSS colours. */
export type FloorKind = 'terrazzo' | 'marble' | 'checker' | 'wood' | 'parquet' | 'carpet' | 'tile' | 'stone' | 'concrete' | 'brick';
export type FloorSpec = FloorKind | { kind: FloorKind; color?: string; color2?: string; /** Pattern repeat in metres. */ scale?: number };

export type WallKind = 'plaster' | 'stone' | 'brick' | 'wood' | 'panel' | 'tile';
export type WallSpec = WallKind | { kind: WallKind; color?: string; color2?: string };

/** Panelling / dado along the bottom of every wall of a space. */
export interface WainscotSpec { height: number; kind?: 'wood' | 'stone' | 'tile' | 'marble'; color?: string; /** Moulding rail colour. */ rail?: string }

/**
 * Ceiling of a space (drawn at y + height). Vaults and domes spring from y + height and rise `rise`
 * metres above it; the walls stop at the springing line.
 */
export type CeilingSpec =
  | { kind: 'flat'; color?: string }
  | { kind: 'coffered'; cell?: number; depth?: number; color?: string; accent?: string }
  | { kind: 'beamed'; spacing?: number; dir?: 'x' | 'z'; depth?: number; color?: string; beamColor?: string; /** Stencil-painted panels and beams (Romanesque / hammer-beam style). */ painted?: boolean; accent?: string }
  | { kind: 'painted'; color?: string; color2?: string; accent?: string; pattern?: 'stencil' | 'stars' | 'geometric' }
  | { kind: 'barrel'; axis?: 'x' | 'z'; rise?: number; color?: string; ribs?: number; coffered?: boolean; accent?: string }
  | { kind: 'groin'; bay?: number; rise?: number; color?: string; ribColor?: string }
  | { kind: 'rib'; bay?: number; rise?: number; color?: string; ribColor?: string }
  | { kind: 'dome'; rise?: number; /** Vertical drum below the dome (m). */ drum?: number; drumWindows?: number; lantern?: boolean; oculus?: number; ribs?: number; coffered?: boolean; color?: string; accent?: string; /** Painted/tiled pattern on the dome. */ pattern?: 'plain' | 'tiles' | 'stars' | 'rays' }
  | { kind: 'none' };

/** What stands on one edge of a space outline. */
export type EdgeKind = 'wall' | 'open' | 'rail';

/**
 * Raked / tiered floor inside a space. Height = space.y + rise * row, row = 1..rows, counted
 * along `dir` from `origin` (linear) or outwards from `center` past radius r0 (radial).
 * Each row's rise must be <= 0.5 m (walkable); a seating block on top uses the same rows.
 */
export type TierSpec =
  | { kind: 'linear'; origin: Vec2; dir: Dir; rowDepth: number; rise: number; rows: number }
  | { kind: 'radial'; center: Vec2; r0: number; rowDepth: number; rise: number; rows: number };

/** A fun fact / plaque. Authors fill it from their research dossier. */
export interface Fact { title: string; text: string; source?: string }

export interface SpaceOpts {
  /** Shown in the HUD while the player is in this space ("Main Reading Room"). */
  name: string;
  shape: Shape;
  /** Storey number (registrar numbering: 1 = street level, 0/-1 = lower levels). */
  floor: number;
  /** Floor height in metres (default (floor - 1) * 4.5). */
  y?: number;
  /** Clear height to the ceiling / springing line. */
  height: number;
  floorMat?: FloorSpec;
  wallMat?: WallSpec;
  wainscot?: WainscotSpec;
  ceiling?: CeilingSpec;
  /** One kind for every edge, a list per edge index, or a map edge index → kind (others 'wall'). */
  edges?: EdgeKind | EdgeKind[] | Record<number, EdgeKind>;
  /** Wall thickness (inset into the space). Default 0.3. */
  wallT?: number;
  tiers?: TierSpec;
  facts?: Fact[];
  /** Show the name in the HUD (default true). Landings and voids set false. */
  hud?: boolean;
  /** Warm ambient boost 0..2 (default 1): small dark rooms vs bright halls. */
  light?: number;
}

export interface OpeningOpts {
  width?: number;
  height?: number;
  /** Shape of the head of the opening. */
  top?: 'flat' | 'round' | 'pointed';
  /** Frame / architrave material colour. */
  frame?: string;
  /** Draw open door leaves (wood) folded against the reveal. */
  leaves?: boolean | string;
  /** Height of the opening's bottom above the space floor (windows: sill). */
  sill?: number;
}

export interface WindowOpts {
  width?: number;
  height?: number;
  sill?: number;
  top?: 'flat' | 'round' | 'pointed';
  glass?: 'clear' | 'leaded' | 'stained';
  /** Visible daylight shaft into the room (medium/high quality). */
  shaft?: boolean;
  /** Stained-glass palette (CSS colours). */
  palette?: string[];
}

export interface StairOpts {
  /** Space at the bottom end (the player walks from it onto the first tread). */
  from: string;
  /** Space at the top end. */
  to: string;
  /** Centre of the first tread's front edge (on `from`'s floor). */
  start: Vec2;
  /** Walking direction from bottom to top. */
  dir: Dir;
  width: number;
  /** Number of treads (default from a 0.17 m riser). */
  steps?: number;
  /** Tread depth (default 0.3 m). */
  run?: number;
  /** Override heights (default from.y and to.y). */
  baseY?: number; topY?: number;
  rails?: 'both' | 'left' | 'right' | 'none';
  style?: 'stone' | 'marble' | 'wood' | 'concrete';
  /** Balustrade style: turned balusters or a solid parapet. */
  balustrade?: 'balusters' | 'solid' | 'metal';
  color?: string;
}

export type ColumnOrder = 'doric' | 'tuscan' | 'ionic' | 'corinthian' | 'romanesque' | 'square' | 'modern';

export interface ColumnOpts { radius?: number; /** Default: the space's height. */ height?: number; order?: ColumnOrder; color?: string; capitalColor?: string; solid?: boolean }

/** Theatre seating on top of a space's tiers (rows use the same rowDepth / rise as the tiers). */
export type SeatingSpec =
  | { kind: 'radial'; center: Vec2; r0: number; rows: number; rowDepth: number; /** Arc in radians (0 = east, PI/2 = south). */ a0: number; a1: number; /** Aisle centre angles. */ aisles?: number[]; aisleWidth?: number; seatWidth?: number; firstRow?: number }
  | { kind: 'linear'; origin: Vec2; dir: Dir; width: number; rows: number; rowDepth: number; /** Aisle centre offsets across the block (0 = centre line). */ aisles?: number[]; aisleWidth?: number; seatWidth?: number; firstRow?: number };

/** Every visual / solid element of the kit, as plain data. render/parts.ts draws them. */
export type PartSpec =
  | { type: 'columns'; points: Vec2[]; y: number; opts: ColumnOpts & { height: number; radius: number } }
  | { type: 'pilasters'; a: Vec2; b: Vec2; count: number; y: number; height: number; width: number; depth: number; order: ColumnOrder; color?: string }
  | { type: 'arcade'; a: Vec2; b: Vec2; bays: number; y: number; spring: number; top: 'round' | 'pointed'; columnRadius: number; depth: number; wallAbove: number; color?: string; order: ColumnOrder }
  | { type: 'dome'; center: Vec2; radius: number; springY: number; rise: number; drum: number; drumWindows: number; lantern: boolean; oculus: number; ribs: number; coffered: boolean; color?: string; accent?: string; pattern: 'plain' | 'tiles' | 'stars' | 'rays'; outline?: Vec2[] }
  | { type: 'chandelier'; at: Vec2; y: number; style: 'ring' | 'tiered' | 'lantern' | 'globe' | 'pendant'; radius: number; color?: string; drop: number; ceilY: number }
  | { type: 'sconce'; at: Vec2; y: number; facing: Vec2; color?: string }
  | { type: 'bookshelf'; a: Vec2; b: Vec2; y: number; height: number; depth: number; doubleSided: boolean; color?: string }
  | { type: 'table'; at: Vec2; y: number; rot: number; length: number; width: number; height: number; lamps: number; chairs: boolean; color?: string; lampColor?: string; round?: boolean }
  | { type: 'seating'; spec: SeatingSpec; y: number; tiers?: TierSpec; color?: string }
  | { type: 'proscenium'; a: Vec2; b: Vec2; y: number; height: number; depth: number; curtain?: string; color?: string; top: 'flat' | 'round' }
  | { type: 'organ'; at: Vec2; facing: Vec2; y: number; width: number; height: number; color?: string }
  | { type: 'counter'; a: Vec2; b: Vec2; y: number; height: number; depth: number; color?: string; top?: string }
  | { type: 'sofa'; at: Vec2; y: number; rot: number; length: number; color?: string }
  | { type: 'displayCase'; at: Vec2; y: number; rot: number; w: number; d: number; h: number; color?: string }
  | { type: 'plaque'; at: Vec2; y: number; facing: Vec2; fact: Fact; w: number; h: number }
  | { type: 'sign'; at: Vec2; y: number; facing: Vec2; text: string; sub?: string; w: number; h: number; color?: string; background?: string }
  | { type: 'artwork'; at: Vec2; y: number; facing: Vec2; w: number; h: number; title: string; credit?: string; palette?: string[]; seed: number }
  | { type: 'box'; at: Vec2; y: number; rot: number; w: number; d: number; h: number; color: string; mat?: WallKind | FloorKind }
  | { type: 'rug'; shape: Vec2[]; y: number; color: string; color2?: string }
  | { type: 'plant'; at: Vec2; y: number; size: number }
  | { type: 'rail'; a: Vec2; b: Vec2; y: number; height: number; style: 'balusters' | 'solid' | 'metal'; color?: string }
  | { type: 'custom'; id: number };

/** A part as recorded: which space it belongs to (for lighting / culling) and its data. */
export interface PartRec { space: string; spec: PartSpec }

export interface LightRec {
  /** World position. */
  x: number; y: number; z: number;
  color: string;
  /** three.js candela-ish intensity for a decay-2 point light. */
  intensity: number;
  range: number;
  space: string;
  kind: 'warm' | 'cool';
}

// ------------------------------------------------------------------ compiled layout
export interface Cut {
  edge: number;
  /** Interval along the edge (metres from pts[edge]). */
  s0: number; s1: number;
  /** Relative to the space floor. */
  bottom: number; top: number;
  shape: 'flat' | 'round' | 'pointed';
  kind: 'door' | 'window' | 'arch';
  opening: string;
}

export interface SpaceRec {
  id: string; name: string; floor: number; y: number; height: number;
  pts: Vec2[]; round?: { cx: number; cz: number; r: number };
  edges: EdgeKind[];
  floorMat: FloorSpec; wallMat: WallSpec; wainscot?: WainscotSpec; ceiling: CeilingSpec;
  wallT: number;
  tiers?: TierSpec;
  facts: Fact[];
  hud: boolean;
  light: number;
  cuts: Cut[];
}

export interface OpeningRec {
  id: string; kind: 'door' | 'window' | 'arch';
  spaces: string[]; at: Vec2; width: number; height: number; sill: number; top: 'flat' | 'round' | 'pointed';
  frame?: string; leaves?: boolean | string;
  glass?: 'clear' | 'leaded' | 'stained'; shaft?: boolean; palette?: string[];
}

export interface StairRec {
  id: string; from: string; to: string; kind: 'stair' | 'ramp';
  start: Vec2; dir: Vec2; width: number; length: number; steps: number;
  baseY: number; topY: number;
  rails: 'both' | 'left' | 'right' | 'none'; style: 'stone' | 'marble' | 'wood' | 'concrete'; balustrade: 'balusters' | 'solid' | 'metal'; color?: string;
}

/** Axis-aligned or rotated solid box (furniture, columns as boxes ...) used for collision. */
export interface SolidRec { pts: Vec2[]; bottom: number; top: number; tag: string; space: string }

export interface ClassroomDoorRec {
  classroom: Classroom;
  space: string;
  /** Door centre on the wall. */
  at: Vec2;
  /** Unit vector from the door into the space (the side the player stands on). */
  normal: Vec2;
  y: number;
  floor: number;
}

export interface EntranceRec {
  space: string; at: Vec2; inward: Vec2; y: number; label: string;
  /** Building.entrances indices that lead here (empty: assigned by order / nearest). */
  entrances: number[];
  width: number;
}

export interface SpotRec { space: string; at: Vec2; y: number; yaw: number }

export interface SignatureLayout {
  key: string;
  buildingId: string;
  title: string;
  summary?: string;
  sources: { label: string; url: string }[];
  floorLabels: Record<number, string>;
  spaces: SpaceRec[];
  openings: OpeningRec[];
  stairs: StairRec[];
  parts: PartRec[];
  solids: SolidRec[];
  lights: LightRec[];
  doors: ClassroomDoorRec[];
  entrances: EntranceRec[];
  lifts: SpotRec[];
  /** Plaques the player can read with E. */
  plaques: { space: string; at: Vec2; y: number; fact: Fact }[];
  /** Classrooms the building should expose (for validation). */
  classrooms: Classroom[];
  /** Problems found while authoring (bad edge references ...). validate() reports them. */
  authorErrors: string[];
  /** Escape-hatch builders (browser only), indexed by PartSpec 'custom'.id. */
  custom: Array<(kit: unknown) => unknown>;
}
