import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CODE_MERGE, cleanBuildingName, createBuildingMatcher, decodeEntities, deriveFloor, extractOptionsJson, makeClassroomId,
  normalizeName, normalizeRoom, parseDtsSlug, parseGaRoomName, parseGridEntry,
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
