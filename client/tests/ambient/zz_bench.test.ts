import * as THREE from 'three';
import { it } from 'vitest';
import { AmbientLife, type AmbientState } from '../../src/ambient/index.ts';
import { uclaPois, uclaZone } from './_data.ts';
it('bench', () => {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.3, 900);
  for (const quality of ['phone', 'laptop', 'desktop'] as const) {
    const t0 = performance.now();
    const amb = new AmbientLife({ zone: uclaZone(), pois: uclaPois(), quality, groundAt: (x, z) => Math.sin(x * 0.03) * 3 + Math.cos(z * 0.04) * 2 });
    const build = performance.now() - t0;
    const st: AmbientState = { hourLA: 9.92, isWeekend: false, monthLA: 5, quality, weather: { condition: 'clear', precipMmH: 0, tempC: 8, windSpeedMs: 4 } };
    const f = { px: -120, py: 0, pz: 2, playerSpeed: 5, viewYaw: 1.57, camera, viewportHeight: 800, state: st, nowMs: 1.7e12 };
    const times: number[] = [];
    for (let warm = 0; warm < 300; warm++) amb.update(1 / 60, f);
    const h0 = process.memoryUsage().heapUsed;
    for (let t = 0; t < 6000; t++) {
      f.px = -120 + Math.sin(t * 0.002) * 150; f.pz = 2 + Math.sin(t * 0.0013) * 60; f.viewYaw = t * 0.003; f.nowMs += 16.7;
      if (t % 1500 === 1499) { f.px = 160; f.pz = -200; }   // teleport
      const a = performance.now(); amb.update(1 / 60, f); const d = performance.now() - a; times.push(d); if (d > 4) console.log(`  ${quality} spike frame ${t}: ${d.toFixed(1)} ms at ${f.px.toFixed(0)},${f.pz.toFixed(0)} students ${amb.counters.students}/${amb.counters.studentTarget}`);
    }
    const h1 = process.memoryUsage().heapUsed;
    times.sort((a, b) => a - b);
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    console.log(`${quality}: build ${build.toFixed(0)} ms, update avg ${avg.toFixed(3)} ms, p50 ${times[3000].toFixed(3)}, p99 ${times[5940].toFixed(3)}, max ${times[5999].toFixed(3)} ms, students ${amb.counters.students}, spawned ${amb.students.spawned}, heap delta ${((h1 - h0) / 1024).toFixed(0)} KB over 6000 frames`);
    amb.dispose();
  }
});
