// Pure, deterministic description of the placeholder sculptures (no three.js). Every artwork / statue
// POI gets an ABSTRACT original form chosen from a small family by hashing the POI id — the forms do
// not depict or imitate the real artworks; only the plaque text (title + artist from the OSM tags) and
// the material hint are taken from the data.
import type { Poi, XZ } from '../../../shared/types.ts';
import { hashString, makeRng } from './_outdoor_util.ts';

export type SculptureForm = 'stacked-blocks' | 'twisted-column' | 'knot' | 'leaning-slabs' | 'reclining-blob' | 'arcs' | 'relief-panel';
export type SculptureMaterial = 'bronze' | 'steel' | 'stone';

export const SCULPTURE_FORMS: ReadonlyArray<SculptureForm> = ['stacked-blocks', 'twisted-column', 'knot', 'leaning-slabs', 'reclining-blob', 'arcs', 'relief-panel'];

export interface SculptureSpec {
  id: string;
  pos: XZ;
  form: SculptureForm;
  material: SculptureMaterial;
  /** Seed for the form's own random details. */
  seed: number;
  /** Height of the form above the plinth, metres. */
  height: number;
  /** Horizontal half-extent of the form, metres. */
  radius: number;
  plinth: { width: number; depth: number; height: number };
  /** three.js rotation.y of the piece (0 = front faces north). */
  yaw: number;
  title: string;
  artist?: string;
  year?: string;
  /** Text for the plaque / interaction prompt; never empty. */
  plaqueText: string;
}

export function isSculpturePoi(poi: Poi): boolean {
  return poi.kind === 'artwork' || poi.kind === 'statue';
}

export function sculptureMaterial(poi: Poi, seed = hashString(poi.id)): SculptureMaterial {
  const m = (poi.tags?.material ?? '').toLowerCase();
  if (/bronze|brass|copper/.test(m)) return 'bronze';
  if (/steel|metal|iron|alumin/.test(m)) return 'steel';
  if (/stone|marble|granite|concrete|ceramic|limestone|sandstone|travertine/.test(m)) return 'stone';
  return (['bronze', 'stone', 'steel', 'bronze'] as const)[seed % 4]!;
}

/** Title + artist (+ year, material) from the POI tags; a descriptive fallback when the piece is untitled. */
export function sculpturePlaqueText(poi: Poi): string {
  const tags = poi.tags ?? {};
  const type = (tags.artwork_type ?? (poi.kind === 'statue' ? 'statue' : 'artwork')).replace(/_/g, ' ');
  const name = poi.name?.trim();
  const title = name ? name : tags.subject ? `${cap(type)} of ${tags.subject}` : `Untitled ${type}`;
  const parts: string[] = [title];
  const artist = tags.artist_name?.trim();
  if (artist) parts.push(artist);
  const tail: string[] = [];
  if (tags.start_date) tail.push(tags.start_date);
  if (tags.material) tail.push(tags.material.replace(/_/g, ' '));
  let text = parts.join(' · ');
  if (tail.length) text += ` (${tail.join(', ')})`;
  return text;
}

function cap(s: string): string { return s.charAt(0).toUpperCase() + s.slice(1); }

