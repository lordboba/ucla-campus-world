// The exterior scene's collider and landmark walk surfaces as plain functions (no three.js scene): what
// world/exteriorScene.ts builds in its constructor, shared with the headless world sweep (scripts/world-sweep.ts)
// so both always collide with — and stand on — exactly the same things.
import type { Building, Zone } from '../../../shared/types.ts';
import type { CollisionGrid } from './collision.ts';
import { clearanceLift, landmarksFor, type Landmark } from './landmarks.ts';
import { addTerrainBuildingSolids } from './solids.ts';
import { applyStructuralAccess, type StructuralDecision } from './structuralAccess.ts';
import type { Terrain } from './terrain.ts';

export interface ZoneCollider {
  /** The landmark models that stand in for a building of the zone. */
  landmarks: Landmark[];
  /** Building ids of the walk-in models (their footprint is no prism). */
  structural: Set<string>;
  /** Ground each landmark model stands on. */
  landmarkBase: Map<Landmark, number>;
  /** collider.polys[from, to): the landmark models' own solids. */
  modelSolidPolys: [number, number];
  structuralAccess: StructuralDecision[];
}

/**
 * Fill `collider` with a zone's buildings and landmark models: footprint prisms on their terrain seats (not for
 * walk-in models; lifted to the soffit for bridge parts; replaced by the model's blocks for generated models while
 * `landmarkModels` are drawn), the manifests' solids and walls, then world/structuralAccess.ts.
 */
export function buildZoneCollider(collider: CollisionGrid, zone: Pick<Zone, 'id' | 'buildings'>, terrain: Terrain, landmarkModels: boolean): ZoneCollider {
  const byId = new Map(zone.buildings.map((b) => [b.id, b]));
  const baseOf = (b: Building): number => terrain.baseOf(b.id, b.centroid);
  // solids stand on their building's ground; ground-floor ones reach well below it (hillsides)
  const landmarks = landmarksFor(zone.id, zone.buildings.map((b) => b.id));
  // (a stadium model is walked in: its footprint is no prism — the manifest's solids and ramps are the stadium)
  const structural = new Set(landmarks.filter((l) => l.structural).map((l) => l.buildingId));
  // bridge parts whose model leaves a walk underneath (manifest clearances): the collider starts at the soffit
  const lifts = new Map<string, number>();
  for (const lm of landmarks) {
    const b = lm.clearances?.length ? zone.buildings.find((x) => x.id === lm.buildingId) : undefined;
    const lift = b ? clearanceLift(b.footprint, lm.clearances) : undefined;
    if (lift !== undefined) lifts.set(lm.buildingId, lift);
  }
  // generated (lidar) models carry their massing parts as blocks: those are the building's collision while the models
  // are drawn, so nobody stands on (or walks through) an OSM prism of another height and outline than the model
  const ownCollision = new Set(landmarkModels ? landmarks.filter((l) => l.ownCollision).map((l) => l.buildingId) : []);
  // buildings a model also draws (LandmarkManifest.alsoReplaces): no prism of theirs either while the models are drawn
  const alsoOpen = landmarkModels ? landmarks.flatMap((l) => l.alsoReplaces ?? []) : [];
  addTerrainBuildingSolids(collider, zone, terrain, ownCollision.size || alsoOpen.length ? new Set([...structural, ...ownCollision, ...alsoOpen]) : structural, lifts);
  const indexOf = new Map(zone.buildings.map((b, i) => [b.id, i]));
  const landmarkBase = new Map<Landmark, number>();
  const firstModelSolid = collider.polys.length;
  for (const lm of landmarks) {
    const b = byId.get(lm.buildingId);
    const g = b ? baseOf(b) : terrain.baseOf(lm.buildingId, lm.center);
    landmarkBase.set(lm, g);
    // same ref as the building's footprint, so both count as "its own building" for label sight lines
    const ref = indexOf.get(lm.buildingId) ?? -1;
    lm.solids.forEach(([x0, x1, z0, z1, top], i) => {
      if (!lm.replacedSolids?.has(i)) collider.add([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], undefined, g - 60, g + top, ref);
    });
    // (with the models off the extrusion is drawn, and its prism collides: not the model's blocks too)
    if (!lm.ownCollision || ownCollision.has(lm.buildingId)) for (const w of lm.walls ?? []) collider.add(w.ring, w.holes, g + (w.bottom ?? -60), g + w.top, ref);
  }
  const modelSolidPolys: [number, number] = [firstModelSolid, collider.polys.length];
  // walk-in models nobody can walk into get their footprint prism back; pockets nobody could leave are closed
  // (not for a model that carries its own authored collision lines — the Rose Bowl's manifest `walls`: its author's
  // checker proves every tunnel open, and this single-layer flood would misjudge the decks over its tunnels)
  const structuralAccess = applyStructuralAccess(collider, zone, terrain, landmarks.filter((l) => !l.walls?.length));
  return { landmarks, structural, landmarkBase, modelSolidPolys, structuralAccess };
}

/** Walkable surface of the landmark models at (x, z) (stairs, landings, decks: on their building's ground); undefined when over none. */
export function landmarkSurfaceAt(landmarks: ReadonlyArray<Landmark>, landmarkBase: ReadonlyMap<Landmark, number>, x: number, z: number, fromY?: number): number | undefined {
  // (every physics probe of every walker comes through here: ~100 landmarks, most of them far away)
  for (let i = 0; i < landmarks.length; i++) {
    const lm = landmarks[i], b = lm.groundBounds;
    if (x < b[0] || x > b[1] || z < b[2] || z > b[3]) continue; // not on this landmark's grounds: groundAt() is null there
    const base = landmarkBase.get(lm) ?? 0;
    const y = lm.groundAt(x, z, fromY === undefined ? undefined : fromY - base); // (feet height selects a landmark's deck layer)
    if (y !== null) return y + base;
  }
  return undefined;
}
