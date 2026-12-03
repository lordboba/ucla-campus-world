// Walk-in gym interiors: the John Wooden Center (way/422876578, Bruin Plaza) and the Bruin Fitness Center (BFit) on
// the street level of Carnesale Commons under Bruin Plate (way/1083630084, on the Hill).
//
// Three parts, top to bottom:
//   1. PURE LAYOUT DATA (GYM_LAYOUTS): zones, partition walls, equipment, signs, interaction spots and exits in local
//      metres (x east, z south, origin at the north-west inner corner, floor at y = 0). No three.js is needed to read
//      it; tests/gymInteriors.test.ts checks zones, overlaps, exits, bounds and walkability.
//   2. FACADE HELPERS: where the street doors go, derived from the building outlines of ucla.json (nothing hard-coded):
//      woodenPlazaDoor() uses the same rule as the exterior model (landmarks/johnWooden.ts: the longest south-facing
//      edge, 35 % along it, where its colonnade, steps and fascia sign are), bfitStorefrontDoor() the longest free
//      street edge of Carnesale Commons that is neither a party wall nor the edge of the mapped dorm entrance.
//   3. THREE.JS: GymScene (one GameScene per layout; repeated equipment is instanced, one InstancedMesh per part)
//      and buildBfitStorefront() (the "BRUIN FITNESS CENTER" glass garage door front on the exterior).
//
// SCALE: the layouts are game-scale approximations. Real floor plans of both buildings are not public (see the dossier
// data/interiors/refs/wooden.json "unknowns"); BFit is about 14,000 sq ft (~1,300 m2) and is modelled as one 42 x 30 m
// open floor. The Wooden Center's named spaces (Collins Court, the Rock Wall, the weight and cardio rooms on the west
// side, Pardee Gym, the Blue & Gold studio) are real; their sizes, the corridor (concourse) widths and how they connect
// are approximations.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Building, XZ } from '../../../shared/types.ts';
import type { GameScene, SceneBounds } from '../core/sceneManager.ts';
import type { Interactable, InteractionSystem } from '../player/interaction.ts';
import { CollisionGrid } from '../world/collision.ts';
import { canvasTexture } from './_rooms_util.ts';

// =====================================================================================================================
// 1. Layout data
// =====================================================================================================================

export type GymId = 'wooden' | 'bfit';

/** Axis-aligned rectangle in local metres. */
export interface GymRect { x0: number; z0: number; x1: number; z1: number }

export interface GymZone {
  id: string;
  name: string;
  rect: GymRect;
  /** Floor finish colour. */
  floor: number;
  /** false: a frontage only (seen through glass, not walked into). */
  walkIn: boolean;
}

/** A partition or glazed screen: a thin box along one axis from (x0, z0) to (x1, z1). */
export interface GymWall { x0: number; z0: number; x1: number; z1: number; h: number; glass?: boolean }

export type GymEquipKind =
  | 'treadmill' | 'bike' | 'elliptical' | 'squatRack' | 'platform' | 'dumbbellRack' | 'bench' | 'selectorized'
  | 'frontDesk' | 'lockerBank' | 'stretchMat' | 'foamRollerRack' | 'rig' | 'plyoBox'
  | 'climbWall' | 'crashPad' | 'hoop' | 'bleacher' | 'badmintonNet';

export interface EquipSize {
  /** Width across the user (local x) and depth (local z) in metres; height to the top. */
  w: number; d: number; h: number;
  /** Blocks the player. */
  solid: boolean;
}

export const EQUIP_SIZE: Readonly<Record<GymEquipKind, EquipSize>> = {
  treadmill: { w: 0.9, d: 2.1, h: 1.5, solid: true },
  bike: { w: 0.6, d: 1.3, h: 1.2, solid: true },
  elliptical: { w: 0.8, d: 1.9, h: 1.7, solid: true },
  squatRack: { w: 2.2, d: 1.6, h: 2.4, solid: true },
  platform: { w: 2.5, d: 2.5, h: 0.5, solid: true },
  dumbbellRack: { w: 4.5, d: 0.9, h: 1.0, solid: true },
  bench: { w: 0.6, d: 1.4, h: 0.5, solid: true },
  selectorized: { w: 1.4, d: 1.9, h: 2.0, solid: true },
  frontDesk: { w: 5.0, d: 1.1, h: 1.1, solid: true },
  lockerBank: { w: 2.4, d: 0.55, h: 2.0, solid: true },
  stretchMat: { w: 2.0, d: 1.0, h: 0.03, solid: false },
  foamRollerRack: { w: 1.5, d: 0.5, h: 1.2, solid: true },
  rig: { w: 5.5, d: 1.5, h: 2.6, solid: true },
  plyoBox: { w: 0.8, d: 0.6, h: 0.6, solid: true },
  climbWall: { w: 21, d: 1.2, h: 12, solid: true },
  crashPad: { w: 21, d: 4, h: 0.12, solid: false },
  hoop: { w: 1.8, d: 1.4, h: 3.95, solid: true },
  bleacher: { w: 12, d: 4.5, h: 3.0, solid: true },
  badmintonNet: { w: 6.1, d: 0.3, h: 1.55, solid: true },
};

/**
 * One piece of equipment. `turn` = quarter turns of the way it faces: 0 north (-z), 1 west (-x), 2 south (+z),
 * 3 east (+x) (the same sense as the player's yaw: yaw = turn * PI / 2).
 */
export interface GymEquipment { kind: GymEquipKind; x: number; z: number; turn: 0 | 1 | 2 | 3; zone: string }

/** A wall sign (canvas texture); faces `turn` like equipment. */
export interface GymSign { text: string; sub?: string; x: number; y: number; z: number; turn: 0 | 1 | 2 | 3; w: number; bg: string; fg: string }

/** An "E" spot inside: leave through the exit, or a flavour toast. */
export interface GymSpot { id: string; x: number; z: number; prompt: string; action: 'exit' | 'toast'; toast?: string }

/** A painted basketball court (length along z). */
export interface GymCourt { cx: number; cz: number; width: number; length: number }

export interface GymLayout {
  id: GymId;
  title: string;
  /** Host Building.id in ucla.json. */
  buildingId: string;
  /** Chip subtitle and floor label. */
  sub: string;
  floorLabel: string;
  width: number; depth: number; height: number;
  spawn: { x: number; z: number; yaw: number };
  /** Doors in the outer shell (on the perimeter). */
  exits: Array<{ id: string; label: string; x: number; z: number }>;
  zones: GymZone[];
  walls: GymWall[];
  equipment: GymEquipment[];
  signs: GymSign[];
  spots: GymSpot[];
  courts: GymCourt[];
  /** BFit: the big glass garage door in the south wall (x range). */
  garageDoor?: { x0: number; x1: number };
  /** BFit: exposed round ducts under the ceiling. */
  ducts: boolean;
  palette: { wall: number; ceiling: number; trim: number; background: number };
}

/** The footprint rectangle of a piece of equipment (rotated by its quarter turns). */
export function equipRect(e: Pick<GymEquipment, 'kind' | 'x' | 'z' | 'turn'>): GymRect {
  const s = EQUIP_SIZE[e.kind];
  const odd = e.turn % 2 === 1;
  const hw = (odd ? s.d : s.w) / 2, hd = (odd ? s.w : s.d) / 2;
  return { x0: e.x - hw, z0: e.z - hd, x1: e.x + hw, z1: e.z + hd };
}

/** The rectangle a wall occupies (walls are 0.3 m thick). */
export const WALL_T = 0.3;
export function wallRect(w: GymWall): GymRect {
  const t = WALL_T / 2;
  return { x0: Math.min(w.x0, w.x1) - (w.x0 === w.x1 ? t : 0), z0: Math.min(w.z0, w.z1) - (w.z0 === w.z1 ? t : 0), x1: Math.max(w.x0, w.x1) + (w.x0 === w.x1 ? t : 0), z1: Math.max(w.z0, w.z1) + (w.z0 === w.z1 ? t : 0) };
}

