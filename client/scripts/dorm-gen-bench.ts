// Dorm interior CPU benchmark (node, no browser): times generateDormBuilding for every building of every
// in-zone dorm of world/dorms.json with the same footprint hints the game uses (same loop as
// scripts/check-interiors.ts), then buildDormFloor (three.js meshes, headless: the door-plate canvas atlas is
// skipped because `document` is undefined) for every floor of every building, per quality preset.
//
//   npx vite-node scripts/dorm-gen-bench.ts                 (from client/) human summary
//   npx vite-node scripts/dorm-gen-bench.ts -- --json       JSON on stdout (vite-node may need the `--`)
//   options: --reps=N (generation repetitions, default 5, min-of-N reported per building)
//            --presets=phone,laptop,desktop (default phone,laptop)  --no-build (generation only)
//
// Notes: timings are wall-clock on the host CPU (performance.now) after one warm-up pass, so JIT warm-up is
// excluded; buildDormFloor in node does NOT include the canvas atlas or any GPU upload / shader compile.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import type { ClassroomFile, DormFile, Zone } from '../../shared/types.ts';
import type { QualityPreset } from '../../shared/protocol-ext.ts';
import { Campus, isEnterable } from '../src/data/campus.ts';
import { buildDormFloor, disposeDormAssets, footprintHintFromRing, generateDormBuilding, listEnterableRooms, type DormLayout } from '../src/dorms/index.ts';

const argv = process.argv.slice(2);
const JSON_OUT = argv.includes('--json');
const REPS = Math.max(1, Number((argv.find((a) => a.startsWith('--reps=')) ?? '--reps=5').split('=')[1]) || 5);
const PRESETS = ((argv.find((a) => a.startsWith('--presets=')) ?? '--presets=phone,laptop').split('=')[1].split(',').filter(Boolean)) as QualityPreset[];
const NO_BUILD = argv.includes('--no-build');

const here = dirname(fileURLToPath(import.meta.url));
const world = resolve(here, '../public/world');
const zone = JSON.parse(readFileSync(resolve(world, 'ucla.json'), 'utf8')) as Zone;
const file = JSON.parse(readFileSync(resolve(world, 'classrooms.json'), 'utf8')) as ClassroomFile;
const dormFile = JSON.parse(readFileSync(resolve(world, 'dorms.json'), 'utf8')) as DormFile;
const campus = new Campus(zone, file);

interface Job { dormId: string; buildingId: string; gen: () => DormLayout; }
const jobs: Job[] = [];
for (const dorm of dormFile.dorms) {
  if (!dorm.inZone) continue;
  for (const id of dorm.osmBuildingIds) {
    const b = campus.buildingById.get(id);
    if (!b || !isEnterable(b)) continue;
    const hint = footprintHintFromRing(b.footprint);
    jobs.push({ dormId: dorm.id, buildingId: id, gen: () => generateDormBuilding(dorm, { footprintHint: hint }) });
  }
}

const round = (x: number, d = 3): number => Math.round(x * 10 ** d) / 10 ** d;
const pct = (xs: number[], p: number): number => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };

// ---- generation
for (const j of jobs) j.gen(); // warm-up (JIT)
interface GenRow { dormId: string; buildingId: string; ms: number; floors: number; rooms: number; units: number; furniture: number; doors: number; }
const rows: GenRow[] = [];
const layouts = new Map<string, DormLayout>();
let totalMinMs = 0;
const passTotals: number[] = [];
for (let rep = 0; rep < REPS; rep++) {
  const t0 = performance.now();
  for (const j of jobs) j.gen();
  passTotals.push(performance.now() - t0);
}
for (const j of jobs) {
  let best = Infinity, layout!: DormLayout;
  for (let rep = 0; rep < REPS; rep++) { const t = performance.now(); layout = j.gen(); best = Math.min(best, performance.now() - t); }
  layouts.set(j.buildingId, layout);
  let rooms = 0, units = 0, furniture = 0, doors = 0;
  for (const f of layout.floors) { rooms += f.rooms.length; units += f.units.length; doors += f.doors.length; for (const r of f.rooms) furniture += r.furniture.length; }
  rows.push({ dormId: j.dormId, buildingId: j.buildingId, ms: round(best), floors: layout.floors.length, rooms, units, furniture, doors });
  totalMinMs += best;
}
const maxRow = rows.reduce((a, b) => (b.ms > a.ms ? b : a), rows[0]);
const targets = [...layouts.values()].reduce((n, l) => n + listEnterableRooms(l).length, 0);
const generation = {
  buildings: rows.length,
  dorms: new Set(rows.map((r) => r.dormId)).size,
  reps: REPS,
  totalMs: { sumOfPerBuildingMin: round(totalMinMs, 2), passMin: round(Math.min(...passTotals), 2), passMedian: round(pct(passTotals, 0.5), 2) },
  perBuildingMs: { max: maxRow.ms, maxAt: `${maxRow.dormId} (${maxRow.buildingId})`, median: round(pct(rows.map((r) => r.ms), 0.5)), p90: round(pct(rows.map((r) => r.ms), 0.9)) },
  totals: {
    floors: rows.reduce((n, r) => n + r.floors, 0), rooms: rows.reduce((n, r) => n + r.rooms, 0), roomTargets: targets,
    units: rows.reduce((n, r) => n + r.units, 0), furniture: rows.reduce((n, r) => n + r.furniture, 0), doors: rows.reduce((n, r) => n + r.doors, 0),
  },
  maxPerBuilding: { floors: Math.max(...rows.map((r) => r.floors)), rooms: Math.max(...rows.map((r) => r.rooms)), furniture: Math.max(...rows.map((r) => r.furniture)) },
  slowest: [...rows].sort((a, b) => b.ms - a.ms).slice(0, 8),
  perBuilding: rows,
};

