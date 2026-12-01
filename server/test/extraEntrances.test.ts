// Extra entrances (shared/extraEntrances.ts): doors missing from the map data are real entrances for the relocation
// rules — the client appends the same ones before it builds the doors (Royce Hall's quad porch).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXTRA_ENTRANCES, applyExtraEntrances } from '../../shared/extraEntrances.ts';
import { RELOCATION, atBuilding } from '../src/relocation.ts';
import { anchorsOfZone, worldAnchorsFrom } from '../src/worldAnchors.ts';

const ROYCE = 'way/422876632';
const sq = (x: number, z: number, w = 90, d = 90): [number, number][] => [[x, z], [x + w, z], [x + w, z + d], [x, z + d]];
// Royce as in the world file: one mapped (rear) door, 76 m from the porch
const zone = () => ({ busStops: [], buildings: [{ id: ROYCE, name: 'Royce Hall', kind: 'university', footprint: sq(121, -257, 92, 93), entrances: [[187, -237.8]] as [number, number][] }] });

test('extra entrances: the server counts Royce Hall\'s quad porch as a door of the building', () => {
  const porch = EXTRA_ENTRANCES.ucla![ROYCE][0];
  assert.ok(Math.hypot(porch[0] - 187, porch[1] + 237.8) > RELOCATION.doorM, 'the porch is out of door range of the mapped entrance');
  const without = worldAnchorsFrom({ ucla: anchorsOfZone(zone()) });
  assert.equal(atBuilding(without, 'ucla', ROYCE, porch[0], porch[1] + 2, RELOCATION.doorM), false);
  const withExtra = worldAnchorsFrom({ ucla: anchorsOfZone(zone(), null, [], EXTRA_ENTRANCES.ucla) });
  assert.equal(atBuilding(withExtra, 'ucla', ROYCE, porch[0], porch[1] + 2, RELOCATION.doorM), true);
  assert.equal(withExtra.building('ucla', ROYCE)!.entrances.length, 2);
});

test('extra entrances: applied to zone data in place, after the mapped ones, once', () => {
  const z = zone();
  assert.equal(applyExtraEntrances(z, 'ucla'), 1);
  assert.equal(applyExtraEntrances(z, 'ucla'), 0);
  assert.deepEqual(z.buildings[0].entrances[1], [...EXTRA_ENTRANCES.ucla![ROYCE][0]]);
  assert.equal(applyExtraEntrances(zone(), 'rosebowl'), 0);
});
