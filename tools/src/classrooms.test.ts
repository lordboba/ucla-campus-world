import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CODE_MERGE, ROOM_MERGE, canonicalRoom, cleanBuildingName, createBuildingMatcher, decodeEntities, deriveFloor, extractOptionsJson, makeClassroomId,
  normalizeName, normalizeRoom, parseDtsSlug, parseGaRoomName, parseGridEntry,
  normalizeAddress, offCampusId, resolvePlacement,
  parseSocDetail, socCacheName, socDetailUrl, socTermOrder,
} from './classrooms-lib.ts';

test('makeClassroomId upper-cases and strips spaces', () => {
  assert.equal(makeClassroomId('BOELTER', '3400'), 'BOELTER-3400');
  assert.equal(makeClassroomId('PUB AFF', '1222'), 'PUBAFF-1222');
  assert.equal(makeClassroomId('knsy pv', '1200b'), 'KNSYPV-1200B');
  assert.equal(makeClassroomId('WGYOUNG', 'cs 24'), 'WGYOUNG-CS24');
  assert.equal(makeClassroomId('ENGR  IV', ' 54-134 '), 'ENGRIV-54134');
  assert.equal(normalizeRoom('a-51'), 'A51');
});

test('deriveFloor: plain numbers', () => {
  assert.equal(deriveFloor('3400'), 3);
  assert.equal(deriveFloor('1209B'), 1);
  assert.equal(deriveFloor('121'), 1);
  assert.equal(deriveFloor('362'), 3);
  assert.equal(deriveFloor('10383', 'BUNCHE'), 10);
  assert.equal(deriveFloor('11372', 'BUNCHE'), 11);
  assert.equal(deriveFloor('9436', 'BOELTER'), 9);
  assert.equal(deriveFloor('39', 'HAINES'), 0);
  assert.equal(deriveFloor('78', 'DODD'), 0);
});

test('deriveFloor: basement letters and wings', () => {
  assert.equal(deriveFloor('A51', 'KAPLAN'), 0);
  assert.equal(deriveFloor('A152', 'BUNCHE'), 0);
  assert.equal(deriveFloor('B425', 'SMB'), -1);
  assert.equal(deriveFloor('C8177', 'SEMEL'), -2);
  assert.equal(deriveFloor('A2125', 'HLTHSCI'), 0);
  assert.equal(deriveFloor('B313', 'GOLD'), 3);       // letter = Anderson wing
  assert.equal(deriveFloor('D301', 'CORNELL'), 3);
  assert.equal(deriveFloor('G419', 'ANDERSON'), 4);
  assert.equal(deriveFloor('CS76', 'WGYOUNG'), 1);
  assert.equal(deriveFloor('P115', 'DE NEVE'), 1);
  assert.equal(deriveFloor('OH470', 'BRADLEY'), 4);
});

test('deriveFloor: corridor numbering and named spaces', () => {
  assert.equal(deriveFloor('13105', 'HLTHSCI'), 1);
  assert.equal(deriveFloor('43105', 'PUB HLT'), 4);
  assert.equal(deriveFloor('18132J', 'ENGR IV'), 1);
  assert.equal(deriveFloor('11360', 'YRL'), 1);
  assert.equal(deriveFloor('0SE', 'FAC CTR'), 1);
  assert.equal(deriveFloor('ML0C', 'ENGR VI'), 1);
  assert.equal(deriveFloor('???'), 1);
});

test('decodeEntities', () => {
  assert.equal(decodeEntities('&quot;a&quot; &amp; &#39;b&#x27; &lt;c&gt; &unknown;'), `"a" & 'b' <c> &unknown;`);
});

