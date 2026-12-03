// Mini Bruin Bear mount: the optional PlayerState.m flag (validation, relay in 'moves') and the speed cap by state.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { S2C } from '../../shared/types.ts';
import { MOUNT_MAX_SPEED, decodeMount, decodeVehicle, encodeMount, encodeVehicle } from '../../shared/mount.ts';
import { Hub } from '../src/hub.ts';
import { LIMITS, isTeleport, parseC2S, speedCap } from '../src/validation.ts';

const st = (x: number, o: object = {}) => ({ t: 'state', zone: 'ucla', interior: null, room: null, p: [x, 0, 0], yaw: 0, anim: 'run', ...o });

test('encode / decode: 1 + variant (bear 1..3, bike 4..6, scooter 7..9), anything else is "not riding"', () => {
  assert.equal(encodeMount(0), 1); assert.equal(encodeMount(2), 3); assert.equal(encodeMount(99), 1); assert.equal(encodeMount(-1), 1);
  assert.equal(encodeVehicle('bear', 1), 2);
  assert.equal(encodeVehicle('bike', 0), 4); assert.equal(encodeVehicle('bike', 2), 6);
  assert.equal(encodeVehicle('scooter', 0), 7); assert.equal(encodeVehicle('scooter', 2), 9);
  assert.equal(decodeMount(1), 0); assert.equal(decodeMount(3), 2); assert.equal(decodeMount(9), 8);
  assert.deepEqual(decodeVehicle(4), { kind: 'bike', variant: 0 });
  assert.deepEqual(decodeVehicle(8), { kind: 'scooter', variant: 1 });
  for (const bad of [0, 10, 1.5, -1, '1', null, undefined, NaN, {}]) {
    assert.equal(decodeMount(bad), null, String(bad));
    assert.equal(decodeVehicle(bad), null, String(bad));
  }
});

test('parseC2S: m is optional, validated, dropped indoors', () => {
  const ok = parseC2S(JSON.stringify(st(0, { m: 2 })));
  assert.ok(ok.ok && ok.msg.t === 'state' && ok.msg.m === 2);
  const scooterOk = parseC2S(JSON.stringify(st(0, { m: 8 })));
  assert.ok(scooterOk.ok && scooterOk.msg.t === 'state' && scooterOk.msg.m === 8);
  const none = parseC2S(JSON.stringify(st(0)));
  assert.ok(none.ok && none.msg.t === 'state' && !('m' in none.msg));
  const zero = parseC2S(JSON.stringify(st(0, { m: 0 })));
  assert.ok(zero.ok && zero.msg.t === 'state' && !('m' in zero.msg));
  for (const bad of [10, 1.5, -1, '1', [1], { a: 1 }]) assert.deepEqual(parseC2S(JSON.stringify(st(0, { m: bad }))), { ok: false, error: 'state: bad m' }, JSON.stringify(bad));
  const indoors = parseC2S(JSON.stringify(st(0, { m: 1, interior: 'way/1' })));
  assert.ok(indoors.ok && indoors.msg.t === 'state' && !('m' in indoors.msg));
});

test('speed cap by state: mounted on both ends -> mount cap; any on-foot end -> the on-foot / swing cap', () => {
  assert.equal(speedCap({}, {}), LIMITS.maxSpeed);
  assert.equal(speedCap({ m: 1 }, { m: 3 }), MOUNT_MAX_SPEED);
  assert.equal(speedCap({ m: 4 }, { m: 7 }), MOUNT_MAX_SPEED);
  assert.equal(speedCap({ m: 1 }, {}), LIMITS.maxSpeed);   // leapt off into a swing
  assert.equal(speedCap({}, { m: 1 }), LIMITS.maxSpeed);   // just mounted
  assert.equal(speedCap({ m: 12 }, { m: 12 }), LIMITS.maxSpeed); // garbage flag: no special treatment
  // the flag can only tighten the check
  assert.ok(MOUNT_MAX_SPEED <= LIMITS.maxSpeed);
  // and leaves room for the bear's fastest legitimate motion: dash + pounce boost (27.5 m/s) while falling off a ledge
  assert.ok(MOUNT_MAX_SPEED >= Math.hypot(27.5, 20));
});

test('isTeleport: a galloping / dashing bear is accepted, a "bear" at swing speed is not', () => {
  const at = (x: number, m?: number) => ({ zone: 'ucla' as const, interior: null, p: [x, 0, 0] as [number, number, number], ...(m ? { m } : {}) });
  // 100 ms frames: gallop 18 m/s, dash 26 m/s, dash + pounce 27.5 m/s
  assert.equal(isTeleport(at(0, 1), at(1.8, 1), 100), false);
  assert.equal(isTeleport(at(0, 1), at(2.6, 1), 100), false);
  assert.equal(isTeleport(at(0, 1), at(2.75, 1), 100), false);
  // one second at 48 m/s + slack is fine, 55 m/s while "riding" is not (on foot it would be)
  assert.equal(isTeleport(at(0, 2), at(MOUNT_MAX_SPEED + LIMITS.speedSlack, 2), 1000), false);
  assert.equal(isTeleport(at(0, 2), at(55, 2), 1000), true);
  assert.equal(isTeleport(at(0), at(55), 1000), false);
});

test('hub: m is stored and relayed in moves frames, cleared on foot; a mounted speed hack is ignored', () => {
  const ctx = { t: 5_000_000 };
  const hub = new Hub({ now: () => ctx.t, random: () => 0, classrooms: () => [] });
  const client = () => {
    const out: S2C[] = [];
    const conn = hub.connect({ send: (d) => out.push(JSON.parse(d)), close: () => {} });
    return { send: (m: unknown) => hub.message(conn, JSON.stringify(m)), take: () => out.splice(0) };
  };
  const a = client(), b = client();
  a.send({ t: 'join', name: 'Rider', color: '#2774ae' }); b.send({ t: 'join', name: 'Watcher', color: '#ffd100' });
  const riderId = (a.take()[0] as S2C & { t: 'welcome' }).id;
  a.send(st(0, { m: 3 })); b.send(st(5));
  ctx.t += 200; hub.tick();
  // the rider's latest entry in B's 'moves' frames since the last look (undefined: not sent, i.e. unchanged)
  const riderEntry = () => b.take().flatMap((m) => (m.t === 'moves' ? m.players : [])).filter((p) => p.id === riderId).pop();
  const rider = () => { const r = riderEntry(); assert.ok(r); return r; };
  assert.equal(rider().m, 3);
  // galloping 18 m/s for 1 s: accepted
  ctx.t += 1000; a.send(st(18, { m: 3 })); ctx.t += 100; hub.tick();
  assert.equal(rider().p[0], 18);
  // "riding" at 55 m/s: ignored (would pass on foot)
  ctx.t += 1000; a.send(st(18 + 55, { m: 3 })); ctx.t += 100; hub.tick();
  const r = riderEntry();
  assert.ok(!r || r.p[0] === 18, 'position not updated by the speed-hacked frame');
  // off the bear: flag cleared
  ctx.t += 1000; a.send(st(20)); ctx.t += 100; hub.tick();
  const off = rider();
  assert.equal(off.p[0], 20);
  assert.equal(off.m, undefined);
});
