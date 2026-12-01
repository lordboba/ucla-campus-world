// Academic area of a building, derived from DATA: the registrar building code that classrooms.json and the zone
// buildings share (BOELTER, ROYCE, SMB ...), else keywords of the building name, else the OSM building kind.
// Pure; covered by tests/life/areas.test.ts (every classroom building code maps to an area; the ones that fall
// back to 'general' are listed there on purpose).

import type { Building } from '../../../shared/types.ts';
import type { AcademicArea } from './data/lines/types.ts';

export type { AcademicArea } from './data/lines/types.ts';

export const ACADEMIC_AREAS: readonly AcademicArea[] = [
  'engineering', 'physical', 'life', 'humanities', 'music', 'arts', 'medicine', 'law', 'management', 'education', 'library', 'hill', 'athletics', 'general',
];

/** Registrar building code -> area (codes as in classrooms.json / Building.code). */
export const CODE_AREA: Readonly<Record<string, AcademicArea>> = {
  // engineering & computer science
  BOELTER: 'engineering', 'ENGR IV': 'engineering', 'ENGR V': 'engineering', 'ENGR VI': 'engineering', CNSI: 'engineering',
  // physical sciences & mathematics
  PAB: 'physical', KNUDSEN: 'physical', MS: 'physical', 'MOL SCI': 'physical', GEOLOGY: 'physical', SLICHTR: 'physical',
  WGYOUNG: 'physical', 'KNSY PV': 'physical',
  // life sciences (incl. psychology)
  LS: 'life', TERASKI: 'life', BOTANY: 'life', BOYER: 'life', LAKRETZ: 'life', LKGP: 'life', FRANZ: 'life', PRITZKER: 'life',
  // medicine, nursing, dentistry, public health
  HLTHSCI: 'medicine', GEFFENHL: 'medicine', FACTOR: 'medicine', DENT: 'medicine', 'PUB HLT': 'medicine', MNOUKIAN: 'medicine',
  'MP 200': 'medicine', 'MP 300': 'medicine', SEMEL: 'medicine', REED: 'medicine', JSEI: 'medicine', NEUROSC: 'medicine',
  'BIO SCI': 'medicine', MACDNLD: 'medicine', GONDA: 'medicine', WASSRMN: 'medicine',
  // humanities & social sciences
  ROYCE: 'humanities', HAINES: 'humanities', KAPLAN: 'humanities', BUNCHE: 'humanities', DODD: 'humanities', ROLFE: 'humanities',
  'PUB AFF': 'humanities', CAMPBEL: 'humanities', HERSHEY: 'humanities',
  // music
  SMB: 'music', OSTIN: 'music',
  // arts, architecture, film, theatre, dance
  BROAD: 'arts', MELNITZ: 'arts', 'E MLNTZ': 'arts', MACGOWN: 'arts', 'MCGWN E': 'arts', KAUFMAN: 'arts', PERLOFF: 'arts', FOWLER: 'arts',
  // law, management, education
  LAW: 'law',
  ANDERSON: 'management', CORNELL: 'management', COLLINS: 'management', ENTRPNR: 'management', GOLD: 'management',
  MOORE: 'education', GSEIS: 'education', FERNALD: 'education', MDCC: 'education',
  // libraries
  POWELL: 'library', YRL: 'library', ROSNFLD: 'library', CLARK: 'library',
  // the Hill (residence halls and their commons)
  CARNESL: 'hill', BRADLEY: 'hill', COVEL: 'hill', 'DE NEVE': 'hill', HEDRICK: 'hill', HITCH: 'hill', RIEBER: 'hill', SPROUL: 'hill', OLYMPIC: 'hill', 'CNYN PT': 'hill',
  // athletics
  WOODEN: 'athletics',
  // general (student union, offices, venues): explicit so the tests can tell "general on purpose" from "unmapped"
  '700 WWP': 'general', AU: 'general', SAC: 'general', 'FAC CTR': 'general', JWEST: 'general', STRTHMR: 'general', MURPHY: 'general',
  NWAUD: 'general', PVUB: 'general',
};

const NAME_RULES: ReadonlyArray<[RegExp, AcademicArea]> = [
  [/engineering|boelter/i, 'engineering'],
  [/library/i, 'library'],
  [/music|schoenberg/i, 'music'],
  [/medical|health|hospital|clinic|dentist|nursing|neuro|eye institute/i, 'medicine'],
  [/\blaw\b/i, 'law'],
  [/theat|film|art center|melnitz|macgowan|kaufman|dance/i, 'arts'],
  [/physics|chemi|math|geolog|science/i, 'physical'],
  [/life science|biolog|botan|psycholog/i, 'life'],
  [/pavilion|stadium|recreation|athletic|aquatic|track|wooden center/i, 'athletics'],
  [/residen|dykstra|hedrick|rieber|sproul|de neve|covel|carnesale|hitch|saxon|sunset village|centennial|olympic hall|plaza commons/i, 'hill'],
  [/anderson|management|business/i, 'management'],
  [/education|moore hall/i, 'education'],
  [/hall$/i, 'humanities'],
];

/** Area of a registrar building code (null when the code is unknown). */
export function areaOfCode(code: string | undefined | null): AcademicArea | null {
  if (!code) return null;
  return CODE_AREA[code.trim().toUpperCase()] ?? null;
}

/** Area of a zone building: code table, then name keywords, then the OSM kind. */
export function areaOfBuilding(b: Pick<Building, 'code' | 'name' | 'kind'>): AcademicArea {
  const byCode = areaOfCode(b.code);
  if (byCode) return byCode;
  if (b.name) for (const [re, a] of NAME_RULES) if (re.test(b.name)) return a;
  if (b.kind === 'dormitory') return 'hill';
  if (b.kind === 'hospital') return 'medicine';
  if (b.kind === 'stadium' || b.kind === 'grandstand') return 'athletics';
  return 'general';
}

/** Human label for UI / debugging. */
export const AREA_LABEL: Readonly<Record<AcademicArea, string>> = {
  engineering: 'Engineering & CS', physical: 'Physical sciences & math', life: 'Life sciences', humanities: 'Humanities & social sciences',
  music: 'Music', arts: 'Arts, film, theater & dance', medicine: 'Medicine & health', law: 'Law', management: 'Management',
  education: 'Education', library: 'Libraries', hill: 'The Hill', athletics: 'Athletics', general: 'Campus',
};
