import * as THREE from 'three';
import type { ZoneId } from '../../../shared/types.ts';
import { buildFigureGeometry, instancedFigures, makeFigureMaterial } from '../ambient/studentsView.ts';
import { sampleEmote } from './emotes.ts';
import { createPose, setNeutral } from './pose.ts';

export interface FanSpot {
  id: string;
  zone: ZoneId;
  prompt: string;
  /** Midpoint of the two fans, on the pedestrian approach rather than inside the landmark. */
  x: number;
  z: number;
  /** 0 faces north (-z), PI south (+z). */
  yaw: number;
  radius: number;
}

export const FAN_SPOTS: readonly FanSpot[] = [
  { id: 'bruin-bear', zone: 'ucla', prompt: 'Eight Clap by the Bruin Bear', x: -96.5, z: 4.1, yaw: 0, radius: 9 },
  { id: 'bruin-plaza', zone: 'ucla', prompt: 'Lead the Eight Clap on Bruin Walk', x: -65.5, z: -2.6, yaw: Math.PI, radius: 10 },
  { id: 'wooden-statue', zone: 'ucla', prompt: 'Eight Clap by the Wooden statue', x: -228.4, z: 8.3, yaw: 0, radius: 9 },
  { id: 'pauley', zone: 'ucla', prompt: 'Rally the Pauley fans', x: -197, z: 127.2, yaw: Math.PI, radius: 10 },
  { id: 'drake', zone: 'ucla', prompt: 'Rally the Drake Stadium fans', x: -347.8, z: -12.6, yaw: Math.PI, radius: 12 },
  { id: 'jackie-robinson', zone: 'jrs', prompt: 'Lead the ballpark Eight Clap', x: -13.8, z: 76.2, yaw: Math.PI, radius: 10 },
];

/** Both spectators share the avatar's choreography and draw in a single instanced batch. */
export function buildCheerFans(spot: FanSpot, groundAt: (x: number, z: number) => number) {
  const arms = { left: new THREE.Vector3(), right: new THREE.Vector3() };
  const geometry = buildFigureGeometry(1);
  const figures = instancedFigures(geometry, 2);
  const material = makeFigureMaterial({ value: 0 }, arms);
  const mesh = new THREE.Mesh(figures.geo, material);
  mesh.name = `Eight Clap fans · ${spot.id}`;
  mesh.position.set(spot.x, 0, spot.z);
  const color = new THREE.Color();
  for (let i = 0; i < 2; i++) {
    figures.pos.setXYZW(i, i ? 0.8 : -0.8, 0, 0, spot.yaw + (i ? 0.1 : -0.1));
    figures.look.setXY(i, i ? 1.02 : 0.96, 0);
    color.setHex(i ? 0xffd100 : 0x2774ae); figures.shirt.setXYZ(i, color.r, color.g, color.b);
    color.setHex(i ? 0x364257 : 0x55545c); figures.pants.setXYZ(i, color.r, color.g, color.b);
    color.setHex(i ? 0xb17750 : 0xe0ac86); figures.skin.setXYZ(i, color.r, color.g, color.b);
  }
  function place(): void {
    mesh.position.y = groundAt(spot.x, spot.z);
    for (let i = 0; i < 2; i++) {
      figures.pos.setY(i, groundAt(spot.x + figures.pos.getX(i), spot.z) - mesh.position.y);
    }
    figures.pos.needsUpdate = true;
  }
  place();
  figures.geo.instanceCount = 2;
  // Include both instances and their raised hands in the renderer's frustum check.
  figures.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.5);
  const pose = createPose();
  let previous: number | null | undefined;
  function update(seconds: number | null): void {
    if (seconds === previous) return;
    previous = seconds;
    if (seconds === null) setNeutral(pose);
    else sampleEmote('eight-clap', seconds, pose);
    arms.left.set(pose.armLX, pose.armLZ, pose.elbowL);
    arms.right.set(pose.armRX, pose.armRZ, pose.elbowR);
  }
  update(null);
  return { mesh, update, place };
}
