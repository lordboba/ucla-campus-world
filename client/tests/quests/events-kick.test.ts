import { describe, expect, it } from 'vitest';
import { EventBus } from '../../src/core/events.ts';
import type { GameEvents } from '../../src/core/events.ts';
import { currentObjective, judgeKick, KICK, simulateKick, solveKick } from '../../../shared/quests.ts';
import type { KickSetup, QuestEvent } from '../../../shared/quests.ts';
import { connectQuestEvents, connectQuestNet, defaultMapScene, interactTargetId } from '../../src/quests/events.ts';
import type { QuestBusEvents } from '../../src/quests/events.ts';
import { makeFixtureQuestData } from '../../src/quests/fixture.ts';
import { fmtClock, fmtPrecise, safeColor } from '../../src/quests/format.ts';
import {
  angleToSweep, createKickMeter, goalText, KICK_METER, meterSweep, meterValues, pingPong, pressMeter, resolveKick, sampleTrajectory,
  sweepToAngle, windText,
} from '../../src/quests/kickModel.ts';
import { trackerModel } from '../../src/quests/models.ts';
import { makeRig } from './helpers.ts';

const data = makeFixtureQuestData();
type AllEvents = GameEvents & QuestBusEvents;

describe('connectQuestEvents', () => {
  it('accepts the real EventBus and maps existing + new bus events onto the running quest', () => {
    const bus = new EventBus<AllEvents>();
    const rig = makeRig(data);
    const opened: string[] = [];
    const off = connectQuestEvents(bus, rig.manager, { ui: { openBoard: () => opened.push('open'), closeAll: () => opened.push('close'), toggleBoard: () => opened.push('toggle') } });

    // net: welcome sets the id, names and the online flag
    bus.emit('net:welcome', { id: 'srv-7', players: [{ id: 'srv-7', name: 'Maya', color: '#fff', zone: 'ucla', interior: null, room: null, p: [0, 0, 0], yaw: 0, anim: 'idle' }], game: { round: 1, targetClassroomId: null, endsAt: 0, scores: {} } });
    expect(rig.manager.getState()).toMatchObject({ online: true, playerId: 'srv-7' });
    expect(rig.manager.playerName('srv-7')).toBe('Maya');

    // a quest board in the world opens the UI and marks the interaction handled; other interactions stay unhandled
    const board = { target: { id: 'questBoard:bruin-plaza', kind: 'questBoard', x: 0, z: 0, radius: 3, prompt: 'Quest board', owner: 'x' }, handled: false };
    bus.emit('interact', board);
    expect(board.handled).toBe(true);
    bus.emit('quest:board', {});
    bus.emit('quest:board', { open: true });
    bus.emit('quest:board', { open: false });
    expect(opened).toEqual(['open', 'toggle', 'open', 'close']);

    // game day: zone change by scene id, then the seat section event
    rig.manager.start('game-day', 8);
    bus.emit('scene:changed', { id: 'exterior:rosebowl', previous: 'exterior:ucla' });
    let obj = currentObjective(rig.manager.getState().solo!)!;
    expect(obj.kind).toBe('reach-seat-section');
    if (obj.kind === 'reach-seat-section') bus.emit('section:reached', { sectionId: obj.sectionId });
    expect(currentObjective(rig.manager.getState().solo!)!.kind).toBe('kick-field-goal');

    // tour: a fact plaque interaction (id "fact:<building id>") completes the stop through the landmark alias
    rig.manager.start('landmark-tour', 11);
    obj = currentObjective(rig.manager.getState().solo!)!;
    if (obj.kind !== 'read-plaque') throw new Error('expected a plaque');
    const place = obj.place;
    const alias = place.buildingId ?? data.pois!.find((p) => p.pos[0] === place.pos[0] && p.pos[1] === place.pos[1])!.id;
    const use = { target: { id: `fact:${alias}`, kind: 'fact', x: 0, z: 0, radius: 3, prompt: '', owner: 'facts' }, handled: false };
    bus.emit('interact', use);
    expect(use.handled).toBe(false);
    expect(rig.manager.getState().solo!.index).toBe(1);
    obj = currentObjective(rig.manager.getState().solo!)!;
    if (obj.kind === 'read-plaque') bus.emit('plaque:read', { id: obj.landmarkId });
    expect(rig.manager.getState().solo!.index).toBe(2);
    // entrances / bus stops are not "interacted" events
    bus.emit('interact', { target: { id: 'entrance:way/1:0', kind: 'entrance', x: 0, z: 0, radius: 3, prompt: '', owner: 'x' }, handled: false });
    expect(rig.manager.getState().solo!.index).toBe(2);

    // classrooms, dorm rooms, stamps, rings
    rig.manager.start('first-day', 3);
    obj = currentObjective(rig.manager.getState().solo!)!;
    if (obj.kind === 'enter-classroom') bus.emit('room:entered', { classroomId: obj.classroomId });
    expect(rig.manager.getState().solo!.index).toBe(1);
    rig.manager.start('tunnel-survey', 3);
    obj = currentObjective(rig.manager.getState().solo!)!;
    if (obj.kind !== 'tunnel-stamps') throw new Error('expected stamps');
    bus.emit('stamp:collected', { key: `tunnel:${obj.stampIds[0]}` });
    bus.emit('stamp:collected', { category: 'tunnel', id: obj.stampIds[1]! });
    bus.emit('stamp:collected', { category: 'nonsense', id: obj.stampIds[2]! });
    expect(rig.manager.getState().solo!.progress.collected).toEqual([obj.stampIds[0], obj.stampIds[1]]);
    rig.manager.start('swing-trials', 3);
    bus.emit('traversal:checkpoint', { index: 0 });
    bus.emit('traversal:checkpoint', { index: -1 });
    bus.emit('quest:event', { event: { t: 'checkpoint', index: 1 } });
    expect(rig.manager.getState().solo!.progress.checkpoint).toBe(2);
    rig.manager.start('dorm-move-in', 3);
    obj = currentObjective(rig.manager.getState().solo!)!;
    if (obj.kind !== 'carry' || obj.dropoff.kind !== 'dorm-room') throw new Error('expected a move-in');
    bus.emit('quest:use', { id: 'cart' });
    expect(rig.manager.getState().solo!.progress.cart).toBe(true);
    bus.emit('quest:event', { event: { t: 'reached-point', zone: 'ucla', pos: obj.pickup.place.pos } });
    bus.emit('dorm:room-entered', { dormId: obj.dropoff.dormId, room: Number(obj.dropoff.room) });
    expect(rig.manager.getState().solo!.progress.delivered).toBe(2);

    // server frames and the legacy game frame
    bus.emit('quest:server', { msg: { t: 'lobby:list', lobbies: [] } });
    bus.emit('net:game', { game: { round: 1, targetClassroomId: data.classrooms[0]!.id, endsAt: rig.clock.now + 60_000, scores: {} }, event: 'round-start' });
    expect(rig.manager.getState().rush.instance).toBeNull(); // not opted in => ignored
    bus.emit('net:status', { status: 'offline' });
    expect(rig.manager.getState().online).toBe(false);

    // malformed payloads are ignored, and after off() nothing is delivered
    (bus as unknown as EventBus<Record<string, unknown>>).emit('room:entered', null);
    (bus as unknown as EventBus<Record<string, unknown>>).emit('room:entered', { classroomId: 42 });
    (bus as unknown as EventBus<Record<string, unknown>>).emit('interact', { target: null });
    off();
    const before = rig.manager.getState();
    bus.emit('quest:use', { id: 'cart' });
    bus.emit('net:status', { status: 'online' });
    expect(rig.manager.getState()).toBe(before);
  });

  it('scene ids and interactable ids map as documented; custom scene mapping is honoured', () => {
    expect(defaultMapScene('exterior:ucla')).toEqual([{ t: 'entered-zone', zone: 'ucla' }]);
    expect(defaultMapScene('interior:way/123')).toEqual([{ t: 'entered-building', buildingId: 'way/123' }]);
    expect(defaultMapScene('exterior:mars')).toEqual([]);
    expect(defaultMapScene('tunnels')).toEqual([]);
    expect(interactTargetId('fact:way/5')).toBe('way/5');
    expect(interactTargetId('poi:node/9')).toBe('node/9');
    expect(interactTargetId('plaque:royce-hall')).toBe('royce-hall');
    expect(interactTargetId('cart')).toBe('cart');
    const handlers = new Map<string, (p: unknown) => void>();
    const bus = { on: (t: string, f: (p: unknown) => void): void => { handlers.set(t, f); } }; // an on() that returns nothing
    const rig = makeRig(data);
    const seen: QuestEvent[] = [];
    const off = connectQuestEvents(bus, rig.manager, { mapScene: (id) => (id === 'dorm:dykstra-hall:304' ? (seen.push({ t: 'tick' }), [{ t: 'entered-dorm-room', dormId: 'dykstra-hall', room: '304' }]) : null) });
    handlers.get('scene:changed')!({ id: 'dorm:dykstra-hall:304', previous: null });
    expect(seen).toHaveLength(1);
    expect(() => off()).not.toThrow();
  });

  it('connectQuestNet forwards socket frames', () => {
    const rig = makeRig(data);
    let deliver: (m: unknown) => void = () => undefined;
    let closed = false;
    const off = connectQuestNet({ onMessage: (fn) => { deliver = fn; return () => { closed = true; }; } }, rig.manager);
    deliver({ t: 'lobby:list', lobbies: [{ id: 'L', activity: 'bear-tag', hostId: 'a', playerIds: ['a'], maxPlayers: 16, phase: 'lobby' }] });
    deliver('garbage');
    deliver({ no: 't' });
    expect(rig.manager.getState().lobby.lobbies).toHaveLength(1);
    off();
    expect(closed).toBe(true);
  });
});

