// Curated Residential Life facts used by the generator (pure data). Distilled from the research dossier
// data/hill/refs/reslife.json; keep in sync by hand (it is small and changes rarely).
//
// Front desks — "There are four front desks: De Neve, Sproul Hall, Rieber Hall, Hedrick Hall"
//   source: https://housing.ucla.edu/dormhealth-linen-plan-faqs-2
// Which buildings each desk serves follows the grouping of the Housing contact lines; mapping the groups to the
// four desks is an inference flagged as an estimate in the dossier.
//   source: https://housing.ucla.edu/ucla-housing-contacts
// Mail — all on-campus residents get mail and packages at the Housing Mail Center in Delta Terrace (Sunset Village):
//   source: https://housing.ucla.edu/my-housing/moving-in/mailing-addresses-for-on-campus-housing
// Living Learning Communities by building:
//   source: https://reslife.ucla.edu/living-learning-communities

export interface FrontDesk {
  id: string;
  /** Where the desk is ("Front desk: <name>" on the signs of the buildings it serves). */
  name: string;
  /** Dorm (world/dorms.json id) whose lobby holds the desk; null when the desk is in a commons building. */
  hostDormId: string | null;
  serves: string[];
}

export const FRONT_DESKS: FrontDesk[] = [
  {
    id: 'de-neve', name: 'De Neve Commons', hostDormId: null,
    serves: ['dykstra-hall', 'de-neve-acacia', 'de-neve-birch', 'de-neve-cedar', 'de-neve-dogwood', 'de-neve-evergreen', 'de-neve-fir', 'de-neve-gardenia', 'de-neve-holly'],
  },
  { id: 'hedrick', name: 'Hedrick Hall', hostDormId: 'hedrick-hall', serves: ['hedrick-hall', 'hedrick-summit', 'hitch-suites'] },
  { id: 'rieber', name: 'Rieber Hall', hostDormId: 'rieber-hall', serves: ['rieber-hall', 'rieber-terrace', 'rieber-vista', 'saxon-suites', 'olympic-hall', 'centennial-hall'] },
  {
    id: 'sproul', name: 'Sproul Hall', hostDormId: 'sproul-hall',
    serves: ['sproul-hall', 'sproul-cove', 'sproul-landing', 'sunset-village-canyon-point', 'sunset-village-delta-terrace', 'sunset-village-courtside'],
  },
];

/** The building holding the Housing Mail Center (the only dorm with a mail room). */
export const MAIL_CENTER_DORM = 'sunset-village-delta-terrace';

/** Living Learning Communities (theme floors) by building. The floor within the building is not published. */
export const LLC_BY_DORM: Record<string, string[]> = {
  'rieber-hall': ['Afrikan Diaspora', 'Public Service & Civic Engagement', 'Sustainability'],
  'dykstra-hall': ['American Indian and Pacific Islander', 'Global Health', 'Pilipinx'],
  'sproul-hall': ['Chicanx/Latinx'],
  'hedrick-hall': ['Creative Collective', 'First to Go'],
  'de-neve-cedar': ['Gender, Sexuality, & Society'],
  'de-neve-dogwood': ['Gender, Sexuality, & Society'],
  'de-neve-acacia': ['Interfaith'],
  'olympic-hall': ['Technology & Innovation'],
  'de-neve-holly': ['Transfer Experience'],
};

/** The front desk serving a dorm and whether it sits in this building; null for buildings without a mapped desk. */
export function frontDeskFor(dormId: string): { name: string; here: boolean } | null {
  for (const d of FRONT_DESKS) if (d.serves.includes(dormId)) return { name: d.name, here: d.hostDormId === dormId };
  return null;
}

/** Dorm ids whose lobby holds a staffed front desk. */
export const FRONT_DESK_DORMS: string[] = FRONT_DESKS.map((d) => d.hostDormId).filter((id): id is string => !!id);
