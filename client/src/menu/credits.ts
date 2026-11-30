// Credits / data sources shown in the Esc menu ("Credits" tab). Wording follows the README's "Data sources and
// licences" table. It must stay honest: say where each data set comes from and under which terms it is
// PUBLISHED; never assert a licence or a permission this project does not hold.

import { h } from '../ui/dom.ts';

export interface CreditEntry { what: string; source: string; terms: string; url?: string; }

export const CREDITS: readonly CreditEntry[] = [
  {
    what: 'Map: buildings, roads, paths, trees, bus stops, points of interest',
    source: 'OpenStreetMap',
    terms: '© OpenStreetMap contributors, Open Database License (ODbL) 1.0.',
    url: 'https://www.openstreetmap.org/copyright',
  },
  {
    what: 'Terrain elevation',
    source: 'U.S. Geological Survey, 3D Elevation Program (3DEP)',
    terms: 'Public domain (U.S. Government work).',
    url: 'https://www.usgs.gov/3d-elevation-program',
  },
  {
    what: 'Live weather',
    source: 'U.S. National Weather Service (api.weather.gov)',
    terms: 'Public domain (U.S. Government work). The game always shows the real Los Angeles time and weather.',
    url: 'https://www.weather.gov/documentation/services-web-api',
  },
  {
    what: 'Classroom list, capacities, equipment and classroom photos',
    source: 'Publicly published UCLA pages (registrar.ucla.edu, sa.ucla.edu, dts.ucla.edu)',
    terms: '© The Regents of the University of California. Not covered by this project\'s licence; no permission to redistribute is documented — the project owner must confirm permission / licensing before publishing.',
  },
  {
    what: 'Residence hall and university apartment data and photos',
    source: 'Publicly published UCLA Housing pages (housing.ucla.edu)',
    terms: '© The Regents of the University of California. Not covered by this project\'s licence; no permission to redistribute is documented — the project owner must confirm permission / licensing before publishing.',
  },
  {
    what: 'Fun facts (Bruin Almanac)',
    source: 'Each fact links to its source (UCLA Newsroom / UCLA Magazine, Wikipedia and others)',
    terms: 'Written for this game and independently verified against the linked sources. Campus legends are labelled as legends.',
  },
];

export const CREDIT_NOTES: readonly string[] = [
  'Interiors are procedural approximations, not real floor plans: lobbies, corridors, classrooms and dorm rooms are generated from each building\'s outline, number of levels and published room list.',
  'The tunnel network is an imaginative approximation. UCLA\'s real steam and utility tunnel layout is not published; tunnel chambers, routes and stamp names are invented for exploration.',
  'All models, textures, sounds and game mechanics are original work made for this project.',
  'Not affiliated with or endorsed by UCLA, the University of California or the Rose Bowl Operating Company.',
];

/** The Credits page of the menu. */
export function renderCredits(): HTMLElement {
  const list = h('div', { class: 'gp-credits', id: 'menu-credits' });
  for (const c of CREDITS) {
    const src = c.url ? h('a', { href: c.url, target: '_blank', rel: 'noopener noreferrer' }, c.source) : h('span', {}, c.source);
    list.append(h('div', { class: 'gp-credit' }, h('b', {}, c.what), h('div', { class: 'gp-credit-src' }, src), h('small', {}, c.terms)));
  }
  return h('div', { class: 'gp-menu-page gp-about' },
    h('h3', {}, 'Data sources and licences'), list,
    h('h3', {}, 'What is real and what is not'),
    h('ul', { class: 'gp-credit-notes' }, ...CREDIT_NOTES.map((n) => h('li', {}, n))),
    h('p', {}, 'The code of this project is MIT licensed; that licence does not cover the data files or photos listed above.'));
}
