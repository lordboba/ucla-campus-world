// Adversarial edge cases for the quest core: degenerate inputs, hostile clocks, malformed positions,
// fuzzed event streams, frozen (immutable) inputs and solvability checks that the main suites do not cover.
import { describe, expect, it } from 'vitest';
import {
  abandonQuest, advanceQuest, createHideSeekState, createTagState, generateBearTag, generateDormMoveIn, generateFinalsDelivery,
  generateFirstDay, generateGameDay, generateHideSeek, generateLandmarkTour, generatePhotoHunt, generateSwingTrial,
  generateTunnelSurvey, hideSeekStep, isGood, judgeKick, KICK, kickAtDistance, kickPosition, mulberry32, questDataFromFiles,
  QUEST_EFFECT_KINDS, reviveQuestInstance, roofHeightAt, simulateKick, startQuest, tagStep,
} from '../../../shared/quests.ts';
import type {
  HideSeekConfig, HideSeekInput, HideSeekState, QuestEvent, QuestInstance, QuestObjective, QuestPlan, TagConfig, TagInput, TagState,
} from '../../../shared/quests.ts';
import { loadWorld, nextEvent, playThrough } from './helpers.ts';

const world = loadWorld();
const data = world.data;
const T0 = 1_700_000_000_000;

function deepFreeze<T>(o: T): T {
  if (typeof o === 'object' && o !== null && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v);
  }
  return o;
}
function allFinite(o: unknown, path = ''): string | null {
  if (typeof o === 'number') return Number.isFinite(o) ? null : path;
  if (typeof o === 'object' && o !== null) {
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) { const bad = allFinite(v, `${path}.${k}`); if (bad) return bad; }
  }
  return null;
}

// ---------------------------------------------------------------- kick
describe('kick physics: hostile inputs', () => {
  it('non-finite aim / wind are neutral, not extreme', () => {
    const straight = simulateKick(0.7, 40, 0);
    const nanAim = simulateKick(0.7, 40, NaN);
    expect(nanAim.drift).toBeCloseTo(0, 9);
    expect(nanAim.range).toBeCloseTo(straight.range, 9);
    const nanWind = simulateKick(0.7, 40, 0, { x: NaN, z: Infinity });
    expect(nanWind).toEqual(straight);
    const missing = simulateKick(0.7, 40, 0, {} as never);
    expect(missing).toEqual(straight);
    expect(simulateKick(0.7, 40, 0, null as never)).toEqual(straight);
  });

  it('malformed goal geometry can never score', () => {
    const f = simulateKick(0.8, 40, 0);
    for (const goal of [
      { distance: NaN, centerX: 0, width: 5.64, crossbarHeight: 3.05 },
      { distance: 30, centerX: NaN, width: 5.64, crossbarHeight: 3.05 },
      { distance: 30, centerX: 0, width: NaN, crossbarHeight: 3.05 },
      { distance: 30, centerX: 0, width: 5.64, crossbarHeight: NaN },
      { distance: Infinity, centerX: 0, width: 5.64, crossbarHeight: 3.05 },
      { distance: -5, centerX: 0, width: 5.64, crossbarHeight: 3.05 },
      { distance: 30, centerX: 0, width: 0, crossbarHeight: 3.05 },
    ]) expect(isGood(f, goal)).toBe(false);
  });

  it('2000 random kicks: finite, bounded, no energy gain, consistent with the plane crossing', () => {
    const rng = mulberry32(99);
    const vmax = KICK.maxSpeed;
    for (let i = 0; i < 2000; i++) {
      const wind = { x: (rng() * 2 - 1) * 20, z: (rng() * 2 - 1) * 20 };
      const f = simulateKick(rng() * 1.4 - 0.2, rng() * 100 - 10, rng() * 3 - 1.5, wind);
      expect(allFinite(f)).toBeNull();
      expect(f.flightTime).toBeGreaterThan(0);
      expect(f.apex).toBeLessThanOrEqual((vmax * vmax) / (2 * KICK.gravity) + 1e-9);
      // wind acceleration is capped, so the landing spot is bounded by still-air range + 1/2 a t^2
      const tmax = (2 * vmax) / KICK.gravity;
      const windReach = 0.5 * KICK.windCoupling * KICK.maxWind * tmax * tmax;
      expect(Math.abs(f.range)).toBeLessThanOrEqual((vmax * vmax) / KICK.gravity + windReach + 1e-6);
      expect(Math.abs(f.drift)).toBeLessThanOrEqual((vmax * vmax) / KICK.gravity + windReach + 1e-6);
      const end = kickPosition(f, f.flightTime * 2);
      expect(end[1]).toBeCloseTo(0, 6);
      expect(end[2]).toBeCloseTo(f.range, 6);
      for (const t of [-5, NaN]) for (const v of kickPosition(f, t)) expect(Math.abs(v)).toBe(0);
      const d = 5 + rng() * 70;
      const c = kickAtDistance(f, d);
      if (c) {
        expect(c.t).toBeGreaterThan(0);
        expect(c.t).toBeLessThanOrEqual(f.flightTime + 1e-9);
        expect(c.y).toBeGreaterThanOrEqual(-1e-6);
        expect(f.vz * c.t + 0.5 * f.az * c.t * c.t).toBeCloseTo(d, 5);
      }
      const goal = { distance: d, centerX: 0, width: 5.64, crossbarHeight: 3.05 };
      const outcome = judgeKick(f, goal);
      expect(outcome === 'short').toBe(c === null);
    }
  });
});

