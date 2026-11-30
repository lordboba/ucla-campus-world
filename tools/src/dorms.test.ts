// Tests for the dorms pipeline: parsers (pure) + the published client/public/world/dorms.json.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { DormFile, Zone } from '../../shared/types.ts';
import {
  ALLOWED_HOSTS, aptRoomType, cacheKeyForUrl, gradRoomType, hillRoomType, indexOsmTags, inZoneBBox, isAllowedUrl, parseAptRateUnits,
  parseBuildingTable, parseGradRates, parseRatesIndex, parseUndergradApartments, parseUnitName, rateBuildingsLine, slug, toLatLon, toXZ, validateDormFile,
} from './dorms-lib.ts';
import { CURATED, OMITTED, PINNED_ON_CAMPUS, PINNED_UNDERGRAD_APARTMENTS } from './dorms-curated.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PUBLIC = join(ROOT, 'client', 'public');
const file = JSON.parse(readFileSync(join(PUBLIC, 'world', 'dorms.json'), 'utf8')) as DormFile;
const zone = JSON.parse(readFileSync(join(PUBLIC, 'world', 'ucla.json'), 'utf8')) as Zone;
const zoneIds = new Set(zone.buildings.map(b => b.id));
const byId = new Map(file.dorms.map(d => [d.id, d]));
const clone = (): DormFile => JSON.parse(JSON.stringify(file));

// ------------------------------------------------------------------ pure helpers
test('url helpers: allow-list, cache keys, slugs', () => {
  assert.ok(isAllowedUrl('https://portal.housing.ucla.edu/OCH-Buildings'));
  assert.ok(!isAllowedUrl('http://portal.housing.ucla.edu/OCH-Buildings'), 'https only');
  assert.ok(!isAllowedUrl('https://ucla.box.com/s/abc'));
  assert.ok(!isAllowedUrl('https://www.housing.ucla.edu/maps/och-map.htm'));
  assert.equal(cacheKeyForUrl('https://portal.housing.ucla.edu/new-students/suites?x=1'), 'portal.housing.ucla.edu_new-students_suites_x_1');
  assert.equal(slug('5 bedroom/4 bathroom (room with shared bath)'), '5-bedroom-4-bathroom-room-with-shared-bath');
  assert.equal(slug('Venice & Berryman'), 'venice-and-berryman');
});

test('geo helpers round-trip and bbox', () => {
  const [x, z] = toXZ(34.0722, -118.45);
  assert.ok(x < 0 && z < 0, 'north-west of the origin is -x, -z');
  const ll = toLatLon(x, z);
  assert.ok(Math.abs(ll.lat - 34.0722) < 1e-6 && Math.abs(ll.lon + 118.45) < 1e-6);
  assert.ok(inZoneBBox(34.07, -118.45));
  assert.ok(!inZoneBBox(34.02, -118.42));
});

test('parseBuildingTable reads Building/Address/Category rows', () => {
  const html = `<main><table><tr><th>Building</th><th>Address</th><th>Category</th></tr>
    <tr><td>Dykstra Hall</td><td>401 CEY Drive West, Los Angeles 90024</td><td>on campus, undergrad</td></tr>
    <tr><td>Hilgard - 720</td><td>720 Hilgard Avenue,&nbsp;Los Angeles 90024</td><td>off campus, grad</td></tr></table></main>`;
  assert.deepEqual(parseBuildingTable(html), [
    { building: 'Dykstra Hall', address: '401 CEY Drive West, Los Angeles 90024', category: 'on campus, undergrad' },
    { building: 'Hilgard - 720', address: '720 Hilgard Avenue, Los Angeles 90024', category: 'off campus, grad' },
  ]);
});