test('extractOptionsJson parses the entity-encoded JSON attribute of the right element', () => {
  const html = `<div>
    <iwe-dropdown2 id="term_dropdown" options="[{&quot;text&quot;:&quot;Fall 2026&quot;,&quot;value&quot;:&quot;26F&quot;}]"></iwe-dropdown2>
    <iwe-autocomplete id="classroom_autocomplete" class="x" label_text="Classroom" options="[{&quot;text&quot;:&quot;HAINES   39&quot;,&quot;value&quot;:&quot;HAINES  |  00039  &quot;},{&quot;text&quot;:&quot;PUB AFF  1222&quot;,&quot;value&quot;:&quot;PUB AFF |  01222  &quot;},{&quot;text&quot;:&quot;A &amp; B&quot;,&quot;value&quot;:&quot;X|1&quot;}]"></iwe-autocomplete></div>`;
  const opts = extractOptionsJson(html, 'classroom_autocomplete');
  assert.equal(opts.length, 3);
  assert.deepEqual(opts[0], { text: 'HAINES   39', value: 'HAINES  |  00039  ' });
  assert.equal(opts[2].text, 'A & B');
  assert.equal(extractOptionsJson(html, 'term_dropdown')[0].value, '26F');
  assert.throws(() => extractOptionsJson(html, 'nope'));
  assert.throws(() => extractOptionsJson('<a id="x" href="#"></a><b options="[]"></b>', 'x'));
});

test('parseGridEntry handles prefix, zero padding and suffix', () => {
  const p = (value: string) => parseGridEntry({ text: '', value });
  assert.deepEqual(p('HAINES  |  00039  '), { buildingCode: 'HAINES', room: '39' });
  assert.deepEqual(p('BUNCHE  | A00152  '), { buildingCode: 'BUNCHE', room: 'A152' });
  assert.deepEqual(p('BUNCHE  |  01209B '), { buildingCode: 'BUNCHE', room: '1209B' });
  assert.deepEqual(p('WGYOUNG |CS00076  '), { buildingCode: 'WGYOUNG', room: 'CS76' });
  assert.deepEqual(p('PUB AFF |  01222  '), { buildingCode: 'PUB AFF', room: '1222' });
  assert.deepEqual(p('BUNCHE  |  10383  '), { buildingCode: 'BUNCHE', room: '10383' });
  assert.deepEqual(p('FAC CTR |  00000SE'), { buildingCode: 'FAC CTR', room: '0SE' });
  assert.deepEqual(p('ENGR VI |ML00000C '), { buildingCode: 'ENGR VI', room: 'ML0C' });
  assert.equal(p('no separator'), null);
});

test('parseDtsSlug and parseGaRoomName', () => {
  assert.deepEqual(parseDtsSlug('boelter-2444'), { buildingCode: 'BOELTER', room: '2444' });
  assert.deepEqual(parseDtsSlug('/classroom/wg-young-cs-24'), { buildingCode: 'WGYOUNG', room: 'CS24' });
  assert.deepEqual(parseDtsSlug('mathematical-sciences-3915a'), { buildingCode: 'MS', room: '3915A' });
  assert.deepEqual(parseDtsSlug('kinsey-pavilion-1200b'), { buildingCode: 'KNSY PV', room: '1200B' });
  assert.equal(parseDtsSlug('unknown-12'), null);
  const names = new Map([['boelter hall', 'BOELTER'], ['mathematical sciences', 'MS'], ['physics and astronomy building', 'PAB']]);
  assert.deepEqual(parseGaRoomName('Boelter Hall 2444', names), { buildingCode: 'BOELTER', room: '2444' });
  assert.deepEqual(parseGaRoomName('Mathematical Sciences 3915A', names), { buildingCode: 'MS', room: '3915A' });
  assert.deepEqual(parseGaRoomName('Young Hall CS24', names), { buildingCode: 'WGYOUNG', room: 'CS24' });
  assert.deepEqual(parseGaRoomName('Slichter 2834', names), { buildingCode: 'SLICHTR', room: '2834' });
  assert.equal(parseGaRoomName('Nowhere Hall 1', names), null);
});

