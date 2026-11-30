// Info plaques for buildings and dorms: a tiny pure model (name, type, a few key details, source) plus a
// canvas painter, so interior scenes can put the same plaque on a wall (CanvasTexture) that the UI shows as
// DOM (ui/infoPlaqueView.ts). Only data-file values are shown; nothing is invented.

import type { Building, Dorm, DormHousingType } from '../../../shared/types.ts';
import { safeLink, type SafeLink } from './sanitize.ts';

export interface InfoPlaqueModel {
  title: string;
  subtitle: string;
  rows: Array<{ label: string; value: string }>;
  source: SafeLink | null;
  /** Small print, e.g. how a number was obtained. */
  note?: string;
}

const KIND_LABEL: Record<string, string> = {
  university: 'University building', dormitory: 'Residence hall', residential: 'Residential building',
  apartments: 'Apartments', hospital: 'Hospital', stadium: 'Stadium', sports_centre: 'Sports centre',
  sports_hall: 'Sports hall', library: 'Library', parking: 'Parking structure', garage: 'Parking structure',
  retail: 'Shops', commercial: 'Commercial building', office: 'Offices', church: 'Church', chapel: 'Chapel',
  school: 'School', college: 'College building', hotel: 'Hotel', museum: 'Museum', theatre: 'Theatre',
  grandstand: 'Grandstand', greenhouse: 'Greenhouse', service: 'Service building', roof: 'Covered structure',
  yes: 'Building', part: 'Building wing',
};

const HOUSING_LABEL: Record<DormHousingType, string> = {
  'classic-hall': 'Classic residence hall', 'deluxe-hall': 'Deluxe residence hall', plaza: 'Residential plaza',
  suite: 'Residential suites', apartment: 'University apartments',
};

function pretty(kind: string): string {
  if (KIND_LABEL[kind]) return KIND_LABEL[kind];
  const s = kind.replace(/_/g, ' ').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : 'Building';
}

function osmUrl(id: string): string | null {
  const m = /^(way|relation|node)\/(\d+)/.exec(id);
  return m ? `https://www.openstreetmap.org/${m[1]}/${m[2]}` : null;
}

export function buildingPlaque(b: Pick<Building, 'id' | 'name' | 'code' | 'kind' | 'levels' | 'basementLevels' | 'height' | 'levelsSource'>,
  extra: { classrooms?: number; sourceUrl?: string } = {}): InfoPlaqueModel {
  const rows: InfoPlaqueModel['rows'] = [];
  const floors = b.basementLevels ? `${b.levels} + ${b.basementLevels} below ground` : String(b.levels);
  rows.push({ label: 'Floors', value: floors });
  if (Number.isFinite(b.height) && b.height > 0) rows.push({ label: 'Height', value: `about ${Math.round(b.height)} m` });
  if (b.code) rows.push({ label: 'Registrar code', value: b.code });
  if (extra.classrooms) rows.push({ label: 'Classrooms', value: String(extra.classrooms) });
  const estimated = b.levelsSource === 'default' || b.levelsSource === 'height';
  return {
    title: b.name ?? b.code ?? 'Unnamed building',
    subtitle: pretty(b.kind),
    rows,
    source: safeLink(extra.sourceUrl ?? osmUrl(b.id)),
    note: estimated ? 'Floor count is an estimate from map data.' : undefined,
  };
}

