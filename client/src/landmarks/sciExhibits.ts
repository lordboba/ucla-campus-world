import * as THREE from 'three';
import { GeoBatch } from './_rooms_util.ts';
import { sampleEmote } from '../social/emotes.ts';
import { createPose, setNeutral } from '../social/pose.ts';

type Point = [number, number, number];

/** A cylinder between two pivots, in the same coordinates as its batch. */
export function strut(batch: GeoBatch, start: Point, end: Point, radius: number, color: string): void {
  const a = new THREE.Vector3(...start), b = new THREE.Vector3(...end);
  const axis = b.clone().sub(a);
  const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.clone().normalize());
  const transform = new THREE.Matrix4().compose(a.lerp(b, 0.5), rotation, new THREE.Vector3(1, 1, 1));
  batch.addGeometry(new THREE.CylinderGeometry(radius, radius, axis.length(), 12), color, transform);
}

// Sculpted leaf with a raised central vein and a different shade on each side.
function leaf(batch: GeoBatch, x: number, y: number, z: number, angle: number, length: number): void {
  const dx = Math.cos(angle) * length, dz = Math.sin(angle) * length;
  const base = [x, y, z], tip = [x + dx, y - length * 0.24, z + dz];
  const ridge = [x + dx * 0.48, y + length * 0.18, z + dz * 0.48];
  for (const side of [-1, 1]) {
    const edge = [x + dx * 0.45 - dz * 0.21 * side, y + length * 0.04, z + dz * 0.45 + dx * 0.21 * side];
    batch.quad(base, ridge, tip, edge, 0, 1, 0, side < 0 ? '#40934f' : '#317340');
  }
}

function plant(batch: GeoBatch, x: number, y: number, z: number, height: number, pot: string, variety: 'pepper' | 'flower' | 'foliage'): void {
  const r = 0.11;
  batch.cyl(x, y + 0.09, z, r, r * 0.74, 0.18, 12, pot);
  batch.cyl(x, y + 0.177, z, r * 1.04, r * 1.04, 0.035, 12, pot);
  batch.cyl(x, y + 0.196, z, r * 0.89, r * 0.89, 0.009, 12, '#44372b');
  const stemY = y + 0.2;
  strut(batch, [x, stemY, z], [x, stemY + height, z], 0.012, '#4c7843');
  for (let i = 0; i < 9; i++) {
    const angle = i * 2.4 + x, level = (i + 2) / 12;
    const len = (1 - level * 0.65) * height * 0.45;
    const tip: Point = [x + len * Math.cos(angle), stemY + level * height, z + len * Math.sin(angle)];
    strut(batch, [x, tip[1] - height * 0.12, z], tip, 0.005, '#67904a');
    leaf(batch, ...tip, angle, (0.34 - level * 0.16) * (variety === 'foliage' ? 1.35 : 0.73));
    if (variety === 'flower' && i > 3) {
      for (let p = 0; p < 5; p++) batch.sphere(tip[0] + 0.023 * Math.cos(p * 1.26), tip[1] + 0.02, tip[2] + 0.023 * Math.sin(p * 1.26), 0.026, '#fff8e6', 0);
    }
    if (variety === 'pepper' && i % 4 === 0) {
      for (const lobe of [-1, 1]) batch.sphere(tip[0] + lobe * 0.022, tip[1] - 0.045, tip[2], 0.049, '#492348', 1);
    }
  }
}