test('name normalisation', () => {
  assert.equal(normalizeName('Physics & Astronomy Building'), 'physics and astronomy building');
  assert.equal(normalizeName("Marion Davies Children's Center"), 'marion davies childrens center');
  assert.equal(cleanBuildingName('Kaplan Hall (formerly Humanities Building)'), 'Kaplan Hall');
  assert.equal(cleanBuildingName('Murphy Hall (Administration)'), 'Murphy Hall');
});

test('building matcher: aliases, generic words, room overrides', () => {
  const m = createBuildingMatcher([
    { id: 'way/1', name: 'Mathematical Sciences Building' },
    { id: 'way/2', name: 'Young Hall', altNames: ['William G. Young Hall'] },
    { id: 'way/3', name: 'Charles E. Young Research Library' },
    { id: 'way/4', name: 'Physics and Astronomy Building', altNames: ['PAB'] },
    { id: 'way/5', name: 'Court of Sciences Student Center' },
    { id: 'way/6', name: 'Meyer and Renee Luskin School of Public Affairs' },
    { id: 'way/7', name: 'Franz Hall' },
    { id: 'way/8', name: 'Edie & Lew Wasserman Building' },
  ]);
  assert.equal(m.match('MS', 'Mathematical Sciences'), 'way/1');
  assert.equal(m.match('WGYOUNG', 'Young Hall'), 'way/2');
  assert.equal(m.match('YRL', 'Young Research Library'), 'way/3');
  assert.equal(m.match('PAB', 'Physics and Astronomy Building'), 'way/4');
  assert.equal(m.match('WGYOUNG', 'Young Hall', 'WGYOUNG-CS50'), 'way/5');
  assert.equal(m.match('WGYOUNG', 'Young Hall', 'WGYOUNG-2200'), 'way/2');
  assert.equal(m.match('PUB AFF', 'Public Affairs Building'), 'way/6');
  assert.equal(m.match('FRANZ', 'Franz Hall'), 'way/7');
  assert.equal(m.match('WASSRMN', 'Wasserman Building'), 'way/8');
  assert.equal(m.match('ROYCE', 'Royce Hall'), undefined);
});

test('matcher evidence order: name > alt name > named part > POI node > address; plain multipolygon id wins', () => {
  const m = createBuildingMatcher([
    { id: 'relation/9#1', name: 'Geffen Hall' },
    { id: 'relation/9', name: 'Geffen Hall' },
    { id: 'way/10', name: 'Parking 5' },
    { id: 'way/11', name: 'Marion Anderson Hall', part: true, partOf: 'way/10' },
    { id: 'way/12', name: 'Entrepreneurs Hall' },
    { id: 'way/13', name: 'Korn Convocation Hall', part: true, partOf: 'way/12' },
    { id: 'way/21', name: 'Orphan Pavilion', part: true },
    { id: 'relation/14', name: 'Geology / Molecular Sciences / Slichter Hall / Young Hall', poiNames: ['Geology', 'Molecular Sciences', 'Slichter Hall', 'Young Hall'] },
    { id: 'way/15', name: 'Young Hall' },
    { id: 'way/16', name: 'Rosenfeld Hall', addr: ['700 Westwood Plaza'] },
    { id: 'way/17', name: 'Factor Health Sciences Building', addr: ['700 Tiverton Avenue'] },
    { id: 'way/18', name: 'Orthopaedic Hospital Research Center', altNames: ['OHRC'] },
    { id: 'way/19', name: 'Mullin Management Commons' },
  ]);
  assert.deepEqual(m.explain('GEFFENHL', 'Geffen Hall'), { id: 'relation/9', via: 'name', matched: 'Geffen Hall' });
  // a named building:part resolves to the outline that contains it (parts have no door and are not enterable)
  assert.deepEqual(m.explain('ANDERSON', 'Marion Anderson Hall'), { id: 'way/10', via: 'part-name', matched: 'Marion Anderson Hall', part: 'way/11' });
  assert.deepEqual(m.explain('KORN', 'Korn Convocation Hall'), { id: 'way/12', via: 'part-name', matched: 'Korn Convocation Hall', part: 'way/13' });
  assert.deepEqual(m.explain('ORPHAN', 'Orphan Pavilion'), { id: 'way/21', via: 'part-name', matched: 'Orphan Pavilion' }, 'index without partOf: the part itself (placement then reports it as not enterable)');
  assert.deepEqual(m.explain('GEOLOGY', 'Geology Building'), { id: 'relation/14', via: 'poi-node', matched: 'Geology' });
  assert.deepEqual(m.explain('SLICHTR', 'Slichter Hall'), { id: 'relation/14', via: 'poi-node', matched: 'Slichter Hall' });
  assert.deepEqual(m.explain('MOL SCI', 'Molecular Sciences Building'), { id: 'relation/14', via: 'poi-node', matched: 'Molecular Sciences' });
  // a real building name beats the POI node of the same name inside another footprint
  assert.deepEqual(m.explain('WGYOUNG', 'Young Hall'), { id: 'way/15', via: 'name', matched: 'Young Hall' });
  assert.deepEqual(m.explain('700 WWP', '700 Westwood Plaza'), { id: 'way/16', via: 'address', matched: '700 Westwood Plaza' });
  assert.equal(m.match('OHRC', 'Orthopedic Hospital Research Center'), 'way/18');
  // BIO SCI and OHRC are two registrar listings of one building (CODE_MERGE): BSRB has no OSM element of its
  // own, the OHRC outline is the documented alias
  assert.equal(m.match('BIO SCI', 'Biomedical Sciences Research Building'), 'way/18');
  // Carnesale / Clark have no OSM element: the generic matcher must NOT guess
  assert.equal(m.match('CARNESL', 'Carnesale Commons'), undefined);
  assert.equal(m.match('CLARK', 'William Andrews Clark Memorial Library'), undefined);
});

