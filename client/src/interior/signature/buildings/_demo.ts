// TEST FIXTURE — the signature-interior demo. Not a real building: it is
// registered only under the ?sigdemo URL flag (attached to a synthetic building
// next to the player) and in unit tests. It exercises the whole authoring API:
// two floors, an octagonal domed rotunda, a walkable stair to a gallery, a tiered
// lecture hall with seating, a classroom wing and a reading room.

import type { Classroom } from '../../../../../shared/types.ts';
import { defineSignature } from '../author.ts';
import { grid, octagon, rect } from '../geom.ts';
import { DEMO_BUILDING_ID } from '../registry.ts';

const fixture = (room: string, capacity: number, type = 'Classroom'): Classroom => ({
  id: `SIGDEMO-${room}`, buildingCode: 'SIGDEMO', buildingName: 'Signature Demo Hall', room, floor: Math.floor(+room / 100), capacity, type,
  features: ['Projector', 'Whiteboard'], photos: [], generalAssignment: true,
});

export const DEMO_CLASSROOMS: Classroom[] = [fixture('101', 30), fixture('102', 24), fixture('103', 45), fixture('104', 18, 'Seminar Room'), fixture('105', 60)];

export default defineSignature({
  key: '_demo',
  buildingId: DEMO_BUILDING_ID,
  title: 'Signature Demo Hall',
  summary: 'Framework demo: rotunda, stair, gallery, lecture hall and a classroom wing.',
  sources: [{ label: 'Test fixture (no real building)', url: 'https://example.org/signature-demo' }],
  floorLabels: { 1: 'Main floor', 2: 'Gallery level' },
  fixtureClassrooms: DEMO_CLASSROOMS,
  build(b, env) {
    // ---------------------------------------------------------------- floor 1
    b.space('vestibule', {
      name: 'Vestibule', shape: rect(-5, 10, 5, 16), floor: 1, y: 0, height: 4.6,
      floorMat: { kind: 'checker', color: '#e8e1d0', color2: '#3b3631' }, wallMat: 'stone', ceiling: { kind: 'barrel', axis: 'x', rise: 1.2, color: '#efe6d2' },
    });
    b.entrance('vestibule', [0, 16], 'n', { label: 'Exit to campus' });
    b.chandelier('vestibule', [0, 13], { style: 'lantern', radius: 0.4, drop: 1.6, intensity: 25 });

    const rot = b.space('rotunda', {
      name: 'Rotunda', shape: octagon(0, 0, 20), floor: 1, y: 0, height: 9,
      floorMat: { kind: 'marble', color: '#d9d0bf', color2: '#8c3b2a' }, wallMat: { kind: 'stone', color: '#d8ccb4' },
      wainscot: { height: 1.4, kind: 'marble', color: '#7d6a55' },
      ceiling: { kind: 'dome', rise: 7, drum: 2.2, drumWindows: 8, lantern: true, ribs: 16, pattern: 'tiles', color: '#e9dcc0', accent: '#2f5f8a' },
      facts: [{ title: 'Demo rotunda', text: 'An octagon 20 m across the flats, domed on a windowed drum.', source: 'https://example.org/signature-demo' }],
    });
    b.door('vestibule', 'rotunda', [0, 10], { width: 3, height: 3.6, top: 'round', frame: '#b9a684' });
    const diag = 7.2;
    b.columns('rotunda', [[diag, diag], [-diag, diag], [diag, -diag], [-diag, -diag]].map(([x, z]) => [x * 0.71, z * 0.71] as const).map(([x, z]) => [x * 1.4, z * 1.4]), { order: 'corinthian', radius: 0.4, height: 7.5, color: '#e6dcc6' });
    b.chandelier('rotunda', [0, 0], { style: 'tiered', radius: 1.4, drop: 4, intensity: 90 });
    b.rug('rotunda', octagon(0, 0, 8), { color: '#6e2b24', color2: '#c9a45c' });
    b.plaque('rotunda', [-4.1, 9.65], 's', { title: 'About this demo', text: 'Every space here is authored with the signature-interior API: walk the stair, sit in the lecture hall, open a classroom door.', source: 'https://example.org/signature-demo' });
    b.artwork('rotunda', [6.5, 6.5 - 0.1], 'nw', { w: 3, h: 2, title: '"Untitled" — placeholder for a real mural', credit: 'Original abstract pattern, not a reproduction' });

    // tiered lecture hall (east)
    b.space('lecture', {
      name: 'Lecture Hall', shape: rect(10, -8, 26, 8), floor: 1, y: 0, height: 8,
      floorMat: { kind: 'carpet', color: '#5b2c34' }, wallMat: { kind: 'panel', color: '#8a6440' }, ceiling: { kind: 'coffered', cell: 2.4, color: '#efe8da', accent: '#c7a560' },
      tiers: { kind: 'linear', origin: [13.5, 0], dir: 'e', rowDepth: 1.1, rise: 0.36, rows: 8 },
    });
    b.door('rotunda', 'lecture', [10, 0], { width: 2.4, height: 3, top: 'round' });
    b.seating('lecture', { kind: 'linear', origin: [13.5, 0], dir: 'e', width: 11, rows: 8, rowDepth: 1.1, aisles: [0], aisleWidth: 1.4 }, { color: '#2b4f7a' });
    b.proscenium('lecture', [11.2, -6], [11.2, 6], { height: 5.5, curtain: '#7a1f2a', top: 'round' });
    b.windows('lecture', [18, -8], 3, { width: 1.4, height: 3.2, sill: 3.2, top: 'round', glass: 'leaded', shaft: true });
    b.chandelier('lecture', [18, 0], { style: 'ring', radius: 1.2, drop: 1.8, intensity: 50 });

    // classroom wing (west)
    b.classroomWing({ from: 'rotunda', floor: 1, start: [-10, 0], dir: 'w', name: 'West classroom corridor' });

    // stair hall (north) with a gallery on floor 2
    b.space('stairhall', {
      name: 'Stair Hall', shape: rect(-4, -26, 4, -10), floor: 1, y: 0, height: 9.6,
      floorMat: 'stone', wallMat: { kind: 'stone', color: '#cfc2a8' }, ceiling: { kind: 'groin', bay: 4, rise: 1.2, color: '#efe6d2' },
    });
    b.door('rotunda', 'stairhall', [0, -10], { width: 2.8, height: 3.6, top: 'round' });
    b.window('stairhall', [0, -26], { width: 2, height: 4, sill: 5, top: 'pointed', glass: 'stained', shaft: true });

    // ---------------------------------------------------------------- floor 2
    b.space('gallery', {
      name: 'Upper Gallery', shape: rect(-4, -26, 4, -19.3), floor: 2, y: 4.5, height: 5.1,
      edges: { 0: 'open', 1: 'open', 2: 'rail', 3: 'open' }, ceiling: { kind: 'none' }, floorMat: 'wood',
    });
    b.stair({ from: 'stairhall', to: 'gallery', start: [0, -11.2], dir: 'n', width: 2.4, style: 'marble' });
    b.chandelier('stairhall', [0, -15], { style: 'globe', radius: 0.5, drop: 2, intensity: 30 });

    b.space('reading', {
      name: 'Reading Room', shape: rect(-18, -26, -4, -14), floor: 2, y: 4.5, height: 5,
      floorMat: 'parquet', wallMat: { kind: 'plaster', color: '#eadfc8' }, wainscot: { height: 1.2, kind: 'wood', color: '#6b4528' },
      ceiling: { kind: 'beamed', spacing: 2.2, dir: 'z', painted: true, color: '#d8c6a0', beamColor: '#5a3a22', accent: '#8a2f2a' },
    });
    b.door('gallery', 'reading', [-4, -22.5], { width: 1.8, height: 2.8 });
    b.bookshelves('reading', [-17.4, -25.4], [-5.2, -25.4], { height: 3.2 });
    for (const [x, z] of grid(-16, -22, -7, -16, 2, 2)) b.table('reading', [x, z], { length: 3.2, width: 1.1, lamps: 2 });
    b.windows('reading', [-11, -14], 3, { width: 1.5, height: 2.6, sill: 1.1, top: 'round', glass: 'leaded' });
    b.chandelier('reading', [-11, -20], { style: 'pendant', radius: 0.5, drop: 1.4, intensity: 30 });
    b.lift('reading', [-6, -16], 'w');
    b.sign('reading', [-11, -25.6], 's', 'QUIET PLEASE', { y: 3.6, w: 2.2, h: 0.4, background: '#2a2622', color: '#e8d9b0' });

    void rot; void env;
  },
});
