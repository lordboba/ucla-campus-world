// Relocation rules (src/relocation.ts) through the Hub: a move larger than the speed limit allows is accepted only as
// a bus ride between real stops, through a building's door, within reach of the last outdoor position, or as an
// explicit (rate limited, credit-excluded) teleport. No network; the last test reads the published world files.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { S2C } from '../../shared/types.ts';
import { Hub } from '../src/hub.ts';
import { RELOCATION, atBuilding, setEnterableBuildingRule } from '../src/relocation.ts';
import { anchorsOfZone, loadWorldAnchors, worldAnchorsFrom } from '../src/worldAnchors.ts';
import { worldDir } from '../src/worldFilesNode.ts';

const RIDE = RELOCATION.rideInterior;
const st = (x: number, z: number, o: object = {}) => ({ t: 'state', zone: 'ucla', interior: null, room: null, p: [x, 0, z], yaw: 0, anim: 'idle', ...o });
// ucla: stops at (0,0) and (700,0); hall 'way/1' with doors at (100,0) and (160,0); 'way/2' (no mapped entrance) far away.
// rosebowl: one stop at (0,170).
const WORLD = worldAnchorsFrom({
  ucla: anchorsOfZone({
    busStops: [{ pos: [0, 0] }, { pos: [700, 0] }],
    buildings: [
      { id: 'way/1', footprint: [[100, 0], [160, 0], [160, 40], [100, 40]], entrances: [[100, 0], [160, 0]] },
      { id: 'way/2', footprint: [[900, 900], [940, 900], [940, 940], [900, 940]] },
    ],
  }),
  rosebowl: anchorsOfZone({ busStops: [{ pos: [0, 170] }], buildings: [] }),
});

function setup(world = WORLD) {
  const ctx = { t: 1_000_000 };
  const hub = new Hub({ now: () => ctx.t, random: () => 0, classrooms: () => [], spaceChangeMinMs: 1000, world });
  const out: S2C[] = [];
  const conn = hub.connect({ send: (d) => out.push(JSON.parse(d)), close: () => {} });
  const send = (m: unknown, dt = 1200) => { ctx.t += dt; hub.message(conn, JSON.stringify(m)); };
  send({ t: 'join', name: 'P', color: '#2774ae' });
  const me = () => hub.roster()[0]!;
  const at = () => [me().zone, me().interior, me().p[0], me().p[2]];
  return { ctx, hub, conn, send, me, at, out };
}

test('the reported loophole is closed: a fake bus ride or interior no longer relocates anywhere', () => {
  const { send, at } = setup();
  send(st(300, 300));                                  // nowhere near a stop or a door
  send(st(1, 1, { interior: RIDE, anim: 'bus' }));     // "boards" there: refused
  assert.deepEqual(at(), ['ucla', null, 300, 300]);
  send(st(-900, -900));                                // ... and the 1.7 km jump stays a refused jump
  assert.deepEqual(at(), ['ucla', null, 300, 300]);
  send(st(5, 5, { interior: 'way/2' }));               // claims a building 850 m away: being "inside" is allowed ...
  assert.equal(at()[1], 'way/2');
  send(st(-900, -900));                                // ... but it is no way out to anywhere
  assert.equal(at()[1], 'way/2');
  send(st(920, 880));                                  // not even to that building's own wall (never entered at its door)
  assert.equal(at()[1], 'way/2');
  send(st(302, 300));                                  // stepping back out where they stood is fine
  assert.deepEqual(at(), ['ucla', null, 302, 300]);
});

test('(a) bus: boarding at a stop and stepping off at a real stop of the destination zone', () => {
  const { send, at } = setup();
  send(st(30, 10));                                                   // at the first stop
  send(st(2, -1, { interior: RIDE, anim: 'bus' }));
  assert.equal(at()[1], RIDE);
  send(st(400, 300));                                                 // off the bus in the middle of nowhere: refused
  assert.equal(at()[1], RIDE);
  send(st(690, 12));                                                  // at the other stop, 700 m away: accepted
  assert.deepEqual(at(), ['ucla', null, 690, 12]);
  send(st(2, -1, { interior: RIDE, anim: 'bus' }));                   // and on to another zone
  send(st(400, 400, { zone: 'rosebowl' }));                           // not at its stop: refused
  assert.equal(at()[1], RIDE);
  send(st(8, 160, { zone: 'rosebowl' }));
  assert.deepEqual(at(), ['rosebowl', null, 8, 160]);
  send(st(30, 10));                                                   // a zone change without riding: refused
  assert.equal(at()[0], 'rosebowl');
});

test('(b) doors: out of any entrance of the building entered at its door; other exits only within reach', () => {
  const { send, at, ctx } = setup();
  send(st(98, -2));                                                   // at the west door of way/1
  send(st(3, 3, { interior: 'way/1' }));
  send(st(162, -3));                                                  // out of the east door a second later
  assert.deepEqual(at(), ['ucla', null, 162, -3]);
  send(st(3, 3, { interior: 'way/1' }));
  send(st(0, 0, { interior: 'tunnels' }));                            // down the hatch: walked, never a door move
  send(st(690, 0));                                                   // 530 m away 1.2 s later: refused
  assert.equal(at()[1], 'tunnels');
  ctx.t += 9000; send(st(690, 0));                                    // after the time the walk needs at the speed limit: accepted
  assert.deepEqual(at(), ['ucla', null, 690, 0]);
});

