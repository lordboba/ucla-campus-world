// DEV FIXTURE — used only by tests and by the harness when world/facts.json cannot be fetched.
// 12 widely documented facts over 10 places (positions taken from world/ucla.json / world/pois.json).
// The real, independently verified set comes from world/facts.json; nothing here ships as "verified"
// (generatedAt is the epoch and sources says so).

import type { FactFile } from '../../../shared/types.ts';

const V = '1970-01-01';

export const FIXTURE_FACTS: FactFile = {
  generatedAt: '1970-01-01T00:00:00.000Z',
  sources: ['fixture (client/src/facts/fixture.ts) — not the verified data set'],
  places: [
    { id: 'way/422876632', name: 'Royce Hall', zone: 'ucla', pos: [187, -237.8], buildingId: 'way/422876632' },
    { id: 'way/422876626', name: 'Powell Library', zone: 'ucla', pos: [168.2, -100.7], buildingId: 'way/422876626' },
    { id: 'place/janss-steps', name: 'Janss Steps', zone: 'ucla', pos: [73.6, -132.2] },
    { id: 'place/bruin-bear', name: 'Bruin Bear', zone: 'ucla', pos: [-93.4, 6.5] },
    { id: 'place/inverted-fountain', name: 'Inverted Fountain', zone: 'ucla', pos: [297, 102.2] },
    { id: 'way/422876622', name: 'Pauley Pavilion', zone: 'ucla', pos: [-191.4, 120.1], buildingId: 'way/422876622' },
    { id: 'place/boelter-3420', name: 'Boelter Hall 3420', zone: 'ucla', pos: [133.6, 200.2], buildingId: 'relation/6287582', classroomId: 'BOELTER-3420' },
    { id: 'way/665447306', name: 'Drake Stadium', zone: 'ucla', pos: [-358.5, -24], buildingId: 'way/665447306' },
    { id: 'way/422876544', name: 'Dykstra Hall', zone: 'ucla', pos: [-511, 109.1], buildingId: 'way/422876544', dormId: 'dykstra-hall' },
    { id: 'place/rose-bowl', name: 'Rose Bowl Stadium', zone: 'rosebowl', pos: [-6, -1.3] },
  ],
  facts: [
    {
      id: 'royce-1929', placeId: 'way/422876632', title: 'One of the original four',
      text: 'Royce Hall was completed in 1929 as one of the first four buildings of the Westwood campus. Its twin-towered front was modelled on the Basilica of Sant’Ambrogio in Milan.',
      sourceUrl: 'https://en.wikipedia.org/wiki/Royce_Hall', category: 'architecture', verifiedAt: V,
    },
    {
      id: 'royce-namesake', placeId: 'way/422876632', title: 'Named for a philosopher',
      text: 'The hall is named after Josiah Royce, a California-born philosopher who taught at Harvard.',
      sourceUrl: 'https://en.wikipedia.org/wiki/Royce_Hall', category: 'history', verifiedAt: V,
    },
    {
      id: 'powell-namesake', placeId: 'way/422876626', title: 'The librarian’s library',
      text: 'Powell Library is named for Lawrence Clark Powell, who served as UCLA’s University Librarian from 1944 to 1961.',
      sourceUrl: 'https://en.wikipedia.org/wiki/Powell_Library', category: 'history', verifiedAt: V,
    },
    {
      id: 'janss-87', placeId: 'place/janss-steps', title: 'Eighty-seven steps',
      text: 'Janss Steps, the original entrance to the university, climbs the hill in 87 steps. It is named for the Janss brothers, the developers who sold the land for the campus.',
      sourceUrl: 'https://en.wikipedia.org/wiki/Janss_Steps', category: 'history', verifiedAt: V,
    },
    {
      id: 'bruin-bear-1984', placeId: 'place/bruin-bear', title: 'A bear for Bruin Plaza',
      text: 'The Bruin statue in Bruin Plaza was sculpted by Billy Fitzgerald and unveiled in 1984.',
      sourceUrl: 'https://en.wikipedia.org/wiki/University_of_California,_Los_Angeles', category: 'culture', verifiedAt: V,
    },
    {
      id: 'inverted-fountain-legend', placeId: 'place/inverted-fountain', title: 'Don’t touch the water (twice)',
      text: 'Campus legend says new students touch the Inverted Fountain’s water at orientation and must not touch it again until they graduate — or it will cost them an extra quarter.',
      sourceUrl: 'https://en.wikipedia.org/wiki/University_of_California,_Los_Angeles', category: 'legend', legend: true, verifiedAt: V,
    },
    {
      id: 'pauley-1965', placeId: 'way/422876622', title: 'Opened in 1965',
      text: 'Pauley Pavilion opened in 1965 and is named for Edwin W. Pauley, a University of California regent who was its principal donor.',
      sourceUrl: 'https://en.wikipedia.org/wiki/Pauley_Pavilion', category: 'sports', verifiedAt: V,
    },
    {
      id: 'arpanet-first-message', placeId: 'place/boelter-3420', title: 'Birthplace of the Internet',
      text: 'On October 29, 1969 the first message on the ARPANET was sent from this room to the Stanford Research Institute.',
      sourceUrl: 'https://en.wikipedia.org/wiki/ARPANET', category: 'science', verifiedAt: V,
    },
    {
      id: 'arpanet-lo', placeId: 'place/boelter-3420', title: '“LO”',
      text: 'The message was meant to be “LOGIN”, but the receiving system crashed after two letters — so the first word on the network was “LO”.',
      sourceUrl: 'https://en.wikipedia.org/wiki/ARPANET', category: 'science', verifiedAt: V,
    },
    {
      id: 'drake-namesake', placeId: 'way/665447306', title: 'Ducky’s stadium',
      text: 'Drake Stadium is named for Elvin C. “Ducky” Drake, UCLA’s long-time track coach and athletic trainer.',
      sourceUrl: 'https://en.wikipedia.org/wiki/Drake_Stadium_(UCLA)', category: 'sports', verifiedAt: V,
    },
    {
      id: 'dykstra-first', placeId: 'way/422876544', title: 'First on the Hill',
      text: 'Dykstra Hall opened in 1959 and was UCLA’s first residence hall.',
      sourceUrl: 'https://en.wikipedia.org/wiki/UCLA_student_housing', category: 'housing', verifiedAt: V,
    },
    {
      id: 'rose-bowl-1984', placeId: 'place/rose-bowl', title: 'Olympic gold in Pasadena',
      text: 'The Rose Bowl hosted the football (soccer) final of the 1984 Summer Olympics. UCLA football has played its home games here since 1982.',
      sourceUrl: 'https://en.wikipedia.org/wiki/Rose_Bowl_(stadium)', category: 'olympics', verifiedAt: V,
    },
  ],
};