// ---- buildDormFloor (headless three.js)
interface BuildStats { preset: QualityPreset; floors: number; totalMs: number; perFloorMs: { mean: number; median: number; p90: number; max: number; maxAt: string }; drawCalls: { mean: number; max: number }; triangles: { mean: number; max: number; maxAt: string }; disposeMsTotal: number; }
let build: { ok: true; note: string; presets: BuildStats[]; samples: Record<string, unknown> } | { ok: false; error: string } | null = null;
if (!NO_BUILD) {
  try {
    const presets: BuildStats[] = [];
    const samples: Record<string, unknown> = {};
    for (const preset of PRESETS) {
      // warm-up: one floor of every building (materials / prototypes are cached module-wide, like in the game)
      for (const l of layouts.values()) buildDormFloor(l, 0, preset).dispose();
      const times: number[] = [], calls: number[] = [], tris: number[] = [];
      let maxT = 0, maxTAt = '', maxTri = 0, maxTriAt = '', disposeMs = 0;
      for (const [bid, l] of layouts) {
        for (let fi = 0; fi < l.floors.length; fi++) {
          const t = performance.now();
          const fb = buildDormFloor(l, fi, preset);
          const dt = performance.now() - t;
          times.push(dt); calls.push(fb.drawCalls); tris.push(fb.triangles);
          if (dt > maxT) { maxT = dt; maxTAt = `${l.dormId} (${bid}) floor ${fi}`; }
          if (fb.triangles > maxTri) { maxTri = fb.triangles; maxTriAt = `${l.dormId} (${bid}) floor ${fi}`; }
          const t2 = performance.now(); fb.dispose(); disposeMs += performance.now() - t2;
        }
      }
      presets.push({
        preset, floors: times.length, totalMs: round(times.reduce((a, b) => a + b, 0), 1),
        perFloorMs: { mean: round(times.reduce((a, b) => a + b, 0) / times.length), median: round(pct(times, 0.5)), p90: round(pct(times, 0.9)), max: round(maxT), maxAt: maxTAt },
        drawCalls: { mean: round(calls.reduce((a, b) => a + b, 0) / calls.length, 1), max: Math.max(...calls) },
        triangles: { mean: Math.round(tris.reduce((a, b) => a + b, 0) / tris.length), max: maxTri, maxAt: maxTriAt },
        disposeMsTotal: round(disposeMs, 1),
      });
      // the three dorms the browser harness measures: ground floor + a typical upper floor
      for (const id of ['dykstra-hall', 'sproul-hall', 'rieber-terrace', 'de-neve-acacia', 'hitch-suites']) {
        const l = [...layouts.values()].find((x) => x.dormId === id);
        if (!l) continue;
        for (const fi of [0, Math.min(2, l.floors.length - 1)]) {
          let best = Infinity, fb = null as ReturnType<typeof buildDormFloor> | null;
          for (let r = 0; r < 5; r++) { const t = performance.now(); const b = buildDormFloor(l, fi, preset); best = Math.min(best, performance.now() - t); if (fb) fb.dispose(); fb = b; }
          samples[`${id}/f${fi}/${preset}`] = { ms: round(best), drawCalls: fb!.drawCalls, triangles: fb!.triangles, lights: fb!.lights.length };
          fb!.dispose();
        }
      }
    }
    disposeDormAssets();
    build = { ok: true, note: 'node headless: no canvas door-plate atlas (document undefined), no GPU upload / shader compile', presets, samples };
  } catch (err) {
    build = { ok: false, error: (err as Error).stack ?? String(err) };
  }
}

const out = { tool: 'client/scripts/dorm-gen-bench.ts', node: process.version, date: new Date().toISOString(), generation, buildDormFloor: build };
if (JSON_OUT) {
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
} else {
  const g = generation;
  console.log(`generateDormBuilding: ${g.buildings} buildings of ${g.dorms} in-zone dorms, min of ${g.reps} reps`);
  console.log(`  all buildings: ${g.totalMs.sumOfPerBuildingMin} ms (sum of per-building min), one full pass min ${g.totalMs.passMin} / median ${g.totalMs.passMedian} ms`);
  console.log(`  per building: median ${g.perBuildingMs.median} ms, p90 ${g.perBuildingMs.p90} ms, max ${g.perBuildingMs.max} ms (${g.perBuildingMs.maxAt})`);
  console.log(`  totals: ${g.totals.floors} floors, ${g.totals.rooms} rooms (${g.totals.roomTargets} teleport targets), ${g.totals.units} units, ${g.totals.furniture} furniture items, ${g.totals.doors} doors`);
  console.log(`  max per building: ${g.maxPerBuilding.floors} floors, ${g.maxPerBuilding.rooms} rooms, ${g.maxPerBuilding.furniture} furniture`);
  if (build && build.ok) {
    for (const p of build.presets) console.log(`buildDormFloor[${p.preset}]: ${p.floors} floors, total ${p.totalMs} ms; per floor mean ${p.perFloorMs.mean} / median ${p.perFloorMs.median} / p90 ${p.perFloorMs.p90} / max ${p.perFloorMs.max} ms (${p.perFloorMs.maxAt}); draw calls mean ${p.drawCalls.mean} max ${p.drawCalls.max}; triangles mean ${p.triangles.mean} max ${p.triangles.max}`);
    for (const [k, v] of Object.entries(build.samples)) console.log(`  ${k}: ${JSON.stringify(v)}`);
    console.log(`  (${build.note})`);
  } else if (build) console.log(`buildDormFloor failed in node: ${build.error}`);
}
