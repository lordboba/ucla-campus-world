import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Poi, Zone } from '../../../shared/types.ts';
import { buildWalkGraph, type WalkGraph } from '../../src/ambient/walkGraph.ts';

const read = (name: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(`../../public/world/${name}`, import.meta.url)), 'utf8'));
let zone: Zone | null = null, pois: Poi[] | null = null, walk: WalkGraph | null = null;
/** The REAL published zone (client/public/world/ucla.json). */
export function uclaZone(): Zone { return (zone ??= read('ucla.json') as Zone); }
export function uclaPois(): Poi[] { return (pois ??= (read('pois.json') as { pois: Poi[] }).pois.filter((p) => p.zone === 'ucla')); }
export function uclaWalk(): WalkGraph { return (walk ??= buildWalkGraph(uclaZone(), uclaPois())); }