export function rectsOverlap(a: GymRect, b: GymRect, eps = 1e-6): boolean {
  return a.x0 < b.x1 - eps && b.x0 < a.x1 - eps && a.z0 < b.z1 - eps && b.z0 < a.z1 - eps;
}
export function rectContains(outer: GymRect, inner: GymRect, eps = 1e-6): boolean {
  return inner.x0 >= outer.x0 - eps && inner.x1 <= outer.x1 + eps && inner.z0 >= outer.z0 - eps && inner.z1 <= outer.z1 + eps;
}
export function zoneAt(layout: GymLayout, x: number, z: number): GymZone | null {
  for (const zn of layout.zones) if (x >= zn.rect.x0 && x <= zn.rect.x1 && z >= zn.rect.z0 && z <= zn.rect.z1) return zn;
  return null;
}

const rect = (x0: number, z0: number, x1: number, z1: number): GymRect => ({ x0, z0, x1, z1 });
function row(kind: GymEquipKind, zone: string, turn: 0 | 1 | 2 | 3, x0: number, z: number, n: number, step: number): GymEquipment[] {
  return Array.from({ length: n }, (_, i) => ({ kind, zone, turn, x: Math.round((x0 + i * step) * 100) / 100, z }));
}
function col(kind: GymEquipKind, zone: string, turn: 0 | 1 | 2 | 3, x: number, z0: number, n: number, step: number): GymEquipment[] {
  return Array.from({ length: n }, (_, i) => ({ kind, zone, turn, x, z: Math.round((z0 + i * step) * 100) / 100 }));
}

const FLOOR = {
  hardwood: 0xc99a62,
  rubber: 0x2b2d31,
  rubberBlue: 0x24364f,
  concrete: 0x9c9a95,
  sealedConcrete: 0x8e8c88,
  terrazzo: 0xc9c2b4,
  turf: 0x3f7a3a,
  sprung: 0xb98d5c,
  pad: 0x2f5f9e,
};

// ---------------------------------------------------------------- Bruin Fitness Center (BFit)
// One open, industrial floor (exposed concrete, overhead ducts) around a north-south central spine from the entry.
// FitWell front desk and lockers by the entry, the Cardio Zone along the glass garage door, Strength / Free Weights
// behind it, Selectorized Machines and Stretching / Functional on the west side.
const BFIT: GymLayout = {
  id: 'bfit',
  title: 'Bruin Fitness Center (BFit)',
  buildingId: 'way/1083630084',
  sub: 'Carnesale Commons · under Bruin Plate',
  floorLabel: 'Street Level',
  width: 42, depth: 30, height: 6.5,
  spawn: { x: 19, z: 28.4, yaw: 0 },
  exits: [{ id: 'street', label: 'Exit to the Hill', x: 19, z: 30 }],
  zones: [
    { id: 'spine', name: 'Central Spine', rect: rect(17, 0, 21, 30), floor: FLOOR.sealedConcrete, walkIn: true },
    { id: 'fitwell', name: 'FitWell Front Desk & Lockers', rect: rect(0, 22, 17, 30), floor: FLOOR.concrete, walkIn: true },
    { id: 'selectorized', name: 'Selectorized Machines', rect: rect(0, 11, 17, 22), floor: FLOOR.rubberBlue, walkIn: true },
    { id: 'stretch', name: 'Stretching & Functional', rect: rect(0, 0, 17, 11), floor: FLOOR.turf, walkIn: true },
    { id: 'cardio', name: 'Cardio Zone', rect: rect(21, 19, 42, 30), floor: FLOOR.rubber, walkIn: true },
    { id: 'strength', name: 'Strength & Free Weights', rect: rect(21, 0, 42, 19), floor: FLOOR.rubber, walkIn: true },
  ],
  walls: [],
  equipment: [
    { kind: 'frontDesk', zone: 'fitwell', turn: 3, x: 15.6, z: 25.5 },
    ...col('lockerBank', 'fitwell', 3, 0.6, 23.4, 3, 2.5),
    { kind: 'bench', zone: 'fitwell', turn: 0, x: 3, z: 26 },
    ...row('treadmill', 'cardio', 2, 22.4, 27.6, 12, 1.6),
    ...row('elliptical', 'cardio', 2, 22.4, 24.4, 12, 1.6),
    ...row('bike', 'cardio', 2, 22.4, 21.2, 12, 1.6),
    ...row('squatRack', 'strength', 2, 23.5, 1.4, 5, 3.5),
    ...row('platform', 'strength', 0, 23.5, 5.5, 5, 3.5),
    ...col('dumbbellRack', 'strength', 1, 41.2, 10.5, 2, 5.1),
    ...row('bench', 'strength', 0, 25, 10, 4, 3.5),
    ...row('bench', 'strength', 0, 25, 13.6, 4, 3.5),
    ...row('selectorized', 'selectorized', 0, 2, 13.4, 5, 3),
    ...row('selectorized', 'selectorized', 0, 2, 18.6, 5, 3),
    { kind: 'rig', zone: 'stretch', turn: 2, x: 12.5, z: 1.2 },
    ...row('stretchMat', 'stretch', 0, 2.2, 2.4, 2, 2.8),
    ...row('stretchMat', 'stretch', 0, 2.2, 4.4, 2, 2.8),
    ...row('stretchMat', 'stretch', 0, 2.2, 6.4, 2, 2.8),
    { kind: 'foamRollerRack', zone: 'stretch', turn: 0, x: 1.2, z: 9.6 },
    ...row('plyoBox', 'stretch', 0, 11, 6, 3, 1.2),
  ],
  signs: [
    { text: 'BRUIN FITNESS CENTER', sub: 'BFIT · UCLA RECREATION', x: 19, y: 4.6, z: 0.35, turn: 2, w: 6.5, bg: '#1d2328', fg: '#ffd100' },
    { text: 'FITWELL', sub: 'FRONT DESK · LOCKERS', x: 8.5, y: 3.4, z: 29.65, turn: 0, w: 4.2, bg: '#2774ae', fg: '#ffffff' },
    { text: 'CARDIO ZONE', sub: 'TREADMILLS · BIKES · ELLIPTICALS', x: 41.65, y: 3.6, z: 25, turn: 1, w: 5, bg: '#1d2328', fg: '#ffd100' },
    { text: 'STRENGTH & FREE WEIGHTS', sub: 'RACKS · PLATFORMS · DUMBBELLS', x: 31.5, y: 3.8, z: 0.35, turn: 2, w: 6.5, bg: '#1d2328', fg: '#ffd100' },
    { text: 'SELECTORIZED MACHINES', x: 0.35, y: 3.4, z: 16.5, turn: 3, w: 5.5, bg: '#2774ae', fg: '#ffffff' },
    { text: 'STRETCHING & FUNCTIONAL', x: 5.5, y: 3.4, z: 0.35, turn: 2, w: 5.5, bg: '#2774ae', fg: '#ffffff' },
  ],
  spots: [
    { id: 'exit', x: 19, z: 29.2, prompt: 'Exit Bruin Fitness Center', action: 'exit' },
    { id: 'desk', x: 17.3, z: 25.5, prompt: 'Check in at the FitWell desk', action: 'toast', toast: 'BruinCard scanned at FitWell. Welcome to BFit!' },
    { id: 'lockers', x: 1.7, z: 24.8, prompt: 'Grab a day locker', action: 'toast', toast: 'You stash your backpack in a day locker and pocket the key.' },
    { id: 'cardio', x: 31, z: 22.65, prompt: 'Ride a bike by the glass garage door', action: 'toast', toast: 'Twenty minutes on the bike with a view of the Hill through the garage door glass.' },
    { id: 'squat', x: 30.5, z: 3.2, prompt: 'Squat in a power rack', action: 'toast', toast: 'You rack the bar after a clean set of five. Re-rack your plates!' },
    { id: 'machines', x: 8, z: 16, prompt: 'Work the selectorized machines', action: 'toast', toast: 'You pin the stack, adjust the seat and knock out three sets.' },
    { id: 'stretch', x: 8, z: 8.2, prompt: 'Stretch and foam roll', action: 'toast', toast: 'A few minutes on the mats and a foam roller. Your legs thank you.' },
  ],
  courts: [],
  garageDoor: { x0: 24, x1: 39 },
  ducts: true,
  palette: { wall: 0xa7a49e, ceiling: 0x3a3d42, trim: 0xffd100, background: 0x2a2d31 },
};