describe('field-goal meter model', () => {
  it('pingPong is a bounded triangle wave', () => {
    expect(pingPong(0, 1000)).toBe(0);
    expect(pingPong(250, 1000)).toBeCloseTo(0.5);
    expect(pingPong(500, 1000)).toBe(1);
    expect(pingPong(750, 1000)).toBeCloseTo(0.5);
    expect(pingPong(1000, 1000)).toBe(0);
    expect(pingPong(-250, 1000)).toBeCloseTo(0.5);
    expect(pingPong(NaN, 1000)).toBe(0);
    expect(pingPong(5, 0)).toBe(0);
    for (let t = 0; t < 5000; t += 37) { const v = pingPong(t, 1700); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });

  it('three presses lock aim, power and angle in order; further presses do nothing', () => {
    const t0 = 1000;
    let m = createKickMeter(t0, 0);
    expect(m.phase).toBe('aim');
    expect(meterValues(m, t0).aimX).toBeCloseTo(0);            // the aim sweep starts centred
    m = pressMeter(m, t0 + KICK_METER.aimPeriodMs / 4);        // a quarter period later it is at the far right
    expect(m.phase).toBe('power');
    expect(m.aimX).toBeCloseTo(1);
    expect(meterSweep(m, m.phaseStartedAt)).toBe(0);
    m = pressMeter(m, m.phaseStartedAt + KICK_METER.powerPeriodMs * 0.4);
    expect(m.phase).toBe('angle');
    expect(m.power).toBeCloseTo(0.8);
    m = pressMeter(m, m.phaseStartedAt + KICK_METER.anglePeriodMs * 0.25);
    expect(m.phase).toBe('locked');
    expect(m.angle).toBeCloseTo((KICK.minAngle + KICK.maxAngle) / 2);
    expect(pressMeter(m, t0 + 99_999)).toBe(m);
    expect(pressMeter(createKickMeter(t0), NaN).phase).toBe('aim');
    expect(meterValues(m, 0)).toEqual({ aimX: m.aimX, power: m.power, angle: m.angle });
    expect(angleToSweep(sweepToAngle(0.3))).toBeCloseTo(0.3);
    expect(createKickMeter(0, 3).speed).toBeLessThan(createKickMeter(0, 0).speed);
    expect(createKickMeter(0, 99).speed).toBe(KICK_METER.minSpeed);
  });

  it('resolveKick agrees with the shared physics and the manager advances the quest with the same verdict', () => {
    const rig = makeRig(data);
    rig.manager.start('game-day', 8);
    expect(rig.manager.kickSetup()).toBeNull();                 // not at the kicking contest yet
    expect(rig.manager.kick(1, 40, 0)).toBeNull();
    rig.manager.feed({ t: 'entered-zone', zone: 'rosebowl' });
    const seat = currentObjective(rig.manager.getState().solo!)!;
    if (seat.kind === 'reach-seat-section') rig.manager.feed({ t: 'reached-section', sectionId: seat.sectionId });
    const k = rig.manager.kickSetup()!;
    expect(k).toMatchObject({ index: 0, total: 4, good: 0, needed: 2 });
    expect(trackerModel(rig.manager.getState(), rig.clock.now)!.items[0]).toMatchObject({ detail: 'Kick 1 of 4 · 0 good' });
    expect(trackerModel(rig.manager.getState(), rig.clock.now)!.items[0]!.actions).toContain('kick');
    const sol = solveKick(k.setup)!;
    const good = rig.manager.kick(sol.power, sol.angle, sol.aimX)!;
    expect(good.outcome).toBe('good');
    expect(good.outcome).toBe(judgeKick(simulateKick(sol.power, sol.angle, sol.aimX, k.setup.wind), k.setup.goal));
    expect(good.crossing!.y).toBeGreaterThan(k.setup.goal.crossbarHeight);
    expect(rig.manager.getState().solo!.progress).toMatchObject({ kicksTaken: 1, kicksGood: 1 });
    const miss = rig.manager.kick(0, 10, 0)!;                    // a dribbler
    expect(miss.outcome).toBe('short');
    expect(miss.crossing).toBeNull();
    expect(rig.manager.kickSetup()).toMatchObject({ index: 2, good: 1 });
    // two more makes finish the quest; one miss => no mastery trail
    for (let i = 0; i < 2; i++) { const s = solveKick(rig.manager.kickSetup()!.setup)!; rig.manager.kick(s.power, s.angle, s.aimX); }
    expect(rig.manager.getState().solo).toBeNull();
    expect(rig.manager.getState().rewards).toEqual(['acc-foam-paw']);
    expect(rig.manager.kick(1, 40, 0)).toBeNull();
  });

  it('trajectory samples start at the tee, end on the ground and can reuse a buffer', () => {
    const setup: KickSetup = { goal: { distance: 30, centerX: 0, width: 5.64, crossbarHeight: 3.05 }, wind: { x: 3, z: -2 }, label: 'test' };
    const r = resolveKick(setup, 0, 0.8, 40, 0.1);
    const pts = sampleTrajectory(r.flight, 16);
    expect(pts.length).toBe(17 * 3);
    expect([pts[0], pts[1], pts[2]]).toEqual([0, 0, 0]);
    expect(pts[16 * 3 + 1]).toBeCloseTo(0, 4);
    expect(pts[16 * 3 + 2]).toBeCloseTo(r.flight.range, 3);
    expect(Math.max(...Array.from(pts).filter((_, i) => i % 3 === 1))).toBeLessThanOrEqual(r.flight.apex + 1e-6);
    const buf = new Float32Array(200);
    expect(sampleTrajectory(r.flight, 16, buf)).toBe(buf);
    expect(sampleTrajectory(r.flight, 0).length).toBe(6);
    expect(windText(setup)).toBe('3.0 m/s left to right, 2.0 m/s headwind');
    expect(windText({ ...setup, wind: { x: 0.1, z: 0 } })).toBe('calm');
    expect(goalText(setup.goal)).toBe('33 yards, posts dead centre');
    expect(goalText({ ...setup.goal, centerX: -3 })).toBe('33 yards, posts 3.0 m left of centre');
  });
});

describe('formatting', () => {
  it('clocks round up, precise times keep tenths, colours are validated', () => {
    expect(fmtClock(0)).toBe('0:00');
    expect(fmtClock(1)).toBe('0:01');
    expect(fmtClock(59_001)).toBe('1:00');
    expect(fmtClock(-5)).toBe('0:00');
    expect(fmtClock(NaN)).toBe('-:--');
    expect(fmtPrecise(83_449)).toBe('1:23.4');
    expect(fmtPrecise(59_960)).toBe('1:00.0');
    expect(safeColor('#2774ae')).toBe('#2774ae');
    expect(safeColor('#fff')).toBe('#fff');
    expect(safeColor('red;background:url(x)')).toBe('#ffd100');
    expect(safeColor(undefined, '#000000')).toBe('#000000');
  });
});