test('ANDERSON never falls back to another Anderson building', () => {
  const m = createBuildingMatcher([{ id: 'way/19', name: 'Mullin Management Commons' }, { id: 'way/20', name: 'UCLA Anderson School of Management' }]);
  assert.equal(m.match('ANDERSON', 'Marion Anderson Hall'), undefined);
});

test('normalizeAddress', () => {
  assert.equal(normalizeAddress('700 Westwood Plz.'), '700 westwood plaza');
  assert.equal(normalizeAddress('615 Charles E. Young Dr S'), normalizeAddress('615 Charles E Young Drive South'));
  assert.notEqual(normalizeAddress('700 Westwood Plaza'), normalizeAddress('700 Tiverton Avenue'));
});

test('resolvePlacement: room rule > room alias > code override > generic matcher', () => {
  const m = createBuildingMatcher([
    { id: 'way/7', name: 'Franz Hall' }, { id: 'way/8', name: 'Pritzker Hall' },
    { id: 'way/2', name: 'Young Hall' }, { id: 'way/5', name: 'Court of Sciences Student Center' },
    { id: 'way/30', name: 'Ostin Music Center A' }, { id: 'way/31', name: 'Ostin Music Center B' },
  ]);
  const ov = {
    codes: {
      'BIO SCI': { osmId: 'way/18', method: 'duplicate-rooms' },
      OSTIN: { osmId: 'way/31', method: 'disambiguation' },
      CLARK: { offCampus: {}, method: 'off-campus' },
    },
    rooms: [{ code: 'FRANZ', minFloor: 6, osmId: 'way/8', method: 'floor range' }],
  };
  const room = (code: string, name: string, r: string) => ({ id: makeClassroomId(code, r), buildingCode: code, buildingName: name, floor: deriveFloor(r, code) });
  assert.deepEqual(resolvePlacement(room('FRANZ', 'Franz Hall', '1178'), m, ov), { osmBuildingId: 'way/7', method: 'osm:name', matched: 'Franz Hall' });
  assert.deepEqual(resolvePlacement(room('FRANZ', 'Franz Hall', '5461'), m, ov)?.osmBuildingId, 'way/7');
  assert.deepEqual(resolvePlacement(room('FRANZ', 'Franz Hall', '6461'), m, ov), { osmBuildingId: 'way/8', method: 'override:room (floor range)' });
  assert.deepEqual(resolvePlacement(room('FRANZ', 'Franz Hall', 'C451'), m, ov)?.osmBuildingId, 'way/7');
  assert.equal(resolvePlacement(room('WGYOUNG', 'Young Hall', 'CS50'), m, ov)?.osmBuildingId, 'way/5');
  assert.equal(resolvePlacement(room('WGYOUNG', 'Young Hall', '2200'), m, ov)?.osmBuildingId, 'way/2');
  assert.deepEqual(resolvePlacement(room('BIO SCI', 'Biomedical Sciences Research Building', '154'), m, ov), { osmBuildingId: 'way/18', method: 'override:code (duplicate-rooms)' });
  // the override decides between the two same-named Ostin buildings
  assert.equal(resolvePlacement(room('OSTIN', 'Ostin Music Center', '165'), m, ov)?.osmBuildingId, 'way/31');
  assert.deepEqual(resolvePlacement(room('CLARK', 'William Andrews Clark Memorial Library', 'B10'), m, ov), { offCampusId: 'offcampus/CLARK', method: 'override:code (off-campus)' });
  assert.equal(offCampusId('700 WWP'), 'offcampus/700WWP');
  assert.equal(resolvePlacement(room('NOWHERE', 'Nowhere Hall', '100'), m, ov), undefined);
});