const RATES = `<main><p><strong>On-Campus Housing</strong></p>
 <p><strong>Classic Residence Halls - Separate men's and women's community bathrooms per floor/wing</strong><br><strong>(Dykstra, Hedrick, Rieber and Sproul)</strong></p>
 <ul><li><a href="https://housing.ucla.edu/c-single-rate">Single Occupancy Room</a></li><li><a href="/c-triple-rate">Triple Occupancy Room</a></li></ul>
 <p><strong>Deluxe Residence Halls - Separate men's and women's community bathrooms per floor/wing</strong><strong>(De Neve Gardenia &amp; Holly, Sproul Cove &amp; Landing, Olympic &amp; Centennial)</strong></p>
 <ul><li><a href="/d-double-rates">Double Occupancy Room</a></li></ul>
 <p><strong>Suites &amp; Plazas - Shared bathroom between two rooms</strong><strong>(Hitch &amp; Saxon Suites, Hedrick Summit and Sunset Village)</strong></p>
 <ul><li><a href="/s-double-rates">Double Occupancy Room</a></li></ul>
 <p><strong>Plazas - Private bathroom each room</strong><strong>(De Neve Plaza and Sunset Village)</strong></p>
 <ul><li><a href="/p-triple-rates">Triple Occupancy Rooms</a></li></ul>
 <p><strong>Plaza Single Pods - Shared bathroom per five rooms</strong><strong>(Hedrick Summit)</strong></p>
 <ul><li><a href="/pod-rates">Single Occupancy Room</a></li></ul>
 <p><strong>Undergraduate University Apartments</strong></p><ul><li><a href="/apt-1-bedroom-rates">1-Bedroom Units</a></li></ul></main>`;
test('parseRatesIndex groups room links under their bath/building heading', () => {
  const { groups, apartmentRateLinks } = parseRatesIndex(RATES);
  assert.deepEqual(groups.map(g => g.kind), ['classic', 'deluxe', 'shared-bath', 'private-bath', 'single-pod']);
  assert.equal(groups[0].buildings, 'Dykstra, Hedrick, Rieber and Sproul');
  assert.deepEqual(groups[0].rooms.map(r => r.occupancy), [1, 3]);
  assert.equal(groups[0].rooms[0].url, 'https://portal.housing.ucla.edu/c-single-rate', 'links are normalised to the portal host');
  assert.equal(groups[3].rooms[0].label, 'Triple Occupancy Room');
  assert.deepEqual(apartmentRateLinks, [{ label: '1-Bedroom Units', url: 'https://portal.housing.ucla.edu/apt-1-bedroom-rates' }]);
});

test('rateBuildingsLine extracts the buildings a rate page applies to', () => {
  assert.equal(rateBuildingsLine('Home 2026-27 Classic Residence Hall Single Rate Dykstra Hall Contract Rates are per person FULL'), 'Dykstra Hall');
  assert.equal(rateBuildingsLine('Home 2026-27 Plaza Triple Room, Private Bath Rates February 11, 2026 De Neve Plaza and Sunset VillageContract Rates are per person'), 'De Neve Plaza and Sunset Village');
  assert.equal(rateBuildingsLine('nothing here'), '');
});

test('room type builders encode bath / layout per UCLA Housing category', () => {
  const head = "Classic Residence Halls - Separate men's and women's community bathrooms per floor/wing";
  const c = hillRoomType('classic', 3, 'classic-hall', head, 'https://portal.housing.ucla.edu/x');
  assert.deepEqual([c.id, c.occupancy, c.bath, c.layout], ['classic-triple', 3, 'communal', 'room']);
  const s = hillRoomType('shared-bath', 2, 'suite', 'Suites & Plazas - Shared bathroom between two rooms', 'https://portal.housing.ucla.edu/x');
  assert.deepEqual([s.id, s.bath, s.layout, s.livingRoom, s.bedrooms, s.bathSharedByRooms], ['suite-double', 'shared', 'suite', true, 2, 2]);
  const p = hillRoomType('shared-bath', 3, 'plaza', 'Suites & Plazas - Shared bathroom between two rooms', 'https://portal.housing.ucla.edu/x');
  assert.deepEqual([p.id, p.bath, p.layout, p.livingRoom], ['plaza-triple-shared-bath', 'shared', 'room', undefined]);
  const pr = hillRoomType('private-bath', 2, 'plaza', 'Plazas - Private bathroom each room', 'https://portal.housing.ucla.edu/x');
  assert.deepEqual([pr.id, pr.bath], ['plaza-double-private-bath', 'private']);
  const pod = hillRoomType('single-pod', 1, 'plaza', 'Plaza Single Pods - Shared bathroom per five rooms', 'https://portal.housing.ucla.edu/x');
  assert.deepEqual([pod.id, pod.occupancy, pod.bath, pod.bathSharedByRooms], ['plaza-single-pod', 1, 'shared', 5]);
});

