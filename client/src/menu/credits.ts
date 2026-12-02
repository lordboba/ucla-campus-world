// Credits / data sources as data. The page players see is public/credits.html (linked from the start screen and the
// Esc menu); tests/facts/integration.test.ts keeps that page and this list saying the same. Wording follows the
// README's "Data sources and licences" table. It must stay honest: say where each data set comes from and under which terms it is
// PUBLISHED; never assert a licence or a permission this project does not hold.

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
    terms: '© The Regents of the University of California. Not covered by this project\'s licence; no permission to redistribute is documented. The project owner must confirm permission / licensing before publishing.',
  },
  {
    what: 'Residence hall and university apartment data and photos',
    source: 'Publicly published UCLA Housing pages (housing.ucla.edu)',
    terms: '© The Regents of the University of California. Not covered by this project\'s licence; no permission to redistribute is documented. The project owner must confirm permission / licensing before publishing.',
  },
  {
    what: 'Fun facts (Bruin Almanac)',
    source: 'Each fact links to its source (UCLA Newsroom / UCLA Magazine, Wikipedia and others)',
    terms: 'Written for this game and independently verified against the linked sources. Campus legends are labelled as legends.',
  },
  {
    what: 'Sound effects: campus birds, crickets, fountains, sprinklers, buses, traffic, stadium crowds, the dining hall, the Powell Library bells and the sports minigames',
    source: 'Generated for this game with ElevenLabs Sound Effects',
    terms: 'Made on a paid ElevenLabs plan from prompts written for this game (listed in tools/audio/README.md). Every other sound is synthesised in the game.',
    url: 'https://elevenlabs.io/sound-effects',
  },
];

export const CREDIT_NOTES: readonly string[] = [
  'Interiors are procedural approximations, not real floor plans: lobbies, corridors, classrooms and dorm rooms are generated from each building\'s outline, number of levels and published room list.',
  'The tunnel network is an imaginative approximation. UCLA\'s real steam and utility tunnel layout is not published; tunnel chambers, routes and stamp names are invented for exploration.',
  'All models, textures and game mechanics are original work made for this project. Sounds are synthesised in the game, except the ElevenLabs sound effects credited above.',
  'Not affiliated with or endorsed by UCLA, the University of California or the Rose Bowl Operating Company.',
];
