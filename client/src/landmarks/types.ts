// Common contract for the dedicated procedural landmark models (client/src/landmarks/*).
// Every landmark is built directly in ZONE coordinates (x east, z south, y up, metres) from the
// real OSM footprint / POI geometry, with y = 0 at its base. The integrator seats it on the
// terrain by setting `group.position.y` and hides the generic extruded building it replaces.
import type * as THREE from 'three';
import type { Building, Poi, XZ } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';

export interface LandmarkInput {
  quality: QualityPreset;
  /** The OSM building(s) this landmark replaces (zone coordinates); may be empty for non-building landmarks. */
  buildings: Building[];
  /** POIs that define the landmark (stairs line, fountain ring, statue node...), zone coordinates. */
  pois: Poi[];
  /** Terrain height relative to the landmark base, for models that must follow a slope (Janss Steps). */
  groundAt?: (x: number, z: number) => number;
}

/** A solid prism for collision (zone coordinates, heights relative to the landmark base). */
export interface LandmarkSolid { ring: XZ[]; holes?: XZ[][]; bottom: number; top: number; }

export interface LandmarkModel {
  id: string;                     // e.g. "royce-hall"
  name: string;
  /** Full-detail model. */
  group: THREE.Group;
  /** Cheap far-distance stand-in (a few boxes / merged low-poly mesh); shown beyond lodDistance. */
  lowGroup: THREE.Group;
  lodDistance: number;
  /** Collision prisms; together they should approximate the visible mass (players cannot walk through). */
  solids: LandmarkSolid[];
  /** Walkable surface height above the base at (x,z) when standing on the landmark (steps, stands, plinths); undefined elsewhere. */
  surfaceAt?(x: number, z: number): number | undefined;
  /** Points a grapple line may attach to (tower tops, roof edges), zone coordinates, y above base. */
  grapplePoints: [number, number, number][];
  /** Where the info plaque / fact marker stands (zone coordinates, y above base). */
  plaque: { pos: [number, number, number]; facing: number };
  /** Building.id(s) of generic buildings the integrator must hide when this landmark is shown. */
  replaces: string[];
  /** Optional per-frame animation (water, flags, lights). `time` in seconds. */
  update?(dt: number, time: number): void;
  dispose(): void;
}

export type LandmarkFactory = (input: LandmarkInput) => LandmarkModel;