test('parseAptRateUnits reads unit columns and building codes', () => {
  const html = `<main><p>Gayley Heights (GH), Landfair Vista (LV), and Levering Terrace (LT)</p><table>
    <tr><td>Full Academic Year</td><td>2/5 unit -2 Bd/5 person/loft<br>shared bedroom<br>(2 units in LV only)</td><td>2 bd/6 person<br>(GH)</td>
        <td>2/4 townhouse unit-2 bd/4 person(WEY)</td><td>Studio/2 person unit(WEY)</td><td>1/3 unit - 1 bd/ 3 person(GW, LT, WC, WP)</td></tr>
    <tr><td>Room Portion</td><td>$1</td><td>$2</td><td>$3</td><td>$4</td><td>$5</td></tr></table></main>`;
  const u = parseAptRateUnits(html);
  assert.deepEqual(u.map(x => [x.codes.join('+'), x.bedrooms, x.persons, x.loft, x.townhouse, x.studio]), [
    ['LV', 2, 5, true, false, false], ['GH', 2, 6, false, false, false], ['WEY', 2, 4, false, true, false], ['WEY', 0, 2, false, false, true], ['GW+LT+WC+WP', 1, 3, false, false, false],
  ]);
  const rt = u.map(x => aptRoomType(x, 'https://portal.housing.ucla.edu/x'));
  assert.deepEqual(rt.map(r => r.id), ['apt-2bd-5p-loft', 'apt-2bd-6p', 'townhouse-2bd-4p', 'studio-2p', 'apt-1bd-3p']);
  assert.ok(rt.every(r => r.kitchen === true && r.layout === 'apartment' && r.occupancyScope === 'unit'));
  assert.equal(rt[3].livingRoom, false);
});

test('parseGradRates / parseUnitName / gradRoomType', () => {
  const html = `<main><table><tr><td>Berryman Apts (BN)</td><td>Monthly Rate</td><td>Inventory</td><td># of Tenants per Apartment</td></tr>
    <tr><td>5 bedroom/4 bathroom (room with shared bath)</td><td>$1,505</td><td>6</td><td>5</td></tr>
    <tr><td>5 bedroom/4 bathroom (room with private bath)</td><td>$1,532</td><td>6</td><td>5</td></tr>
    <tr><td>Studio + Den</td><td>$2,801</td><td>3 apartments</td><td>1</td></tr></table><table><tr><td></td></tr></table></main>`;
  const t = parseGradRates(html);
  assert.equal(t.length, 1);
  assert.equal(t[0].title, 'Berryman Apts (BN)');
  assert.deepEqual(t[0].units.map(u => u.tenants), [5, 5, 1]);
  assert.deepEqual(parseUnitName('Two bedroom/Two bathroom'), { bedrooms: 2, bathrooms: 2, studio: false });
  assert.deepEqual(parseUnitName('One bedroom plus loft/One and a half bath'), { bedrooms: 1, bathrooms: 1, studio: false });
  assert.equal(parseUnitName('Studio/One bath').studio, true);
  const [shared, priv, studio] = t[0].units.map(u => gradRoomType(u, 'https://portal.housing.ucla.edu/x'));
  assert.deepEqual([shared.bath, shared.bedrooms, shared.occupancy], ['shared', 5, 5]);
  assert.equal(priv.bath, 'private');
  assert.deepEqual([studio.id, studio.bath, studio.livingRoom, studio.bedrooms], ['studio-den', 'private', false, undefined]);
});

