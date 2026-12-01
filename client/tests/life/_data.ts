import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { uclaPois, uclaWalk, uclaZone } from '../ambient/_data.ts';
import { buildPlaces, type PlaceData, type Places } from '../../src/life/places.ts';

const read = (name: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(`../../public/world/${name}`, import.meta.url)), 'utf8'));
let places: Places | null = null;
export function placeData(): PlaceData {
  return { zone: uclaZone(), pois: uclaPois(), classrooms: (read('classrooms.json') as { classrooms: PlaceData['classrooms'] }).classrooms, dorms: (read('dorms.json') as { dorms: PlaceData['dorms'] }).dorms };
}
export function uclaPlaces(): Places { return (places ??= buildPlaces(placeData(), uclaWalk())); }
export { uclaWalk, uclaZone, uclaPois };
/** Epoch ms of an LA wall-clock time (PST, UTC-8 in December). */
export function laMs(y: number, m: number, d: number, hour: number): number { return Date.UTC(y, m - 1, d, 8) + hour * 3600e3; }
