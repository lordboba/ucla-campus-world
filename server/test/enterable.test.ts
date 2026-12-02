// THE ENTERABLE RULE on the server (shared/importance.ts through src/worldAnchors.ts): an interior entry is valid
// only for a building the game offers a door + interior for; Class Rush targets are always in such a building.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { importanceContext } from '../../shared/importance.ts';
import { Hub } from '../src/hub.ts';
import { anchorsOfZone, loadImportance, loadWorldAnchors, worldAnchorsFrom } from '../src/worldAnchors.ts';
import { worldDir } from '../src/worldFilesNode.ts';

const WORLD_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'client', 'public', 'world');
const st = (x: number, z: number, o: object = {}) => ({ t: 'state', zone: 'ucla', interior: null, room: null, p: [x, 0, z], yaw: 0, anim: 'idle', ...o });
const sq = (x: number, z: number): [number, number][] => [[x, z], [x + 40, z], [x + 40, z + 40], [x, z + 40]];

function setup(world: ReturnType<typeof worldAnchorsFrom>) {
  const ctx = { t: 1_000_000 };
  const hub = new Hub({ now: () => ctx.t, random: () => 0, classrooms: () => [], spaceChangeMinMs: 1000, world });
  const conn = hub.connect({ send: () => {}, close: () => {} });
  const send = (m: unknown, dt = 1200) => { ctx.t += dt; hub.message(conn, JSON.stringify(m)); };
  send({ t: 'join', name: 'P', color: '#2774ae' });
  const me = () => hub.roster()[0]!;
  return { send, me };
}

test('an interior entry into an exterior-only building is refused; an important building is entered at its door', () => {
  // way/1 hosts a classroom (clause a); way/2 is a house with a door in the data but no reason to enter it
  const importance = importanceContext({ classrooms: [{ osmBuildingId: 'way/1' }] });
  const world = worldAnchorsFrom({ ucla: anchorsOfZone({ busStops: [], buildings: [
    { id: 'way/1', kind: 'university', name: 'Hall', footprint: sq(100, 0), entrances: [[100, 0]] },
    { id: 'way/2', kind: 'house', footprint: sq(200, 0), entrances: [[200, 0]] },
  ] }, importance) });
  assert.equal(world.building('ucla', 'way/1')!.enterable, true);
  assert.equal(world.building('ucla', 'way/2')!.enterable, false);
  const { send, me } = setup(world);
  send(st(198, 0));
  send(st(1, 1, { interior: 'way/2' }));                 // standing at the house's door: there is nothing to enter
  assert.equal(me().interior, null);
  send(st(1, 1, { interior: 'way/2', tp: 1 }));          // not as an explicit teleport either
  assert.equal(me().interior, null);
  send(st(150, -2));
  send(st(98, 0));
  send(st(1, 1, { interior: 'way/1' }));
  assert.equal(me().interior, 'way/1');
  send(st(1, 1, { interior: 'tunnels' }));               // not a building of the zone: not this rule's business
  assert.equal(me().interior, 'tunnels');
});

test('without the rule\'s data, entries are not checked (enterable is undefined)', () => {
  const world = worldAnchorsFrom({ ucla: anchorsOfZone({ busStops: [], buildings: [{ id: 'way/2', kind: 'house', footprint: sq(200, 0), entrances: [[200, 0]] }] }) });
  assert.equal(world.building('ucla', 'way/2')!.enterable, undefined);
  const { send, me } = setup(world);
  send(st(198, 0));
  send(st(1, 1, { interior: 'way/2' }));
  assert.equal(me().interior, 'way/2');
});

test('published world: the server applies the same rule as the client, and every Class Rush room is in an enterable building', () => {
  const importance = loadImportance(worldDir(WORLD_DIR));
  assert.ok(importance, 'the rule loads from client/public/world');
  const w = loadWorldAnchors([worldDir(WORLD_DIR)]);
  const zone = JSON.parse(readFileSync(path.join(WORLD_DIR, 'ucla.json'), 'utf8')) as { buildings: { id: string; kind: string; name?: string }[] };
  const enterable = zone.buildings.filter((b) => w.building('ucla', b.id)?.enterable);
  assert.ok(enterable.length > 100 && enterable.length < 400, `${enterable.length} enterable buildings in zone ucla`);
  assert.equal(w.building('ucla', 'way/422876626')!.enterable, true, 'Powell Library');
  assert.equal(w.building('ucla', 'way/425181723')!.enterable, false, 'In-N-Out Burger (Westwood) is exterior only');
  assert.ok(zone.buildings.filter((b) => b.kind === 'house').every((b) => w.building('ucla', b.id)?.enterable !== true), 'no house is enterable');
  assert.equal(w.building('ucla', 'way/665447306')!.enterable, false, 'Drake Stadium is a walk-in venue: no interior to enter');
  assert.ok(w.building('ucla', 'way/665447306')!.entrances.length > 0, 'its gate stays an anchor');
  assert.equal(w.building('rosebowl', 'relation/1640891')!.enterable, true, 'Rose Bowl Stadium');
  assert.equal(w.building('jrs', 'way/232920641')!.enterable, true, 'Jackie Robinson Stadium');
  const rooms = (JSON.parse(readFileSync(path.join(WORLD_DIR, 'classrooms.json'), 'utf8')) as { classrooms: { id: string; osmBuildingId?: string }[] }).classrooms;
  for (const c of rooms) if (c.osmBuildingId) assert.equal(w.building('ucla', c.osmBuildingId)?.enterable, true, `${c.id} in ${c.osmBuildingId}`);
});
