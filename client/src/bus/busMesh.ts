// Low-poly transit bus (Bruin-blue livery). Origin on the road under the centre of the bus,
// the model faces -z (like avatars: rotation.y = yaw, 0 = north). Doors are on the right (+x).
// The cabin is open (translucent windows) so seated avatars are visible inside.

import * as THREE from 'three';
import { GeomBuilder } from '../world/geomBuilder.ts';

export const BUS_LENGTH = 11;
export const BUS_WIDTH = 2.55;
/** Cabin floor height: seated riders use this as their groundY. */
export const BUS_FLOOR_Y = 0.75;
const WHEEL_R = 0.5;

/** Seat positions in bus-local coordinates (x, z); riders face -z. */
export const BUS_SEATS: readonly [number, number][] = (() => {
  const s: [number, number][] = [];
  for (let r = 0; r < 6; r++) for (const x of [-0.72, 0.72]) s.push([x, -2.2 + r * 1.15]);
  return s;
})();

export interface BusMesh {
  group: THREE.Group;
  /** Roll the wheels for a travelled distance (m). */
  roll(distance: number): void;
  setDoorsOpen(open: boolean): void;
  setDestination(text: string): void;
  update(dt: number): void;
  dispose(): void;
}

function destinationCanvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 96;
  return [c, c.getContext('2d')!];
}

