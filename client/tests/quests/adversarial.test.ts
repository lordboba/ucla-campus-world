// Adversarial edge cases for the quests client: damaged saves, throwing hosts, garbage server frames, bad
// clocks, degenerate inputs, determinism and information leaks.
import { describe, expect, it } from 'vitest';
import { createHideSeekState, createTagState, currentObjective, generateBearTag, generateHideSeek, hideSeekStep, startQuest, tagStep } from '../../../shared/quests.ts';
import type { QuestId, QuestPlan, S2CQuest } from '../../../shared/quests.ts';
import { connectQuestEvents } from '../../src/quests/events.ts';
import { makeFixtureQuestData } from '../../src/quests/fixture.ts';
import { lobbyView } from '../../src/quests/lobbyModel.ts';
import { QuestManager } from '../../src/quests/manager.ts';
import { buildBoard, hudModel, trackerModel } from '../../src/quests/models.ts';
import { photoLadder, photoUrl } from '../../src/quests/photoModel.ts';
import { memoryStore, parseSave, QUEST_SAVE_KEY } from '../../src/quests/storage.ts';
import { saneServerFrame, usableInstance } from '../../src/quests/validate.ts';
import { loadWorld } from '../quests-core/helpers.ts';
import { FakeHost, makeRig, playSolo } from './helpers.ts';

const SOLO: QuestId[] = ['first-day', 'photo-hunt', 'finals-delivery', 'game-day', 'dorm-move-in', 'swing-trials', 'landmark-tour', 'tunnel-survey'];
const world = loadWorld();
const fixture = makeFixtureQuestData();

function damagedSave(objectives: unknown[]): string {
  const inst = startQuest({ questId: 'finals-delivery', seed: 1, title: 'T', summary: 's', objectives: [{ kind: 'go-to', id: 'a', label: 'a', pointId: 'p', place: { zone: 'ucla', pos: [0, 0], radius: 5, label: 'x' } }] }, 1_700_000_000_000).instance;
  return JSON.stringify({ v: 1, rewards: [], equipped: {}, records: {}, active: { ...inst, objectives }, rushOptIn: false, trackerMinimized: false });
}

describe('damaged saves never crash the game', () => {
  const cases: [string, unknown[]][] = [
    ['carry without targets', [{ kind: 'carry', label: 'x', id: 'c', items: 2 }]],
    ['photo without hints', [{ kind: 'photo-identify', label: 'x', id: 'c' }]],
    ['time trial without rings', [{ kind: 'time-trial', label: 'x', id: 'c' }]],
    ['tunnel stamps without ids', [{ kind: 'tunnel-stamps', label: 'x', id: 'c', needed: 2 }]],
    ['kick without kicks', [{ kind: 'kick-field-goal', label: 'x', id: 'c' }]],
    ['go-to without a place', [{ kind: 'go-to', label: 'x', id: 'c' }]],
    ['a good objective followed by a broken one', [{ kind: 'enter-zone', label: 'go', id: 'z', zone: 'ucla' }, { kind: 'carry', label: 'x', id: 'c', items: 1 }]],
  ];
  it('a save with malformed objectives (missing targets, hints, rings, ids, kicks, places) still loads and plays', () => {
    for (const [, objectives] of cases) damagedRun(objectives);
  });
  const damagedRun = (objectives: unknown[]): void => {
    const store = memoryStore({ [QUEST_SAVE_KEY]: damagedSave(objectives) });
    const rig = makeRig(world.data, {}, store);
    const m = rig.manager;
    expect(() => {
      for (let i = 0; i < 12; i++) {
        rig.advance(400);
        m.update({ zone: 'ucla', x: 0, z: 0, agl: 0 });
        m.feed({ t: 'entered-zone', zone: 'ucla' });
        m.feed({ t: 'kicked', power: 0.5, angle: 40, aimX: 0 });
        m.feedInteraction('cart');
        m.feed({ t: 'collected', stampKey: 'tunnel:x' });
        m.feed({ t: 'entered-room', classroomId: 'nope' });
        m.requestHint(); m.kickSetup(); m.photo(); m.skipOptional();
        const s = m.getState();
        trackerModel(s, rig.clock.now); hudModel(s, rig.clock.now); buildBoard(s);
      }
      m.abandon(); m.undoAbandon();
    }).not.toThrow();
  };

  it('hostile save shapes are sanitised', () => {
    for (const raw of [[], 'x', 7, { v: 1, rewards: 'all', equipped: [], records: 3, active: 'yes' }, { v: 1, active: { questId: 'first-day' } }, { v: 99, unlocked: ['nope', 7] }]) {
      const { save } = parseSave(raw);
      expect(save.rewards).toEqual([]);
      expect(save.active).toBeNull();
    }
  });
});

