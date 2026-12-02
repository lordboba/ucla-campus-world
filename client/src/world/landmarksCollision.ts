// Roof-true collision of the hand-built models (landmarks/collision/<slug>.json { buildingId, blocks }, 0.55 MB), as
// ONE lazily loaded chunk: world/landmarks.ts imports this module when a zone whose models have such collision is first
// loaded (loadZoneLandmarkData). Nothing else may import it — a static import would put the data back into the entry chunk.
import type { LandmarkBlock } from './landmarks.ts';

export interface RoofCollision { buildingId: string; blocks: LandmarkBlock[] }
const files = import.meta.glob<RoofCollision>('./landmarks/collision/*.json', { eager: true, import: 'default' });
/** By manifest slug (the file name). */
export const ROOF_COLLISION: ReadonlyMap<string, RoofCollision> = new Map(Object.keys(files).sort().map((k) => [k.replace(/^.*\//, '').replace(/\.json$/, ''), files[k]]));
