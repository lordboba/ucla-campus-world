// FactIndex: read-only lookup tables over a FactFile. Pure. Tolerates sloppy data (facts whose place is
// missing are dropped, duplicate ids keep the first occurrence, places without facts are kept but flagged).

import type { Fact, FactFile, FactPlace, ZoneId } from '../../../shared/types.ts';

const NO_FACTS: readonly Fact[] = Object.freeze([]);

export class FactIndex {
  readonly places: FactPlace[] = [];
  readonly facts: Fact[] = [];
  /** Problems found while indexing (for the dev console; never thrown). */
  readonly warnings: string[] = [];
  private readonly placeById = new Map<string, FactPlace>();
  private readonly factById = new Map<string, Fact>();
  private readonly byPlace = new Map<string, Fact[]>();

  constructor(file: Pick<FactFile, 'places' | 'facts'> | null | undefined) {
    for (const p of file?.places ?? []) {
      if (!p || typeof p.id !== 'string' || !Array.isArray(p.pos) || !Number.isFinite(p.pos[0]) || !Number.isFinite(p.pos[1])) {
        this.warnings.push(`place skipped (bad shape): ${String(p?.id)}`);
        continue;
      }
      if (this.placeById.has(p.id)) { this.warnings.push(`duplicate place id: ${p.id}`); continue; }
      this.placeById.set(p.id, p);
      this.places.push(p);
      this.byPlace.set(p.id, []);
    }
    for (const f of file?.facts ?? []) {
      if (!f || typeof f.id !== 'string' || typeof f.title !== 'string' || typeof f.text !== 'string') {
        this.warnings.push(`fact skipped (bad shape): ${String(f?.id)}`);
        continue;
      }
      if (this.factById.has(f.id)) { this.warnings.push(`duplicate fact id: ${f.id}`); continue; }
      const list = this.byPlace.get(f.placeId);
      if (!list) { this.warnings.push(`fact ${f.id} references unknown place ${f.placeId}`); continue; }
      this.factById.set(f.id, f);
      this.facts.push(f);
      list.push(f);
    }
  }

  place(id: string): FactPlace | undefined { return this.placeById.get(id); }
  fact(id: string): Fact | undefined { return this.factById.get(id); }
  factsAt(placeId: string): readonly Fact[] { return this.byPlace.get(placeId) ?? NO_FACTS; }
  placeOf(fact: Fact): FactPlace | undefined { return this.placeById.get(fact.placeId); }

  /** Places of a zone that have at least one fact, in file order. */
  placesIn(zone: ZoneId): FactPlace[] {
    return this.places.filter((p) => p.zone === zone && this.factsAt(p.id).length > 0);
  }

  /** Places attached to a building, dorm or classroom id (for plaques inside interiors). */
  placesFor(refId: string): FactPlace[] {
    // Room places are published as "place/<slug>" (e.g. place/boelter-3420) and the real facts.json does not
    // always carry a classroomId for them, so a room id such as "BOELTER-3420" also matches its slug.
    const slug = `place/${refId.toLowerCase()}`;
    return this.places.filter((p) =>
      (p.buildingId === refId || p.dormId === refId || p.classroomId === refId || p.id === refId || p.id === slug) && this.factsAt(p.id).length > 0);
  }
}
