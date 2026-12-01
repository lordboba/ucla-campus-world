// The generated building models' manifests (landmarks/gen/*.json: 104 files, 0.8 MB), as ONE lazily loaded chunk:
// world/landmarks.ts imports this module when a zone that has generated models is first loaded (loadZoneLandmarkData).
// Nothing else may import it — a static import would put the data back into the entry chunk.
import type { LandmarkManifest } from './landmarks.ts';

const files = import.meta.glob<LandmarkManifest>('./landmarks/gen/*.json', { eager: true, import: 'default' });
/** Sorted by file name. */
export const GEN_MANIFESTS: LandmarkManifest[] = Object.keys(files).sort().map((k) => files[k]);
