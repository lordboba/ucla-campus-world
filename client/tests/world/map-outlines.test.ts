// The maps draw what the scene draws: outlines a walk-in model replaces are in neither (ui/mapDraw.ts zoneWithout,
// Game.mapZone). The Rose Bowl's are left out by its scene (rosebowl/glb.ts); Drake's by the loader, for everybody.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Zone } from '../../../shared/types.ts';
import { MODEL_REPLACED_OUTLINES as ROSE_BOWL } from '../../src/rosebowl/glb.ts';
import { zoneWithout } from '../../src/ui/mapDraw.ts';
import { MODEL_REPLACED_OUTLINES, dropReplacedOutlines } from '../../src/world/replacedOutlines.ts';

const load = (id: string): Zone => JSON.parse(new TextDecoder().decode(readFileSync(new URL(`../../public/world/${id}.json`, import.meta.url) as unknown as string))) as Zone;

describe('outlines the scene drops are not on the maps', () => {
  it('Rose Bowl: the six pavilion outlines are real, nameless, and gone from the map zone; nothing else goes', () => {
    const zone = load('rosebowl'), map = zoneWithout(zone, ROSE_BOWL);
    for (const id of ROSE_BOWL) { expect(zone.buildings.find((b) => b.id === id)?.name, id).toBeFalsy(); expect(zone.buildings.some((b) => b.id === id), id).toBe(true); }
    expect(map.buildings.length).toBe(zone.buildings.length - ROSE_BOWL.size);
    expect(map.buildings.some((b) => ROSE_BOWL.has(b.id))).toBe(false);
    expect(zone.buildings.length - map.buildings.length).toBe(6);
    // identity: the maps redraw only when the zone object changes
    expect(zoneWithout(zone, ROSE_BOWL)).toBe(map);
    expect(zoneWithout(zone, new Set())).toBe(zone);
    expect(zoneWithout(zone, undefined)).toBe(zone);
    expect(zoneWithout(map, ROSE_BOWL)).toBe(map);
  });
  it('Drake: the loader takes the grandstand outline out of the game zone itself, which is what the maps read', () => {
    const zone = load('ucla');
    const gone = dropReplacedOutlines(zone);
    expect(gone).toEqual(MODEL_REPLACED_OUTLINES.drake_stadium);
    expect(zone.buildings.some((b) => gone.includes(b.id))).toBe(false);
  });
});
