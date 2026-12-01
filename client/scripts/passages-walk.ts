// Static walkability audit of every passage (run by tests/passages/walk.test.ts and by hand:
// `npx vite-node scripts/passages-walk.ts`): the zone as the game builds it (courts + passages applied), the building
// prisms (world/solids.ts, through the passage forms) + the landmark manifests' solids / walls (exteriorScene),
// carved like the game carves them (passages/carve.ts), on the real lidar terrain; each passage's centre line inside
// its cut strips is sampled every 0.4 m: a player circle must not be pushed, and every step must pass the climb rule.
import { readFileSync } from 'node:fs';
import type { CourtyardFile, PassageFile, Zone } from '../../shared/types.ts';
import { applyCourtyards } from '../src/courtyards/apply.ts';
import { applyPassages } from '../src/passages/apply.ts';
import { carvePassages } from '../src/passages/carve.ts';
import { PLAYER_RADIUS } from '../src/player/playerConst.ts';
import { canClimb } from '../src/player/climbRule.ts';
import { CollisionGrid } from '../src/world/collision.ts';
import { landmarksFor } from '../src/world/landmarks.ts';
import { addTerrainBuildingSolids } from '../src/world/solids.ts';
import { loadLidar } from './lidar.ts';

const WORLD = new URL('../public/world/', import.meta.url);
const read = <T>(n: string): T => JSON.parse(readFileSync(new URL(n, WORLD).pathname, 'utf8')) as T;

export interface WalkIssue { id: string; kind: string; at: [number, number]; push?: number; climb?: number; modelled: boolean }

export function auditPassages(): { checked: number; issues: WalkIssue[] } {
  const zone = read<Zone>('ucla.json');
  const file = read<PassageFile>('passages.json');
  const terrain = loadLidar('ucla')!;
  const lms = landmarksFor('ucla', zone.buildings.map((b) => b.id));
  applyCourtyards(zone, read<CourtyardFile>('courtyards.json'));
  applyPassages(zone, file, new Set(lms.map((l) => l.buildingId)));
  const grid = new CollisionGrid(16);
  addTerrainBuildingSolids(grid, zone, terrain);
  const byId = new Map(zone.buildings.map((b) => [b.id, b]));
  for (const lm of lms) {
    const b = byId.get(lm.buildingId);
    const g = b ? terrain.baseOf(b.id, b.centroid) : terrain.baseOf(lm.buildingId, lm.center);
    for (const [x0, x1, z0, z1, top] of lm.solids) grid.add([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], undefined, g - 60, g + top, -1);
    for (const w of lm.walls ?? []) grid.add(w.ring, undefined, g + (w.bottom ?? -60), g + w.top, -1);
  }
  carvePassages(grid, file.passages.filter((p) => p.zone === 'ucla'), (x, z) => terrain.heightAt(x, z));
  const probe = (x: number, z: number): number => terrain.heightAt(x, z);
  const issues: WalkIssue[] = [];
  let checked = 0;
  for (const p of file.passages) {
    if (p.zone !== 'ucla' || p.kind === 'underpass' || !p.strips?.length) continue;
    checked++;
    for (const strip of p.strips) {
      const c = strip.centre;
      // the strip's first / last metre is the cut's extension beyond the way (into open ground at a mouth, or into the
      // wall where a covered stub ends at a door inside the building): only the way itself is audited
      let L = 0; for (let i = 1; i < c.length; i++) L += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]);
      let s = 0;
      let worst: WalkIssue | null = null;
      for (let i = 1; i < c.length; i++) {
        const a = c[i - 1], b = c[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(l / 0.4));
        for (let k = 1; k <= n; k++) {
          const x0 = a[0] + ((b[0] - a[0]) * (k - 1)) / n, z0 = a[1] + ((b[1] - a[1]) * (k - 1)) / n;
          const x = a[0] + ((b[0] - a[0]) * k) / n, z = a[1] + ((b[1] - a[1]) * k) / n;
          s += l / n;
          if (s < 1.05 || s > L - 1.05) continue;
          const pos = { x, z }, y = probe(x, z);
          const pushed = grid.resolveCircle(pos, PLAYER_RADIUS * 0.9, y) ? Math.hypot(pos.x - x, pos.z - z) : 0;
          const up = canClimb(probe, x0, z0, x, z, probe(x0, z0)) && canClimb(probe, x, z, x0, z0, y);
          if (pushed > 0.15 || !up) {
            const climb = Math.abs(probe(x, z) - probe(x0, z0));
            if (!worst || pushed > (worst.push ?? 0)) worst = { id: p.id, kind: p.kind, at: [+x.toFixed(1), +z.toFixed(1)], ...(pushed > 0.15 ? { push: +pushed.toFixed(2) } : {}), ...(!up ? { climb: +climb.toFixed(2) } : {}), modelled: !!p.modelled?.length };
          }
        }
      }
      if (worst) issues.push(worst);
    }
  }
  return { checked, issues };
}

if (!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.VITEST) {
  const r = auditPassages();
  console.log(`[passages-walk] ${r.checked} passages checked, ${r.issues.length} with problems`);
  for (const i of r.issues) console.log('  ', JSON.stringify(i));
}
