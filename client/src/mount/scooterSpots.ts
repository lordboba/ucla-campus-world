// Campus E-Scooter hub locations (zone 'ucla') and parked scooter cluster builder.
// Every hub sits on an open sidewalk / plaza edge and is seated on ZoneWorld.groundAt(x, z, 'floor').
import * as THREE from 'three';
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
  { id: 'bruin-plaza', label: 'Bruin Plaza', x: -82.0, z: 12.5, heading: 0.3, count: 4 },
  { id: 'ackerman', label: 'Ackerman / Westwood Plaza', x: -72.0, z: 48.0, heading: -1.4, count: 3 },
  { id: 'alumni', label: 'James West Alumni Center', x: -124.0, z: 112.0, heading: 0.0, count: 3 },
  { id: 'royce-quad', label: 'Dickson Court', x: 118.0, z: -135.0, heading: 1.5, count: 3 },
  { id: 'boelter', label: 'Court of Sciences', x: 165.0, z: 168.0, heading: -0.5, count: 3 },
  { id: 'de-neve', label: 'De Neve Plaza', x: -468.0, z: 18.0, heading: 0.8, count: 4 },
  { id: 'covel', label: 'Covel / The Hill', x: -535.0, z: -152.0, heading: 1.2, count: 3 },
  { id: 'hedrick', label: 'Hedrick Hall (Street Racing Ring)', x: -824.0, z: -248.0, heading: 0.2, count: 3 },
  { id: 'glendon', label: 'Westwood Village (Glendon Ave)', x: -12.0, z: 1004.0, heading: 1.4, count: 3 },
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

/** Builds parked e-scooter meshes seated on the real terrain height at every hub. */
export function buildParkedScooters(
  groundAt: (x: number, z: number) => number,
  resolve: (p: { x: number; z: number }, r: number, y: number) => void,
): ParkedScooterGroup {
  const group = new THREE.Group();
  group.name = 'mount:scooters';
  const spots = campusScooterSpots();
  const models: ScooterModel[] = [];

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
    m.update(0, { speed: 0, steer: 0.25, lean: 0.08, slope: 0, braking: false, pedalPhase: 0, mode: 'eco', appear: 1 });
    group.add(m.group);
    models.push(m);
  }

  return {
    group,
    spots,
    dispose() {
      group.removeFromParent();
      for (const m of models) m.dispose();
    },
  };
}