describe('validation does not reject honest data', () => {
  it.each(SOLO)('%s: every step of a real run survives a save / reload', (id) => {
    for (const data of [world.data, fixture]) {
      const store = memoryStore();
      const rig = makeRig(data, {}, store);
      rig.manager.start(id, 31);
      let guard = 0;
      while (rig.manager.getState().solo && guard++ < 300) {
        const live = rig.manager.getState().solo!;
        const { save, status } = parseSave(JSON.parse(store.dump()[QUEST_SAVE_KEY]!));
        expect(status).toBe('ok');
        expect(save.active, `${id} objective ${live.index}`).toEqual(JSON.parse(JSON.stringify(live)));
        expect(usableInstance(save.active)).toBe(true);
        playSolo(rig, 1000, 1);
      }
    }
  });

  it('frames produced by the real state machines pass the frame check', () => {
    const tag = generateBearTag(world.data, 5);
    if (!tag.quest) throw new Error("bear tag unavailable");
    let st = createTagState(tag.config);
    const frames: unknown[] = [];
    let now = 1000;
    for (const input of [{ t: 'join', id: 'a' }, { t: 'join', id: 'b' }, { t: 'start', by: 'a' }, { t: 'tick' }, { t: 'leave', id: 'b' }] as const) {
      now += 4000;
      const r = tagStep(st, input, now); st = r.state;
      frames.push({ t: 'tag:state', lobbyId: 'L', state: st, serverTime: now });
      for (const event of r.events) frames.push({ t: 'tag:event', lobbyId: 'L', event });
    }
    const hsPlan = generateHideSeek(world.data, 5);
    if (!hsPlan.quest) throw new Error("hide and seek unavailable");
    let hs = createHideSeekState(hsPlan.config);
    for (const input of [{ t: 'join', id: 'a' }, { t: 'join', id: 'b' }, { t: 'start', by: 'a' }, { t: 'tick' }, { t: 'leave', id: 'b' }] as const) {
      now += 4000;
      const r = hideSeekStep(hs, input, now); hs = r.state;
      frames.push({ t: 'hs:state', lobbyId: 'L', state: JSON.parse(JSON.stringify(hs)), serverTime: now });
      for (const event of r.events) frames.push({ t: 'hs:event', lobbyId: 'L', event });
    }
    expect(frames.length).toBeGreaterThan(12);
    for (const f of frames) expect(saneServerFrame(f), JSON.stringify(f).slice(0, 160)).toBe(true);
  });
});

describe('a throwing host cannot freeze the manager', () => {
  it('keeps publishing state after every hook throws once', () => {
    const boom = (): never => { throw new Error('host bug'); };
    const host = { toast: boom, setWaypoint: boom, giveReward: boom, showPhoto: boom, carry: { attach: boom, detach: boom }, applyCosmetics: boom, send: boom, claimRush: boom, onResult: boom, onKick: boom };
    let clock = 1_700_000_000_000;
    const m = new QuestManager({ host, store: memoryStore(), now: () => clock, data: world.data, playerId: 'me' });
    let seen = 0;
    m.subscribe(() => { seen++; });
    expect(() => {
      m.setOnline(true);
      for (const id of SOLO) {
        m.start(id, 5);
        clock += 500; m.update({ zone: 'ucla', x: 0, z: 0 });
        m.abandon(); m.undoAbandon(); m.abandon();
      }
      m.setRushOptIn(true); m.setRushOptIn(false);
      m.grantReward('title-punctual'); m.equip('title-punctual');
      m.createLobby('bear-tag');
    }).not.toThrow();
    const before = seen;
    m.start('first-day', 1);
    expect(seen).toBeGreaterThan(before);
    expect(m.getState().solo?.questId).toBe('first-day');
  });

  it('a full run completes with a host that throws everywhere', () => {
    const boom = (): never => { throw new Error('host bug'); };
    const rig = makeRig(world.data);
    Object.assign(rig.host, { toast: boom, setWaypoint: boom, giveReward: boom, onResult: boom });
    rig.manager.start('dorm-move-in', 3);
    playSolo(rig);
    expect(rig.manager.getState().solo).toBeNull();
    expect(rig.manager.getState().lastResult?.questId).toBe('dorm-move-in');
  });
});