test('socDetailUrl keeps the fixed-width padding of the grid option value', () => {
  assert.equal(socDetailUrl('26F', 'LAW     |  01347  '), 'https://sa.ucla.edu/ro/Public/SOC/Results/ClassroomDetail?term=26F&classroom=LAW+++++%7C++01347++');
  assert.equal(socDetailUrl('27W', 'ENGR IV |  38138  '), 'https://sa.ucla.edu/ro/Public/SOC/Results/ClassroomDetail?term=27W&classroom=ENGR+IV+%7C++38138++');
  assert.equal(socDetailUrl('26F', 'ANDERSON| G00304  '), 'https://sa.ucla.edu/ro/Public/SOC/Results/ClassroomDetail?term=26F&classroom=ANDERSON%7C+G00304++');
  assert.equal(socCacheName('LAW     |  01347  '), 'LAW__01347');
  assert.equal(socCacheName('ENGR IV |  38138  '), 'ENGR_IV__38138');
  assert.equal(socCacheName('WGYOUNG |CS00076  '), 'WGYOUNG__CS00076');
});

test('parseSocDetail: departmental room header, characteristics, schedule capacity', () => {
  const html = `<h2>MOORE    3027 </h2>
    <h2 id="classroomHeader">Room Use (8:00A-8:00P): 104% <span class='pipe'>|</span> Capacity: 45 <span class='pipe'>|</span> Chem&Bioch Room</h2>
    <ul class="room-attributes" id="characteristics-list"><li>Whiteboard                 </li><li> Air Conditioning </li></ul>
    <script>createFullCalendar($.parseJSON('[{\\"fac_capacity\\":\\"45\\"},{"fac_capacity":"45"}]'))</script>`;
  assert.deepEqual(parseSocDetail(html), {
    status: 'in-use', roomUsePercent: 104, capacity: 45, label: 'Chem&Bioch Room',
    features: ['Whiteboard', 'Air Conditioning'], scheduleCapacities: [45],
  });
});

