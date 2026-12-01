// Adapter onto the exterior layer's own outdoor stairs (world/<zone>.stairs.json -> world/stairs.ts, the other
// contributor's flights: THEIR geometry is what is drawn and walked). They carry no railings, so for every flight
// built from an OSM way this makes a RAILS-ONLY StairSpec on THAT flight's geometry (line bottom -> top, bottomY,
// topY, steps, width) with the railing resolved from the OSM way's tags by spec.ts (handrail / handrail:left|right|
// center, documented defaults marked as defaulted). build.ts then draws only rails (+ tactile strips) for it and
// surface.ts gives only the rail collision; no treads, no walk surface.
import type { StairWay, XZ } from '../../../shared/types.ts';
import { cumulative, resolveStair, type StairSpec } from './spec.ts';

/** The parts of world/stairs.ts Flight / Stair this needs. */
export interface ExtFlight { line: XZ[]; bottomY: number; topY: number; steps: number; width: number; skip?: boolean; plug?: boolean }
export interface ExtStair { id: string; osm?: string[]; flights: ExtFlight[] }

/** OSM way ids the exterior layer builds at least one walked flight for. */
export function coveredWayIds(stairs: readonly ExtStair[]): Set<string> {
  const out = new Set<string>();
  for (const st of stairs) if (st.flights.some((f) => !f.skip && !f.plug)) for (const id of st.osm ?? []) out.add(id);
  return out;
}

/** Linear ground along a flight's line, bottomY at its start to topY at its end (the walked ramp). */
export function rampGround(f: ExtFlight): (x: number, z: number) => number {
  const cum = cumulative(f.line), L = cum[cum.length - 1] || 1;
  return (x, z) => {
    let best = Infinity, s = 0;
    for (let i = 1; i < f.line.length; i++) {
      const a = f.line[i - 1], b = f.line[i], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
      const d = Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z);
      if (d < best) { best = d; s = cum[i - 1] + t * Math.sqrt(l2); }
    }
    return f.bottomY + ((f.topY - f.bottomY) * s) / L;
  };
}

const SWAP: Record<string, string> = { 'handrail:left': 'handrail:right', 'handrail:right': 'handrail:left' };

/** Rails-only spec for one of their flights from the OSM way it was built from (null: too short / not a flight). */
export function railSpecForFlight(f: ExtFlight, way: Pick<StairWay, 'id' | 'name' | 'line' | 'tags'>, index: number): StairSpec | null {
  if (f.skip || f.plug || f.line.length < 2) return null;
  // OSM left / right are relative to the WAY's direction; the flight runs bottom -> top
  const wa = way.line[0], wb = way.line[way.line.length - 1], fa = f.line[0], fb = f.line[f.line.length - 1];
  const opposite = (wb[0] - wa[0]) * (fb[0] - fa[0]) + (wb[1] - wa[1]) * (fb[1] - fa[1]) < 0;
  const tags: Record<string, string> = {};
  for (const [k, v] of Object.entries(way.tags)) tags[opposite && SWAP[k] ? SWAP[k] : k] = v;
  tags.incline = 'up'; tags.step_count = String(Math.max(1, f.steps)); tags.width = String(f.width);
  const r = resolveStair({ id: `${way.id}#${index}`, name: way.name, line: f.line, tags }, rampGround(f));
  if (!r.spec) return null;
  const s = r.spec;
  s.railsOnly = true;
  // width / steps / incline come from their flight (tools/floors), not from OSM defaults: not "defaulted" here
  s.defaulted = s.defaulted.filter((d) => d !== 'width' && d !== 'steps');
  return s;
}

/** Every rails-only spec for the ways of `ways` the exterior layer builds. */
export function railSpecs(stairs: readonly ExtStair[], ways: readonly StairWay[]): { spec: StairSpec; wayId: string; stairId: string }[] {
  const byId = new Map(ways.map((w) => [w.id, w]));
  const out: { spec: StairSpec; wayId: string; stairId: string }[] = [];
  for (const st of stairs) {
    const way = (st.osm ?? []).map((id) => byId.get(id)).find(Boolean);
    if (!way) continue;
    st.flights.forEach((f, i) => { const spec = railSpecForFlight(f, way, i); if (spec) out.push({ spec, wayId: way.id, stairId: st.id }); });
  }
  return out;
}