describe('garbage from the server', () => {
  it('malformed frames are ignored without throwing and without corrupting state', () => {
    const rig = makeRig(world.data);
    const m = rig.manager;
    m.setOnline(true);
    m.handleServer({ t: 'lobby:state', lobby: { id: 'L1', activity: 'bear-tag', hostId: 'me', playerIds: ['me', 'b'], maxPlayers: 8, phase: 'lobby' } } as S2CQuest);
    const frames: unknown[] = [
      null, 7, 'x', {}, { t: 5 }, { t: 'lobby:state' }, { t: 'lobby:state', lobby: 5 }, { t: 'lobby:state', lobby: {} },
      { t: 'tag:state', lobbyId: 'L1' }, { t: 'tag:state', lobbyId: 'L1', serverTime: NaN, state: null }, { t: 'hs:state', lobbyId: 'L1', serverTime: 5 },
      { t: 'tag:event', lobbyId: 'L1' }, { t: 'tag:event', lobbyId: 'L1', event: null }, { t: 'tag:event', lobbyId: 'L1', event: { t: 'nope' } },
      { t: 'hs:event', lobbyId: 'L1' }, { t: 'hs:event', lobbyId: 'L1', event: {} },
      { t: 'activity:result', lobbyId: 'L1' }, { t: 'activity:result', lobbyId: 'L1', ranking: 'x' }, { t: 'activity:result', lobbyId: 'L1', ranking: [null, 5] },
      { t: 'rush:state' }, { t: 'rush:state', optedIn: true, players: 'many', game: 'x' }, { t: 'rush:state', optedIn: true, players: 1, game: { round: NaN, targetClassroomId: 5, endsAt: 'x', scores: null } },
      { t: 'quest:error' }, { t: 'quest:board', questId: 'nope', entries: 5 }, { t: 'quest:board', questId: 'first-day' }, { t: 'lobby:list' }, { t: 'lobby:list', lobbies: [null, 5, {}] },
    ];
    for (const f of frames) {
      expect(() => m.handleServer(f as S2CQuest), JSON.stringify(f)).not.toThrow();
      const s = m.getState();
      expect(() => {
        trackerModel(s, rig.clock.now); buildBoard(s);
        lobbyView(s.lobby, s.playerId, (id) => m.playerName(id), rig.clock.now, 'bear-tag');
        lobbyView(s.lobby, s.playerId, (id) => m.playerName(id), rig.clock.now, 'hide-seek');
      }, JSON.stringify(f)).not.toThrow();
    }
    // still usable afterwards
    expect(m.start('first-day', 2).ok).toBe(true);
  });

});

