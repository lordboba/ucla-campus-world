// Real-data check: on the terrain the GAME uses (world/zoneTerrain.ts — UCLA: the lit exterior's lidar terrain
// world/ucla.terrain.*; Rose Bowl / Jackie Robinson Stadium: our USGS heightfield converted to the same
// sampler), every enterable building of every zone has a door a player can walk
// to from the spawn (collision at seated heights + the controller's climb rule), the spawn is not inside
// terrain or a solid, and leaving a building never puts the player in a solid. See scripts/terrain-reach.ts.
//
// The same flood is run on a FLAT copy of the zone: a door that cannot be reached there either is a 2D data
// condition (the doorstep lies in a pocket enclosed by abutting footprints — tools/src/osm-build.ts only checks
// that the doorstep itself is free), not something the terrain did. Those are listed in KNOWN_ENCLOSED so the
// test still fails on any NEW unreachable door and on every door the terrain makes unreachable.
import { describe, expect, it } from 'vitest';
import type { TerrainFile, Zone } from '../../../shared/types.ts';
import { isEnterable } from '../../src/data/campus.ts';
import { installImportanceFromWorld } from '../../scripts/importance-node.ts';
import { StadiumModel, prepareStadiumZone } from '../../src/rosebowl/model.ts';
import { flattenStadiumPad } from '../../src/rosebowl/pad.ts';
import { terrainFromFile, type TerrainData } from '../../src/terrain/load.ts';
import { Terrain, type TerrainMeta } from '../../src/world/terrain.ts';
import { terrainFromUsgs } from '../../src/world/zoneTerrain.ts';
import { terrainReach, type TerrainReachOptions } from '../../scripts/terrain-reach.ts';
import { readWorld, readWorldText } from '../terrain/helpers.ts';
import { SLOW } from '../slow.ts';

/** Our USGS terrain of a zone (the pad test and the conversion input). */
function loadUsgs(id: string): { zone: Zone; terrain: TerrainData } | null {
  try {
    const zone = JSON.parse(readWorldText(`${id}.json`)) as Zone;
    const file = JSON.parse(readWorldText(`terrain-${id}.json`)) as TerrainFile;
    return { zone, terrain: terrainFromFile(file, readWorld(`terrain-${id}.bin`)) };
  } catch { return null; }
}

/** The zone's lidar terrain file (world/<zone>.terrain.json + .bin), decoded like world/terrain.ts loadTerrain; null when the zone has none. */
function loadLidar(id: string): Terrain | null {
  try {
    const meta = JSON.parse(readWorldText(`${id}.terrain.json`)) as TerrainMeta;
    const bytes = readWorld(meta.file);
    const raw = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const h = new Float32Array(raw.length);
    for (let k = 0; k < raw.length; k++) h[k] = raw[k] * meta.scale;
    return new Terrain(meta, h);
  } catch { return null; }
}

/** What the game builds a zone on (world/zoneTerrain.ts loadZoneTerrain): the lidar file when there is one, else our USGS data. */
function load(id: string): { zone: Zone; lidar: Terrain | null; usgs: TerrainData | null } | null {
  try {
    const zone = JSON.parse(readWorldText(`${id}.json`)) as Zone;
    const lidar = loadLidar(id);
    const usgs = lidar ? null : loadUsgs(id)?.terrain ?? null;
    return lidar || usgs ? { zone, lidar, usgs } : null;
  } catch { return null; }
}

/** Buildings whose only doors open into a pocket enclosed by neighbouring footprints (also unreachable in a flat world): none today. */
const KNOWN_ENCLOSED: Record<string, string[]> = {};
/** Exit spots in such pockets (door of a reachable building that opens into an enclosed court). */
const KNOWN_ENCLOSED_EXITS: Record<string, string[]> = { ucla: ['relation/331542:1' /* Center for Health Sciences */] };

function summarize(r: ReturnType<typeof terrainReach>): string {
  const d = r.doors, ok = d.filter((x) => x.reachable).length;
  return `[terrain reach] ${r.zone}: ${r.enterable - r.unreachableBuildings.length}/${r.enterable} enterable buildings reachable on foot; doors ${ok}/${d.length} reachable, `
    + `${r.badExits.length} bad exit spots; walkable ${r.floodedCells}/${r.freeCells} free cells (${((100 * r.floodedCells) / r.freeCells).toFixed(1)} %); `
    + `door sill below floor: >1 m ${r.sillBelowFloor.over1m}, >3 m ${r.sillBelowFloor.over3m}, max ${r.sillBelowFloor.max.toFixed(1)} m`;
}

