import { buildAnchorIndexFromSolids } from '../src/traversal/world.ts';
import { UCLA_ROUTES } from '../src/traversal/sweep.ts';
import { createSwingBot } from '../src/traversal/bot.ts';
import { stepTraversalInto } from '../src/traversal/step.ts';
import { createInput, createState } from '../src/traversal/types.ts';
import { traversalAnim } from '../src/traversal/camera.ts';
import { Terrain, type TerrainMeta } from '../src/world/terrain.ts';
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as any;
const proc = (globalThis as any).process;
const root = new URL('..', import.meta.url).pathname;
const dump = JSON.parse(fs.readFileSync(root + '.shots/traversal-feel/world-ucla.json', 'utf8'));
const meta = JSON.parse(fs.readFileSync(root + 'public/world/ucla.terrain.json', 'utf8')) as TerrainMeta;
const bytes = fs.readFileSync(root + 'public/world/' + meta.file);
const raw = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const h = new Float32Array(raw.length); for (let k = 0; k < raw.length; k++) h[k] = raw[k] * meta.scale;
const terrain = new Terrain(meta, h);
const world = buildAnchorIndexFromSolids(dump.bounds, dump.prisms.map((p: any) => ({ ...p, anchors: false })), { groundAt: (x, z) => terrain.heightAt(x, z) });
const KIND = ['corner', 'edge', 'tree', 'landmark'] as const;
for (const a of dump.anchors) world.addAnchor(a[0], a[1], a[2], KIND[a[3]], a[4]);
const id = proc.argv[2] ?? 'fox', every = Number(proc.argv[3] ?? 2), from = Number(proc.argv[4] ?? 0), to = Number(proc.argv[5] ?? 1e9);
const r = UCLA_ROUTES.find((q) => q.id === id)!;
const s = createState(r.from[0], world.groundAt(r.from[0], r.from[1]), r.from[1]);
const bot = createSwingBot({ targetX: r.to[0], targetZ: r.to[1] }); const input = createInput();
let next = 0;
while (s.time < 200) {
  bot.update(s, world, input); if (bot.arrived) break;
  stepTraversalInto(s, s, input, world, 1 / 60);
  if (s.time >= next && s.time >= from && s.time <= to) { next = s.time + every; console.log(s.time.toFixed(1).padStart(6), s.x.toFixed(0).padStart(5), s.y.toFixed(1).padStart(6), s.z.toFixed(0).padStart(5), 'agl', (s.y - world.groundAt(s.x, s.z)).toFixed(1).padStart(5), 'v', Math.hypot(s.vx, s.vy, s.vz).toFixed(1).padStart(5), traversalAnim(s).padEnd(7), s.zip ? 'zip' : s.attached ? 'att' : '', 'yaw', input.camYaw.toFixed(2), 'd', Math.hypot(r.to[0] - s.x, r.to[1] - s.z).toFixed(0)); }
}
console.log('arrived', bot.arrived, s.time.toFixed(1));
