// Campus E-Scooter hub locations (zone 'ucla') and parked scooter cluster builder.
// Every hub sits on an open sidewalk / plaza edge and is seated on ZoneWorld.groundAt(x, z, 'floor').
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ScooterModel, SCOOTER_VARIANTS, type ScooterVariant } from './vehicleModels.ts';

export interface ScooterSpot {
  id: string;
  label: string;
  x: number;
  z: number;
  heading: number;
  variant: ScooterVariant;
}

interface HubDef {
  id: string;
  label: string;
  x: number;
  z: number;
  heading: number;
  count: number;
}

const SCOOTER_HUBS: readonly HubDef[] = [
  // Central Campus & Bruin Walk
  { id: 'bruin-plaza', label: 'Bruin Plaza', x: -82.0, z: 12.5, heading: 0.3, count: 4 },
  { id: 'ackerman', label: 'Ackerman / Westwood Plaza', x: -72.0, z: 48.0, heading: -1.4, count: 4 },
  { id: 'wooden', label: 'John Wooden Center', x: -94.0, z: -102.0, heading: 0.6, count: 4 },
  { id: 'ashe', label: 'Ashe Center / Bruin Walk', x: -165.0, z: -8.0, heading: 1.5, count: 4 },
  { id: 'kerckhoff', label: 'Kerckhoff Hall Patio', x: 52.0, z: 46.0, heading: -0.4, count: 3 },
  { id: 'pauley', label: 'Pauley Pavilion', x: -245.0, z: 58.0, heading: 0.2, count: 4 },
  { id: 'drake', label: 'Drake Stadium / IM Field', x: -355.0, z: -98.0, heading: 1.1, count: 3 },
  { id: 'alumni', label: 'James West Alumni Center', x: -124.0, z: 112.0, heading: 0.0, count: 3 },
  // North Campus, Janss & Dickson Court
  { id: 'janss-bottom', label: 'Janss Steps (Bottom)', x: 24.0, z: -132.0, heading: 1.5, count: 3 },
  { id: 'powell', label: 'Powell Library', x: 132.0, z: -64.0, heading: 0.0, count: 4 },
  { id: 'royce-quad', label: 'Dickson Court / Royce Hall', x: 118.0, z: -135.0, heading: 1.5, count: 4 },
  { id: 'bunche', label: 'Bunche Hall / North Campus', x: 305.0, z: -265.0, heading: 0.8, count: 3 },
  { id: 'sculpture', label: 'Franklin D. Murphy Sculpture Garden', x: 355.0, z: -365.0, heading: -0.5, count: 3 },
  { id: 'anderson', label: 'Anderson School of Management', x: 25.0, z: -310.0, heading: 0.4, count: 3 },
  // South Campus & Sciences
  { id: 'boelter', label: 'Court of Sciences / Boelter Hall', x: 165.0, z: 168.0, heading: -0.5, count: 4 },
  { id: 'engr6', label: 'Engineering VI / Westwood Plaza', x: -32.0, z: 195.0, heading: 0.1, count: 3 },
  { id: 'young-hall', label: 'Young Hall / South Campus', x: 268.0, z: 190.0, heading: -1.1, count: 3 },
  { id: 'med-plaza', label: 'South Campus / Medical Plaza', x: -35.0, z: 425.0, heading: 0.0, count: 3 },
  // The Hill
  { id: 'de-neve', label: 'De Neve Plaza', x: -468.0, z: 18.0, heading: 0.8, count: 4 },
  { id: 'sproul', label: 'Sproul / Carnesale Commons', x: -514.0, z: -102.0, heading: 1.5, count: 4 },
  { id: 'covel', label: 'Covel Commons / Sunset Village', x: -535.0, z: -188.0, heading: 1.2, count: 3 },
  { id: 'rieber', label: 'Rieber Court / FEAST', x: -735.0, z: -108.0, heading: 0.0, count: 4 },
  { id: 'hedrick', label: 'Hedrick Hall (Grand Prix)', x: -824.0, z: -248.0, heading: 0.2, count: 4 },
  { id: 'centennial', label: 'Olympic & Centennial Hall', x: -854.0, z: -168.0, heading: 1.4, count: 3 },
  // Westwood Village
  { id: 'glendon', label: 'Westwood Village (Glendon Ave)', x: -12.0, z: 1004.0, heading: 1.4, count: 4 },
];

export function campusScooterSpots(): ScooterSpot[] {
  const out: ScooterSpot[] = [];
  for (let hi = 0; hi < SCOOTER_HUBS.length; hi++) {
    const h = SCOOTER_HUBS[hi]!;
    const rx = Math.cos(h.heading), rz = -Math.sin(h.heading);
    for (let i = 0; i < h.count; i++) {
      const off = (i - (h.count - 1) * 0.5) * 0.92;
      out.push({
        id: `${h.id}-${i}`,
        label: h.label,
        x: h.x + rx * off,
        z: h.z + rz * off,
        heading: h.heading,
        variant: SCOOTER_VARIANTS[(hi + i) % SCOOTER_VARIANTS.length]!,
      });
    }
  }
  return out;
}