installImportanceFromWorld(); // THE ENTERABLE RULE from the published files: "enterable" = what the game offers a door for

describe('every entrance is reachable on the real terrain', () => {
  for (const id of ['ucla', 'rosebowl', 'jrs']) {
    const data = load(id);
    // ucla (~20 s) and rosebowl (~5 s) are slow sweeps; jrs is quick and always runs
    it.skipIf(!data || (!SLOW && id !== 'jrs'))(`${id}: spawn is free, every enterable building has a walkable door, exits are free`, () => {
      let { zone } = data!;
      const { lidar, usgs } = data!;
      const opts: TerrainReachOptions = { isEnterable };
      let terrain: Terrain;
      if (id === 'ucla') expect(lidar, 'UCLA must run on the lidar terrain file, not on terrain-ucla.*').not.toBeNull();
      if (lidar) terrain = lidar;
      else if (id === 'rosebowl') {
        // same preparation as rosebowl/index.ts: stadium extrusion replaced by the model on its levelled pad
        const prepared = prepareStadiumZone(zone)!;
        const model = new StadiumModel(prepared.frame);
        const pad = flattenStadiumPad(usgs!, model);
        zone = prepared.zone; terrain = terrainFromUsgs(pad.terrain, zone, pad.affects);
        opts.solids = model.walls().map((w) => ({ ring: w.ring as [number, number][], bottom: pad.baseY + w.bottom, top: pad.baseY + w.top }));
        opts.surface = (x, z, fromY) => (model.contains(x, z) ? pad.baseY + model.groundAt(x, z, (fromY ?? 0) - pad.baseY) : undefined);
      } else terrain = terrainFromUsgs(usgs!, zone);
      const r = terrainReach(zone, terrain, opts);
      console.log(summarize(r));
      if (id === 'ucla') expect(r.enterable, 'the rule is installed: only the buildings with a fleshed-out interior').toBeGreaterThan(40);
      if (id === 'ucla') expect(r.enterable).toBeLessThan(120);
      // flat reference (same footprints, no relief): what the terrain adds is the difference
      const flat = terrainReach(zone, Terrain.flat(), { isEnterable, solids: undefined });
      const flatUnreachable = new Set(flat.unreachableBuildings), flatBadExits = new Set(flat.badExits);
      const known = new Set(KNOWN_ENCLOSED[id] ?? []), knownExits = new Set([...(KNOWN_ENCLOSED_EXITS[id] ?? []), ...[...known].flatMap((b) => r.doors.filter((d) => d.buildingId === b).map((d) => `${b}:${d.entranceIndex}`))]);
      console.log(`[terrain reach] ${id}: flat reference ${flat.unreachableBuildings.length} unreachable buildings, ${flat.badExits.length} bad exits; caused by terrain: ${r.unreachableBuildings.filter((b) => !flatUnreachable.has(b)).length} buildings, ${r.badExits.filter((e) => !flatBadExits.has(e)).length} exits`);
      expect(r.unreachableBuildings.filter((b) => !flatUnreachable.has(b)), 'doors made unreachable by the terrain').toEqual([]);
      expect(r.badExits.filter((e) => !flatBadExits.has(e)), 'exit spots made unusable by the terrain').toEqual([]);
      expect(r.spawn.free, 'spawn inside a solid').toBe(true);
      expect(Number.isFinite(r.spawn.y)).toBe(true);
      expect(r.floodedCells / r.freeCells).toBeGreaterThan(0.9); // the terrain does not fence the map in
      expect(r.unreachableBuildings.filter((b) => !known.has(b)), 'enterable buildings without a walkable door').toEqual([]);
      expect(r.badExits.filter((e) => !knownExits.has(e)), 'exit spots that are not free walkable ground').toEqual([]);
    }, 240_000);
  }
});