test('parseUndergradApartments extracts address and stories per complex', () => {
  const html = `<main><p>Intro text.</p><p><strong>Gayley Court Apartments</strong><br>Gayley Court is located at 715 Gayley Avenue on the west side. It is a 5 story apartment complex.</p>
    <p><strong>Gayley Heights Apartments</strong></p><p>Gayley Heights is located at 10995 Le Conte Avenue at the corner. It is a 17 story apartment complex. Common space includes a courtyard with barbecues, a mailroom, and an exercise room.</p></main>`;
  const a = parseUndergradApartments(html);
  assert.deepEqual(a.map(x => [x.name, x.address, x.stories]), [['Gayley Court Apartments', '715 Gayley Avenue', 5], ['Gayley Heights Apartments', '10995 Le Conte Avenue', 17]]);
});

test('indexOsmTags reads way/relation tags from raw OSM XML', () => {
  const xml = `<osm><way id="5" visible="true"><nd ref="1"/><tag k="name" v="A &amp; B"/><tag k="addr:housenumber" v="475"/></way><relation id="7"><member type="way" ref="5" role="outer"/><tag k="building" v="yes"/></relation></osm>`;
  const m = indexOsmTags(xml);
  assert.deepEqual(m.get('way/5'), { name: 'A & B', 'addr:housenumber': '475' });
  assert.deepEqual(m.get('relation/7'), { building: 'yes' });
});

// ------------------------------------------------------------------ curated table sanity
test('curated table: unique ids, no OSM building claimed twice, pinned lists covered', () => {
  const ids = CURATED.map(c => c.id);
  assert.equal(new Set(ids).size, ids.length);
  const claimed = CURATED.flatMap(c => c.osm?.parts.map(p => p.id) ?? []);
  assert.equal(new Set(claimed).size, claimed.length, 'an OSM building is claimed by two dorms');
  for (const c of CURATED) assert.ok(!!c.osm !== !!c.locationRule, `${c.id}: exactly one of osm / locationRule`);
  for (const id of [...PINNED_ON_CAMPUS, ...PINNED_UNDERGRAD_APARTMENTS]) assert.ok(ids.includes(id), `pinned ${id} missing from the curated table`);
  for (const o of OMITTED) assert.ok(o.reason.length > 20 && isAllowedUrl(o.url));
});

// ------------------------------------------------------------------ the published file
test('dorms.json satisfies the shared contract (schema + invariants)', () => {
  assert.deepEqual(validateDormFile(file, { zoneBuildingIds: zoneIds }), []);
});