// ---------------------------------------------------------------- tag
const tagConfig = (): TagConfig => {
  const g = generateBearTag(data, 7);
  if (!g.quest) throw new Error(g.reason);
  return g.config;
};
function startedTag(n = 3): { s: TagState; now: number; cfg: TagConfig } {
  const cfg = tagConfig();
  let s = createTagState(cfg);
  let now = T0;
  for (let i = 0; i < n; i++) s = tagStep(s, { t: 'join', id: `p${i}` }, now).state;
  s = tagStep(s, { t: 'start', by: 'p0' }, now).state;
  now += cfg.countdownMs;
  s = tagStep(s, { t: 'tick' }, now).state;
  expect(s.phase).toBe('playing');
  return { s, now, cfg };
}

describe('tagStep: hostile inputs', () => {
  it('a NaN / missing position is ignored and can never make a tag land', () => {
    let { s, now, cfg } = startedTag(2);
    const it = s.itId!;
    const other = s.players.find((p) => p.id !== it)!.id;
    const far: [number, number, number] = [cfg.bearPos[0] + 300, 0, cfg.bearPos[1] + 300];
    s = tagStep(s, { t: 'move', id: other, zone: 'ucla', p: far }, now).state;
    for (const bad of [[NaN, 0, 0], [0, NaN, 0], [0, 0, Infinity], [1, 2], null, 'x'] as never[]) {
      const r = tagStep(s, { t: 'move', id: it, zone: 'ucla', p: bad }, now);
      expect(r.state.players.find((p) => p.id === it)!.p).toBeNull();
      s = r.state;
    }
    now += cfg.itFreezeMs + 1;
    const claim = tagStep(s, { t: 'claim', by: it, target: other }, now);
    expect(claim.events).toEqual([{ t: 'rejected', id: it, reason: 'too far away' }]);
    expect(claim.state.itId).toBe(it);
  });

  it('a claim that arrives after the end time (before the next tick) does not change the result', () => {
    let { s, now, cfg } = startedTag(2);
    const it = s.itId!;
    const other = s.players.find((p) => p.id !== it)!.id;
    const at: [number, number, number] = [cfg.bearPos[0] + 50, 0, cfg.bearPos[1] + 50];
    s = tagStep(s, { t: 'move', id: it, zone: 'ucla', p: at }, now).state;
    s = tagStep(s, { t: 'move', id: other, zone: 'ucla', p: at }, now).state;
    const endsAt = s.phaseEndsAt;
    const late = tagStep(s, { t: 'claim', by: it, target: other }, endsAt + 400);
    expect(late.state.phase).toBe('ended');
    expect(late.events[0]).toMatchObject({ t: 'ended', reason: 'time' });
    expect(late.events.some((e) => e.t === 'tagged')).toBe(false);
    expect(late.state.ranking![0]!.id).toBe(other);
    expect(late.state.ranking!.find((r) => r.id === it)!.itMs).toBe(cfg.durationMs);
  });

  it('a non-finite clock is a no-op', () => {
    const { s } = startedTag(2);
    for (const bad of [NaN, Infinity, -Infinity]) {
      const r = tagStep(s, { t: 'tick' }, bad);
      expect(r.state).toBe(s);
      expect(r.events).toEqual([]);
    }
  });

  it('an ended lobby that empties out becomes joinable again', () => {
    let { s, now } = startedTag(2);
    s = tagStep(s, { t: 'leave', id: 'p1' }, now).state;
    expect(s.phase).toBe('ended');
    s = tagStep(s, { t: 'leave', id: 'p0' }, now).state;
    expect(s.phase).toBe('lobby');
    expect(s.hostId).toBeNull();
    const j = tagStep(s, { t: 'join', id: 'new' }, now + 5);
    expect(j.events).toEqual([{ t: 'joined', id: 'new' }, { t: 'host', id: 'new' }]);
  });

  it('fuzz: 8 seeds x 800 random inputs keep every invariant, never mutate the input, replay identically', () => {
    const cfg = tagConfig();
    const ids = ['a', 'b', 'c', 'd', 'e', 'ghost'];
    for (let seed = 0; seed < 8; seed++) {
      const run = (): { states: string; final: TagState } => {
        const rng = mulberry32(seed);
        let s = createTagState({ ...cfg, seed, maxPlayers: 4 });
        let now = T0;
        let playingSince = 0;
        const trace: string[] = [];
        for (let i = 0; i < 800; i++) {
          const r = rng();
          const id = ids[Math.floor(rng() * ids.length)]!;
          const other = ids[Math.floor(rng() * ids.length)]!;
          const dt = rng() < 0.02 ? Math.floor(rng() * 400_000) : rng() < 0.1 ? 0 : Math.floor(rng() * 1500);
          now += dt;
          let input: TagInput;
          if (r < 0.1) input = { t: 'join', id };
          else if (r < 0.14) input = { t: 'leave', id };
          else if (r < 0.2) input = { t: 'start', by: id };
          else if (r < 0.55) input = { t: 'move', id, zone: rng() < 0.9 ? 'ucla' : 'rosebowl', p: [cfg.bearPos[0] + (rng() * 2 - 1) * 6, rng() * 3, cfg.bearPos[1] + (rng() * 2 - 1) * 6] };
          else if (r < 0.8) input = { t: 'claim', by: id, target: other };
          else if (r < 0.97) input = { t: 'tick' };
          else input = { t: 'reset', by: id };
          const before = s.phase;
          const step = tagStep(deepFreeze(s), input, now);
          s = step.state;
          if (before !== 'playing' && s.phase === 'playing') playingSince = now;
          // invariants
          expect(allFinite(s)).toBeNull();
          expect(new Set(s.players.map((p) => p.id)).size).toBe(s.players.length);
          expect(s.players.length).toBeLessThanOrEqual(4);
          if (s.players.length > 0) expect(s.players.some((p) => p.id === s.hostId)).toBe(true); else expect(s.hostId).toBeNull();
          if (s.phase === 'playing') {
            expect(s.players.some((p) => p.id === s.itId)).toBe(true);
            expect(s.players.length).toBeGreaterThanOrEqual(cfg.minPlayers);
            expect(now).toBeLessThan(s.phaseEndsAt);
            expect(s.phaseEndsAt - playingSince).toBe(cfg.durationMs);
          } else {
            expect(s.itId).toBeNull();
          }
          if (s.phase === 'countdown') expect(s.players.length).toBeGreaterThanOrEqual(cfg.minPlayers);
          if (s.phase === 'ended') {
            expect(s.ranking).toBeDefined();
            expect(s.endReason).toBeDefined();
            // nobody can have been "it" for longer than the round lasted
            for (const p of s.players) { expect(p.itMs).toBeGreaterThanOrEqual(0); expect(p.itMs).toBeLessThanOrEqual(cfg.durationMs); }
            if (s.endReason === 'time') expect(s.players.reduce((a, p) => a + p.itMs, 0)).toBeLessThanOrEqual(cfg.durationMs);
          } else {
            expect(s.ranking).toBeUndefined();
          }
          for (const e of step.events) if (e.t === 'tagged') { expect(e.by).not.toBe(e.target); expect(s.itId).toBe(e.target); }
          trace.push(`${s.phase}:${s.itId}:${s.players.length}`);
        }
        return { states: trace.join('|'), final: s };
      };
      const a = run();
      const b = run();
      expect(a.states).toBe(b.states);
      expect(a.final).toEqual(b.final);
    }
  });
});