describe('clocks and degenerate input', () => {
  it('a clock that jumps backwards does not stall position checks or the tick', () => {
    const rig = makeRig(world.data);
    const place = { zone: 'ucla' as const, pos: [10, 10] as [number, number], radius: 5, label: 'spot' };
    rig.manager.startPlan({ questId: 'first-day', seed: 1, title: 'T', summary: '', timeLimitMs: 7_200_000, objectives: [
      { kind: 'go-to', id: 'a', label: 'a', pointId: 'a', place },
      { kind: 'go-to', id: 'b', label: 'b', pointId: 'b', place: { ...place, pos: [500, 500] } },
    ] });
    rig.advance(1000); rig.manager.update({ zone: 'ucla', x: 300, z: 300 });
    rig.clock.now -= 3_600_000;                       // system clock set back an hour
    rig.advance(300); rig.manager.update({ zone: 'ucla', x: 10, z: 10 });
    expect(rig.manager.getState().solo!.index).toBe(1);
  });

  it('a broken plan is refused instead of crashing', () => {
    const rig = makeRig(world.data);
    const bad = { questId: 'first-day', seed: 1, title: 'T', summary: '', objectives: [{ kind: 'carry', id: 'c', label: 'c', items: 2 }] } as unknown as QuestPlan;
    let r!: ReturnType<typeof rig.manager.startPlan>;
    expect(() => { r = rig.manager.startPlan(bad); }).not.toThrow();
    expect(r.ok).toBe(false);
    expect(rig.manager.startPlan(null as unknown as QuestPlan).ok).toBe(false);
    expect(rig.host.calls).toBe(0);
  });

  it('non-finite clocks and positions are ignored', () => {
    const rig = makeRig(world.data);
    rig.manager.start('first-day', 9);
    const s0 = rig.manager.getState();
    expect(() => {
      rig.manager.update({ zone: 'ucla', x: NaN, z: Infinity }, NaN);
      rig.manager.update({ zone: 'ucla', x: NaN, z: 0 });
      rig.manager.feed({ t: 'tick' }, NaN);
      rig.manager.feed({ t: 'tick' }, Infinity);
      rig.manager.handleServer({ t: 'lobby:list', lobbies: [] }, NaN);
    }).not.toThrow();
    expect(rig.manager.getState().solo).toEqual(s0.solo);
    rig.clock.now = NaN;
    expect(() => { rig.manager.update(null); rig.manager.abandon(); rig.manager.undoAbandon(); rig.manager.start('first-day'); }).not.toThrow();
    const s = rig.manager.getState();
    if (s.solo) { expect(Number.isFinite(s.solo.startedAt)).toBe(true); }
    if (s.undo) expect(Number.isFinite(s.undo.expiresAt)).toBe(true);
  });

  it('a huge time step ends a timed run cleanly instead of sticking', () => {
    const rig = makeRig(world.data);
    rig.manager.start('finals-delivery', 3);
    rig.advance(1e12);
    rig.manager.update({ zone: 'ucla', x: 0, z: 0 });
    const s = rig.manager.getState();
    expect(s.solo).toBeNull();
    expect(s.lastResult).toBeNull();
    expect(trackerModel(s, rig.clock.now)).toBeNull();
    expect(rig.host.lastWaypoint ?? null).toBeNull();
  });

  it('update() at 1000 fps only steps at 1 Hz / 4 Hz and never publishes without a change', () => {
    const rig = makeRig(world.data);
    rig.manager.start('landmark-tour', 3);
    let published = 0;
    rig.manager.subscribe(() => { published++; });
    for (let i = 0; i < 5000; i++) { rig.advance(1); rig.manager.update({ zone: 'ucla', x: 700, z: 800, agl: 0 }); }
    expect(published).toBeLessThanOrEqual(1);
  });

});

describe('Class Rush edge cases', () => {
  it('a round that arrives before the world data still gets its tracker once the data loads', () => {
    const rig = makeRig(undefined);
    rig.manager.setOnline(true);
    rig.manager.setRushOptIn(true);
    const room = world.data.classrooms.find((c) => c.osmBuildingId !== undefined)!;
    rig.manager.handleServer({ t: 'rush:state', optedIn: true, players: 3, game: { round: 1, targetClassroomId: room.id, endsAt: rig.clock.now + 90_000, scores: {} }, event: 'round-start' } as S2CQuest);
    expect(rig.manager.getState().rush.instance).toBeNull();
    rig.manager.setData(world.data);
    expect(rig.manager.getState().rush.instance).not.toBeNull();
    expect(hudModel(rig.manager.getState(), rig.clock.now).rushVisible).toBe(true);
  });

  it('opting out mid-round removes every trace, even if late round frames keep coming', () => {
    const rig = makeRig(world.data);
    rig.manager.setOnline(true);
    rig.manager.setRushOptIn(true);
    const room = world.data.classrooms.find((c) => c.osmBuildingId !== undefined)!;
    const game = { round: 1, targetClassroomId: room.id, endsAt: rig.clock.now + 90_000, scores: {} };
    rig.manager.handleLegacyGame(game, 'round-start');
    expect(hudModel(rig.manager.getState(), rig.clock.now).rushVisible).toBe(true);
    rig.manager.setRushOptIn(false);
    const toasts = rig.host.toasts.length;
    rig.manager.handleLegacyGame({ ...game, round: 2 }, 'round-start');
    rig.manager.handleLegacyGame({ ...game, round: 2, lastWinner: 'me' }, 'round-won');
    rig.advance(2000); rig.manager.update({ zone: 'ucla', x: 0, z: 0 });
    const s = rig.manager.getState();
    expect(hudModel(s, rig.clock.now).tracker).toBeNull();
    expect(rig.host.toasts.length).toBe(toasts);
    expect(rig.host.lastWaypoint ?? null).toBeNull();
    expect(s.rewards).toEqual([]);
  });
});

