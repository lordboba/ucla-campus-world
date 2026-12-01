// Builds client/public/world/dining.json from the sourced dossier (data/hill/refs/dining-*.json) and the curated
// layout table (dining-curated.ts). Offline: no network (the dossier was fetched and cached by the research pass).
//   npm --prefix tools run dining
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DiningFile, DiningHours, DiningStation, DiningVenue, MealPeriod, MealPeriodId } from '../../shared/dining.ts';
import { CURATED_VENUES, type CuratedVenue } from './dining-curated.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const REFS = join(ROOT, 'data', 'hill', 'refs');
export const DINING_OUT = join(ROOT, 'client', 'public', 'world', 'dining.json');

interface RefHours { open: string; close: string; text?: string }
interface Ref {
  id: string; name: string; style: 'ayce' | 'quick-service'; concept: string;
  stations: { name: string; kinds: string }[];
  hours: { weekday: Record<string, RefHours | null | string | boolean>; weekend?: { saturday?: unknown; sunday?: Record<string, RefHours | null> | null } };
  claims?: { claim: string; source: string; estimate?: boolean }[];
  notFound?: string[];
  seating?: { capacity?: number | null };
}

const PERIODS: [string, MealPeriodId][] = [['breakfast', 'breakfast'], ['lunch', 'lunch'], ['dinner', 'dinner'], ['lateNight', 'late-night']];
const isH = (v: unknown): v is RefHours => !!v && typeof v === 'object' && typeof (v as RefHours).open === 'string' && typeof (v as RefHours).close === 'string';

/** Dish kinds from the dossier's descriptive "kinds" text ("burgers, chicken sandwiches, fries; breakfast sandwiches"). */
export function dishKinds(text: string): string[] {
  return text.replace(/\([^)]*\)/g, '').split(/[,;/]| and /).map((s) => s.trim().replace(/^e\.g\.\s*/i, '')).filter((s) => s.length > 1 && s.length < 40).slice(0, 4);
}

/** Midnight closes are "24:00"; closes earlier than opens wrap to the next day ("+24 h"). */
function hm(o: RefHours): MealPeriod['open'][] { const [a, b] = [o.open, o.close]; const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3)); let c = toMin(b); if (c <= toMin(a)) c += 1440; return [a, `${String(Math.floor(c / 60)).padStart(2, '0')}:${String(c % 60).padStart(2, '0')}`]; }

export function buildHours(ref: Ref, style: 'ayce' | 'quick-service'): DiningHours {
  const weekday: MealPeriod[] = [];
  for (const [k, p] of PERIODS) { const v = ref.hours.weekday[k]; if (isH(v)) { const [open, close] = hm(v); weekday.push({ period: p, open, close }); } }
  // Weekend hours were not published on the fetch date (holiday-week panels). Meal-plan pages say weekends are
  // "brunch + dinner" for the residential restaurants: brunch 10-2 is an ESTIMATE, dinner follows the Sunday panel
  // when present, else the weekday dinner. Quick-service weekend = weekday without breakfast (ESTIMATE).
  const sun = ref.hours.weekend?.sunday ?? null;
  const weekend: MealPeriod[] = [];
  if (style === 'ayce') {
    if (weekday.some((p) => p.period === 'breakfast' || p.period === 'lunch')) weekend.push({ period: 'brunch', open: '10:00', close: '14:00' });
    const din = sun && isH(sun.dinner) ? sun.dinner : weekday.find((p) => p.period === 'dinner');
    if (din) { const [open, close] = hm(din as RefHours); weekend.push({ period: 'dinner', open, close }); }
    const late = sun && isH(sun.lateNight) ? sun.lateNight : null;
    if (late) { const [open, close] = hm(late); weekend.push({ period: 'late-night', open, close }); }
  } else {
    for (const p of weekday) if (p.period !== 'breakfast') weekend.push({ ...p });
  }
  return { weekday, weekend, sourced: true, note: 'Weekday hours: dining.ucla.edu/hours (Mon-Tue 2026-11-30/12-01). Weekend hours are ESTIMATES (not published on the fetch date).' };
}