export interface ParkedScooterGroup {
  group: THREE.Group;
  spots: ScooterSpot[];
  dispose(): void;
}

/** The scooter pose every parked scooter is frozen in (kickstand lean, bars turned, LEDs in eco). */
const PARKED_POSE = { speed: 0, steer: 0.25, lean: 0.08, slope: 0, braking: false, pedalPhase: 0, mode: 'eco', appear: 1 } as const;

/** The hub a spot belongs to: its id without the trailing `-<index>`. */
function hubOf(spot: ScooterSpot): string {
  return spot.id.slice(0, spot.id.lastIndexOf('-'));
}

/**
 * Everything that makes two scooter materials render the same, so equal ones can share one instance.
 * Texture and shading flags are part of the key so a future textured or flat-shaded part never merges
 * into a plain one.
 */
function materialKey(m: THREE.Material): string {
  const s = m as THREE.MeshStandardMaterial;
  return [
    s.type, s.color.getHex(), s.emissive.getHex(), s.emissiveIntensity,
    s.roughness, s.metalness, s.transparent, s.opacity, s.side,
    s.map?.uuid ?? '', s.vertexColors, s.flatShading, s.wireframe,
  ].join('|');
}

/**
 * Builds parked e-scooter meshes seated on the real terrain height at every hub.
 *
 * Parked scooters never move, so each one is posed once as a full ScooterModel, then baked: per hub,
 * every part is transformed into hub space and merged with the other parts that share its material and
 * shadow flags. A hub draws in a handful of calls instead of about 20 per scooter, and frustum culling
 * still works per hub. Equal materials are shared across hubs so they compile and upload once.
 */
export function buildParkedScooters(
  groundAt: (x: number, z: number) => number,
  resolve: (p: { x: number; z: number }, r: number, y: number) => void,
): ParkedScooterGroup {
  const group = new THREE.Group();
  group.name = 'mount:scooters';
  const spots = campusScooterSpots();

  // Pose every scooter exactly as a full model would be, grouped by hub.
  const hubs = new Map<string, { models: ScooterModel[] }>();
  for (const sp of spots) {
    const p = { x: sp.x, z: sp.z };
    const y0 = groundAt(p.x, p.z);
    resolve(p, 0.55, y0);
    sp.x = p.x;
    sp.z = p.z;
    const y = groundAt(sp.x, sp.z);
    const m = new ScooterModel(sp.variant);
    m.group.position.set(sp.x, y, sp.z);
    m.group.rotation.y = sp.heading;
    m.update(0, PARKED_POSE);
    m.group.updateMatrixWorld(true);
    const key = hubOf(sp);
    let hub = hubs.get(key);
    if (!hub) hubs.set(key, (hub = { models: [] }));
    hub.models.push(m);
  }

  const materials = new Map<string, THREE.Material>();
  const geometries: THREE.BufferGeometry[] = [];
  const toHub = new THREE.Matrix4();
  const local = new THREE.Matrix4();

  for (const [hubId, hub] of hubs) {
    // Merged vertices live relative to the hub's centre so float32 positions keep full precision.
    const centre = new THREE.Vector3();
    for (const m of hub.models) centre.add(m.group.position);
    centre.divideScalar(hub.models.length);
    toHub.makeTranslation(-centre.x, -centre.y, -centre.z);

    const buckets = new Map<string, { material: THREE.Material; cast: boolean; receive: boolean; parts: THREE.BufferGeometry[] }>();
    for (const m of hub.models) {
      m.group.traverseVisible((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const src = mesh.material as THREE.Material;
        const mk = materialKey(src);
        let material = materials.get(mk);
        if (!material) materials.set(mk, (material = src.clone()));
        const key = `${mk}#${mesh.castShadow ? 1 : 0}${mesh.receiveShadow ? 1 : 0}`;
        let b = buckets.get(key);
        if (!b) buckets.set(key, (b = { material, cast: mesh.castShadow, receive: mesh.receiveShadow, parts: [] }));
        local.multiplyMatrices(toHub, mesh.matrixWorld);
        b.parts.push(mesh.geometry.clone().applyMatrix4(local));
      });
      m.dispose();
    }

    let i = 0;
    for (const b of buckets.values()) {
      const geo = mergeGeometries(b.parts, false);
      for (const part of b.parts) part.dispose();
      if (!geo) continue;
      geo.computeBoundingSphere();
      geometries.push(geo);
      const mesh = new THREE.Mesh(geo, b.material);
      mesh.name = `scooters:${hubId}:${i++}`;
      mesh.position.copy(centre);
      mesh.castShadow = b.cast;
      mesh.receiveShadow = b.receive;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
    }
  }

  return {
    group,
    spots,
    dispose() {
      group.removeFromParent();
      for (const g of geometries) g.dispose();
      for (const m of materials.values()) m.dispose();
    },
  };
}