/** Figure 3 of the SCI team's ObstaDiff paper, interpreted as a tabletop exhibit. */
export function pepperBench(batch: GeoBatch, x: number, y: number, z: number): void {
  batch.push(new THREE.Matrix4().makeTranslation(x, y, z));
  plant(batch, -0.82, 0, -0.18, 0.63, '#5c6461', 'foliage');
  plant(batch, -0.46, 0, 0.32, 0.3, '#7d976f', 'flower');
  plant(batch, -0.5, 0, -0.49, 0.34, '#655247', 'flower');
  plant(batch, -0.23, 0, -0.03, 0.38, '#ab684c', 'pepper');
  const joints: Point[] = [[0.98, 0.10, 0], [0.98, 0.32, 0], [0.82, 0.39, -0.05], [0.58, 0.8, -0.13], [0.39, 0.85, -0.09], [0.18, 0.58, -0.03], [0.02, 0.51, -0.01]];
  batch.cyl(0.98, 0.05, 0, 0.145, 0.17, 0.1, 16, '#373d42');
  joints.forEach((joint, i) => {
    const radius = 0.112 - 0.008 * i;
    if (i > 0) strut(batch, joints[i - 1]!, joint, radius, i % 2 ? '#c62e40' : '#af2035');
    batch.sphere(...joint, radius * 1.16, '#262c33');
  });
  batch.box(-0.01, 0.51, 0.058, 0.105, 0.042, 0.033, '#c1c8cb');
  batch.sphere(-0.058, 0.51, 0.066, 0.019, '#213d51');
  for (const side of [-1, 1]) batch.box(-0.045, 0.48, side * 0.037, 0.12, 0.026, 0.017, '#45484a');
  batch.pop();
}

export function batchMesh(batch: GeoBatch, material: THREE.Material, name: string): THREE.Mesh {
  const mesh = new THREE.Mesh(batch.build(), material);
  mesh.name = name;
  return mesh;
}

/** Small original servo biped with shell plates, exposed pivots and a camera visor. */
export function cheerRobot(material: THREE.Material) {
  const group = new THREE.Group();
  group.name = 'RoMeLa display biped';
  group.rotation.y = Math.PI;
  const shell = '#edece2', frame = '#242b31', trim = '#2783b5';
  const body = new GeoBatch();
  for (const side of [-1, 1]) {
    const x = side * 0.12;
    body.box(x, 0.035, -0.044, 0.19, 0.07, 0.26, frame);
    body.box(x, 0.095, -0.05, 0.16, 0.065, 0.19, shell);
    body.box(x, 0.22, 0, 0.10, 0.22, 0.105, frame);
    body.box(x, 0.22, -0.057, 0.12, 0.16, 0.042, shell);
    body.sphere(x, 0.34, -0.016, 0.075, trim);
    body.box(x, 0.45, 0.008, 0.14, 0.16, 0.12, shell);
  }
  body.box(0, 0.57, 0, 0.32, 0.13, 0.17, frame);
  body.box(0, 0.73, 0, 0.37, 0.22, 0.19, shell);
  body.box(0, 0.73, -0.103, 0.19, 0.092, 0.018, trim);
  body.cyl(0, 0.87, 0, 0.075, 0.08, 0.1, 12, frame);
  body.sphere(0, 0.985, 0, 0.149, shell, 2);
  body.box(0, 0.998, -0.13, 0.19, 0.07, 0.043, frame);
  for (const side of [-1, 1]) body.sphere(side * 0.047, 1.0, -0.155, 0.021, '#65cfeb', 1);
  group.add(batchMesh(body, material, 'Shell and chassis'));

  const arms = [-1, 1].map(side => {
    const shoulder = new THREE.Group(), elbow = new THREE.Group();
    shoulder.position.set(side * 0.231, 0.8, 0); elbow.position.y = -0.22;
    const upper = new GeoBatch(), lower = new GeoBatch();
    upper.sphere(0, 0, 0, 0.073, trim); upper.box(0, -0.122, 0, 0.08, 0.15, 0.1, shell);
    lower.sphere(0, 0, 0, 0.058, frame); lower.box(0, -0.093, 0, 0.083, 0.13, 0.096, shell);
    lower.box(0, -0.195, 0, 0.085, 0.075, 0.064, frame);
    shoulder.add(batchMesh(upper, material, 'Upper arm'), elbow);
    elbow.add(batchMesh(lower, material, 'Forearm')); group.add(shoulder);
    return { shoulder, elbow };
  });
  const pose = createPose();
  function setCheerTime(seconds: number | null): void {
    if (seconds === null) setNeutral(pose); else sampleEmote('eight-clap', seconds, pose);
    const [left, right] = arms;
    left!.shoulder.rotation.set(pose.armLX, pose.armLY, pose.armLZ);
    right!.shoulder.rotation.set(pose.armRX, pose.armRY, pose.armRZ);
    left!.elbow.rotation.x = pose.elbowL; right!.elbow.rotation.x = pose.elbowR;
  }
  setCheerTime(null);
  return { group, setCheerTime };
}
