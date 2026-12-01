// Bus rides between two stops of the SAME zone (client/src/bus/travel.ts) jump the player hundreds of metres.
// They are accepted the way zone changes are: the client reports the ride as a change of space
// (interior 'bus:ride') and lands with another one — both go through the existing zone/interior exemption
// of the speed check, rate limited by spaceChangeMinMs. No new rule: a plain jump is still ignored.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { S2C } from '../../shared/types.ts';
import { Hub } from '../src/hub.ts';
import { isTeleport } from '../src/validation.ts';

const RIDE = 'bus:ride';
const st = (x: number, z: number, o: object = {}) => ({ t: 'state', zone: 'ucla', interior: null, room: null, p: [x, 0, z], yaw: 0, anim: 'idle', ...o });

function setup() {
  const ctx = { t: 1_000_000 };
  // the production server runs with spaceChangeMinMs 1000 (server.ts)
  const hub = new Hub({ now: () => ctx.t, random: () => 0, classrooms: () => [{ id: 'A-1', osmBuildingId: 'way/1' }], spaceChangeMinMs: 1000 });
  const client = () => {
    const out: S2C[] = [];
    const conn = hub.connect({ send: (d) => out.push(JSON.parse(d)), close: () => {} });
    return { send: (m: unknown) => hub.message(conn, JSON.stringify(m)), out };
  };
  return { ctx, hub, client };
}

test('isTeleport: the bus ride is a change of space, a same-space jump is not exempt', () => {
  const at = (x: number, interior: string | null = null) => ({ zone: 'ucla' as const, interior, p: [x, 0, 0] as [number, number, number] });
  assert.equal(isTeleport(at(0), at(0, RIDE), 100), false);       // boarding (seat in the ride scene)
  assert.equal(isTeleport(at(3, RIDE), at(900), 100), false);     // stepping off at another stop
  assert.equal(isTeleport(at(0), at(900), 100), true);            // the same jump without riding: ignored
  assert.equal(isTeleport(at(0, RIDE), at(900, RIDE), 100), true); // nor can a rider move freely while "on the bus"
});

test('hub: stop A → bus:ride → stop B in the same zone, with the client timing of bus/travel.ts', () => {
  const { ctx, hub, client } = setup();
  const a = client(), b = client();
  a.send({ t: 'join', name: 'Rider', color: '#2774ae' });
  b.send({ t: 'join', name: 'Watcher', color: '#ffd100' });
  const rider = () => hub.roster().find((p) => p.name === 'Rider')!;
  a.send(st(-115, 183));                                    // standing at stop A
  ctx.t += 2000; a.send(st(-115, 184));
  assert.deepEqual([rider().p[0], rider().p[2]], [-115, 184]);

  // boards: the client flushes its state at once (interior 'bus:ride', seat position in the ride scene)
  ctx.t += 500; a.send(st(1.2, -1.1, { interior: RIDE, anim: 'bus' }));
  assert.deepEqual([rider().interior, rider().anim], [RIDE, 'bus']);   // others see the rider vanish from the stop

  // lands ~0.9 s later at stop B, 700 m away; the frames sent within the server's 1 s window are ignored ...
  for (let i = 0; i < 3; i++) { ctx.t += 300; a.send(st(500, -300)); }
  assert.equal(rider().interior, RIDE);
  // ... and the client flushes the landing again 1.15 s after boarding: accepted
  ctx.t += 250; a.send(st(500, -300));
  assert.deepEqual([rider().zone, rider().interior, rider().p[0], rider().p[2]], ['ucla', null, 500, -300]);
  // walking on from there is checked as usual again
  ctx.t += 100; a.send(st(503, -300));
  assert.equal(rider().p[0], 503);
  ctx.t += 100; a.send(st(1500, -300));
  assert.equal(rider().p[0], 503);

  // the next ride starts >= 1.15 s after the landing was accepted: accepted too
  ctx.t += 1150; a.send(st(0, 0, { interior: RIDE, anim: 'bus' }));
  assert.equal(rider().interior, RIDE);
  ctx.t += 1150; a.send(st(-800, 250));
  assert.deepEqual([rider().interior, rider().p[0]], [null, -800]);
  void b;
});

test('hub: no new loophole — plain same-zone jumps are ignored, rides are changes of space (at most one per second)', () => {
  const { ctx, hub, client } = setup();
  const a = client();
  a.send({ t: 'join', name: 'Cheat', color: '#2774ae' });
  const me = () => hub.roster()[0]!;
  a.send(st(0, 0));
  ctx.t += 2000; a.send(st(700, 0));                         // teleport across campus: ignored
  assert.equal(me().p[0], 0);
  ctx.t += 100; a.send(st(700, 0, { interior: RIDE }));       // a ride is a change of space ...
  assert.deepEqual([me().p[0], me().interior], [700, RIDE]);
  ctx.t += 100; a.send(st(-700, 0));                          // ... and so is the landing, but not twice a second
  assert.deepEqual([me().p[0], me().interior], [700, RIDE]);
  ctx.t += 100; a.send(st(-700, 0, { interior: RIDE }));      // nor can the rider hop around while "on the bus"
  assert.equal(me().p[0], 700);
});
