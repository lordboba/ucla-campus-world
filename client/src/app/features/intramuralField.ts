// intramuralField feature: the Intramural Field east of Drake Stadium (zone 'ucla', the grass area named
// "Intramural Field" in the zone data) built out as the turf complex it is: turf and lines, perimeter fence with
// windscreen and gates, ball-stop netting, light towers, goals, bleachers, team benches and a scaffold filming
// tower (world/intramuralField.ts plans it from the area's ring, world/intramuralFieldMesh.ts draws it), plus
// their collision (ZoneWorld.solids).
import type { ZoneId } from '../../../../shared/types.ts';
import { IM_FIELD_NAME, intramuralSolids, planIntramuralField, type IntramuralField } from '../../world/intramuralField.ts';
import { buildIntramuralField } from '../../world/intramuralFieldMesh.ts';
import type { AppContext, ZoneWorld } from '../context.ts';

export function register(ctx: AppContext): void {
  const { game } = ctx;
  const done = new Map<ZoneId, IntramuralField | null>();
  ctx.onZone((world: ZoneWorld) => {
    const id = world.zone.id, scene = game.exterior(id);
    if (done.has(id) || !scene) return;
    const area = world.zone.areas.find((a) => a.name === IM_FIELD_NAME && a.kind === 'grass');
    const plan = area ? planIntramuralField(area.ring) : null;
    done.set(id, plan);
    if (!plan) return;
    // the drawn ground (the same sampler the courts and markings layer drape on)
    const h = (x: number, z: number): number => scene.terrain.heightAt(x, z);
    for (const s of intramuralSolids(plan)) {
      const ys = s.ring.map(([x, z]) => h(x, z));
      world.solids.push({ ring: s.ring as [number, number][], bottom: Math.min(...ys) - 0.3, top: Math.max(...ys) + s.height });
    }
    try { scene.scene.add(buildIntramuralField(plan, h)); } catch (err) { console.error('[intramuralField] geometry failed', err); }
  });

  Object.assign(ctx.testApi, {
    /** The Intramural Field plan of the current (or given) zone: fence rectangle, fields, gates, lights, bleachers, tower. */
    intramuralField: (zone?: ZoneId) => {
      const p = done.get(zone ?? game.state.zone);
      return p ? { fence: p.fence, fields: p.fields, gates: p.gates, lights: p.lights.length, bleachers: p.bleachers.map((b) => b.c), tower: p.tower.c } : null;
    },
  });
}
