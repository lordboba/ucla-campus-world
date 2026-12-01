/**
 * SIGNATURE INTERIORS — hand-authored interiors for landmark buildings.
 * ==========================================================================
 *
 * Every enterable building gets the procedural interior of interior/plan.ts
 * (lobby + corridor + doors). A building listed here instead gets a hand-made
 * interior based on references of the real spaces: named rooms with real shapes
 * and heights, walkable stairs, galleries, raked halls, vaults and domes, and a
 * kit of architectural parts. Everything else (multiplayer ids, PlayerState
 * interior/room, classroom scenes, waypoints, the elevator panel) is unchanged:
 * the scene id is still "interior:<Building.id>" and the compiled layout is
 * exposed to InteriorSystem as an ordinary InteriorPlan (compat.ts).
 *
 * HOW TO ADD A BUILDING (Powell, Royce, Kerckhoff are already in the manifest)
 * --------------------------------------------------------------------------
 *  1. Research. Collect references of the real spaces (Wikipedia / Commons /
 *     UCLA pages; cache downloads in data/raw/, never in client/). Note real
 *     dimensions, which rooms exist on which floor, materials, ceilings, lights.
 *     Paintings / murals are NOT reproduced: use b.artwork() (original abstract
 *     placeholder + a label naming the real work).
 *  2. Manifest. If the building is not in registry.ts SIGNATURE_MANIFEST yet, add
 *     `{ key, buildingId, name }` (Building.id from public/world/ucla.json).
 *  3. Create buildings/<key>.ts exporting `default defineSignature({...})`
 *     (it becomes its own lazily loaded chunk via import.meta.glob):
 *
 *       import { defineSignature } from '../author.ts';
 *       import { rect, octagon, circle, lshape, poly, ngon, rectC, strip, grid, along, arcPoints } from '../geom.ts';
 *       export default defineSignature({
 *         key: 'powell', buildingId: 'way/422876626', title: 'Powell Library',
 *         summary: 'One line shown on entry', sources: [{ label, url }],
 *         floorLabels: { 1: 'Main floor', 2: 'Reading room level' },
 *         build(b, env) {
 *           b.space('rotunda', { name: 'Rotunda', shape: octagon(0, 0, 20), floor: 1, y: 0, height: 12,
 *             floorMat: 'marble', wallMat: 'stone', ceiling: { kind: 'dome', drum: 2, drumWindows: 8, lantern: true } });
 *           b.entrance('rotunda', [0, 10], 'n');                 // street door, inward direction
 *           b.space('hall', { ... shape: rect(...), floor: 1, ... });
 *           b.door('rotunda', 'hall', [10, 0], { width: 3, top: 'round' });  // outlines must touch at `at`
 *           b.stair({ from: 'hall', to: 'gallery', start: [x, z], dir: 'n', width: 2.4 });
 *           b.classroomWing({ from: 'hall', floor: 2, start: [x, z], dir: 'e' }); // doors for env.classrooms on floor 2
 *           b.chandelier('rotunda', [0, 0], { style: 'tiered' }); ...
 *         },
 *       });
 *
 *  4. Coordinates: local metres, x = east, z = SOUTH (north is -z), y up. Pick
 *     an origin that is convenient (the entrance, the rotunda centre). Storeys
 *     are `floor` numbers as in the registrar data (1 = street level); `y` is
 *     the real floor height (default (floor - 1) * 4.5). Shapes are counter-
 *     clockwise polygons; rect() edges are 0 = north, 1 = east, 2 = south, 3 = west.
 *  5. Walls come from every space outline (inset into the space by wallT). Two
 *     spaces sharing a wall each draw their own half; door()/opening()/window()
 *     cut them. Use `edges` ('wall' | 'open' | 'rail') for galleries and alcoves:
 *     'open' where another space's wall already stands or the space continues,
 *     'rail' for balcony fronts. A gallery inside a taller hall gets 'open' edges
 *     where it meets the hall walls; door() also pierces any other wall standing
 *     on the same line at that height.
 *  6. Vertical circulation is real geometry: b.stair()/b.ramp() from the space
 *     at the bottom to the space at the top; the flight's ends must touch both
 *     floors (the validator says how far off they are). Half landings are
 *     b.landing(). Raked floors: SpaceOpts.tiers + b.seating(). Stages are
 *     spaces with a higher y reached by a small stair.
 *  7. Classrooms: EVERY registrar classroom of the building (env.classrooms)
 *     needs exactly one door on its registrar floor — b.classroomWing() lays out
 *     a corridor with all doors of one floor; b.classroomDoor() places one.
 *  8. Facts: SpaceOpts.facts (toast when the player first walks in) and
 *     b.plaque() (wall plaque, readable with E), each with a source URL.
 *  9. Check:  npm --prefix client test                       (unit tests)
 *             npm --prefix client run check:interiors        (validates every building file)
 *             npm --prefix client run dev, then
 *             NODE_PATH=/opt/node-tools/node_modules node client/scripts/shoot-signature.cjs <key> --base http://127.0.0.1:5173
 *     and LOOK at client/.shots/signature/<key>/*.png (one image per space and
 *     direction, plus index.json with the validation report and draw calls).
 *     In the browser: window.__game.signature.enter('<key>'), .spaces(),
 *     .goSpace('<space id>'), .look('n', pitch, dist), .view('e', 30), .validate().
 *     ?sig=0 shows the generic interior instead; ?sigdemo registers the demo.
 *
 * AUTHORING API (Author, author.ts) — all positions are plan points [x, z]
 * --------------------------------------------------------------------------
 *  spaces      space(id, SpaceOpts) → SpaceHandle · landing(id, shape, floor, y, opts?) · edge(space, at, kind)
 *              edgeAt(space, at) · floorLabel(floor, label) · fact(space, Fact) · get(id)
 *  openings    door(a, b, at, OpeningOpts?) · opening(space, at, OpeningOpts?) · window(space, at, WindowOpts?)
 *              windows(space, near, count, WindowOpts & { margin? }) · entrance(space, at, inward, { label?, entrances?, width?, height?, top? })
 *  levels      stair(StairOpts) → StairHandle · ramp(StairOpts) · lift(space, at, facing?)
 *  classrooms  classroomWing(WingOpts) → SpaceHandle · classroomDoor(space, classroom, at)
 *  structure   columns(space, points, ColumnOpts?) · pilasters(space, a, b, count, opts?) · arcade(space, a, b, bays, opts?)
 *              dome(space, center, radius, opts?) · rail(space, a, b, opts?) · box(space, at, { w, d, h, rot?, y?, color?, mat?, solid? })
 *  ceilings    SpaceOpts.ceiling: flat · coffered · beamed (painted) · painted · barrel · groin · rib · dome (drum, lantern, oculus, ribs, pattern) · none
 *  light       chandelier(space, at, { style: ring|tiered|lantern|globe|pendant, radius, drop, intensity, range, light? })
 *              sconces(space, near, count, opts?) · light(space, at, y, opts?) — windows and lanterns add cool daylight by themselves
 *  furniture   bookshelves(space, a, b, opts?) · stacks(space, x0, z0, x1, z1, opts?) · table(space, at, opts?) · readingTables(space, x0, z0, x1, z1, nx, nz, opts?)
 *              seating(space, SeatingSpec, { color? }) · proscenium(space, a, b, opts?) · organ(space, at, facing, opts?)
 *              counter(space, a, b, opts?) · cafeTables(space, points, opts?) · sofa(space, at, opts?) · displayCase(space, at, opts?)
 *              rug(space, shape, opts?) · plant(space, at, size?)
 *  signage     plaque(space, at, facing, Fact, opts?) · sign(space, at, facing, text, opts?) · artwork(space, at, facing, { w, h, title, credit?, y?, palette? })
 *  escape      customPart(space, (kit) => THREE.Object3D)   (browser only; kit = { THREE, batch, kit, space })
 *  Solids (collision) are added automatically for columns, shelves, tables, seats, counters, sofas, cases,
 *  boxes, plants, organ, proscenium piers and rails; walls/rails/stairs/raised floors come from the layout.
 */

export { Author, compileSignature, defineSignature, SIG_FLOOR_H, SIG_MAX_CLIMB, type AuthorEnv, type SignatureDef, type SpaceHandle, type StairHandle, type WingOpts } from './author.ts';
export { along, arcPoints, circle, dirVec, grid, lshape, ngon, octagon, poly, rect, rectC, strip, yawOf, type Dir, type Shape, type Vec2 } from './geom.ts';
export { DEMO_BUILDING_ID, DEMO_KEY, SIGNATURE_MANIFEST, SignatureRegistry, type SignatureManifestEntry } from './registry.ts';
export { validateSignature, type ValidationReport } from './validate.ts';
export { toInteriorPlan, floorAnchors } from './compat.ts';
export { buildWorld, type SignatureWorld } from './nav.ts';
export type * from './types.ts';