// ---------------------------------------------------------------- hide and seek
const hsConfig = (): HideSeekConfig => {
  const g = generateHideSeek(data, 3);
  if (!g.quest) throw new Error(g.reason);
  return g.config;
};

describe('hideSeekStep: hostile inputs', () => {
  it('slipping into a room after the count ended (before the tick) does not count as hidden', () => {
    const cfg = hsConfig();
    let s = createHideSeekState(cfg);
    for (const id of ['s', 'h1', 'h2']) s = hideSeekStep(s, { t: 'join', id }, T0).state;
    s = hideSeekStep(s, { t: 'start', by: 's', seekerId: 's' }, T0).state;
    s = hideSeekStep(s, { t: 'move', id: 'h1', interior: cfg.buildingId, room: cfg.classroomIds[0]! }, T0 + 1000).state;
    const lateMove = hideSeekStep(s, { t: 'move', id: 'h2', interior: cfg.buildingId, room: cfg.classroomIds[1]! }, T0 + cfg.hideMs + 300);
    expect(lateMove.state.phase).toBe('seeking');
    expect(lateMove.events[0]).toEqual({ t: 'seeking', endsAt: T0 + cfg.hideMs + cfg.seekMs, hiding: 1 });
    expect(lateMove.state.players.find((p) => p.id === 'h2')).toMatchObject({ found: true, foundReason: 'no-room' });
    expect(lateMove.state.players.find((p) => p.id === 'h1')).toMatchObject({ found: false, hideRoom: cfg.classroomIds[0] });
  });

  it('a claim after the seek clock ran out is rejected and the hiders keep their win', () => {
    const cfg = hsConfig();
    let s = createHideSeekState(cfg);
    for (const id of ['s', 'h1']) s = hideSeekStep(s, { t: 'join', id }, T0).state;
    s = hideSeekStep(s, { t: 'start', by: 's', seekerId: 's' }, T0).state;
    const room = cfg.classroomIds[0]!;
    s = hideSeekStep(s, { t: 'move', id: 'h1', interior: cfg.buildingId, room }, T0 + 1000).state;
    s = hideSeekStep(s, { t: 'tick' }, T0 + cfg.hideMs).state;
    s = hideSeekStep(s, { t: 'move', id: 's', interior: cfg.buildingId, room }, T0 + cfg.hideMs + 10).state;
    const late = hideSeekStep(s, { t: 'claim', by: 's', target: 'h1' }, T0 + cfg.hideMs + cfg.seekMs + 200);
    expect(late.state.phase).toBe('ended');
    expect(late.state.winner).toBe('hiders');
    expect(late.events.some((e) => e.t === 'found')).toBe(false);
    expect(late.events.at(-1)).toEqual({ t: 'rejected', id: 's', reason: 'no round is being played' });
  });

  it('non-finite clock is a no-op; an emptied ended lobby is joinable again', () => {
    const cfg = hsConfig();
    let s = createHideSeekState(cfg);
    for (const id of ['s', 'h1']) s = hideSeekStep(s, { t: 'join', id }, T0).state;
    s = hideSeekStep(s, { t: 'start', by: 's', seekerId: 's' }, T0).state;
    expect(hideSeekStep(s, { t: 'tick' }, NaN).state).toBe(s);
    s = hideSeekStep(s, { t: 'leave', id: 's' }, T0 + 5).state;
    expect(s.phase).toBe('ended');
    s = hideSeekStep(s, { t: 'leave', id: 'h1' }, T0 + 6).state;
    expect(s.phase).toBe('lobby');
    expect(hideSeekStep(s, { t: 'join', id: 'new' }, T0 + 7).state.hostId).toBe('new');
  });

  it('fuzz: 8 seeds x 800 random inputs keep every invariant, never mutate the input, replay identically', () => {
    const cfg = { ...hsConfig(), hideMs: 8000, seekMs: 20_000, maxPlayers: 4 };
    const ids = ['a', 'b', 'c', 'd', 'e', 'ghost'];
    const rooms = [...cfg.classroomIds.slice(0, 3), 'NOT-A-ROOM', null];
    for (let seed = 0; seed < 8; seed++) {
      const run = (): { trace: string; final: HideSeekState } => {
        const rng = mulberry32(seed + 1000);
        let s = createHideSeekState({ ...cfg, seed });
        let now = T0;
        const trace: string[] = [];
        for (let i = 0; i < 800; i++) {
          const r = rng();
          const id = ids[Math.floor(rng() * ids.length)]!;
          const other = ids[Math.floor(rng() * ids.length)]!;
          now += rng() < 0.02 ? Math.floor(rng() * 60_000) : rng() < 0.1 ? 0 : Math.floor(rng() * 800);
          let input: HideSeekInput;
          if (r < 0.1) input = { t: 'join', id };
          else if (r < 0.14) input = { t: 'leave', id };
          else if (r < 0.2) input = rng() < 0.5 ? { t: 'start', by: id } : { t: 'start', by: id, seekerId: other };
          else if (r < 0.5) { const room = rooms[Math.floor(rng() * rooms.length)]!; input = { t: 'move', id, interior: room === null ? null : cfg.buildingId, room }; }
          else if (r < 0.8) input = { t: 'claim', by: id, target: other };
          else if (r < 0.97) input = { t: 'tick' };
          else input = { t: 'reset', by: id };
          const step = hideSeekStep(deepFreeze(s), input, now);
          s = step.state;
          expect(allFinite(s)).toBeNull();
          expect(new Set(s.players.map((p) => p.id)).size).toBe(s.players.length);
          expect(s.players.length).toBeLessThanOrEqual(4);
          if (s.players.length > 0) expect(s.players.some((p) => p.id === s.hostId)).toBe(true); else expect(s.hostId).toBeNull();
          if (s.phase === 'hiding' || s.phase === 'seeking') {
            expect(now).toBeLessThan(s.phaseEndsAt);
            const seeker = s.players.filter((p) => p.role === 'seeker');
            expect(seeker.map((p) => p.id)).toEqual([s.seekerId]);
            const hid = s.players.filter((p) => p.role === 'hider');
            expect(hid.length).toBeGreaterThanOrEqual(1);
            if (s.phase === 'seeking') {
              expect(hid.some((h) => !h.found)).toBe(true);
              for (const h of hid) if (!h.found) { expect(cfg.classroomIds).toContain(h.hideRoom); expect(h.room).toBe(h.hideRoom); }
            }
            if (s.phase === 'hiding') for (const h of hid) expect(h.found).toBe(false);
          }
          if (s.phase === 'ended') { expect(s.winner).toBeDefined(); expect(s.endReason).toBeDefined(); } else { expect(s.winner).toBeUndefined(); }
          if (s.phase === 'lobby') for (const p of s.players) expect(p.role).toBeNull();
          for (const e of step.events) if (e.t === 'found' && e.reason === 'found') expect(e.id).not.toBe(s.seekerId);
          trace.push(`${s.phase}:${s.seekerId}:${s.players.filter((p) => p.found).length}`);
        }
        return { trace: trace.join('|'), final: s };
      };
      const a = run();
      const b = run();
      expect(a.trace).toBe(b.trace);
      expect(a.final).toEqual(b.final);
    }
  });
});

