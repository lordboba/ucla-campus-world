// tennisCourts feature — the tennis courts as places (world/courts.ts): the ground under them was levelled into pads
// when the terrain loaded (world/terrain.ts: flat pad + walk round it, cut / fill slopes beyond; steps from the gate
// down or up to the ground, built and walked by the outdoor stairs, world/stairs.ts). This adds what stands on the
// pads: the chain-link fences with a gate where the steps land, the nets with their posts (world/courtsMesh.ts: two
// draw calls for every court of the zone), and their collision (ZoneWorld.solids: the fence minus the gate, the nets).
import type { ZoneId } from '../../../../shared/types.ts';
import { courtSolids, type CourtPad } from '../../world/courts.ts';
import { buildCourtMeshes } from '../../world/courtsMesh.ts';
import type { AppContext, ZoneWorld } from '../context.ts';
import { terrainService } from './terrain.ts';

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const done = new Map<ZoneId, CourtPad[]>();
  ctx.onZone((world: ZoneWorld) => {
    const id = world.zone.id, scene = game.exterior(id);
    if (done.has(id) || !scene) return;
    const pads = scene.terrain.courts;
    done.set(id, pads);
    if (!pads.length) return;
    for (const pad of pads) for (const s of courtSolids(pad)) world.solids.push(s);
    try { scene.scene.add(buildCourtMeshes(pads)); } catch (err) { console.error('[tennisCourts] geometry failed', err); }
    terrainService(ctx)?.sync(id);
  });

  Object.assign(ctx.testApi, {
    /** The tennis pads of the current (or given) zone: centre, level, fence half extents, courts, gate, other openings and steps. */
    tennisCourts: (zone?: ZoneId) => (done.get(zone ?? game.state.zone) ?? []).map((p) => ({
      id: p.id, c: p.c, ax: p.ax, hu: p.hu, hv: p.hv, level: p.level, courts: p.courts.length, gate: p.gate, openings: p.openings,
      steps: p.flight ? { line: p.flight.line, bottomY: p.flight.bottomY, topY: p.flight.topY, steps: p.flight.steps } : null,
    })),
  });
}
