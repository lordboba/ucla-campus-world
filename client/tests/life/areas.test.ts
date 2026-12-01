import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ACADEMIC_AREAS, CODE_AREA, areaOfBuilding, areaOfCode } from '../../src/life/areas.ts';
import { uclaPlaces, uclaZone } from './_data.ts';

const classrooms = (JSON.parse(readFileSync(fileURLToPath(new URL('../../public/world/classrooms.json', import.meta.url)), 'utf8')) as { classrooms: Array<{ buildingCode: string; buildingName: string }> }).classrooms;

/** Codes that are 'general' ON PURPOSE (student union, offices, venues) - listed so a new code cannot slip through silently. */
const GENERAL_ON_PURPOSE = ['700 WWP', 'AU', 'SAC', 'FAC CTR', 'JWEST', 'STRTHMR', 'MURPHY', 'NWAUD', 'PVUB'];

describe('academic area mapping', () => {
  it('every registrar building code in classrooms.json maps to an explicit area', () => {
    const codes = [...new Set(classrooms.map((c) => c.buildingCode))];
    const unmapped = codes.filter((c) => !areaOfCode(c));
    expect(unmapped).toEqual([]);
    const general = codes.filter((c) => areaOfCode(c) === 'general').sort();
    expect(general).toEqual([...GENERAL_ON_PURPOSE].filter((c) => codes.includes(c)).sort());
  });
  it('spot checks from the brief', () => {
    expect(areaOfCode('BOELTER')).toBe('engineering');
    expect(areaOfCode('ENGR IV')).toBe('engineering');
    expect(areaOfCode('ROYCE')).toBe('humanities');
    expect(areaOfCode('PUB AFF')).toBe('humanities');
    expect(areaOfCode('SMB')).toBe('music');
    expect(areaOfCode('OSTIN')).toBe('music');
    expect(areaOfCode('BROAD')).toBe('arts');
    expect(areaOfCode('MELNITZ')).toBe('arts');
    expect(areaOfCode('KAUFMAN')).toBe('arts');
    expect(areaOfCode('HLTHSCI')).toBe('medicine');
    expect(areaOfCode('GEFFENHL')).toBe('medicine');
    expect(areaOfCode('LAW')).toBe('law');
    expect(areaOfCode('ANDERSON')).toBe('management');
    expect(areaOfCode('MOORE')).toBe('education');
    expect(areaOfCode('POWELL')).toBe('library');
    expect(areaOfCode('WOODEN')).toBe('athletics');
  });
  it('code table only uses known areas; name fallback works', () => {
    for (const a of Object.values(CODE_AREA)) expect(ACADEMIC_AREAS).toContain(a);
    expect(areaOfBuilding({ name: 'Ronald Reagan UCLA Medical Center', kind: 'hospital' })).toBe('medicine');
    expect(areaOfBuilding({ name: 'Edwin W. Pauley Pavilion', kind: 'yes' })).toBe('athletics');
    expect(areaOfBuilding({ name: 'Some Shed', kind: 'shed' })).toBe('general');
  });
  it('places: the real zone yields anchors of every kind and areas around landmarks', () => {
    const pl = uclaPlaces();
    for (const k of ['door', 'dorm', 'dining', 'cafe', 'bench', 'table', 'lawn', 'stop', 'court', 'walk'] as const) expect(pl.byKind.get(k)?.length ?? 0).toBeGreaterThan(0);
    expect(pl.areaAt(93, 235)).toBe('engineering');        // Boelter
    expect(pl.areaAt(165, -205)).toBe('humanities');       // Royce
    expect(pl.areaAt(-570, 60)).toBe('hill');              // De Neve
    expect(pl.areaAt(87, 527)).toBe('medicine');           // CHS
    expect(pl.areaAt(356, 30)).toBe('music');              // Schoenberg
    for (const a of pl.anchors) if (a.kind !== 'cafe' && a.kind !== 'stop' && a.kind !== 'walk') expect(uclaZone() && a.x).toBeTypeOf('number');
  });
});