export function buildBus(destination = 'ROSE BOWL'): BusMesh {
  const group = new THREE.Group();
  group.name = 'bus';
  const gb = new GeomBuilder();
  const hl = BUS_LENGTH / 2, hw = BUS_WIDTH / 2;
  const BLUE = '#2774ae', WHITE = '#f3f5f7', GOLD = '#ffd100', DARK = '#20252c';
  const box = (ox: number, oy: number, oz: number, sx: number, sy: number, sz: number, color: string): void => gb.box(0, 0, 0, 0, ox, oy, oz, sx, sy, sz, color);

  box(0, 0.55, 0, BUS_WIDTH, 0.4, BUS_LENGTH, DARK);                       // chassis / floor (top = BUS_FLOOR_Y)
  for (const s of [-1, 1]) {
    box(s * (hw - 0.04), 1.0, s > 0 ? 1.0 : 0, 0.08, 0.5, s > 0 ? BUS_LENGTH - 2.0 : BUS_LENGTH, BLUE); // side panels (door gap front right)
    box(s * (hw - 0.03), 1.29, s > 0 ? 1.0 : 0, 0.07, 0.08, s > 0 ? BUS_LENGTH - 2.0 : BUS_LENGTH, GOLD); // stripe
    box(s * (hw - 0.04), 2.72, 0, 0.08, 0.36, BUS_LENGTH, WHITE);          // header above the windows
    for (let z = -hl + 0.06; z <= hl; z += (BUS_LENGTH - 0.12) / 6) box(s * (hw - 0.05), 1.95, z, 0.1, 1.24, 0.12, WHITE); // pillars
  }
  box(0, 2.96, 0, BUS_WIDTH, 0.14, BUS_LENGTH, WHITE);                     // roof
  box(0, 3.12, 1.5, 1.5, 0.22, 3.2, '#d5d9de');                            // roof unit
  box(0, 1.0, -hl + 0.04, BUS_WIDTH, 0.5, 0.08, BLUE);                     // front panel
  box(0, 1.0, hl - 0.04, BUS_WIDTH, 0.5, 0.08, BLUE);                      // rear panel
  box(0, 2.0, hl - 0.05, BUS_WIDTH, 1.6, 0.1, BLUE);                       // rear wall
  box(0, 2.72, -hl + 0.04, BUS_WIDTH, 0.36, 0.08, DARK);                   // destination box
  box(0, 0.5, -hl - 0.05, BUS_WIDTH, 0.3, 0.14, DARK);                     // bumpers
  box(0, 0.5, hl + 0.05, BUS_WIDTH, 0.3, 0.14, DARK);
  for (const s of [-1, 1]) {
    box(s * 0.95, 0.85, -hl - 0.02, 0.36, 0.16, 0.06, '#fff6c8');          // head lights
    box(s * 0.95, 0.95, hl + 0.02, 0.3, 0.3, 0.06, '#c8281e');             // tail lights
  }
  // seats (cushion top 0.45 above the floor = hip height of the seated avatar pose)
  for (const [x, z] of BUS_SEATS) {
    box(x, BUS_FLOOR_Y + 0.36, z + 0.05, 0.5, 0.1, 0.5, '#1d4f7a');
    box(x, BUS_FLOOR_Y + 0.72, z + 0.33, 0.5, 0.75, 0.08, '#1d4f7a');
  }
  box(-0.7, BUS_FLOOR_Y + 0.5, -hl + 1.1, 0.6, 1.0, 0.7, '#2c3138');       // driver's cab
  box(-0.7, BUS_FLOOR_Y + 1.25, -hl + 0.85, 0.42, 0.05, 0.42, DARK);       // steering wheel

  const bodyMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const body = new THREE.Mesh(gb.build(), bodyMat);
  group.add(body);

  // glazing
  const glass = new GeomBuilder();
  for (const s of [-1, 1]) glass.box(0, 0, 0, 0, s * (hw - 0.02), 1.95, s > 0 ? 1.0 : 0, 0.03, 1.2, s > 0 ? BUS_LENGTH - 2.1 : BUS_LENGTH - 0.1, '#16222e');
  glass.box(0, 0, 0, 0, 0, 1.9, -hl + 0.03, BUS_WIDTH - 0.1, 1.3, 0.03, '#16222e');
  const glassMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.32, depthWrite: false });
  const windows = new THREE.Mesh(glass.build(), glassMat);
  windows.renderOrder = 3;
  group.add(windows);

  // front door (right side): slides back when open
  const doorGeo = new THREE.BoxGeometry(0.06, 2.1, 1.9);
  const doorMat = new THREE.MeshLambertMaterial({ color: '#3c5d7c', transparent: true, opacity: 0.75 });
  const door = new THREE.Mesh(doorGeo, doorMat);
  const DOOR_Z = -hl + 1.0;
  door.position.set(hw - 0.03, BUS_FLOOR_Y + 1.05, DOOR_Z);
  group.add(door);
  let doorOpen = 0, doorTarget = 0;

  // wheels
  const wheelGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.32, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.BoxGeometry(0.34, 0.6, 0.14);
  const wheelMat = new THREE.MeshLambertMaterial({ color: '#17191c' });
  const hubMat = new THREE.MeshLambertMaterial({ color: '#b9bec4' });
  const wheels: THREE.Group[] = [];
  for (const z of [-3.3, 3.0]) for (const x of [-1, 1]) {
    const w = new THREE.Group();
    w.add(new THREE.Mesh(wheelGeo, wheelMat), new THREE.Mesh(hubGeo, hubMat));
    w.position.set(x * (hw - 0.2), WHEEL_R, z);
    wheels.push(w); group.add(w);
  }

  // destination signs (front + right side)
  const [canvas, g] = destinationCanvas();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const signMat = new THREE.MeshBasicMaterial({ map: tex });
  const front = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 0.32), signMat);
  front.position.set(0, 2.72, -hl - 0.005); front.rotation.y = Math.PI;
  const side = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.3), signMat);
  side.position.set(hw + 0.005, 2.72, -hl + 2.6); side.rotation.y = Math.PI / 2;
  group.add(front, side);
  const setDestination = (text: string): void => {
    g.fillStyle = '#0b0d10'; g.fillRect(0, 0, 512, 96);
    g.fillStyle = '#ffb21a'; g.font = '700 60px "Courier New", ui-monospace, monospace';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text.toUpperCase(), 256, 52, 490);
    tex.needsUpdate = true;
  };
  setDestination(destination);

  return {
    group,
    roll(distance) { for (const w of wheels) w.rotation.x -= distance / WHEEL_R; },
    setDoorsOpen(open) { doorTarget = open ? 1 : 0; },
    setDestination,
    update(dt) {
      doorOpen += (doorTarget - doorOpen) * (1 - Math.exp(-6 * dt));
      door.position.z = DOOR_Z + doorOpen * 1.85;
    },
    dispose() {
      group.removeFromParent();
      for (const geo of [body.geometry, windows.geometry, doorGeo, wheelGeo, hubGeo, front.geometry, side.geometry]) geo.dispose();
      for (const m of [bodyMat, glassMat, doorMat, wheelMat, hubMat, signMat]) m.dispose();
      tex.dispose();
    },
  };
}
