// Pure: collision world of one floor as a CollisionGrid (walls + solid furniture).

import { CollisionGrid } from '../world/collision.ts';
import type { DormLayout } from './types.ts';
import { floorColliderBoxes } from './geom.ts';
import type { ColliderBox } from './geom.ts';

export function buildFloorCollider(layout: DormLayout, floorIndex: number, boxes?: ColliderBox[]): CollisionGrid {
  const grid = new CollisionGrid(4);
  const list = boxes ?? floorColliderBoxes(layout.floors[floorIndex], layout.ceilingHeight);
  list.forEach((b, i) => {
    grid.add([[b.x0, b.z0], [b.x1, b.z0], [b.x1, b.z1], [b.x0, b.z1]], undefined, b.bottom, b.top, i);
  });
  return grid;
}
