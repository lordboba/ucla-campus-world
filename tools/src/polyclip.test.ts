import assert from 'node:assert/strict';
import { test } from 'node:test';
import { area, bufferLine, clip, inside, intersect, subtract, type Ring } from '../../shared/polyclip.ts';

const sq = (x: number, y: number, w: number, h = w): Ring => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const A = (rs: Ring[]) => rs.reduce((s, r) => s + Math.abs(area(r)), 0);

test('rectangle ops', () => {
  const s = sq(0, 0, 4), c = sq(2, 1, 4, 2);
  assert.ok(Math.abs(A(clip(s, c, 'intersection')) - 4) < 1e-6);
  assert.ok(Math.abs(A(clip(s, c, 'difference')) - 12) < 1e-6);
  assert.ok(Math.abs(A(clip(s, c, 'union')) - 20) < 1e-6);
});

test('a strip right through splits the polygon in two', () => {
  const parts = clip(sq(0, 0, 10), sq(4, -1, 2, 12), 'difference');
  assert.equal(parts.length, 2);
  assert.ok(Math.abs(A(parts) - 80) < 1e-6);
});

test('degenerate: shared edges / vertices on edges are handled by nudging', () => {
  const parts = clip(sq(0, 0, 10), sq(4, 0, 2, 10), 'difference');   // strip edges on the square's edges
  assert.ok(Math.abs(A(parts) - 80) < 1e-3, String(A(parts)));
});

test('concave polygon: no zero-width bridges, pieces are real', () => {
  // U shape, cut through the left arm
  const U: Ring = [[0, 0], [10, 0], [10, 10], [7, 10], [7, 3], [3, 3], [3, 10], [0, 10]];
  const parts = clip(U, sq(-1, 5, 12, 2), 'difference');
  assert.equal(parts.length, 3);   // the base and the two arm tips
  assert.ok(Math.abs(A(parts) - (Math.abs(area(U)) - 12)) < 1e-6);
});

test('subtract: a passage into a courtyard hole merges with the hole; untouched holes stay', () => {
  const p = { outer: sq(0, 0, 30), holes: [sq(10, 10, 10), sq(2, 2, 3)] };
  const parts = subtract(p, sq(14, -1, 2, 12));   // from the south edge into the court
  assert.equal(parts.length, 1);
  assert.equal(parts[0].holes.length, 1);      // the small hole stays, the court is now open to the south
  assert.ok(Math.abs(Math.abs(area(parts[0].outer)) - (900 - 100 - 20)) < 1e-3, String(area(parts[0].outer)));
  const soffit = intersect(p, sq(14, -1, 2, 12));
  assert.ok(Math.abs(A(soffit.map((q) => q.outer)) - 20) < 1e-3);
});

test('bufferLine: a straight buffer is a rectangle of the right width', () => {
  const r = bufferLine([[0, 0], [10, 0]], 2);
  assert.ok(Math.abs(Math.abs(area(r)) - 20) < 1e-9);
  assert.ok(inside(5, 0.9, r) && !inside(5, 1.1, r));
  const bent = bufferLine([[0, 0], [10, 0], [10, 10]], 2);
  assert.ok(inside(10, 5, bent) && inside(5, 0, bent));
});
