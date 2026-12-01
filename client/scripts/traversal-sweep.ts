// Headless route sweep of the grapple-and-swing simulation over the INTEGRATED world of the real game.
//   1. dump the world from the running game:  window.__game.traversal.dumpWorld('ucla')  (e2e/traversal.cjs dump
//      writes it to client/.shots/traversal-feel/world-ucla.json — the exact solids / anchors the game uses)
//   2. npx vite-node scripts/traversal-sweep.ts [-- path/to/world.json] [--foot] [--json] [--variants=3]
// Ground = the lidar terrain the game uses (world/terrain.ts on public/world/ucla.terrain.*); walkable surfaces
// on top of it (stairs, decks) are not part of the dump — the in-game sweep (window.__game.traversal.sweep())
// includes them. Prints the table of traversal/sweep.ts. Bot-measured, not human playtested.
import { buildAnchorIndexFromSolids } from '../src/traversal/world.ts';
import { UCLA_ROUTES, formatSweep, measureFoot, runSweep } from '../src/traversal/sweep.ts';
import { traversalDebug } from '../src/traversal/step.ts';
import type { AnchorKind } from '../src/traversal/types.ts';
import { Terrain, type TerrainMeta } from '../src/world/terrain.ts';

interface NodeFs { readFileSync(path: string, enc?: string): unknown; existsSync(p: string): boolean; }
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as NodeFs;
const url = (await import(/* @vite-ignore */ ['node', 'url'].join(':'))) as { fileURLToPath(u: URL): string };
const proc = (globalThis as unknown as { process: { argv: string[] } }).process;
const args = proc.argv.slice(2);
const root = url.fileURLToPath(new URL('..', import.meta.url));
const file = args.find((a) => a.endsWith('.json')) ?? root + '.shots/traversal-feel/world-ucla.json';
if (!fs.existsSync(file)) { console.error(`no world dump at ${file} — run e2e/traversal.cjs dump first`); proc.argv.length = 0; throw new Error('missing dump'); }

interface Dump { bounds: { minX: number; maxX: number; minZ: number; maxZ: number }; prisms: { ring: [number, number][]; holes?: [number, number][][]; bottom: number; top: number; ref: number }[]; anchors: number[][]; }
const dump = JSON.parse(fs.readFileSync(file, 'utf8') as string) as Dump;
const meta = JSON.parse(fs.readFileSync(root + 'public/world/ucla.terrain.json', 'utf8') as string) as TerrainMeta;
const bytes = fs.readFileSync(root + 'public/world/' + meta.file) as Uint8Array;
const raw = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const h = new Float32Array(raw.length);
for (let k = 0; k < raw.length; k++) h[k] = raw[k] * meta.scale;
const terrain = new Terrain(meta, h);

// the dumped anchors are used as they are (so the anchor set is exactly the game's), prisms rebuilt into the grid
const world = buildAnchorIndexFromSolids(dump.bounds, dump.prisms.map((p) => ({ ...p, anchors: false })), { groundAt: (x, z) => terrain.heightAt(x, z) });
const KIND: AnchorKind[] = ['corner', 'edge', 'tree', 'landmark'];
for (const a of dump.anchors) world.addAnchor(a[0], a[1], a[2], KIND[a[3]] ?? 'edge', a[4]);

const t0 = Date.now();
const vArg = args.find((a) => a.startsWith('--variants='));
// --on-foot: the bot never swings (reference speed for a runner);
// --legacy: anchor choice / wall response as before the feel pass; --bot1: the first-generation bot
if (args.includes('--legacy')) traversalDebug.legacyAim = true;
const res = runSweep(world, UCLA_ROUTES, { variants: vArg ? Number(vArg.split('=')[1]) : 1, lookAhead: !args.includes('--bot1'), swing: !args.includes('--on-foot') });
if (args.includes('--json')) console.log(JSON.stringify(res));
else {
  console.log(`world: ${world.prisms.length} prisms, ${world.anchors.length} anchors (${file.replace(root, '')})`);
  console.log(formatSweep(res));
  console.log(`(${Date.now() - t0} ms)`);
}
if (args.includes('--foot')) {
  const flat = buildAnchorIndexFromSolids({ minX: -500, maxX: 500, minZ: -500, maxZ: 500 }, []);
  console.log('on foot (flat ground):', JSON.stringify(measureFoot(flat, 0, 0, 0), (_k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v)));
}