test('validator rejects broken files', () => {
  const bad = (mutate: (f: DormFile) => void, re: RegExp) => { const f = clone(); mutate(f); assert.ok(validateDormFile(f, { zoneBuildingIds: zoneIds }).some(e => re.test(e)), `expected ${re}`); };
  bad(f => { f.dorms[0].roomTypes = []; }, /needs >= 1 roomType/);
  bad(f => { f.dorms[0].sourceUrls = []; }, /needs >= 1 sourceUrl/);
  bad(f => { f.dorms[0].sourceUrls = ['https://example.com/x']; }, /not on an allowed host/);
  bad(f => { f.dorms[1].osmBuildingIds = [...f.dorms[0].osmBuildingIds]; f.dorms[1].primaryOsmBuildingId = f.dorms[0].osmBuildingIds[0]; }, /already claimed/);
  bad(f => { f.dorms[0].osmBuildingIds = ['way/1']; f.dorms[0].primaryOsmBuildingId = 'way/1'; }, /not in zone/);
  bad(f => { f.dorms[0].osmBuildingIds = []; }, /needs >= 1 osm building id/);
  bad(f => { byIdOf(f, 'dykstra-hall').roomTypes[0].bath = 'private'; }, /halls have communal baths/);
  bad(f => { byIdOf(f, 'hitch-suites').roomTypes[0].livingRoom = false; }, /suites share a bath and have a living room/);
  bad(f => { byIdOf(f, 'gayley-heights').roomTypes[0].kitchen = false; }, /apartments have kitchens/);
  bad(f => { byIdOf(f, 'rieber-terrace').roomTypes[0].bath = 'communal'; }, /plaza rooms have private or shared baths/);
  bad(f => { f.dorms[0].floors = 0; }, /floors/);
  bad(f => { f.dorms[0].location = { lat: 34.02, lon: -118.42 }; }, /inZone does not match location/);
  bad(f => { (f.dorms[0] as any).housingType = 'tower'; }, /housingType/);
});
const byIdOf = (f: DormFile, id: string) => f.dorms.find(d => d.id === id)!;

test('pinned list from housing.ucla.edu: no silent shrinkage', () => {
  // 24 buildings on portal.housing.ucla.edu/OCH-Buildings + 13 undergraduate university apartments (2026-11-30)
  for (const id of PINNED_ON_CAMPUS) assert.ok(byId.get(id)?.onHill, `on-campus building ${id} missing`);
  for (const id of PINNED_UNDERGRAD_APARTMENTS) assert.ok(byId.has(id), `undergraduate apartment ${id} missing`);
  assert.equal(PINNED_ON_CAMPUS.length, 24);
  assert.equal(PINNED_UNDERGRAD_APARTMENTS.length, 13);
  assert.equal(file.dorms.filter(d => d.onHill).length, 24, 'exactly the 24 OCH buildings are onHill');
  assert.ok(file.dorms.length >= 54, `only ${file.dorms.length} dorms`);
  const count = (t: string) => file.dorms.filter(d => d.housingType === t).length;
  assert.deepEqual([count('classic-hall'), count('deluxe-hall'), count('plaza'), count('suite')], [4, 6, 12, 2]);
  assert.ok(count('apartment') >= 30);
  for (const n of ['Aloe', 'Cypress', 'Jacaranda', 'Magnolia', 'Olive', 'Palm', 'Paseo', 'Sycamore']) assert.ok(byId.has(`weyburn-terrace-${n.toLowerCase()}`), `Weyburn Terrace ${n}`);
  for (const id of ['hilgard-720', 'hilgard-824', 'keystone-mentone', 'rose-avenue', 'university-village', 'venice-barry', 'the-boulevard', 'canfield-apartments', 'venice-berryman-apartments'])
    assert.ok(byId.has(id), `graduate/family complex ${id} missing`);
  assert.deepEqual(file.dorms.map(d => d.id).sort(), CURATED.map(c => c.id).sort(), 'published file and curated table list the same buildings');
});

test('every dorm: >= 1 room type, >= 1 source on an allowed host', () => {
  for (const d of file.dorms) {
    assert.ok(d.roomTypes.length >= 1, d.id);
    assert.ok(d.sourceUrls.length >= 1, d.id);
    for (const u of [...d.sourceUrls, ...d.roomTypes.map(r => r.sourceUrl)]) assert.ok(ALLOWED_HOSTS.includes(new URL(u).hostname), `${d.id}: ${u}`);
    assert.ok(d.sourceUrls.some(u => /(^|\.)housing\.ucla\.edu$/.test(new URL(u).hostname)), `${d.id}: no UCLA Housing source`);
  }
});