describe('Photo Hunt does not leak the answer', () => {
  it('nothing given to the host or the tracker names the room (5 seeds)', () => {
    for (const seed of [1, 2, 3, 4, 5]) leakCheck(seed);
  });
  const leakCheck = (seed: number): void => {
    const rig = makeRig(world.data);
    rig.manager.start('photo-hunt', seed);
    const inst = rig.manager.getState().solo!;
    const obj = currentObjective(inst)!;
    if (obj.kind !== 'photo-identify') throw new Error('expected photo hunt');
    const room = world.data.classrooms.find((c) => c.id === obj.classroomId)!;
    rig.manager.requestHint(); rig.manager.requestHint();     // area + building: waypoint appears
    const shown = rig.host.waypoints[rig.host.waypoints.length - 1]!;
    expect(shown.wp).not.toBeNull();
    const leak = JSON.stringify([shown.wp, shown.place, trackerModel(rig.manager.getState(), rig.clock.now)]);
    expect(leak).not.toContain(obj.classroomId);
    expect(shown.wp!.room).toBeUndefined();
    expect(shown.wp!.classroomId).toBeUndefined();
    expect(shown.wp!.floor).toBeUndefined();
    expect(shown.place!.floor).toBeUndefined();
    if (room.room.length >= 3) expect(`${shown.wp!.label}|${shown.place!.label}`).not.toContain(room.room);
    const ladder = photoLadder(rig.manager.getState().solo, rig.clock.now)!;
    expect(ladder.rungs[2]!.text).toBeNull();
  };

  it('photo paths that are not plain relative images are refused', () => {
    for (const bad of ['javascript:alert(1)', '../secret.png', '/etc/passwd.png', 'http://x/y.png', 'photos/a b.webp', 'photos/a.webp?x=1', '', 'photos/a.svg', 'photos\\a.png', '//evil.example/a.png']) expect(photoUrl(bad), bad).toBeNull();
    expect(photoUrl('photos/BOELTER-3400-1.webp', '/')).toBe('/photos/BOELTER-3400-1.webp');
  });
});

describe('one press never completes two objectives', () => {
  it.each(SOLO)('%s: using the interactable of objective i does not also finish objective i+1', (id) => {
    for (const data of [world.data, fixture]) {
      for (let seed = 1; seed <= 6; seed++) {
        const rig = makeRig(data);
        const bus = makeBus();
        connectQuestEvents(bus, rig.manager);
        if (!rig.manager.start(id, seed).ok) continue;
        let guard = 0;
        while (rig.manager.getState().solo && guard++ < 200) {
          rig.advance(1000);
          const inst = rig.manager.getState().solo!;
          const o = currentObjective(inst)!;
          const before = inst.index;
          let poi: string | null = null;
          if (o.kind === 'reach-poi') poi = o.poiId;
          else if (o.kind === 'carry') { const t = inst.progress.carrying > 0 ? o.dropoff : o.pickup; if (t.kind === 'poi') poi = t.poiId; }
          if (poi !== null) {
            const carriedBefore = inst.progress.carrying, deliveredBefore = inst.progress.delivered;
            bus.emit('interact', { target: { id: `poi:${poi}`, kind: 'poi' }, handled: false });
            const after = rig.manager.getState().solo;
            if (after) {
              expect(after.index - before, `${id} seed ${seed} objective ${before}`).toBeLessThanOrEqual(1);
              if (after.index === before && o.kind === 'carry') {
                // one press = one pickup OR one drop-off, never both
                const moved = Math.abs(after.progress.carrying - carriedBefore) > 0 ? 1 : 0;
                expect(after.progress.delivered - deliveredBefore === 0 || after.progress.carrying === 0).toBe(true);
                expect(moved + (after.progress.delivered - deliveredBefore > 0 ? 1 : 0)).toBeLessThanOrEqual(1);
              }
            }
            if (rig.manager.getState().solo?.index === before && rig.manager.getState().solo?.progress.carrying === carriedBefore) playSolo(rig, 1000, 1);
          } else playSolo(rig, 1000, 1);
        }
      }
    }
  });
});

function makeBus(): { on(type: string, fn: (p: unknown) => void): () => void; emit(type: string, p: unknown): void } {
  const map = new Map<string, Set<(p: unknown) => void>>();
  return {
    on(type, fn) { let s = map.get(type); if (!s) { s = new Set(); map.set(type, s); } s.add(fn); return () => { s!.delete(fn); }; },
    emit(type, p) { for (const fn of [...(map.get(type) ?? [])]) fn(p); },
  };
}
void FakeHost;
