import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_APPEARANCE, encodeAppearance } from '../../shared/social.ts';
import type { S2C } from '../../shared/types.ts';
import { Hub } from '../src/hub.ts';

function setup() {
  const ctx = { t: 5_000_000 };
  const hub = new Hub({ now: () => ctx.t, random: () => 0, classrooms: () => [] });
  const client = (name: string, zone = 'ucla') => {
    const out: S2C[] = [];
    const conn = hub.connect({ send: (d) => out.push(JSON.parse(d)), close: () => {} });
    const send = (m: unknown) => hub.message(conn, JSON.stringify(m));
    send({ t: 'join', name, color: '#2774ae' });
    const id = (out[0] as { id: string }).id;
    send({ t: 'state', zone, interior: null, room: null, p: [0, 0, 0], yaw: 0, anim: 'idle' });
    const social = () => out.splice(0).filter((m) => m.t.startsWith('social:'));
    return { conn, id, send, social };
  };
  return { ctx, hub, client };
}

test('social: emotes and pings are relayed to the sender zone, validated and rate limited', () => {
  const { ctx, client } = setup();
  const a = client('Ann'), b = client('Bob'), far = client('Cy', 'rosebowl');
  a.social(); b.social(); far.social();
  a.send({ t: 'social:emote', id: 'wave', ts: ctx.t });
  assert.deepEqual(b.social(), [{ t: 'social:emote', from: a.id, id: 'wave', ts: ctx.t }]);
  assert.deepEqual(far.social(), []);                              // another zone: no emote start
  a.send({ t: 'social:emote', id: 'cheer', ts: ctx.t });           // inside the 350 ms interval
  assert.deepEqual(a.social().at(-1), { t: 'social:denied', what: 'emote', reason: 'rate' });
  a.send({ t: 'social:emote', id: 'moonwalk', ts: ctx.t });
  assert.deepEqual(a.social(), [{ t: 'social:denied', what: 'emote', reason: 'invalid' }]);
  a.send({ t: 'social:emote', id: null, ts: ctx.t });              // cancels go to everybody
  assert.equal(far.social().length, 1);
  b.social();

  a.send({ t: 'social:ping', phrase: 'meet-at', arg: '<b>Royce</b> Hall', p: [1, 2, 3], space: 'way/1' });
  const [ping] = b.social();
  assert.deepEqual(ping, { t: 'social:ping', from: a.id, name: 'Ann', zone: 'ucla', ts: ctx.t, phrase: 'meet-at', arg: 'bRoyce/b Hall', p: [1, 2, 3], space: 'way/1' });
  assert.deepEqual(far.social(), []);
  for (let i = 0; i < 3; i++) a.send({ t: 'social:ping', phrase: 'gg' });
  assert.deepEqual(a.social().at(-1), { t: 'social:denied', what: 'ping', reason: 'rate' });   // burst of 3 used up
});

test('social: seats are first come first served, freed on disconnect; late joiners get the state', () => {
  const { hub, client } = setup();
  const a = client('Ann'), b = client('Bob');
  const look = encodeAppearance({ ...DEFAULT_APPEARANCE, hat: 'beanie' });
  a.send({ t: 'social:appearance', a: look });
  a.send({ t: 'social:sit', seat: 'ucla#-#bench/1:l' });
  b.social();
  b.send({ t: 'social:sit', seat: 'ucla#-#bench/1:l' });
  assert.deepEqual(b.social(), [{ t: 'social:denied', what: 'sit', reason: 'taken' }]);
  const c = client('Cy');
  assert.deepEqual(c.social()[0], { t: 'social:state', players: [{ id: a.id, a: look, seat: 'ucla#-#bench/1:l' }] });
  hub.disconnect(a.conn);
  assert.deepEqual(b.social(), [{ t: 'social:sit', from: a.id, seat: null }]);
  // arriving in another zone re-sends the state (emote starts are zone-scoped)
  b.send({ t: 'social:appearance', a: look });
  c.social();
  c.send({ t: 'state', zone: 'rosebowl', interior: null, room: null, p: [0, 0, 0], yaw: 0, anim: 'idle' });
  assert.deepEqual(c.social(), [{ t: 'social:state', players: [{ id: b.id, a: look }] }]);
});
