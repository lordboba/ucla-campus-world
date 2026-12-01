// stairs feature — exterior flights of steps from OSM (world/stairs.json) built through ONE abstraction
// (client/src/stairs: spec.ts resolves a StairSpec per highway=steps way from its OSM tags + the terrain; build.ts
// draws treads / risers / cheek walls / handrails / landings / ramps / tactile strips, merged per 256 m chunk;
// surface.ts gives the walkable height function and the rail collision prisms).
//   - ZoneWorld.surfaces: the treads and landings (the player follows them); ZoneWorld.solids: the railings only
//     (open ends and unrailed sides stay walkable).
//   - Skipped: stairs inside building outlines, indoor / underground ways, stairs a landmark model already covers
//     (Janss Steps ...): see stairs/plan.ts.
//   - Replaces the POI layer's generic stair corridors (app/features/pois.ts excludes kind 'stairs' while this
//     service exists), so every flight is drawn and walked exactly once.
import type { StairFile, ZoneId } from '../../../../shared/types.ts';
import type { QualityPreset } from '../../../../shared/protocol-ext.ts';
import { buildStairMeshes } from '../../stairs/build.ts';
import { planStairs, type LandmarkCover, type StairDecision } from '../../stairs/plan.ts';
import { resolveStair } from '../../stairs/spec.ts';
import { railSolids, StairIndex } from '../../stairs/surface.ts';
import type { AppContext, ZoneWorld } from '../context.ts';
import { terrainService } from './terrain.ts';

export interface StairsService {
  decisions(zone?: ZoneId): StairDecision[];
  index(zone?: ZoneId): StairIndex | undefined;
}
export const stairsService = (ctx: AppContext): StairsService | undefined => ctx.services.get('stairs') as StairsService | undefined;

const manifests = Object.values(import.meta.glob<LandmarkCover>(['../../world/landmarks/*.json', '../../world/landmarks/gen/*.json'], { eager: true, import: 'default' }));

export async function register(ctx: AppContext): Promise<void> {
  const { game } = ctx;
  const res = await fetch('./world/stairs.json');
  if (!res.ok) throw new Error(`world/stairs.json: HTTP ${res.status}`);
  const file = (await res.json()) as StairFile;
  const zones = new Map<ZoneId, { decisions: StairDecision[]; index: StairIndex; mesh: ReturnType<typeof buildStairMeshes> | null }>();

  const draw = (world: ZoneWorld, quality: QualityPreset): void => {
    const z = zones.get(world.zone.id), scene = game.exterior(world.zone.id);
    if (!z || !scene) return;
    if (z.mesh) { z.mesh.group.removeFromParent(); z.mesh.dispose(); }
    const specs = z.decisions.flatMap((d) => (d.spec ? [d.spec] : []));
    z.mesh = buildStairMeshes(specs, { ground: (x, zz) => world.terrainAt(x, zz), phone: quality === 'phone' });
    scene.scene.add(z.mesh.group);
  };

  ctx.onZone((world) => {
    if (zones.has(world.zone.id)) return;
    const decisions = planStairs(file, world.zone.id, (x, z) => world.terrainAt(x, z), manifests);
    const index = new StairIndex();
    for (const d of decisions) if (d.spec) {
      index.add(d.spec);
      for (const s of railSolids(d.spec)) world.solids.push({ ring: s.ring, bottom: s.bottom, top: s.top });
    }
    zones.set(world.zone.id, { decisions, index, mesh: null });
    world.surfaces.push((x, z, fromY) => index.surfaceAt(x, z, fromY));
    try { draw(world, ctx.quality); } catch (err) { console.error('[stairs] geometry failed', err); }
    terrainService(ctx)?.sync(world.zone.id);
  });
  game.bus.on('quality:changed', ({ settings, previous }) => {
    if ((settings.preset === 'phone') === (previous.preset === 'phone')) return;
    for (const id of zones.keys()) { const w = ctx.worlds.get(id); if (w) draw(w, settings.preset); }
  });

  ctx.services.set('stairs', {
    decisions: (zone = game.state.zone) => zones.get(zone)?.decisions ?? [],
    index: (zone = game.state.zone) => zones.get(zone)?.index,
  } satisfies StairsService);

  Object.assign(ctx.testApi, {
    /** Stair layer summary of the current (or given) zone: built / skipped counts, skip reasons, meshes, triangles. */
    stairStats: (zone?: ZoneId) => {
      const z = zones.get(zone ?? game.state.zone);
      if (!z) return null;
      const reasons: Record<string, number> = {};
      for (const d of z.decisions) if (d.skip) { const k = d.skip.replace(/ (way|relation)\/\d+.*$/, '').replace(/ [\d.]+ m.*$/, ''); reasons[k] = (reasons[k] ?? 0) + 1; }
      return { total: z.decisions.length, built: z.index.specs.length, skipped: reasons, meshes: z.mesh?.meshes ?? 0, triangles: z.mesh?.triangles ?? 0 };
    },
    /** One built flight: its resolved spec (for screenshots / walk tests). */
    stairSpec: (id: string, zone?: ZoneId) => zones.get(zone ?? game.state.zone)?.decisions.find((d) => d.way.id === id) ?? null,
    /**
     * TEST ONLY (screenshots of cases campus OSM never tags): redraw one flight as if OSM had `tags` on top of its real
     * ones (e.g. { 'handrail:left': 'yes' } or { width: '6' }). Geometry only: surfaces / solids keep the real spec.
     * Pass null to restore. Returns the preview spec.
     */
    previewStairTags: (id: string, tags: Record<string, string> | null) => {
      const world = ctx.world(), z = zones.get(world.zone.id), d = z?.decisions.find((x) => x.way.id === id);
      if (!z || !d) return null;
      const orig = (d as StairDecision & { orig?: StairDecision['spec'] }).orig ?? d.spec;
      (d as StairDecision & { orig?: StairDecision['spec'] }).orig = orig;
      d.spec = tags ? resolveStair({ ...d.way, tags: { ...d.way.tags, ...tags } }, (x, zz) => world.terrainAt(x, zz)).spec : orig;
      draw(world, ctx.quality);
      return d.spec;
    },
  });
}