// ---------------------------------------------------------------- John Wooden Center
// Entry from Bruin Plaza into the lobby (south), a concourse running east-west behind it, Collins Court (two hardwood
// courts with bleachers) to the north-east, the west wing (Rock Wall, weight room, cardio: the dossier puts the weight
// and cardio rooms on the west side), and the Pardee Gym and Blue & Gold studio frontages either side of the lobby.
const WOODEN: GymLayout = {
  id: 'wooden',
  title: 'John Wooden Center',
  buildingId: 'way/422876578',
  sub: 'Bruin Plaza · UCLA Recreation',
  floorLabel: 'Level 1',
  width: 64, depth: 50, height: 13,
  spawn: { x: 32, z: 48.3, yaw: 0 },
  exits: [{ id: 'bruin-plaza', label: 'Exit to Bruin Plaza', x: 32, z: 50 }],
  zones: [
    { id: 'rock-wall', name: 'Rock Wall', rect: rect(0, 0, 23, 10), floor: FLOOR.rubberBlue, walkIn: true },
    { id: 'weight-room', name: 'Weight Room', rect: rect(0, 10, 23, 22), floor: FLOOR.rubber, walkIn: true },
    { id: 'cardio', name: 'Cardio Room', rect: rect(0, 22, 23, 34), floor: FLOOR.rubber, walkIn: true },
    { id: 'collins-court', name: 'Collins Court', rect: rect(23, 0, 64, 34), floor: FLOOR.hardwood, walkIn: true },
    { id: 'concourse', name: 'Concourse', rect: rect(0, 34, 64, 39), floor: FLOOR.terrazzo, walkIn: true },
    { id: 'blue-gold-studio', name: 'Blue & Gold Studio', rect: rect(0, 39, 20, 50), floor: FLOOR.sprung, walkIn: false },
    { id: 'lobby', name: 'Lobby', rect: rect(20, 39, 44, 50), floor: FLOOR.terrazzo, walkIn: true },
    { id: 'pardee-gym', name: 'Pardee Gym', rect: rect(44, 39, 64, 50), floor: FLOOR.hardwood, walkIn: false },
  ],
  walls: [
    // Collins Court's west wall (to the west wing)
    { x0: 23, z0: 0, x1: 23, z1: 34, h: 8 },
    // north side of the concourse: west wing door (x 8..14), Collins Court doors (x 38..42 and 57..61)
    { x0: 0, z0: 34, x1: 8, z1: 34, h: 6 },
    { x0: 14, z0: 34, x1: 23, z1: 34, h: 6 },
    { x0: 23, z0: 34, x1: 38, z1: 34, h: 8 },
    { x0: 42, z0: 34, x1: 57, z1: 34, h: 8 },
    { x0: 61, z0: 34, x1: 64, z1: 34, h: 8 },
    // the studio and Pardee Gym frontages: glass onto the concourse, solid to the lobby
    { x0: 0, z0: 39, x1: 20, z1: 39, h: 5, glass: true },
    { x0: 44, z0: 39, x1: 64, z1: 39, h: 5, glass: true },
    { x0: 20, z0: 39, x1: 20, z1: 50, h: 6 },
    { x0: 44, z0: 39, x1: 44, z1: 50, h: 6 },
  ],
  equipment: [
    { kind: 'climbWall', zone: 'rock-wall', turn: 2, x: 11.5, z: 0.9 },
    { kind: 'crashPad', zone: 'rock-wall', turn: 0, x: 11.5, z: 3.6 },
    ...row('squatRack', 'weight-room', 2, 3, 11.4, 5, 4),
    { kind: 'dumbbellRack', zone: 'weight-room', turn: 3, x: 0.9, z: 17 },
    ...row('bench', 'weight-room', 0, 6, 15.5, 4, 4),
    ...row('bench', 'weight-room', 0, 6, 19, 4, 4),
    ...row('treadmill', 'cardio', 0, 2, 24.2, 12, 1.6),
    ...row('elliptical', 'cardio', 0, 2, 27.6, 12, 1.6),
    ...row('bike', 'cardio', 0, 2, 30.8, 12, 1.6),
    { kind: 'hoop', zone: 'collins-court', turn: 2, x: 32, z: 1.5 },
    { kind: 'hoop', zone: 'collins-court', turn: 0, x: 32, z: 32.5 },
    { kind: 'hoop', zone: 'collins-court', turn: 2, x: 49, z: 1.5 },
    { kind: 'hoop', zone: 'collins-court', turn: 0, x: 49, z: 32.5 },
    { kind: 'bleacher', zone: 'collins-court', turn: 1, x: 61.2, z: 10 },
    { kind: 'bleacher', zone: 'collins-court', turn: 1, x: 61.2, z: 24 },
    { kind: 'frontDesk', zone: 'lobby', turn: 1, x: 40.5, z: 44.5 },
    ...row('stretchMat', 'blue-gold-studio', 0, 3, 43, 5, 3),
    ...row('stretchMat', 'blue-gold-studio', 0, 3, 46, 5, 3),
    { kind: 'badmintonNet', zone: 'pardee-gym', turn: 0, x: 50, z: 44.5 },
    { kind: 'badmintonNet', zone: 'pardee-gym', turn: 0, x: 58, z: 44.5 },
  ],
  signs: [
    { text: 'JOHN WOODEN CENTER', sub: 'UCLA RECREATION', x: 20.2, y: 4.2, z: 44.5, turn: 3, w: 6.5, bg: '#2774ae', fg: '#ffd100' },
    { text: 'PYRAMID OF SUCCESS', sub: 'COACH JOHN WOODEN', x: 43.8, y: 3.6, z: 44.5, turn: 1, w: 5, bg: '#1d2a3a', fg: '#ffd100' },
    { text: 'COLLINS COURT', sub: 'BASKETBALL · VOLLEYBALL · BADMINTON', x: 49.5, y: 4.2, z: 34.2, turn: 2, w: 6.5, bg: '#2774ae', fg: '#ffd100' },
    { text: 'ROCK WALL', x: 22.8, y: 6, z: 5, turn: 1, w: 5, bg: '#1d2a3a', fg: '#ffd100' },
    { text: 'WEIGHT ROOM', x: 22.8, y: 3.6, z: 16, turn: 1, w: 5, bg: '#1d2a3a', fg: '#ffd100' },
    { text: 'CARDIO', x: 22.8, y: 3.6, z: 28, turn: 1, w: 4, bg: '#1d2a3a', fg: '#ffd100' },
    { text: 'PARDEE GYM', x: 54, y: 3.8, z: 38.8, turn: 0, w: 4.5, bg: '#2774ae', fg: '#ffffff' },
    { text: 'BLUE & GOLD STUDIO', x: 10, y: 3.8, z: 38.8, turn: 0, w: 5.5, bg: '#2774ae', fg: '#ffd100' },
  ],
  spots: [
    { id: 'exit', x: 32, z: 49.2, prompt: 'Exit to Bruin Plaza', action: 'exit' },
    { id: 'desk', x: 38.6, z: 44.5, prompt: 'Check in with your BruinCard', action: 'toast', toast: 'BruinCard scanned. Welcome to the John Wooden Center!' },
    { id: 'climb', x: 11.5, z: 7, prompt: 'Climb the Rock Wall', action: 'toast', toast: 'You tie in, chalk up and top out at the anchors. Lowering off slowly.' },
    { id: 'court', x: 32, z: 17, prompt: 'Shoot free throws on Collins Court', action: 'toast', toast: 'Swish. Seven out of ten from the line on Collins Court.' },
    { id: 'weights', x: 12, z: 17.2, prompt: 'Lift in the weight room', action: 'toast', toast: 'Bench, rows and curls. A solid session in the weight room.' },
    { id: 'cardio', x: 11, z: 33, prompt: 'Hop on a treadmill', action: 'toast', toast: 'A quick two miles on the treadmill. Every treadmill here is taken at 5 pm.' },
    { id: 'pardee', x: 54, z: 38, prompt: 'Look into Pardee Gym', action: 'toast', toast: 'Pardee Gym: a club badminton meet is on. You watch a rally through the glass.' },
    { id: 'studio', x: 10, z: 38, prompt: 'Look into the Blue & Gold studio', action: 'toast', toast: 'A GroupX class is mid-session in the Blue & Gold studio. Next class starts on the hour.' },
  ],
  courts: [
    { cx: 32, cz: 17, width: 15, length: 28 },
    { cx: 49, cz: 17, width: 15, length: 28 },
  ],
  ducts: false,
  palette: { wall: 0xd9cfbb, ceiling: 0xe7e3da, trim: 0x2774ae, background: 0x9fb4c8 },
};