test('OSM matches: every in-zone dorm maps to existing, unique zone buildings near its location', () => {
  const seen = new Map<string, string>();
  const zb = new Map(zone.buildings.map(b => [b.id, b]));
  for (const d of file.dorms) {
    if (!d.inZone) { assert.deepEqual(d.osmBuildingIds, [], d.id); assert.equal(d.onHill, false, d.id); continue; }
    assert.ok(d.osmBuildingIds.length >= 1, d.id);
    assert.ok(d.osmMatch && d.osmMatch.method.length > 20, `${d.id}: match method must be documented`);
    for (const id of d.osmBuildingIds) {
      assert.ok(zoneIds.has(id), `${d.id}: ${id} not in ucla.json`);
      assert.ok(!seen.has(id), `${id} claimed by ${seen.get(id)} and ${d.id}`);
      seen.set(id, d.id);
    }
    // all parts of one dorm lie within 150 m of the primary building; the location is the primary centroid
    const p = zb.get(d.primaryOsmBuildingId!)!;
    for (const id of d.osmBuildingIds) { const b = zb.get(id)!; assert.ok(Math.hypot(b.centroid[0] - p.centroid[0], b.centroid[1] - p.centroid[1]) < 150, `${d.id}: ${id} is far from the primary building`); }
    const [x, z] = toXZ(d.location.lat, d.location.lon);
    assert.ok(Math.hypot(x - p.centroid[0], z - p.centroid[1]) < 2, `${d.id}: location is not the primary building centroid`);
  }
  // name-based matches leave no same-named footprint unclaimed
  for (const name of ['Sproul Hall', 'Delta Terrace', 'Hitch Residential Suites', 'Saxon Residential Suites', 'Southwest Campus Apartments'])
    for (const b of zone.buildings) if (b.name === name) assert.ok(seen.has(b.id), `${b.id} "${name}" is not claimed by any dorm`);
  // layout sanity on the Hill: the Hill is north-west of the campus origin; apartments are not
  for (const d of file.dorms.filter(d => d.onHill)) assert.ok(d.location.lat > 34.0695 && d.location.lon < -118.449, `${d.id} is not on the Hill`);
  const ll = (id: string) => byId.get(id)!.location;
  assert.ok(ll('hedrick-summit').lat > ll('hedrick-hall').lat && ll('hedrick-hall').lat > ll('rieber-hall').lat && ll('rieber-hall').lat > ll('dykstra-hall').lat, 'north-south order Hedrick > Rieber > Dykstra');
  assert.ok(ll('sunset-village-courtside').lon > ll('sunset-village-canyon-point').lon, 'Courtside lies east of Canyon Point');
  assert.ok(ll('sproul-cove').lon < ll('sproul-landing').lon, 'Sproul Cove lies west of Sproul Landing');
  assert.ok(ll('hilgard-720').lon > -118.441 && ll('hilgard-824').lon > -118.441, 'Hilgard apartments are on the east edge of campus');
});

test('housing type <-> room types are consistent with UCLA Housing categories', () => {
  for (const d of file.dorms) {
    const baths = new Set(d.roomTypes.map(r => r.bath));
    if (d.housingType === 'classic-hall' || d.housingType === 'deluxe-hall') {
      assert.deepEqual([...baths], ['communal'], d.id);
      assert.ok(d.roomTypes.some(r => r.occupancy === 2) && d.roomTypes.some(r => r.occupancy === 3), `${d.id}: halls offer doubles and triples`);
      assert.ok(d.roomTypes.every(r => r.id.startsWith(d.housingType === 'classic-hall' ? 'classic-' : 'deluxe-')), d.id);
    }
    if (d.housingType === 'suite') assert.ok(d.roomTypes.every(r => r.layout === 'suite' && r.livingRoom && r.bath === 'shared' && r.bedrooms === 2), d.id);
    if (d.housingType === 'plaza') assert.ok(!baths.has('communal') && d.roomTypes.every(r => r.layout === 'room'), d.id);
    if (d.housingType === 'apartment') assert.ok(d.roomTypes.every(r => r.layout === 'apartment' && r.kitchen), d.id);
    assert.equal(d.housingType === 'apartment', !d.onHill, `${d.id}: every Hill building is a hall/plaza/suite and every apartment is off the Hill`);
  }
  assert.ok(byId.get('dykstra-hall')!.roomTypes.some(r => r.id === 'classic-single'), 'classic singles are published for Dykstra');
  for (const id of ['de-neve-acacia', 'de-neve-fir', 'sunset-village-courtside']) assert.deepEqual([...new Set(byId.get(id)!.roomTypes.map(r => r.bath))], ['private'], id);
  for (const id of ['sunset-village-canyon-point', 'sunset-village-delta-terrace']) assert.deepEqual([...new Set(byId.get(id)!.roomTypes.map(r => r.bath))], ['shared'], id);
  for (const id of ['hedrick-summit', 'rieber-terrace', 'rieber-vista']) assert.ok(byId.get(id)!.roomTypes.some(r => r.id === 'plaza-single-pod' && r.bathSharedByRooms === 5), id);
});