export function buildVenue(c: CuratedVenue, ref: Ref): DiningVenue {
  const stations: DiningStation[] = [];
  const unused: string[] = [];
  const seen = new Set<string>();
  for (const s of ref.stations) {
    const kind = c.stations[s.name];
    if (!kind) { unused.push(s.name); continue; }
    let id = s.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    while (seen.has(id)) id += '-2';
    seen.add(id);
    stations.push({ id, name: s.name, kind, dishes: dishKinds(s.kinds), named: true });
  }
  for (const x of c.extraStations ?? []) stations.push({ id: x.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: x.name, kind: x.kind, dishes: x.dishes, named: true });
  const name = ref.name.replace(/\s*\(.*\)\s*$/, '');
  const claims = (ref.claims ?? []).map((k) => ({ claim: k.claim, source: k.source, estimate: !!k.estimate }));
  claims.push({ claim: `Floor size ${c.size.w} x ${c.size.d} m, seating style, patio side and palette of the procedural interior`, source: 'tools/src/dining-curated.ts', estimate: true });
  const { seatsSource, ...seat } = c.seating;
  return {
    id: c.id, name, shortName: c.shortName, style: ref.style, concept: ref.concept,
    buildingId: c.buildingId, buildingName: c.buildingName, hostDormId: c.hostDormId, entry: c.entry, size: c.size,
    stations, seating: { ...seat, seatsSourced: !!seatsSource }, hours: buildHours(ref, ref.style),
    swipe: ref.style === 'ayce'
      ? 'All-you-care-to-eat: one meal-plan entry per meal period, paid by meal plan, EasyPay or meal ticket at the host stand (no cash or card).'
      : 'Quick-service: order at the counter (meal swipe, EasyPay or card), or order ahead in the app and pick up at the shelf.',
    look: c.look, claims,
    notFound: [...(ref.notFound ?? []), ...(unused.length ? [`Published stations not modelled as counters: ${unused.join(', ')}`] : []), ...(c.notes ?? [])],
  };
}

/** Summary of dining-index.json mealSwipeFlow (sourced there: dining.ucla.edu meal-plan pages). */
const SWIPE_FLOW = 'Meal plans come as 19, 14 or 11 meals in Regular (per week, one entry per meal period, no carry-over) and Premier (a bank per quarter that carries over and can host guests) versions. All-you-care-to-eat restaurants take meal plan, EasyPay or a meal ticket at the entrance; quick-service counters also take cards, and orders can be placed ahead in the app and picked up with a QR code. Whether the BruinCard is tapped or swiped at the host stand is not published.';

export function buildDiningFile(): DiningFile {
  const index = JSON.parse(readFileSync(join(REFS, 'dining-index.json'), 'utf8')) as { mealSwipeFlow?: unknown };
  const venues = CURATED_VENUES.map((c) => buildVenue(c, JSON.parse(readFileSync(join(REFS, `dining-${c.ref}.json`), 'utf8')) as Ref));
  const sources = new Set<string>();
  for (const v of venues) for (const k of v.claims) if (/^https?:/.test(k.source)) sources.add(k.source);
  const flow = index.mealSwipeFlow;
  return {
    generatedAt: new Date().toISOString(),
    sources: [...sources].sort(),
    disclaimer: 'Venue names, buildings, station names, concepts and weekday hours are from UCLA Dining; interiors are procedural approximations (sizes, seating and layout are estimates, not floor plans). No menus are copied.',
    swipeFlow: typeof flow === 'string' ? flow : SWIPE_FLOW,
    venues,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = buildDiningFile();
  writeFileSync(DINING_OUT, JSON.stringify(file, null, 1) + '\n');
  console.log(`dining.json: ${file.venues.length} venues, ${file.venues.reduce((a, v) => a + v.stations.length, 0)} stations, ${file.sources.length} sources`);
}