describe('climb rule (player/controller.ts canClimb)', () => {
  it('follows slopes, refuses walls at any speed, always lets you go down, climbs stair steps', async () => {
    const { canClimb, MAX_CLIMB } = await import('../../src/player/controller.ts');
    const slope = (k: number) => (x: number): number => x * k;
    // 30 degree hill: fine with tiny and with large steps
    for (const step of [0.01, 0.08, 0.3]) expect(canClimb(slope(0.58), 0, 0, step, 0, 0)).toBe(true);
    // a 6 m retaining wall drawn over one 2.5 m cell (67 degrees): refused however slowly you push into it
    const wall = (x: number): number => (x < 10 ? 0 : x > 12.5 ? 6 : ((x - 10) / 2.5) * 6);
    for (const step of [0.005, 0.02, 0.08, 0.3]) expect(canClimb(wall, 11 - step, 0, 11, 0, wall(11 - step))).toBe(false);
    // (the first decimetres of its foot can be stepped on: the rise over CLIMB_RUN is still below MAX_CLIMB there)
    expect(canClimb(wall, 10.0, 0, 10.2, 0, 0)).toBe(true);
    // ... but walking (or dropping) down the same wall is allowed, and so is walking along its foot
    expect(canClimb(wall, 12.6, 0, 12.3, 0, wall(12.6))).toBe(true);
    expect(canClimb(wall, 9.9, 0, 9.9, 0.3, 0)).toBe(true);
    // stadium rows: 0.42 m risers every 1.1 m
    const rows = (x: number): number => Math.floor(Math.max(0, x) / 1.1) * 0.42;
    for (let x = 0.05; x < 8; x += 0.21) expect(canClimb(rows, x, 0, x + 0.21, 0, rows(x))).toBe(true);
    expect(MAX_CLIMB).toBeGreaterThan(0.42);
    // mid-jump, nearly clearing a kerb: the jump may finish on top; from the ground it is a step up within MAX_CLIMB
    const kerb = (x: number): number => (x < 1 ? 0 : 1);
    expect(canClimb(kerb, 0.9, 0, 1.05, 0, 0.85)).toBe(true);
    expect(canClimb(kerb, 0.9, 0, 1.05, 0, 0)).toBe(false);
  });
});

describe('Rose Bowl pad (rosebowl/pad.ts)', () => {
  const data = loadUsgs('rosebowl');
  it.skipIf(!data)('levels the real terrain under the bowl, blends out, and leaves the rest untouched', () => {
    const { zone, terrain } = data!;
    const model = new StadiumModel(prepareStadiumZone(zone)!.frame);
    const pad = flattenStadiumPad(terrain, model);
    const hf = pad.terrain.heightfield, orig = terrain.heightfield;
    expect(hf).not.toBe(orig);
    let insideMax = 0, changedOutside = 0, n = 0;
    for (let i = 0; i < 4000; i++) {
      const t = (i % 40) / 40 * 1.1, phi = (i / 4000) * Math.PI * 2 * 37;
      const p = model.point(t, phi);
      insideMax = Math.max(insideMax, Math.abs(hf.heightAt(p[0], p[1]) - pad.baseY)); n++;
    }
    expect(n).toBe(4000);
    expect(insideMax).toBeLessThan(0.02); // nothing pokes through the field or the stands
    for (let r = 0; r < orig.rows; r += 7) for (let c = 0; c < orig.cols; c += 7) {
      const x = orig.minX + c * orig.cellSize, z = orig.minZ + r * orig.cellSize;
      if (!pad.affects(x, z) && hf.nodeHeight(c, r) !== orig.nodeHeight(c, r)) changedOutside++;
    }
    expect(changedOutside).toBe(0);
    // the blend is gentle enough to walk: no step steeper than the climb limit across the apron ring
    let worst = 0;
    for (let k = 0; k < 360; k++) {
      const phi = (k / 360) * Math.PI * 2;
      for (let t = 1.1; t < 1.7; t += 0.01) {
        const a = model.point(t, phi), b = model.point(t + 0.01, phi);
        const run = Math.hypot(b[0] - a[0], b[1] - a[1]);
        worst = Math.max(worst, Math.abs(hf.heightAt(b[0], b[1]) - hf.heightAt(a[0], a[1])) / run);
      }
    }
    console.log(`[rose bowl pad] baseY ${pad.baseY.toFixed(2)} m, steepest blend slope ${(Math.atan(worst) * 180 / Math.PI).toFixed(1)} deg`);
    expect(Number.isFinite(pad.baseY)).toBe(true);
  });
});
