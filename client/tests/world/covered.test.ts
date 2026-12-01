// Covered ground (world/covered.ts): the street under an underpass deck is asphalt with nothing planted or painted
// on it — the regions come from world/passages.json when a zone is loaded (passages/apply.ts).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PassageFile, Zone } from '../../../shared/types.ts';
import { applyPassages } from '../../src/passages/apply.ts';
import { bucketParts } from '../../src/world/bikeScenery.ts';
import { CollisionGrid } from '../../src/world/collision.ts';
import { coveredGroundAt, coveredRects, coveredUniforms, MAX_COVERED, setCoveredGround } from '../../src/world/covered.ts';
import { collectTreePositions } from '../../src/world/props.ts';

const WORLD = new URL('../../public/world/', import.meta.url);
const json = <T>(name: string): T => JSON.parse(new TextDecoder().decode(readFileSync(new URL(name, WORLD) as unknown as string))) as T;

describe('covered ground', () => {
  it('rectangles of the registered rings; nothing registered, nothing covered', () => {
    expect(coveredGroundAt('nowhere', 0, 0)).toBe(false);
    setCoveredGround('test', [[[0, 0], [10, 0], [10, 4], [0, 4]], [[20, 20], [22, 20]]]);
    expect(coveredRects('test')).toEqual([[0, 10, 0, 4]]);
    expect(coveredGroundAt('test', 5, 2)).toBe(true);
    expect(coveredGroundAt('test', 5, 4.01)).toBe(false);
    expect(coveredGroundAt('test', -0.01, 2)).toBe(false);
    const u = coveredUniforms('test').uCovered.value;
    expect(u).toHaveLength(MAX_COVERED * 4);
    expect(u.slice(0, 8)).toEqual([0, 10, 0, 4, 1, 0, 1, 0]); // unused slots are empty rectangles
    expect(coveredUniforms('nowhere').uCovered.value.slice(0, 4)).toEqual([1, 0, 1, 0]);
  });

  it('UCLA: the Strathmore Place tunnel under Parking 8 / Spaulding Field, from world/passages.json', () => {
    const zone = json<Zone>('ucla.json'), file = json<PassageFile>('passages.json');
    // (with the Parking 8 model present its synthetic deck is not built — the street under it is covered all the same)
    applyPassages(zone, file, new Set(['way/422876617']));
    expect(zone.buildings.some((b) => b.id === 'synthetic/strathmore-place-deck')).toBe(false);
    expect(coveredRects('ucla')).toEqual([[-331.2, -200.6, 234, 261.4]]);
    expect(coveredGroundAt('ucla', -266, 245.6)).toBe(true);    // the carriageway
    expect(coveredGroundAt('ucla', -266, 240)).toBe(true);      // the tunnel sidewalk
    expect(coveredGroundAt('ucla', -266, 230)).toBe(false);     // Spaulding Field on real ground, north of the retaining wall
    expect(coveredGroundAt('ucla', -190, 245.4)).toBe(false);   // the street outside the east mouth
    expect(coveredGroundAt('rosebowl', -266, 245.6)).toBe(false);

    // the lidar's trees over the lid (27 today) are the ones Greenery.load drops; shrubs: none there
    const trees = json<{ trees: number[][] }>('ucla.trees.json').trees;
    const inside = trees.filter((t) => coveredGroundAt('ucla', t[0], t[1]));
    console.log(`[covered] ucla: ${inside.length} of ${trees.length} lidar trees stand over the tunnel lid and are not planted on the street`);
    expect(inside.length).toBeGreaterThan(10);
    expect(inside.length).toBeLessThan(60);
    // placeholder trees and bike props follow the same rule
    for (const [x, z] of collectTreePositions(zone, new CollisionGrid())) expect(coveredGroundAt('ucla', x, z)).toBe(false);
    const bikes = { zone: 'ucla', models: { rack: 'rack.glb' }, items: [{ id: 'a', parts: [['rack', -266, 245.6, 0], ['rack', -190, 245.4, 0]] as [string, number, number, number][] }] };
    expect([...bucketParts(bikes, 1).values()].reduce((n, c) => n + c.count, 0)).toBe(1);
    expect([...bucketParts({ ...bikes, zone: undefined }, 1).values()].reduce((n, c) => n + c.count, 0)).toBe(2);
  });
});