test('(c) explicit teleports: accepted when flagged, rate limited, and the run earns no leaderboard entry', () => {
  const { send, at, conn, ctx, out, hub } = setup();
  send(st(300, 300));
  send(st(-600, 500));                                                // unflagged jump: ignored
  assert.deepEqual(at().slice(2), [300, 300]);
  for (let i = 1; i <= RELOCATION.teleportBurst; i++) { send(st(-600 * i, 500, { tp: 1 }), 400); assert.equal(at()[2], -600 * i); }
  send(st(900, 900, { tp: 1 }), 400);                                 // the fourth within 10 s: refused
  assert.equal(at()[2], -600 * RELOCATION.teleportBurst);
  send(st(3, 3, { interior: 'way/2', tp: 1 }), 400);                   // a flagged change of space needs a teleport too
  send(st(920, 880), 1200);
  assert.equal(at()[1], 'way/2');
  assert.equal(conn.lastTeleportAt, ctx.t - 1600);                     // the refused jump at 900,900 was the last one noted
  // a quest run that spans the teleport is finished but not ranked; a later clean run is
  const done = (ms: number) => { out.length = 0; hub.message(conn, JSON.stringify({ t: 'quest:done', questId: 'photo-hunt', ms })); return out.map((m) => m.t); };
  ctx.t += 6000;
  assert.deepEqual(done(30_000), ['quest:error', 'quest:board']);
  assert.equal((out[1] as { entries: unknown[] }).entries.length, 0);
  ctx.t += 60_000;
  assert.deepEqual(done(30_000), ['quest:board']);
  assert.equal((out[0] as { entries: unknown[] }).entries.length, 1);
});

test('nobody is stuck: a refused zone change is taken after 15 s (as a teleport); unknown world data is not checked', () => {
  const a = setup();
  a.send(st(300, 300));
  a.send(st(500, 500, { zone: 'rosebowl' }));
  assert.equal(a.at()[0], 'ucla');
  a.ctx.t += 16_000; a.send(st(500, 500, { zone: 'rosebowl' }));
  assert.equal(a.at()[0], 'rosebowl');
  assert.equal(a.conn.lastTeleportAt, a.ctx.t);
  const b = setup(worldAnchorsFrom({}));                              // no zone files: stops cannot be checked
  b.send(st(300, 300));
  b.send(st(1, 1, { interior: RIDE }));
  b.send(st(-900, 900));
  assert.deepEqual(b.at(), ['ucla', null, -900, 900]);
});

test('published world: real stops and entrances are found (ucla, rosebowl, jrs)', () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'client', 'public', 'world');
  const w = loadWorldAnchors([worldDir(dir)]);
  assert.ok(w.stops('ucla')!.length > 50);
  const powell = w.building('ucla', 'way/422876626')!;
  const powellDoor = powell.entrances[0]!;
  // the zone file's own shuttle stop plus the return points outside the gates (shared/returnPoints.ts)
  assert.deepEqual(w.stops('jrs'), [[62.7, 106.1], [-10, 82]]);
  assert.ok(w.stops('rosebowl')!.some((s) => s[0] === 0 && s[1] === 171.3));
  // the seven gate stops on the Rose Bowl concourse, in the file's order (north, clockwise): placed at the stadium
  // model's tunnel mouths — change them only together with shared/returnPoints.ts and client/e2e/return.cjs
  assert.deepEqual(w.stops('rosebowl')!.slice(-7), [[10, -141.4], [96.9, -67], [111, 8], [89.2, 93.3], [-73, 113.5], [-130.7, -30.6], [-101.2, -94]]);
  // the hook for the "important buildings only" rule: a building that cannot be entered grants no door move
  setEnterableBuildingRule((_zone, id) => id !== 'way/422876626');
  assert.equal(atBuilding(w, 'ucla', 'way/422876626', powellDoor[0], powellDoor[1], 45), false);
  setEnterableBuildingRule(() => true);
  assert.equal(atBuilding(w, 'ucla', 'way/422876626', powellDoor[0], powellDoor[1], 45), true);

  assert.ok(powell.entrances.length > 0 && powell.bbox[0] < powell.bbox[1]);
  // court doors (courtyards.json) are entrances too: the client lets a player leave into the court, and some court
  // doors are farther than doorM from every mapped entrance (School of Law west court: 64 m)
  const courts = JSON.parse(readFileSync(path.join(dir, 'courtyards.json'), 'utf8')).courtyards as { id: string; doors: { buildingId: string; pos: [number, number] }[] }[];
  const lawDoor = courts.find((c) => c.id === 'law-west-court')!.doors[0]!;
  assert.equal(atBuilding(w, 'ucla', lawDoor.buildingId, lawDoor.pos[0], lawDoor.pos[1], 5), true);
  assert.equal(w.building('ucla', 'tunnels'), null);
});