test('floors, dining and placeholders are honest', () => {
  for (const d of file.dorms) {
    if (d.floorsSource === 'estimate') assert.ok(d.floorsNote && d.floorsNote.length > 10, `${d.id}: estimates must say how`);
    if (!d.inZone) assert.ok(d.locationNote, `${d.id}: off-zone location must say where it came from`);
    for (const r of d.roomTypes) if (r.unverified) assert.ok(r.notes && /not published|publishes no/i.test(r.notes), `${d.id}/${r.id}`);
  }
  assert.deepEqual(byId.get('rieber-hall')!.dining, ['FEAST at Rieber']);
  assert.deepEqual(byId.get('rieber-terrace')!.dining, ['Rendezvous']);
  assert.deepEqual(byId.get('hedrick-hall')!.dining, ['The Study at Hedrick']);
  // commons restaurants are never claimed as being inside a residence building
  for (const d of file.dorms) for (const n of d.dining) assert.ok(!/Bruin Plate|Epicuria|De Neve Residential/.test(n), `${d.id}: ${n}`);
  assert.equal(byId.get('gayley-heights')!.floors, 17);
  assert.equal(byId.get('gayley-heights')!.floorsSource, 'ucla-housing');
});

test('every referenced photo / floor plan exists, is webp, and the set stays small', () => {
  const refs = file.dorms.flatMap(d => [...d.photos, ...(d.floorPlans ?? []), ...d.roomTypes.flatMap(r => [...r.photos, ...r.floorPlans])]);
  assert.equal(new Set(refs).size, refs.length, 'a file is referenced twice');
  let bytes = 0;
  for (const rel of refs) {
    assert.match(rel, /^photos\/dorms\/[a-z0-9-]+-(building|floorplan|[a-z0-9-]+)-\d+\.webp$/);
    const p = join(PUBLIC, rel);
    assert.ok(existsSync(p), `missing ${rel}`);
    const buf = readFileSync(p);
    assert.equal(buf.subarray(0, 4).toString('latin1') + buf.subarray(8, 12).toString('latin1'), 'RIFFWEBP', `${rel} is not webp`);
    bytes += statSync(p).size;
  }
  assert.ok(bytes < 12 * 1024 * 1024, `photos total ${bytes} bytes`);
  for (const d of file.dorms) {
    assert.ok(d.photos.length <= 3, d.id);
    for (const rel of [...d.photos, ...(d.floorPlans ?? [])]) assert.ok(rel.startsWith(`photos/dorms/${d.id}-`), `${rel} does not belong to ${d.id}`);
    for (const r of d.roomTypes) assert.ok(r.photos.length <= 4, `${d.id}/${r.id}`);
  }
  const dir = join(PUBLIC, 'photos', 'dorms');
  if (existsSync(dir)) for (const f of readdirSync(dir)) assert.ok(refs.includes(`photos/dorms/${f}`), `orphan file photos/dorms/${f}`);
});
