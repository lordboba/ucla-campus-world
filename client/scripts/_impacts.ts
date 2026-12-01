// scratch analysis (not kept): classify the bot's mid-air impacts
import { buildAnchorIndexFromSolids } from '../src/traversal/world.ts';
import { UCLA_ROUTES } from '../src/traversal/sweep.ts';
import { createSwingBot } from '../src/traversal/bot.ts';
import { stepTraversalInto, lastPick } from '../src/traversal/step.ts';
import { createInput, createState } from '../src/traversal/types.ts';
import { insidePrismXZ, nearest, nearestEdge } from '../src/traversal/geom.ts';
import { Terrain, type TerrainMeta } from '../src/world/terrain.ts';
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as any;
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
const cls: Record<string, number> = {}; const add = (k: string) => { cls[k] = (cls[k] ?? 0) + 1; };
let total = 0, time = 0, picks = 0, picksBlocked = 0; const lost: number[] = [];
for (const r of UCLA_ROUTES) for (const o of [[0, 0], [4, 3], [-3, 5]]) {
  const s = createState(r.from[0] + o[0], world.groundAt(r.from[0], r.from[1]), r.from[1] + o[1]);
  const bot = createSwingBot({ targetX: r.to[0], targetZ: r.to[1] }); const input = createInput();
  const dist = Math.hypot(r.to[0] - r.from[0], r.to[1] - r.from[1]);
  let last = 0, lastAnchorPrism = -1, lastKind = '', relT = -9;
  let prevAtt = false, lastAS = s.attachSeq, pickBlocked = false, pickArc = 0;
  while (s.time < dist / 2.5 + 60) {
    bot.update(s, world, input); if (bot.arrived) break;
    const wasAtt = s.attached, age = s.attachAge, wasZip = s.zip;
    if (s.attachSeq !== lastAS) { lastAS = s.attachSeq; pickBlocked = lastPick.blocked; pickArc = lastPick.arc; picks++; if (pickBlocked) picksBlocked++; }
    if (s.attached) { const a = world.anchors[s.anchorId]; lastAnchorPrism = a?.prism ?? -1; lastKind = a?.kind ?? ''; }
    stepTraversalInto(s, s, input, world, 1 / 60);
    if (prevAtt && !s.attached) relT = s.time; prevAtt = s.attached;
    if (s.impactSeq !== last) {
      last = s.impactSeq; total++; lost.push(s.impactSpeed);
      // which prism did we hit? nearest prism wall
      const out: number[] = []; const n = world.queryPrisms(s.x - 1, s.z - 1, s.x + 1, s.z + 1, out);
      let hit = -1, best = 1e9;
      for (let i = 0; i < n; i++) { const p = world.prisms[out[i]]; if (s.y >= p.top || s.y + 1.8 <= p.bottom) continue; nearestEdge(p, s.x, s.z); if (nearest.d2 < best) { best = nearest.d2; hit = out[i]; } }
      const p = hit >= 0 ? world.prisms[hit] : null;
      const small = p ? (p.maxX - p.minX < 6 && p.maxZ - p.minZ < 6) : false;
      const zipk = wasZip ? 'ZIP ' : ''; const k = zipk + (wasAtt ? `attached(${lastKind}${age < 0.4 ? ',early' : ''}${pickBlocked ? ',PREDICTED' : ',unpredicted'})` : (s.time - relT < 1.2 ? 'afterRelease' : 'freefall')) + ' -> ' + (small ? 'trunk' : hit === lastAnchorPrism ? 'ownFacade' : 'otherWall') + (s.wall === 2 ? ' =>climb' : s.wall === 1 ? ' =>wallrun' : '');
      add(k);
    }
  }
  time += s.time;
}
console.log('picks', picks, 'predicted blocked', picksBlocked);
console.log('impacts', total, 'per min', (total * 60 / time).toFixed(2), 'mean lost', (lost.reduce((a, b) => a + b, 0) / lost.length).toFixed(1));
for (const [k, v] of Object.entries(cls).sort((a, b) => b[1] - a[1])) console.log(String(v).padStart(4), k);