// ---------------------------------------------------------------- reducer
const SOLO: [string, (seed: number) => QuestPlan | null][] = [
  ['first-day', (s) => generateFirstDay(data, s).quest],
  ['photo-hunt', (s) => generatePhotoHunt(data, s).quest],
  ['finals-delivery', (s) => generateFinalsDelivery(data, s).quest],
  ['game-day', (s) => generateGameDay(data, s).quest],
  ['dorm-move-in', (s) => generateDormMoveIn(data, s).quest],
  ['swing-trials', (s) => generateSwingTrial(data, s).quest],
  ['landmark-tour', (s) => generateLandmarkTour(data, s).quest],
  ['tunnel-survey', (s) => generateTunnelSurvey(data, s).quest],
  ['bear-tag', (s) => generateBearTag(data, s).quest],
  ['hide-seek', (s) => generateHideSeek(data, s).quest],
];
const available = SOLO.filter(([, g]) => g(1) !== null);

describe('advanceQuest: hostile inputs', () => {
  it('has plans for at least the classroom-based quests', () => {
    expect(available.map(([n]) => n)).toEqual(expect.arrayContaining(['first-day', 'photo-hunt', 'swing-trials', 'landmark-tour']));
  });

  it('a non-finite clock changes nothing', () => {
    const inst = startQuest(generateFirstDay(data, 1).quest!, T0).instance;
    for (const bad of [NaN, Infinity, -Infinity]) {
      const r = advanceQuest(inst, nextEvent(inst), bad);
      expect(r.instance).toBe(inst);
      expect(r.effects).toEqual([]);
    }
  });

  it('a clock that jumps backwards never yields a negative time or a free medal-by-underflow', () => {
    const plan = generateSwingTrial(data, 4).quest!;
    let inst = startQuest(plan, T0).instance;
    inst = advanceQuest(inst, nextEvent(inst), T0 + 60_000).instance; // first ring at +60 s
    let fx = [] as ReturnType<typeof advanceQuest>['effects'];
    let guard = 0;
    while (inst.status === 'active' && guard++ < 50) { const r = advanceQuest(inst, nextEvent(inst), T0 + 1000); inst = r.instance; fx = r.effects; }
    expect(inst.status).toBe('completed');
    const done = fx.find((e) => e.t === 'complete');
    expect(done && done.t === 'complete' && done.ms).toBe(0);
    expect(inst.resultMs).toBe(0);
    const day = playThrough(startQuest(generateLandmarkTour(data, 1).quest!, T0).instance, T0, -1000);
    const dd = day.effects.find((e) => e.t === 'complete');
    expect(dd && dd.t === 'complete' && dd.ms).toBe(0);
  });

  it('degenerate objectives finish instead of trapping the player', () => {
    const base = { id: 'x', label: 'degenerate' };
    const place = { zone: 'ucla' as const, pos: [0, 0] as [number, number], radius: 5, label: 'p' };
    const point = { kind: 'point' as const, id: 'pt', place };
    const cases: QuestObjective[] = [
      { ...base, kind: 'kick-field-goal', kicks: [], needed: 3 },
      { ...base, kind: 'time-trial', checkpoints: [], zone: 'ucla', medals: { goldMs: 1, silverMs: 2, bronzeMs: 3 }, distance: 0 },
      { ...base, kind: 'tunnel-stamps', stampIds: [], needed: 5, places: {} },
      { ...base, kind: 'tunnel-stamps', stampIds: ['a'], needed: 0, places: {} },
      { ...base, kind: 'carry', item: { id: 'i', label: 'an i', plural: 'is' }, items: 0, pickup: point, dropoff: point },
      { ...base, kind: 'carry', item: { id: 'i', label: 'an i', plural: 'is' }, items: NaN, pickup: point, dropoff: point },
    ];
    for (const obj of cases) {
      const inst = startQuest({ questId: 'landmark-tour', seed: 0, title: 't', summary: 's', objectives: [obj] }, T0).instance;
      const r = advanceQuest(inst, { t: 'tick' }, T0 + 1000);
      expect(r.instance.status, obj.kind).toBe('completed');
      expect(r.effects.some((e) => e.t === 'complete')).toBe(true);
    }
    // a sheet that asks for more stamps than it lists finishes when every listed stamp is in
    const few: QuestObjective = { ...base, kind: 'tunnel-stamps', stampIds: ['a', 'b'], needed: 9, places: {} };
    let inst = startQuest({ questId: 'tunnel-survey', seed: 0, title: 't', summary: 's', objectives: [few] }, T0).instance;
    inst = advanceQuest(inst, { t: 'collected', stampKey: 'tunnel:a' }, T0 + 1).instance;
    expect(inst.status).toBe('active');
    inst = advanceQuest(inst, { t: 'collected', stampKey: 'tunnel:b' }, T0 + 2).instance;
    expect(inst.status).toBe('completed');
    // an empty plan is complete at once and inert afterwards
    const empty = startQuest({ questId: 'first-day', seed: 0, title: 't', summary: 's', objectives: [] }, T0);
    expect(empty.instance.status).toBe('completed');
    expect(advanceQuest(empty.instance, { t: 'tick' }, T0 + 5).effects).toEqual([]);
  });

  it('carrying is cleared from the avatar when a run is abandoned or times out mid-carry', () => {
    const plan = generateFinalsDelivery(data, 5).quest;
    if (!plan) return;
    let inst = startQuest(plan, T0).instance;
    inst = advanceQuest(inst, nextEvent(inst), T0 + 1000).instance;
    expect(inst.progress.carrying).toBe(1);
    expect(abandonQuest(inst, T0 + 2000).effects).toContainEqual({ t: 'carry', item: null, count: 0 });
    const out = advanceQuest(inst, { t: 'tick' }, T0 + plan.timeLimitMs! + 1);
    expect(out.instance.status).toBe('failed-timeout');
    expect(out.effects).toContainEqual({ t: 'carry', item: null, count: 0 });
    expect(out.effects.some((e) => e.t === 'reward' || e.t === 'complete')).toBe(false);
  });

  it('fuzz: random event storms on every quest never throw, never mutate, keep state sane and terminal states final', () => {
    const b0 = world.ucla.buildings[0]!.id;
    for (const [name, gen] of available) {
      for (let seed = 0; seed < 6; seed++) {
        const plan = deepFreeze(gen(seed)!);
        const rng = mulberry32(seed * 31 + 5);
        let inst = startQuest(plan, T0).instance;
        let now = T0;
        let lastIndex = 0;
        let lastScore = 0;
        let rewards = 0;
        let completes = 0;
        for (let i = 0; i < 300; i++) {
          const r = rng();
          now += rng() < 0.05 ? Math.floor(rng() * 600_000) : Math.floor(rng() * 3000);
          const obj = inst.objectives[Math.min(inst.index, inst.objectives.length - 1)]!;
          const place = 'place' in obj && obj.place ? obj.place : null;
          let ev: QuestEvent;
          if (r < 0.2 && inst.status === 'active') ev = nextEvent(inst);
          else if (r < 0.3) ev = { t: 'tick' };
          else if (r < 0.4) ev = { t: 'reached-point', zone: rng() < 0.8 ? 'ucla' : 'rosebowl', pos: place ? [place.pos[0] + (rng() * 2 - 1) * 30, place.pos[1] + (rng() * 2 - 1) * 30] : [rng() * 100, rng() * 100], agl: rng() * 60 };
          else if (r < 0.45) ev = { t: 'reached-point', zone: 'ucla', pos: [NaN, NaN] };
          else if (r < 0.5) ev = { t: 'entered-building', buildingId: b0 };
          else if (r < 0.55) ev = { t: 'entered-room', classroomId: 'NOPE-1' };
          else if (r < 0.6) ev = { t: 'entered-dorm-room', dormId: 'nope', room: ' 1 0 1 ' };
          else if (r < 0.65) ev = { t: 'kicked', power: rng() * 3 - 1, angle: rng() < 0.2 ? NaN : rng() * 90, aimX: rng() * 4 - 2 };
          else if (r < 0.7) ev = { t: 'checkpoint', index: Math.floor(rng() * 14) - 1 };
          else if (r < 0.75) ev = { t: 'collected', stampKey: rng() < 0.5 ? 'tunnel:' : 'garbage' };
          else if (r < 0.8) ev = { t: 'interacted', targetId: rng() < 0.5 ? 'cart' : 'nothing' };
          else if (r < 0.85) ev = { t: 'skip' };
          else if (r < 0.9) ev = { t: 'tagged', targetId: 'x' };
          else if (r < 0.93) ev = { t: 'match-ended', outcome: 'draw', points: rng() < 0.5 ? NaN : -50 };
          else if (r < 0.96) ev = { t: 'reached-section', sectionId: 'zzz' };
          else if (r < 0.98) ev = { t: 'reached-poi', poiId: 'nope' };
          else ev = { t: 'entered-zone', zone: 'ucla' };
          const before = deepFreeze(inst);
          const step = advanceQuest(before, ev, now);
          const next = step.instance;
          if (before.status !== 'active') { expect(next).toBe(before); expect(step.effects).toEqual([]); }
          expect(allFinite(next), `${name} seed ${seed} ${ev.t}`).toBeNull();
          expect(next.index).toBeGreaterThanOrEqual(lastIndex);
          expect(next.index).toBeLessThanOrEqual(next.objectives.length);
          expect(next.score).toBeGreaterThanOrEqual(lastScore);
          expect(next.status === 'completed').toBe(next.index === next.objectives.length);
          expect(next.progress.carrying).toBeGreaterThanOrEqual(0);
          for (const fx of step.effects) {
            expect(QUEST_EFFECT_KINDS).toContain(fx.t);
            if (fx.t === 'reward') rewards++;
            if (fx.t === 'complete') { completes++; expect(fx.ms).toBeGreaterThanOrEqual(0); expect(Number.isFinite(fx.score)).toBe(true); }
          }
          lastIndex = next.index;
          lastScore = next.score;
          inst = next;
        }
        expect(completes).toBeLessThanOrEqual(1);
        expect(rewards).toBeLessThanOrEqual(2);
        if (inst.status !== 'completed') expect(rewards).toBe(0);
      }
    }
  });

  it('wrong-order and replayed progress events cannot skip ahead', () => {
    const plan = generateSwingTrial(data, 9).quest!;
    const obj = plan.objectives[0]!;
    if (obj.kind !== 'time-trial') throw new Error('expected a time trial');
    let inst = startQuest(plan, T0).instance;
    const last = obj.checkpoints.length - 1;
    inst = advanceQuest(inst, { t: 'checkpoint', index: last }, T0 + 1).instance;
    inst = advanceQuest(inst, { t: 'reached-point', zone: 'ucla', pos: obj.checkpoints[last]!.pos, agl: obj.checkpoints[last]!.y }, T0 + 2).instance;
    expect(inst.progress.checkpoint).toBe(0);
    // right spot on the ground far below a rooftop ring does not count when agl is reported
    const high = obj.checkpoints.findIndex((c) => c.y >= 25);
    if (high === 0) {
      inst = advanceQuest(inst, { t: 'reached-point', zone: 'ucla', pos: obj.checkpoints[0]!.pos, agl: 0 }, T0 + 3).instance;
      expect(inst.progress.checkpoint).toBe(0);
    }
    inst = advanceQuest(inst, { t: 'checkpoint', index: 0 }, T0 + 4).instance;
    inst = advanceQuest(inst, { t: 'checkpoint', index: 0 }, T0 + 5).instance;
    expect(inst.progress.checkpoint).toBe(1);
    // wrong zone at the right coordinates
    inst = advanceQuest(inst, { t: 'reached-point', zone: 'rosebowl', pos: obj.checkpoints[1]!.pos, agl: obj.checkpoints[1]!.y }, T0 + 6).instance;
    expect(inst.progress.checkpoint).toBe(1);
  });
});