export const GYM_LAYOUTS: Readonly<Record<GymId, GymLayout>> = { wooden: WOODEN, bfit: BFIT };

// =====================================================================================================================
// 2. Facade helpers (street doors from the map data)
// =====================================================================================================================

export const WOODEN_BUILDING_ID = WOODEN.buildingId;
export const BFIT_BUILDING_ID = BFIT.buildingId;

/** A street door on a building outline: the point on the facade and the outward normal. */
export interface GymDoor { x: number; z: number; nx: number; nz: number; edge: number }

function pointInRing(x: number, z: number, ring: ReadonlyArray<XZ>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

interface Edge { i: number; ax: number; az: number; bx: number; bz: number; len: number; tx: number; tz: number; nx: number; nz: number }
function edgesOf(ring: ReadonlyArray<XZ>): Edge[] {
  const out: Edge[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const tx = dx / len, tz = dz / len;
    let nx = tz, nz = -tx;
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    if (pointInRing(mx + nx * 0.25, mz + nz * 0.25, ring)) { nx = -nx; nz = -nz; }
    out.push({ i, ax: a[0], az: a[1], bx: b[0], bz: b[1], len, tx, tz, nx, nz });
  }
  return out;
}

/**
 * The Wooden Center's Bruin Plaza entry: the edge the exterior model (landmarks/johnWooden.ts) puts its entry
 * colonnade, steps and "JOHN WOODEN CENTER" fascia sign on (the longest south-facing edge, max nz * length) at 35 %
 * of its length.
 */
export function woodenPlazaDoor(b: Pick<Building, 'footprint'>): GymDoor | null {
  let best: Edge | null = null;
  for (const e of edgesOf(b.footprint)) if (!best || e.nz * e.len > best.nz * best.len) best = e;
  if (!best) return null;
  const u = best.len * 0.35;
  return { x: best.ax + best.tx * u, z: best.az + best.tz * u, nx: best.nx, nz: best.nz, edge: best.i };
}

/**
 * BFit's street front on Carnesale Commons: the longest edge (>= 8 m) whose outside is not another building (a party
 * wall, e.g. the side shared with Sproul Hall) and that does not carry a mapped entrance (the dorm door stays its own),
 * at its midpoint.
 */
export function bfitStorefrontDoor(b: Pick<Building, 'footprint' | 'entrances'>, others: ReadonlyArray<Pick<Building, 'id' | 'footprint'>>): GymDoor | null {
  const edges = edgesOf(b.footprint);
  const nearEdge = (p: XZ): number => {
    let bi = -1, bd = Infinity;
    for (const e of edges) {
      const t = Math.max(0, Math.min(e.len, (p[0] - e.ax) * e.tx + (p[1] - e.az) * e.tz));
      const d = Math.hypot(e.ax + e.tx * t - p[0], e.az + e.tz * t - p[1]);
      if (d < bd) { bd = d; bi = e.i; }
    }
    return bi;
  };
  const doorEdges = new Set((b.entrances ?? []).map(nearEdge));
  const outside = (x: number, z: number): boolean => {
    for (const o of others) {
      if (o.footprint === b.footprint || o.footprint.length < 3) continue;
      if (pointInRing(x, z, o.footprint)) return false;
    }
    return true;
  };
  let best: Edge | null = null;
  for (const e of edges) {
    if (e.len < 8 || doorEdges.has(e.i)) continue;
    const mx = (e.ax + e.bx) / 2, mz = (e.az + e.bz) / 2;
    if (!outside(mx + e.nx * 1.5, mz + e.nz * 1.5) || !outside(mx + e.nx * 4, mz + e.nz * 4)) continue;
    if (!best || e.len > best.len) best = e;
  }
  if (!best) return null;
  return { x: (best.ax + best.bx) / 2, z: (best.az + best.bz) / 2, nx: best.nx, nz: best.nz, edge: best.i };
}

// =====================================================================================================================
// 3. three.js
// =====================================================================================================================

type Shape = 'box' | 'cyl' | 'torus';
interface Part { shape?: Shape; size: [number, number, number]; color: number; at: Array<[number, number, number]>; emissive?: number }

const C = {
  steel: 0x2a2d33, chrome: 0xb8bec6, black: 0x16171a, console: 0x0e1520, screen: 0x3fb4ff, red: 0xb3262a, blue: 0x2774ae,
  gold: 0xffd100, wood: 0xc8a272, lightWood: 0xd8bb8a, rubber: 0x1c1d20, white: 0xf2f2f0, orange: 0xe8742a, mat: 0x2f6aa8,
  locker: 0x2f4f7a, desk: 0xe9e6df, pad: 0x2f5f9e, grey: 0x6a6e75, glassNet: 0xeeeeee,
};

/** Parts of each kind in its local frame (faces -z; origin at floor centre). */
const PARTS: Readonly<Record<Exclude<GymEquipKind, 'climbWall'>, Part[]>> = {
  treadmill: [
    { size: [0.85, 0.22, 2.0], color: C.black, at: [[0, 0.11, 0.05]] },
    { size: [0.06, 1.2, 0.06], color: C.steel, at: [[-0.38, 0.7, -0.85], [0.38, 0.7, -0.85]] },
    { size: [0.8, 0.35, 0.16], color: C.console, at: [[0, 1.35, -0.92]], emissive: 0x0a2a44 },
  ],
  bike: [
    { size: [0.5, 0.12, 1.2], color: C.black, at: [[0, 0.06, 0]] },
    { size: [0.1, 0.85, 0.1], color: C.steel, at: [[0, 0.5, 0.25], [0, 0.6, -0.45]] },
    { size: [0.3, 0.08, 0.35], color: C.black, at: [[0, 0.95, 0.25]] },
    { size: [0.5, 0.08, 0.12], color: C.chrome, at: [[0, 1.12, -0.5]] },
  ],
  elliptical: [
    { size: [0.6, 0.2, 1.8], color: C.steel, at: [[0, 0.1, 0]] },
    { size: [0.5, 0.6, 0.5], color: C.grey, at: [[0, 0.45, -0.65]] },
    { size: [0.05, 1.3, 0.05], color: C.chrome, at: [[-0.3, 1.0, -0.4], [0.3, 1.0, -0.4]] },
    { size: [0.5, 0.3, 0.12], color: C.console, at: [[0, 1.5, -0.75]], emissive: 0x0a2a44 },
  ],
  squatRack: [
    { size: [0.08, 2.4, 0.08], color: C.steel, at: [[-0.6, 1.2, -0.6], [0.6, 1.2, -0.6], [-0.6, 1.2, 0.6], [0.6, 1.2, 0.6]] },
    { size: [1.3, 0.08, 0.08], color: C.steel, at: [[0, 2.36, -0.6], [0, 2.36, 0.6]] },
    { shape: 'cyl', size: [0.03, 2.2, 0.03], color: C.chrome, at: [[0, 1.4, -0.45]] },
    { shape: 'cyl', size: [0.23, 0.06, 0.23], color: C.black, at: [[-0.9, 1.4, -0.45], [0.9, 1.4, -0.45]] },
  ],
  platform: [
    { size: [1.2, 0.06, 2.5], color: C.lightWood, at: [[0, 0.03, 0]] },
    { size: [0.65, 0.06, 2.5], color: C.rubber, at: [[-0.93, 0.03, 0], [0.93, 0.03, 0]] },
    { shape: 'cyl', size: [0.03, 2.2, 0.03], color: C.chrome, at: [[0, 0.23, 0]] },
    { shape: 'cyl', size: [0.225, 0.07, 0.225], color: C.red, at: [[-0.85, 0.23, 0], [0.85, 0.23, 0]] },
  ],
  dumbbellRack: [
    { size: [4.4, 0.7, 0.8], color: C.steel, at: [[0, 0.35, 0]] },
    { size: [4.2, 0.15, 0.18], color: C.chrome, at: [[0, 0.78, -0.2], [0, 0.95, 0.2]] },
  ],
  bench: [
    { size: [0.32, 0.1, 1.3], color: C.black, at: [[0, 0.45, 0]] },
    { size: [0.5, 0.4, 0.08], color: C.steel, at: [[0, 0.2, -0.55], [0, 0.2, 0.55]] },
  ],
  selectorized: [
    { size: [1.3, 0.1, 1.8], color: C.steel, at: [[0, 0.05, 0]] },
    { size: [0.5, 2.0, 0.35], color: C.grey, at: [[0, 1.0, 0.7]] },
    { size: [0.55, 0.12, 0.6], color: C.blue, at: [[0, 0.5, -0.2]] },
    { size: [0.55, 0.7, 0.1], color: C.blue, at: [[0, 0.9, 0.12]] },
    { size: [1.2, 0.06, 0.06], color: C.chrome, at: [[0, 1.4, -0.4]] },
  ],
  frontDesk: [
    { size: [5.0, 1.05, 1.0], color: C.desk, at: [[0, 0.525, 0]] },
    { size: [5.1, 0.05, 1.15], color: C.steel, at: [[0, 1.075, 0]] },
    { size: [3.0, 0.5, 0.02], color: C.blue, at: [[0, 0.6, -0.51]] },
  ],
  lockerBank: [
    { size: [2.4, 2.0, 0.5], color: C.locker, at: [[0, 1.0, 0]] },
    { size: [2.38, 0.05, 0.02], color: C.gold, at: [[0, 1.6, -0.26]] },
  ],
  stretchMat: [{ size: [2.0, 0.03, 1.0], color: C.mat, at: [[0, 0.015, 0]] }],
  foamRollerRack: [
    { size: [1.5, 1.2, 0.5], color: C.steel, at: [[0, 0.6, 0]] },
    { shape: 'cyl', size: [0.08, 0.45, 0.08], color: C.orange, at: [[-0.5, 0.9, -0.15], [0, 0.9, -0.15], [0.5, 0.9, -0.15]] },
  ],
  rig: [
    { size: [0.09, 2.6, 0.09], color: C.black, at: [[-2.7, 1.3, -0.7], [0, 1.3, -0.7], [2.7, 1.3, -0.7], [-2.7, 1.3, 0.7], [0, 1.3, 0.7], [2.7, 1.3, 0.7]] },
    { size: [5.5, 0.09, 0.09], color: C.gold, at: [[0, 2.55, -0.7], [0, 2.55, 0.7]] },
  ],
  plyoBox: [{ size: [0.8, 0.6, 0.6], color: C.blue, at: [[0, 0.3, 0]] }],
  crashPad: [{ size: [21, 0.12, 4], color: C.pad, at: [[0, 0.06, 0]] }],
  hoop: [
    { size: [1.2, 0.6, 1.2], color: C.blue, at: [[0, 0.3, 0.1]] },
    { size: [0.18, 3.3, 0.18], color: C.steel, at: [[0, 1.65, 0.1]] },
    { size: [0.12, 0.12, 0.8], color: C.steel, at: [[0, 3.3, -0.25]] },
    { size: [1.8, 1.05, 0.05], color: C.white, at: [[0, 3.42, -0.65]] },
    { shape: 'torus', size: [0.23, 0.02, 0.23], color: C.orange, at: [[0, 3.05, -0.9]] },
  ],
  bleacher: [
    { size: [12, 0.6, 0.9], color: C.lightWood, at: [[0, 0.3, -1.8]] },
    { size: [12, 1.2, 0.9], color: C.lightWood, at: [[0, 0.6, -0.9]] },
    { size: [12, 1.8, 0.9], color: C.lightWood, at: [[0, 0.9, 0]] },
    { size: [12, 2.4, 0.9], color: C.lightWood, at: [[0, 1.2, 0.9]] },
    { size: [12, 3.0, 0.9], color: C.lightWood, at: [[0, 1.5, 1.8]] },
  ],
  badmintonNet: [
    { size: [0.05, 1.55, 0.05], color: C.steel, at: [[-3.05, 0.775, 0], [3.05, 0.775, 0]] },
    { size: [6.1, 0.76, 0.02], color: C.glassNet, at: [[0, 1.17, 0]] },
  ],
};

function signTexture(s: Pick<GymSign, 'text' | 'sub' | 'bg' | 'fg'>, aspect: number): THREE.CanvasTexture | null {
  const w = 512, h = Math.max(64, Math.round(w / aspect));
  return canvasTexture(w, h, (g) => {
    g.fillStyle = s.bg;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = s.fg;
    g.lineWidth = 5;
    g.strokeRect(6, 6, w - 12, h - 12);
    g.fillStyle = s.fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const big = Math.round(h * (s.sub ? 0.36 : 0.5));
    g.font = `bold ${big}px system-ui, sans-serif`;
    let fit = big;
    while (fit > 12 && g.measureText(s.text).width > w - 40) { fit -= 2; g.font = `bold ${fit}px system-ui, sans-serif`; }
    g.fillText(s.text, w / 2, s.sub ? h * 0.4 : h / 2);
    if (s.sub) {
      g.fillStyle = '#e8edf3';
      g.font = `600 ${Math.round(h * 0.17)}px system-ui, sans-serif`;
      g.fillText(s.sub, w / 2, h * 0.76);
    }
  });
}

/** Thin quads (in the xz plane) along polylines, merged: the court lines. */
function courtLineGeometry(courts: readonly GymCourt[]): THREE.BufferGeometry | null {
  const pos: number[] = [];
  const W = 0.06, Y = 0.012;
  const seg = (ax: number, az: number, bx: number, bz: number): void => {
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1;
    const px = (-dz / len) * W / 2, pz = (dx / len) * W / 2;
    pos.push(ax + px, Y, az + pz, bx + px, Y, bz + pz, bx - px, Y, bz - pz, ax + px, Y, az + pz, bx - px, Y, bz - pz, ax - px, Y, az - pz);
  };
  const poly = (pts: Array<[number, number]>, closed = false): void => {
    for (let i = 0; i + 1 < pts.length; i++) seg(pts[i]![0], pts[i]![1], pts[i + 1]![0], pts[i + 1]![1]);
    if (closed && pts.length > 2) seg(pts[pts.length - 1]![0], pts[pts.length - 1]![1], pts[0]![0], pts[0]![1]);
  };
  const arc = (cx: number, cz: number, r: number, a0: number, a1: number, n = 24): Array<[number, number]> =>
    Array.from({ length: n + 1 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / n; return [cx + Math.cos(a) * r, cz + Math.sin(a) * r] as [number, number]; });
  for (const c of courts) {
    const hx = c.width / 2, hz = c.length / 2;
    poly([[c.cx - hx, c.cz - hz], [c.cx + hx, c.cz - hz], [c.cx + hx, c.cz + hz], [c.cx - hx, c.cz + hz]], true);
    seg(c.cx - hx, c.cz, c.cx + hx, c.cz);
    poly(arc(c.cx, c.cz, 1.8, 0, Math.PI * 2), false);
    for (const s of [-1, 1]) {
      const bz = c.cz + s * hz; // baseline
      const rimZ = bz - s * 1.575;
      // key (4.9 m wide, free-throw line 5.8 m from the baseline) and free-throw circle
      const ftZ = bz - s * 5.8;
      poly([[c.cx - 2.45, bz], [c.cx - 2.45, ftZ], [c.cx + 2.45, ftZ], [c.cx + 2.45, bz]]);
      poly(arc(c.cx, ftZ, 1.8, 0, Math.PI * 2), false);
      // three-point line: straight corners 0.9 m in from the sidelines, arc of 6.75 m round the rim
      const r3 = 6.75, cornerX = hx - 0.9, dzArc = Math.sqrt(Math.max(0, r3 * r3 - cornerX * cornerX));
      const a = Math.atan2(-s * dzArc, cornerX);
      poly([[c.cx - cornerX, bz], [c.cx - cornerX, rimZ - s * dzArc]]);
      poly([[c.cx + cornerX, bz], [c.cx + cornerX, rimZ - s * dzArc]]);
      poly(arc(c.cx, rimZ, r3, a, s > 0 ? Math.PI - a : -Math.PI - a, 32));
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Deterministic 0..1 hash. */
function hash(i: number, salt: number): number {
  const s = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export interface GymSceneStats { meshes: number; instances: number; solids: number }

/** One walk-in gym (a GameScene). */
export class GymScene implements GameScene {
  readonly id: string;
  readonly title: string;
  readonly scene = new THREE.Scene();
  readonly collider = new CollisionGrid(2);
  readonly bounds: SceneBounds;
  readonly stats: GymSceneStats = { meshes: 0, instances: 0, solids: 0 };
  private readonly owner: string;
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private readonly texs: THREE.Texture[] = [];
  private readonly matCache = new Map<string, THREE.MeshStandardMaterial>();

  constructor(
    readonly layout: GymLayout,
    private readonly interactions: InteractionSystem,
    private readonly onExit: () => void,
    private readonly onToast: (msg: string) => void,
  ) {
    this.id = `room:gym:${layout.id}`;
    this.title = layout.title;
    this.owner = `gym:${layout.id}`;
    this.bounds = { minX: 0.4, maxX: layout.width - 0.4, minZ: 0.4, maxZ: layout.depth - 0.4 };
    this.build();
  }

  private mat(color: number, opts: { rough?: number; metal?: number; emissive?: number; transparent?: number } = {}): THREE.MeshStandardMaterial {
    const key = `${color}|${opts.rough ?? 0.7}|${opts.metal ?? 0}|${opts.emissive ?? 0}|${opts.transparent ?? 1}`;
    let m = this.matCache.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color, roughness: opts.rough ?? 0.7, metalness: opts.metal ?? 0,
        emissive: opts.emissive ?? 0x000000, emissiveIntensity: opts.emissive ? 0.8 : 0,
        transparent: (opts.transparent ?? 1) < 1, opacity: opts.transparent ?? 1, depthWrite: (opts.transparent ?? 1) >= 1,
      });
      this.matCache.set(key, m);
      this.mats.push(m);
    }
    return m;
  }
  private basic(color: number): THREE.MeshBasicMaterial {
    const m = new THREE.MeshBasicMaterial({ color });
    this.mats.push(m);
    return m;
  }
  private geo<T extends THREE.BufferGeometry>(g: T): T { this.geos.push(g); return g; }
  private add(o: THREE.Object3D): void {
    this.scene.add(o);
    o.traverse((x) => { if ((x as THREE.Mesh).isMesh) this.stats.meshes++; });
  }
  private solid(r: GymRect, top: number): void {
    this.collider.add([[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]], undefined, 0, top, 0);
    this.stats.solids++;
  }
  private box(w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material): THREE.Mesh {
    const mesh = new THREE.Mesh(this.geo(new THREE.BoxGeometry(w, h, d)), m);
    mesh.position.set(x, y, z);
    this.add(mesh);
    return mesh;
  }

  private build(): void {
    const L = this.layout;
    const W = L.width, D = L.depth, H = L.height;
    this.scene.background = new THREE.Color(L.palette.background);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x6b6f78, L.id === 'bfit' ? 1.15 : 1.35));
    const sun = new THREE.DirectionalLight(0xfff4e0, 0.7);
    sun.position.set(W * 0.3, H * 2, D);
    this.scene.add(sun);

    // floors, one plane per zone
    for (const z of L.zones) {
      const m = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(z.rect.x1 - z.rect.x0, z.rect.z1 - z.rect.z0)), this.mat(z.floor, { rough: z.floor === FLOOR.hardwood ? 0.45 : 0.85 }));
      m.rotation.x = -Math.PI / 2;
      m.position.set((z.rect.x0 + z.rect.x1) / 2, 0, (z.rect.z0 + z.rect.z1) / 2);
      this.add(m);
    }
    // ceiling
    const ceil = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(W, D)), this.mat(L.palette.ceiling, { rough: 0.9 }));
    ceil.rotation.x = Math.PI / 2;
    ceil.position.set(W / 2, H, D / 2);
    this.add(ceil);

    // outer shell (the south wall leaves room for the glass garage door / the entry doors)
    const wallM = this.mat(L.palette.wall, { rough: 0.85 });
    const t = WALL_T;
    this.box(W, H, t, W / 2, H / 2, t / 2, wallM);
    this.box(t, H, D, t / 2, H / 2, D / 2, wallM);
    this.box(t, H, D, W - t / 2, H / 2, D / 2, wallM);
    this.solid({ x0: 0, z0: 0, x1: W, z1: t }, H);
    this.solid({ x0: 0, z0: 0, x1: t, z1: D }, H);
    this.solid({ x0: W - t, z0: 0, x1: W, z1: D }, H);
    this.solid({ x0: 0, z0: D - t, x1: W, z1: D }, H);
    const exit = L.exits[0]!;
    const glassM = this.mat(0x9cc7e0, { rough: 0.1, metal: 0.2, transparent: 0.35 });
    const frameM = this.mat(C.steel, { rough: 0.5, metal: 0.5 });
    const southOpenings: Array<[number, number, 'garage' | 'door']> = [[exit.x - 1.6, exit.x + 1.6, 'door']];
    if (L.garageDoor) southOpenings.push([L.garageDoor.x0, L.garageDoor.x1, 'garage']);
    southOpenings.sort((a, b) => a[0] - b[0]);
    let cx = 0;
    const southSolid = (x0: number, x1: number): void => { if (x1 - x0 > 0.01) this.box(x1 - x0, H, t, (x0 + x1) / 2, H / 2, D - t / 2, wallM); };
    for (const [x0, x1, kind] of southOpenings) {
      southSolid(cx, x0);
      const oh = kind === 'garage' ? Math.min(H - 0.8, 4.6) : 2.8;
      this.box(x1 - x0, H - oh, t, (x0 + x1) / 2, oh + (H - oh) / 2, D - t / 2, wallM);
      this.box(x1 - x0, oh, 0.06, (x0 + x1) / 2, oh / 2, D - t / 2, glassM);
      // mullions: the garage door's horizontal panel rails or the entry door's centre stile
      if (kind === 'garage') {
        const rails: THREE.BufferGeometry[] = [];
        for (let k = 1; k < 5; k++) rails.push(new THREE.BoxGeometry(x1 - x0, 0.08, 0.1).translate((x0 + x1) / 2, (oh * k) / 5, D - t / 2));
        for (let k = 0; k <= 6; k++) rails.push(new THREE.BoxGeometry(0.08, oh, 0.1).translate(x0 + ((x1 - x0) * k) / 6, oh / 2, D - t / 2));
        const merged = mergeGeometries(rails);
        for (const r of rails) r.dispose();
        if (merged) this.add(new THREE.Mesh(this.geo(merged), frameM));
      } else {
        this.box(0.1, oh, 0.12, (x0 + x1) / 2, oh / 2, D - t / 2, frameM);
      }
      cx = x1;
    }
    southSolid(cx, W);
    // trim band
    this.box(W - 0.4, 0.35, 0.05, W / 2, Math.min(3.4, H - 1), t + 0.03, this.mat(L.palette.trim, { rough: 0.5 }));

    // partitions
    for (const w of L.walls) {
      const r = wallRect(w);
      const m = w.glass ? glassM : wallM;
      this.box(r.x1 - r.x0, w.h, r.z1 - r.z0, (r.x0 + r.x1) / 2, w.h / 2, (r.z0 + r.z1) / 2, m);
      if (w.glass) this.box(r.x1 - r.x0, 0.12, r.z1 - r.z0 + 0.04, (r.x0 + r.x1) / 2, w.h, (r.z0 + r.z1) / 2, frameM);
      this.solid(r, w.h);
    }

    // equipment: one InstancedMesh per (kind, part)
    const dummy = new THREE.Object3D(), local = new THREE.Matrix4(), world = new THREE.Matrix4();
    const byKind = new Map<GymEquipKind, GymEquipment[]>();
    for (const e of L.equipment) {
      const list = byKind.get(e.kind) ?? [];
      list.push(e);
      byKind.set(e.kind, list);
      if (EQUIP_SIZE[e.kind].solid) this.solid(equipRect(e), EQUIP_SIZE[e.kind].h);
    }
    const unit: Record<Shape, THREE.BufferGeometry> = {
      box: this.geo(new THREE.BoxGeometry(1, 1, 1)),
      cyl: this.geo(new THREE.CylinderGeometry(1, 1, 1, 12).rotateZ(Math.PI / 2)),
      torus: this.geo(new THREE.TorusGeometry(1, 0.1, 6, 16).rotateX(Math.PI / 2)),
    };
    for (const [kind, items] of byKind) {
      if (kind === 'climbWall') { for (const e of items) this.buildClimbWall(e); continue; }
      for (const p of PARTS[kind]) {
        const shape = p.shape ?? 'box';
        const im = new THREE.InstancedMesh(unit[shape], this.mat(p.color, { rough: p.color === C.chrome ? 0.3 : 0.65, metal: p.color === C.chrome || p.color === C.steel ? 0.6 : 0, emissive: p.emissive }), items.length * p.at.length);
        let n = 0;
        for (const e of items) {
          dummy.position.set(e.x, 0, e.z);
          dummy.rotation.set(0, (e.turn * Math.PI) / 2, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          for (const [ox, oy, oz] of p.at) {
            // a cylinder's size = [radius, length, radius] (axis along local x), a torus' = [radius, tube, radius]
            const sx = shape === 'box' ? p.size[0] : shape === 'cyl' ? p.size[1] : p.size[0];
            const sy = shape === 'box' ? p.size[1] : shape === 'cyl' ? p.size[0] : p.size[0];
            const sz = p.size[2];
            local.compose(new THREE.Vector3(ox, oy, oz), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));
            world.multiplyMatrices(dummy.matrix, local);
            im.setMatrixAt(n++, world);
          }
        }
        im.instanceMatrix.needsUpdate = true;
        im.computeBoundingSphere();
        this.stats.instances += n;
        this.add(im);
      }
    }

    // painted court lines
    const lines = courtLineGeometry(L.courts);
    if (lines) this.add(new THREE.Mesh(this.geo(lines), this.basic(0xf6f3ea)));
    if (L.courts.length) {
      // a blue padded band high on the court walls (dossier: Collins Court) and a centre-court key paint
      const court = L.zones.find((z) => z.id === 'collins-court');
      if (court) {
        const band = this.mat(C.blue, { rough: 0.8 });
        const r = court.rect;
        this.box(r.x1 - r.x0 - 0.6, 1.2, 0.08, (r.x0 + r.x1) / 2, 5.2, r.z0 + t + 0.05, band);
        this.box(0.08, 1.2, r.z1 - r.z0 - 0.6, r.x1 - t - 0.05, 5.2, (r.z0 + r.z1) / 2, band);
      }
    }

    // ducts (BFit: exposed industrial ceiling)
    if (L.ducts) {
      const ducts: THREE.BufferGeometry[] = [];
      for (const z of [7, 15, 24]) ducts.push(new THREE.CylinderGeometry(0.45, 0.45, W - 1, 12).rotateZ(Math.PI / 2).translate(W / 2, H - 0.8, z));
      ducts.push(new THREE.CylinderGeometry(0.6, 0.6, D - 1, 12).rotateX(Math.PI / 2).translate(19, H - 0.9, D / 2));
      const merged = mergeGeometries(ducts);
      for (const d of ducts) d.dispose();
      if (merged) this.add(new THREE.Mesh(this.geo(merged), this.mat(0xb9bcc0, { rough: 0.35, metal: 0.7 })));
      // pendant light bars
      const bars: THREE.BufferGeometry[] = [];
      for (let x = 4; x < W; x += 6) for (let z = 4; z < D; z += 6) bars.push(new THREE.BoxGeometry(2.4, 0.08, 0.25).translate(x, H - 1.6, z));
      const mb = mergeGeometries(bars);
      for (const b of bars) b.dispose();
      if (mb) this.add(new THREE.Mesh(this.geo(mb), this.basic(0xfff6dd)));
    } else {
      const panels: THREE.BufferGeometry[] = [];
      for (let x = 5; x < W; x += 8) for (let z = 5; z < D; z += 8) panels.push(new THREE.BoxGeometry(1.6, 0.06, 1.6).translate(x, H - 0.05, z));
      const mp = mergeGeometries(panels);
      for (const p of panels) p.dispose();
      if (mp) this.add(new THREE.Mesh(this.geo(mp), this.basic(0xfffbef)));
    }

    // signs
    for (const s of L.signs) {
      const h = s.sub ? s.w * 0.28 : s.w * 0.2;
      const tex = signTexture(s, s.w / h);
      if (tex) this.texs.push(tex);
      const m = tex ? new THREE.MeshBasicMaterial({ map: tex }) : new THREE.MeshBasicMaterial({ color: new THREE.Color(s.bg) });
      this.mats.push(m);
      const mesh = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(s.w, h)), m);
      mesh.position.set(s.x, s.y, s.z);
      // a plane faces +z; turn 0 faces -z
      mesh.rotation.y = (s.turn * Math.PI) / 2 + Math.PI;
      this.add(mesh);
    }
  }

  /** The Rock Wall: grey textured panels, angled volumes, instanced coloured holds, top-rope anchors. */
  private buildClimbWall(e: GymEquipment): void {
    const s = EQUIP_SIZE.climbWall;
    const g = new THREE.Group();
    g.position.set(e.x, 0, e.z);
    g.rotation.y = (e.turn * Math.PI) / 2;
    const panel = new THREE.Mesh(this.geo(new THREE.BoxGeometry(s.w, s.h, 0.4)), this.mat(0x8d9096, { rough: 0.95 }));
    panel.position.set(0, s.h / 2, 0.4);
    g.add(panel);
    // overhanging volumes
    const volumes: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 7; k++) {
      const vx = -s.w / 2 + 1.6 + k * 3, vy = 3 + hash(k, 1) * 7;
      volumes.push(new THREE.ConeGeometry(0.9, 0.7, 3).rotateX(-Math.PI / 2).translate(vx, vy, -0.15));
    }
    const mv = mergeGeometries(volumes);
    for (const v of volumes) v.dispose();
    if (mv) g.add(new THREE.Mesh(this.geo(mv), this.mat(0x6c7078, { rough: 0.9 })));
    // holds
    const holdColors = [0xff5fa2, 0xffd23f, 0x3fd46b, 0xe8392f, 0x3f8cff, 0xff8a2b];
    const N = 260;
    const holds = new THREE.InstancedMesh(this.geo(new THREE.IcosahedronGeometry(0.09, 0)), this.mat(0xffffff, { rough: 0.8 }), N);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
    for (let i = 0; i < N; i++) {
      const x = -s.w / 2 + 0.4 + hash(i, 2) * (s.w - 0.8), y = 0.4 + hash(i, 3) * (s.h - 1.2);
      const k = 0.8 + hash(i, 4) * 1.6;
      m4.compose(new THREE.Vector3(x, y, 0.15), q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), hash(i, 5) * 6.28), new THREE.Vector3(k, k * 0.8, 0.6));
      holds.setMatrixAt(i, m4);
      holds.setColorAt(i, col.setHex(holdColors[Math.floor(hash(i, 6) * holdColors.length) % holdColors.length]!));
    }
    holds.instanceMatrix.needsUpdate = true;
    if (holds.instanceColor) holds.instanceColor.needsUpdate = true;
    this.stats.instances += N;
    g.add(holds);
    // top-rope anchors along the top edge, ropes hanging to the pad
    const anchors: THREE.BufferGeometry[] = [], ropes: THREE.BufferGeometry[] = [];
    for (let x = -s.w / 2 + 1.5; x < s.w / 2 - 1; x += 2.5) {
      anchors.push(new THREE.BoxGeometry(0.25, 0.25, 0.5).translate(x, s.h - 0.2, -0.05));
      ropes.push(new THREE.CylinderGeometry(0.015, 0.015, s.h - 0.6, 4).translate(x + 0.15, (s.h - 0.6) / 2 + 0.3, -0.25));
    }
    const ma = mergeGeometries(anchors), mr = mergeGeometries(ropes);
    for (const a of [...anchors, ...ropes]) a.dispose();
    if (ma) g.add(new THREE.Mesh(this.geo(ma), this.mat(0xc0c4ca, { metal: 0.8, rough: 0.3 })));
    if (mr) g.add(new THREE.Mesh(this.geo(mr), this.mat(0xe0e040, { rough: 0.9 })));
    this.add(g);
  }

  enter(): void {
    this.interactions.removeByOwner(this.owner);
    for (const s of this.layout.spots) {
      this.interactions.add({ id: `gym:${this.layout.id}:${s.id}`, kind: 'gymSpot', owner: this.owner, x: s.x, z: s.z, radius: s.action === 'exit' ? 2.2 : 2.4, prompt: s.prompt, data: s });
    }
  }
  exit(): void { this.interactions.removeByOwner(this.owner); }
  update(): void { /* static interior */ }
  groundAt(): number { return 0; }

  handleInteract(target: Interactable): boolean {
    if (target.owner !== this.owner) return false;
    const s = target.data as GymSpot | undefined;
    if (!s) return false;
    if (s.action === 'exit') this.onExit();
    else if (s.toast) this.onToast(s.toast);
    return true;
  }

  dispose(): void {
    this.interactions.removeByOwner(this.owner);
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.texs) t.dispose();
    this.scene.clear();
  }
}