test('parseSocDetail: no label, zero capacity, not in use, unknown page', () => {
  const noLabel = parseSocDetail(`<h2 id="classroomHeader">Room Use (8:00A-8:00P): 12% <span class='pipe'>|</span> Capacity: 1,475 </h2>`);
  assert.equal(noLabel.status, 'in-use');
  assert.equal(noLabel.capacity, 1475);
  assert.equal(noLabel.label, undefined);
  assert.deepEqual(noLabel.features, []);
  const zero = parseSocDetail(`<h2 id="classroomHeader">Room Use (8:00A-8:00P): 3% | Capacity: 0 | Department Room</h2>`);
  assert.equal(zero.capacity, 0);
  assert.equal(zero.label, 'Department Room');
  const off = parseSocDetail('<p>Classroom not in use this quarter or the building has had a name change.</p>');
  assert.equal(off.status, 'not-in-use');
  assert.equal(off.capacity, undefined);
  assert.equal(parseSocDetail('<html><body>Service unavailable</body></html>').status, 'unknown');
});

test('socTermOrder: regular quarters newest first, then summer terms', () => {
  assert.deepEqual(socTermOrder(['27W', '26F', '262', '261', '26S', '26W', '25F']), ['27W', '26F', '26S', '26W', '25F', '262', '261']);
});

test('building matcher: part / department aliases and street addresses from the index; merged codes', () => {
  const m = createBuildingMatcher([
    { id: 'way/1', name: 'Parking 5', altNames: ['Marion Anderson Hall'] },
    { id: 'way/2', name: 'Mullin Management Commons' },
    { id: 'relation/3', name: 'Geology / Molecular Sciences / Slichter Hall', altNames: ['Geology', 'Molecular Sciences', 'Slichter Hall'] },
    { id: 'way/4', name: 'Rosenfeld Hall', addr: '700 Westwood Plaza' },
    { id: 'way/5', name: 'Orthopaedic Hospital Research Center' },
    { id: 'way/6', name: 'Young Hall' },
  ]);
  assert.equal(m.match('ANDERSON', 'Marion Anderson Hall'), 'way/1');
  assert.equal(m.match('GEOLOGY', 'Geology Building'), 'relation/3');
  assert.equal(m.match('SLICHTR', 'Slichter Hall'), 'relation/3');
  assert.equal(m.match('MOL SCI', 'Molecular Sciences Building'), 'relation/3');
  assert.equal(m.match('700 WWP', '700 Westwood Plaza'), 'way/4');
  assert.equal(m.match('BIO SCI', 'Biomedical Sciences Research Building'), 'way/5');
  assert.equal(m.match('WGYOUNG', 'Young Hall'), 'way/6');
  assert.equal(m.match('CARNESL', 'Carnesale Commons'), undefined);
  assert.equal(CODE_MERGE.OHRC, 'BIO SCI');
  assert.equal(CODE_MERGE.KORN, 'ENTRPNR');
});

test('duplicate registrar listings: merged codes and the one room listed under FRANZ and PRITZKER', () => {
  assert.deepEqual(canonicalRoom('OHRC', '401'), { code: 'BIO SCI', room: '401', id: 'BIOSCI-401' });
  assert.deepEqual(canonicalRoom('KORN', 'C314'), { code: 'ENTRPNR', room: 'C314', id: 'ENTRPNR-C314' });
  assert.deepEqual(canonicalRoom('HUMANTS', 'A51'), { code: 'KAPLAN', room: 'A51', id: 'KAPLAN-A51' });
  assert.deepEqual(canonicalRoom('FRANZ', '8581'), { code: 'PRITZKER', room: '8581', id: 'PRITZKER-8581' });
  assert.deepEqual(canonicalRoom('PRITZKER', '8581'), { code: 'PRITZKER', room: '8581', id: 'PRITZKER-8581' });
  // the rest of FRANZ is untouched
  assert.deepEqual(canonicalRoom('FRANZ', '6461'), { code: 'FRANZ', room: '6461', id: 'FRANZ-6461' });
  assert.deepEqual(canonicalRoom('BOELTER', '3400'), { code: 'BOELTER', room: '3400', id: 'BOELTER-3400' });
  for (const [id, t] of Object.entries(ROOM_MERGE)) assert.notEqual(id, makeClassroomId(t.code, t.room));
});