describe('reviveQuestInstance (persisted runs)', () => {
  it('accepts every real instance at every step after a JSON round trip', () => {
    for (const [name, gen] of available) {
      let inst = startQuest(gen(2)!, T0).instance;
      let now = T0;
      let guard = 0;
      for (;;) {
        const revived = reviveQuestInstance(JSON.parse(JSON.stringify(inst)));
        expect(revived, name).toEqual(inst);
        if (inst.status !== 'active' || guard++ > 200) break;
        now += 1000;
        inst = advanceQuest(revived!, nextEvent(revived!), now).instance;
      }
      expect(inst.status).toBe('completed');
    }
  });

  it('rejects junk and stale shapes instead of letting advanceQuest crash on them', () => {
    const good = JSON.parse(JSON.stringify(startQuest(generateFirstDay(data, 1).quest!, T0).instance)) as QuestInstance & Record<string, unknown>;
    expect(reviveQuestInstance(good)).not.toBeNull();
    const broken: unknown[] = [
      null, undefined, 5, 'x', [], {},
      { ...good, questId: 'not-a-quest' },
      { ...good, status: 'locked' },
      { ...good, objectives: 'no' },
      { ...good, objectives: [{ kind: 'unlock-door', label: 'x' }] },
      { ...good, index: 99 },
      { ...good, index: -1 },
      { ...good, index: 1.5 },
      { ...good, progress: undefined },
      { ...good, progress: { ...good.progress, collected: undefined } },
      { ...good, progress: { ...good.progress, collected: [1] } },
      { ...good, progress: { ...good.progress, carrying: '1' } },
      { ...good, startedAt: null },
      { ...good, score: 'lots' },
      { ...good, deadline: 'soon' },
      { ...good, mastery: 1 },
      { ...good, status: 'active', index: good.objectives.length },
    ];
    for (const b of broken) expect(reviveQuestInstance(b)).toBeNull();
  });
});

