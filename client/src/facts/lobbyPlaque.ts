// A free-standing information plaque for a building / dorm lobby: a short post with a tilted bronze board that
// carries the drawInfoPlaque() texture. 2 draw calls, ~40 triangles, built once per interior visit.
// The integrator adds `object` to the interior scene, registers `interactable(...)` and disposes on exit.

import * as THREE from 'three';
import { drawInfoPlaque, type InfoPlaqueModel } from './infoPlaque.ts';

export interface LobbyPlaque {
  readonly object: THREE.Group;
  readonly model: InfoPlaqueModel;
  dispose(): void;
}

/**
 * @param yaw rotation.y of the stand; the board faces local +z before rotation.
 * @param doc document used for the texture canvas (omit in tests: the board is then plain bronze).
 */
export function createLobbyPlaque(model: InfoPlaqueModel, x: number, y: number, z: number, yaw = 0, doc: Document | null = typeof document === 'undefined' ? null : document): LobbyPlaque {
  const object = new THREE.Group();
  object.name = 'facts:lobby-plaque';
  object.position.set(x, y, z);
  object.rotation.y = yaw;

  const standMat = new THREE.MeshLambertMaterial({ color: '#4a3622' });
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.0, 0.12), standMat);
  post.position.y = 0.5;
  const foot = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.4), standMat);
  foot.position.y = 0.03;
  const back = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.82, 0.05), standMat);
  back.position.set(0, 1.22, 0.0);
  back.rotation.x = -0.42;

  let texture: THREE.CanvasTexture | null = null;
  const canvas = doc?.createElement('canvas') ?? null;
  const c2d = canvas ? (() => { canvas.width = 512; canvas.height = 384; return canvas.getContext('2d'); })() : null;
  if (canvas && c2d) {
    drawInfoPlaque(c2d, model, 512, 384);
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
  }
  const boardMat = new THREE.MeshBasicMaterial(texture ? { map: texture } : { color: '#6b4a26' });
  const board = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.75), boardMat);
  board.position.set(0, 1.232, 0.028);
  board.rotation.x = -0.42;
  object.add(post, foot, back, board);

  let disposed = false;
  return {
    object, model,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      object.removeFromParent();
      for (const m of [post, foot, back, board]) m.geometry.dispose();
      standMat.dispose(); boardMat.dispose(); texture?.dispose();
    },
  };
}