export function sculptureFor(poi: Poi): SculptureSpec {
  const seed = hashString(poi.id);
  const rnd = makeRng(seed ^ 0x9e3779b9);
  const tags = poi.tags ?? {};
  const type = tags.artwork_type ?? '';
  let form: SculptureForm;
  if (type === 'relief') form = 'relief-panel';
  else {
    const free = SCULPTURE_FORMS.filter((f) => f !== 'relief-panel');
    form = free[seed % free.length]!;
  }
  const bust = type === 'bust';
  let height = 1.5 + rnd() * 1.6;
  let radius = 0.55 + rnd() * 0.45;
  if (form === 'reclining-blob') { height = 0.8 + rnd() * 0.5; radius = 1.0 + rnd() * 0.5; }
  if (form === 'relief-panel') { height = 1.5 + rnd() * 0.3; radius = 0.75; }
  if (form === 'arcs') { height = 2.4 + rnd() * 1.2; radius = 1.0 + rnd() * 0.4; }
  if (bust) { height = 0.75 + rnd() * 0.25; radius = 0.32; }
  const plinthHeight = bust ? 1.25 : form === 'reclining-blob' ? 0.45 + rnd() * 0.2 : form === 'relief-panel' ? 0.3 : 0.35 + rnd() * 0.55;
  const footprint = bust ? 0.6 : radius * 2 * (form === 'arcs' ? 0.55 : 1.05) + 0.2;
  const depth = form === 'relief-panel' ? 0.7 : form === 'reclining-blob' ? footprint * 0.6 : footprint;
  const r2 = (v: number): number => Math.round(v * 100) / 100;
  const name = poi.name?.trim();
  const title = name ? name : tags.subject ? `${cap((type || 'statue').replace(/_/g, ' '))} of ${tags.subject}` : `Untitled ${(type || (poi.kind === 'statue' ? 'statue' : 'artwork')).replace(/_/g, ' ')}`;
  return {
    id: poi.id,
    pos: [poi.pos[0], poi.pos[1]],
    form,
    material: sculptureMaterial(poi, seed),
    seed,
    height: r2(height),
    radius: r2(radius),
    plinth: { width: r2(footprint), depth: r2(depth), height: r2(plinthHeight) },
    yaw: (Math.floor(rnd() * 24) / 24) * Math.PI * 2,
    title,
    artist: tags.artist_name?.trim() || undefined,
    year: tags.start_date || undefined,
    plaqueText: sculpturePlaqueText(poi),
  };
}

/**
 * Garden-level pass over the per-POI specs (pure, order-independent, does not mutate its input):
 *  - relief panels that stand in a row (another relief within 4 m, e.g. the four bas-reliefs along the
 *    garden wall, 2 m apart) are turned to stand side by side along that row, all facing the same way,
 *    instead of at their individual hashed yaws where they cut through each other;
 *  - any two pieces whose plinths would still overlap are both shrunk (never below 40 %) until they fit.
 * `sculptureFor(poi)` stays the per-POI source of truth; the garden builder renders `arrangeSculptures`.
 */
export function arrangeSculptures(specs: ReadonlyArray<SculptureSpec>): SculptureSpec[] {
  const out = specs.map((s) => ({ ...s, pos: [s.pos[0], s.pos[1]] as XZ, plinth: { ...s.plinth } }));
  const n = out.length;
  const aligned = new Array<boolean>(n).fill(false);
  for (let i = 0; i < n; i++) {
    const a = out[i]!;
    if (a.form !== 'relief-panel') continue;
    let best = -1, bd = 4;
    for (let j = 0; j < n; j++) {
      const b = out[j]!;
      if (j === i || b.form !== 'relief-panel') continue;
      const d = Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1]);
      if (d > 1e-6 && (d < bd || (d === bd && best >= 0 && b.id < out[best]!.id))) { bd = d; best = j; }
    }
    if (best < 0) continue;
    let dx = out[best]!.pos[0] - a.pos[0], dz = out[best]!.pos[1] - a.pos[1];
    // canonical row direction so every panel of a (roughly straight) row gets the same facing
    if (Math.abs(dz) >= Math.abs(dx) ? dz < 0 : dx < 0) { dx = -dx; dz = -dz; }
    a.yaw = Math.atan2(-dz, dx); // plinth width axis (cos yaw, -sin yaw) along the row
    aligned[i] = true;
  }
  const scale = new Array<number>(n).fill(1);
  const reach = (k: number, other: number): number => {
    const s = out[k]!;
    return aligned[k] && aligned[other] ? s.plinth.width / 2 : Math.hypot(s.plinth.width, s.plinth.depth) / 2;
  };
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const d = Math.hypot(out[j]!.pos[0] - out[i]!.pos[0], out[j]!.pos[1] - out[i]!.pos[1]);
    const need = reach(i, j) + reach(j, i);
    if (d >= need + 0.1) continue;
    const f = Math.min(1, Math.max(0.4, (d - 0.1) / need));
    scale[i] = Math.min(scale[i]!, f); scale[j] = Math.min(scale[j]!, f);
  }
  const r2 = (v: number): number => Math.round(v * 100) / 100;
  for (let i = 0; i < n; i++) {
    const f = scale[i]!;
    if (f >= 1) continue;
    const s = out[i]!;
    s.radius = r2(s.radius * f);
    s.plinth.width = r2(s.plinth.width * f);
    s.plinth.depth = r2(s.plinth.depth * f);
    s.height = r2(s.height * Math.sqrt(f));
  }
  return out;
}