// ---------------------------------------------------------------- generators
describe('generators: hostile options and solvability', () => {
  it('junk numeric options fall back to sane plans (never NaN-sized, never empty)', () => {
    for (const junk of [NaN, Infinity, -Infinity, -3, 0, 1e9, 2.7]) {
      const fd = generateFirstDay(data, 1, { stops: junk, generosity: junk, startPos: [junk, NaN] }).quest!;
      expect(fd.objectives.length).toBeGreaterThanOrEqual(2);
      expect(fd.objectives.length).toBeLessThanOrEqual(8);
      expect(allFinite(fd)).toBeNull();
      for (const o of fd.objectives) expect(o.timeLimitMs).toBeGreaterThanOrEqual(150_000);
      const del = generateFinalsDelivery(data, 1, { deliveries: junk, generosity: junk }).quest;
      if (del) { expect(del.objectives.length).toBeGreaterThanOrEqual(1); expect(del.objectives.length).toBeLessThanOrEqual(6); expect(allFinite(del)).toBeNull(); expect(del.timeLimitMs).toBeGreaterThan(90_000); }
      const gd = generateGameDay(data, 1, { kicks: junk }).quest;
      if (gd) { const k = gd.objectives[2]!; expect(k.kind === 'kick-field-goal' && k.kicks.length >= 1 && k.kicks.length <= 8 && k.needed >= 1 && k.needed <= k.kicks.length).toBe(true); expect(allFinite(gd)).toBeNull(); }
      const mv = generateDormMoveIn(data, 1, { boxes: junk, maxRoomIndex: junk }).quest;
      if (mv) { const c = mv.objectives[0]!; expect(c.kind === 'carry' && c.items >= 1 && c.items <= 8).toBe(true); }
      const ts = generateTunnelSurvey(data, 1, { needed: junk, extra: junk }).quest;
      if (ts) { const o = ts.objectives[0]!; expect(o.kind === 'tunnel-stamps' && o.needed >= 1 && o.needed <= o.stampIds.length && o.stampIds.length >= 1).toBe(true); }
      const hs = generateHideSeek(data, 1, { minRooms: junk });
      if (hs.quest) expect(hs.config.classroomIds.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('photo-hunt hint delays must be ordered and finite, otherwise the defaults are used', () => {
    const dflt = generatePhotoHunt(data, 3).quest!.objectives[0]!;
    if (dflt.kind !== 'photo-identify') throw new Error('expected photo-identify');
    for (const bad of [[300_000, 10, 20], [NaN, 1, 2], [-1, 5, 9], [1, 2]] as never[]) {
      const o = generatePhotoHunt(data, 3, { hintDelaysMs: bad }).quest!.objectives[0]!;
      expect(o.kind === 'photo-identify' && o.hints).toEqual(dflt.hints);
    }
    const ok = generatePhotoHunt(data, 3, { hintDelaysMs: [0, 0, 5] }).quest!.objectives[0]!;
    expect(ok.kind === 'photo-identify' && ok.hints.map((h) => h.afterMs)).toEqual([0, 0, 5]);
    expect(dflt.hints.map((h) => h.level)).toEqual(['area', 'building', 'floor']);
  });

  it('generators never mutate the data they are given (deep-frozen world, 25 seeds)', () => {
    const frozen = deepFreeze(questDataFromFiles({
      ucla: JSON.parse(JSON.stringify(world.ucla)), rosebowl: world.rosebowl ? JSON.parse(JSON.stringify(world.rosebowl)) : null,
      classrooms: JSON.parse(JSON.stringify(world.classrooms)), dorms: world.dorms ? JSON.parse(JSON.stringify(world.dorms)) : null,
      // the same inputs as helpers.loadWorld() gives `data` (facts supply the landmark plaque texts)
      facts: world.facts ? JSON.parse(JSON.stringify(world.facts)) : null,
      pois: world.pois ? JSON.parse(JSON.stringify(world.pois)) : null, tunnels: world.tunnels ? JSON.parse(JSON.stringify(world.tunnels)) : null,
      ...(data.seatSections ? { seatSections: JSON.parse(JSON.stringify(data.seatSections)) } : {}),
    }));
    for (let seed = 0; seed < 25; seed++) {
      for (const g of [generateFirstDay, generatePhotoHunt, generateFinalsDelivery, generateGameDay, generateDormMoveIn, generateSwingTrial, generateLandmarkTour, generateTunnelSurvey, generateBearTag, generateHideSeek]) {
        const a = g(frozen, seed);
        const b = g(data, seed);
        // a TypeError from writing to frozen data would surface as { quest: null, reason }
        expect(a.quest === null ? a.reason : null, g.name).toBe(b.quest === null ? b.reason : null);
        expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      }
    }
  });

  it('time-trial rings are never inside a solid building: every ring clears every roof it touches', () => {
    const ucla = data.zones.ucla!;
    let lifted = 0;
    for (let seed = 0; seed < 200; seed++) {
      const o = generateSwingTrial(data, seed).quest!.objectives[0]!;
      if (o.kind !== 'time-trial') throw new Error('expected a time trial');
      for (const c of o.checkpoints) {
        const roof = roofHeightAt(ucla, c.pos, c.radius);
        expect(c.y, `seed ${seed} ring at ${c.pos.join(',')}`).toBeGreaterThanOrEqual(Math.round(roof + 6) - 1);
        if (roof > 0) lifted++;
      }
    }
    expect(lifted).toBeGreaterThan(100); // the check is not vacuous: plenty of rings do sit over buildings
    // independent check of roofHeightAt itself: a building centroid inside its own outline reports >= its height
    let checked = 0;
    for (const b of world.ucla.buildings.slice(0, 300)) {
      if (b.height > 0 && roofHeightAt(ucla, b.footprint[0]!, 0.5) >= b.height) checked++;
    }
    expect(checked).toBeGreaterThan(290);
    expect(roofHeightAt(ucla, [ucla.bounds.minX - 500, ucla.bounds.minZ - 500], 10)).toBe(0);
    // footprint-less summaries still work (centroid fallback)
    expect(roofHeightAt({ buildings: [{ id: 'b', centroid: [0, 0], entrances: [], height: 20 }] }, [10, 10], 5)).toBe(20);
    expect(roofHeightAt({ buildings: [{ id: 'b', centroid: [0, 0], entrances: [], height: 20 }] }, [100, 10], 5)).toBe(0);
  });

  it('dorm move-in: the default room number is one every generated floor has (x01..x04), on a real floor', () => {
    if (!world.dorms) return;
    const byId = new Map(world.dorms.dorms.map((d) => [d.id, d]));
    for (let seed = 0; seed < 200; seed++) {
      const q = generateDormMoveIn(data, seed).quest!;
      const o = q.objectives[0]!;
      if (o.kind !== 'carry' || o.dropoff.kind !== 'dorm-room') throw new Error('expected a dorm carry');
      const dorm = byId.get(o.dropoff.dormId)!;
      const n = parseInt(o.dropoff.room, 10);
      expect(o.dropoff.floor).toBeGreaterThanOrEqual(1);
      expect(o.dropoff.floor).toBeLessThanOrEqual(dorm.floors);
      expect(Math.floor(n / 100)).toBe(o.dropoff.floor);
      expect(n % 100).toBeGreaterThanOrEqual(1);
      expect(n % 100).toBeLessThanOrEqual(4);
    }
    // an integrator-supplied room list wins, and junk entries in it are ignored
    const q = generateDormMoveIn(data, 1, { roomNumbers: () => [null as never, { room: '', floor: 1 }, { room: 'B12', floor: 2 }] }).quest!;
    const o = q.objectives[0]!;
    expect(o.kind === 'carry' && o.dropoff.kind === 'dorm-room' && o.dropoff.room).toBe('B12');
  });

  it('weird seeds are still deterministic and valid', () => {
    for (const seed of [NaN, Infinity, -1, 1.5, 2 ** 32 + 1, 2 ** 53, -(2 ** 31)]) {
      for (const [, gen] of available) {
        const a = gen(seed);
        expect(a).not.toBeNull();
        expect(JSON.stringify(a)).toBe(JSON.stringify(gen(seed)));
      }
    }
  });
});

// ---------------------------------------------------------------- rules that real data alone cannot prove
describe('rules checked on synthetic worlds (the real files never exercise them)', () => {
  const bounds = { minX: -500, maxX: 500, minZ: -500, maxZ: 500 };
  const bld = (id: string, x: number, name?: string, kind?: string) => ({ id, ...(name ? { name } : {}), ...(kind ? { kind } : {}), centroid: [x, 0] as [number, number], entrances: [[x, 10] as [number, number]], height: 12 });
  const room = (id: string, buildingId: string, extra: Record<string, unknown> = {}) => ({
    id, buildingCode: 'XX', buildingName: `Hall ${buildingId}`, room: id.split('-')[1]!, floor: 1, features: [], photos: [`photos/${id}.webp`],
    generalAssignment: true, osmBuildingId: buildingId, ...extra,
  });

  it('a classroom flagged off-campus is never used, even when it also names an on-campus building', () => {
    const d = {
      zones: { ucla: { id: 'ucla' as const, bounds, buildings: [bld('a', 0, 'A'), bld('b', 40, 'B'), bld('c', 80, 'C'), bld('d', 120, 'D'), bld('e', 160, 'E')], busStops: [] } },
      classrooms: [room('A-1', 'a'), room('B-1', 'b'), room('C-1', 'c'), room('D-1', 'd'), room('E-1', 'e', { offCampusId: 'clark' }), room('E-2', 'e', { offCampusId: 'clark' })],
    };
    for (let seed = 0; seed < 60; seed++) {
      const fd = generateFirstDay(d, seed).quest!;
      for (const o of fd.objectives) expect(o.kind === 'enter-classroom' && o.buildingId).not.toBe('e');
      const ph = generatePhotoHunt(d, seed).quest!.objectives[0]!;
      expect(ph.kind === 'photo-identify' && ph.buildingId).not.toBe('e');
    }
    expect(generateFirstDay(d, 1, { stops: 5 }).quest).toBeNull(); // only 4 usable buildings
    expect(generateHideSeek(d, 1, { buildingId: 'e', minRooms: 2 }).quest).toBeNull();
  });

  it('a delivery never ends in the building it was picked up in, however close the buildings are', () => {
    const d = {
      zones: { ucla: { id: 'ucla' as const, bounds, buildings: [bld('a', 0, 'A'), bld('b', 30, 'B')], busStops: [] } },
      classrooms: [room('A-1', 'a'), room('A-2', 'a'), room('A-3', 'a'), room('A-4', 'a'), room('B-1', 'b')],
      pois: [{ id: 'node/1', kind: 'cafe' as const, name: 'Counter', zone: 'ucla' as const, pos: [0, 5] as [number, number], buildingId: 'a' }],
    };
    for (let seed = 0; seed < 60; seed++) {
      const q = generateFinalsDelivery(d, seed).quest!;
      expect(q.objectives).toHaveLength(1);
      const o = q.objectives[0]!;
      expect(o.kind === 'carry' && o.dropoff.kind === 'classroom' && o.dropoff.classroomId).toBe('B-1');
    }
    // with every classroom inside the pickup building there is nowhere to deliver: null + reason, no throw
    const same = { ...d, classrooms: d.classrooms.filter((c) => c.osmBuildingId === 'a'), zones: { ucla: { ...d.zones.ucla, buildings: [bld('a', 0, 'A'), bld('b', 30, 'B')] } } };
    const r = generateFinalsDelivery(same, 1);
    expect(r.quest).toBeNull();
    expect(r.reason).toMatch(/finals-delivery/);
  });

  it('only named, whole buildings get a building stamp (no anonymous sheds, no building parts)', async () => {
    const { buildStampBook, stampKey } = await import('../../../shared/quests.ts');
    const book = buildStampBook({ zones: { ucla: { id: 'ucla', bounds, buildings: [bld('a', 0, 'A'), bld('anon', 40), bld('part', 80, 'Tower', 'part')], busStops: [] } }, classrooms: [] });
    expect(book.keys.building).toEqual([stampKey('building', 'a')]);
    const real = buildStampBook(data);
    const named = new Set([...world.ucla.buildings, ...(world.rosebowl?.buildings ?? [])].filter((b) => b.name && (b.kind as string) !== 'part').map((b) => stampKey('building', b.id)));
    expect(new Set(real.keys.building)).toEqual(named);
  });
});