// ---------------------------------------------------------------- BFit storefront (exterior)
export interface StorefrontHandle { group: THREE.Group; dispose(): void }

/**
 * The BFit street front on Carnesale Commons: a board-formed concrete frame round a glass garage door, the entry door
 * and the "BRUIN FITNESS CENTER" sign. `door` is the facade point (bfitStorefrontDoor), `y` the ground there.
 */
export function buildBfitStorefront(door: GymDoor, y: number): StorefrontHandle {
  const g = new THREE.Group();
  g.name = 'gym-storefront:bfit';
  g.position.set(door.x, y, door.z);
  g.rotation.y = Math.atan2(door.nx, door.nz); // local +z = outward
  const geos: THREE.BufferGeometry[] = [], mats: THREE.Material[] = [], texs: THREE.Texture[] = [];
  const box = (w: number, h: number, d: number, x: number, yy: number, z: number, m: THREE.Material): void => {
    const geo = new THREE.BoxGeometry(w, h, d);
    geos.push(geo);
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, yy, z);
    g.add(mesh);
  };
  const concrete = new THREE.MeshStandardMaterial({ color: 0xa9a59c, roughness: 0.9 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x86b4cf, roughness: 0.12, metalness: 0.3, emissive: 0x2a4a5c, emissiveIntensity: 0.4 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x22262c, roughness: 0.5, metalness: 0.6 });
  mats.push(concrete, glass, steel);
  box(10, 4.8, 0.4, 0, 2.4, -0.1, concrete);
  box(6, 3.4, 0.08, -1.4, 1.7, 0.14, glass);
  const rails: THREE.BufferGeometry[] = [];
  for (let k = 1; k < 5; k++) rails.push(new THREE.BoxGeometry(6, 0.07, 0.08).translate(-1.4, (3.4 * k) / 5, 0.2));
  for (let k = 0; k <= 6; k++) rails.push(new THREE.BoxGeometry(0.07, 3.4, 0.08).translate(-4.4 + k, 1.7, 0.2));
  const merged = mergeGeometries(rails);
  for (const r of rails) r.dispose();
  if (merged) { geos.push(merged); g.add(new THREE.Mesh(merged, steel)); }
  box(1.8, 2.5, 0.08, 3.4, 1.25, 0.14, glass);
  box(0.08, 2.5, 0.1, 3.4, 1.25, 0.2, steel);
  box(2.2, 0.12, 1.4, 3.4, 2.75, 0.7, steel);
  const tex = signTexture({ text: 'BRUIN FITNESS CENTER', sub: 'BFIT · UCLA RECREATION', bg: '#1d2328', fg: '#ffd100' }, 7 / 1.2);
  const signMat = tex ? new THREE.MeshBasicMaterial({ map: tex }) : new THREE.MeshBasicMaterial({ color: 0x1d2328 });
  if (tex) texs.push(tex);
  mats.push(signMat);
  const signGeo = new THREE.PlaneGeometry(7, 1.2);
  geos.push(signGeo);
  const sign = new THREE.Mesh(signGeo, signMat);
  sign.position.set(0, 4.05, 0.13);
  g.add(sign);
  return {
    group: g,
    dispose() {
      g.removeFromParent();
      for (const x of geos) x.dispose();
      for (const x of mats) x.dispose();
      for (const x of texs) x.dispose();
    },
  };
}