export function dormPlaque(d: Dorm): InfoPlaqueModel {
  const rows: InfoPlaqueModel['rows'] = [];
  if (d.complex) rows.push({ label: 'Complex', value: d.complex });
  rows.push({ label: 'Residents', value: d.population === 'mixed' ? 'Undergraduate & graduate' : d.population[0].toUpperCase() + d.population.slice(1) });
  rows.push({ label: 'Floors', value: String(d.floors) });
  if (d.yearOpened) rows.push({ label: 'Opened', value: String(d.yearOpened) });
  if (d.capacity) rows.push({ label: 'Capacity', value: `${d.capacity.toLocaleString('en-US')} residents` });
  if (d.roomTypes.length) {
    const occ = [...new Set(d.roomTypes.map((r) => r.occupancy))].sort((a, b) => a - b);
    const names: Record<number, string> = { 1: 'singles', 2: 'doubles', 3: 'triples', 4: 'quads' };
    rows.push({ label: 'Rooms', value: occ.map((o) => names[o] ?? `${o}-person`).join(', ') });
  }
  if (d.dining.length) rows.push({ label: 'Dining', value: d.dining.slice(0, 3).join(', ') });
  return {
    title: d.shortName ?? d.name,
    subtitle: HOUSING_LABEL[d.housingType] ?? 'University housing',
    rows: rows.slice(0, 6),
    source: safeLink(d.sourceUrls[0]),
    note: d.floorsSource === 'estimate' ? 'Floor count is an estimate.' : undefined,
  };
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const words = text.split(/\s+/), lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= maxW || !cur) cur = next;
    else { lines.push(cur); cur = w; }
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  else if (cur && lines.length === maxLines) lines[maxLines - 1] = `${lines[maxLines - 1].replace(/.{0,2}$/, '')}…`;
  return lines;
}

/**
 * Paints the plaque (cast-bronze look: dark panel, raised gold lettering, rivets) into a w x h rectangle.
 * Suggested texture size 512 x 384; the layout scales with h.
 */
export function drawInfoPlaque(ctx: CanvasRenderingContext2D, model: InfoPlaqueModel, w: number, h: number): void {
  const u = h / 384, font = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#6b4a26'); g.addColorStop(0.5, '#4d3418'); g.addColorStop(1, '#5d4020');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#c9a25a'; ctx.lineWidth = 5 * u;
  ctx.strokeRect(9 * u, 9 * u, w - 18 * u, h - 18 * u);
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 2 * u;
  ctx.strokeRect(15 * u, 15 * u, w - 30 * u, h - 30 * u);
  ctx.fillStyle = '#d9b673';
  for (const [rx, ry] of [[24, 24], [w / u - 24, 24], [24, h / u - 24], [w / u - 24, h / u - 24]]) {
    ctx.beginPath(); ctx.arc(rx * u, ry * u, 4.5 * u, 0, Math.PI * 2); ctx.fill();
  }
  const pad = 40 * u, maxW = w - pad * 2;
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  let y = 74 * u;
  ctx.fillStyle = '#f1d9a0';
  ctx.font = `800 ${38 * u}px ${font}`;
  for (const line of wrap(ctx, model.title, maxW, 2)) { ctx.fillText(line, pad, y); y += 42 * u; }
  ctx.fillStyle = '#d2b47a';
  ctx.font = `600 ${22 * u}px ${font}`;
  ctx.fillText(model.subtitle.toUpperCase(), pad, y - 6 * u);
  y += 14 * u;
  ctx.fillStyle = 'rgba(217,182,115,0.6)';
  ctx.fillRect(pad, y - 8 * u, maxW, 2 * u);
  y += 24 * u;
  const bottom = h - 54 * u;
  for (const row of model.rows) {
    if (y > bottom) break;
    ctx.font = `600 ${21 * u}px ${font}`; ctx.fillStyle = '#c4a468';
    ctx.fillText(row.label, pad, y);
    ctx.font = `700 ${21 * u}px ${font}`; ctx.fillStyle = '#f6e6bd';
    const lw = 190 * u;
    ctx.fillText(wrap(ctx, row.value, maxW - lw, 1)[0] ?? '', pad + lw, y);
    y += 31 * u;
  }
  if (model.source) {
    ctx.font = `500 ${17 * u}px ${font}`; ctx.fillStyle = 'rgba(241,217,160,0.75)';
    ctx.fillText(`Source: ${model.source.host}`, pad, h - 30 * u);
  }
}
