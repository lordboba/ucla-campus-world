import { describe, expect, it } from 'vitest';
import {
  TAG_SLACK_M, createHideSeekState, createTagState, generateBearTag, generateHideSeek, hideSeekOutcomeFor, hideSeekStep,
  hideSeekViewFor, isTagSafe, tagOutcomeFor, tagStep, mulberry32 } from '../../../shared/quests.ts';
import type { HideSeekConfig, HideSeekEvent, HideSeekInput, HideSeekState, TagConfig, TagEvent, TagInput, TagState } from '../../../shared/quests.ts';
import { allFinite, deepFreeze, loadWorld } from './helpers.ts';

const data = loadWorld().data;
const T0 = 1_000_000;

// ------------------------------------------------------------------ tag
const tagGen = generateBearTag(data, 77);
if (!tagGen.quest) throw new Error(tagGen.reason);
const TC: TagConfig = tagGen.config;
const BEAR: [number, number, number] = [TC.bearPos[0], 0, TC.bearPos[1]];
const at = (dx: number, dz = 0): [number, number, number] => [BEAR[0] + dx, 0, BEAR[2] + dz];

class TagSim {
  s: TagState;
  log: TagEvent[] = [];
  constructor(cfg: TagConfig = TC) { this.s = createTagState(cfg); }
  do(input: TagInput, now: number): TagEvent[] {
    const before = JSON.stringify(this.s);
    const r = tagStep(this.s, input, now);
    expect(JSON.stringify(this.s)).toBe(before); // pure: input state untouched
    this.s = r.state;
    this.log.push(...r.events);
    return r.events;
  }
  /** Lobby of n players (p1..pn), started and past the countdown. Everyone is placed far apart, 50 m+ from the Bear. */
  static playing(n: number, cfg: TagConfig = TC): TagSim {
    const sim = new TagSim(cfg);
    for (let i = 1; i <= n; i++) sim.do({ t: 'join', id: `p${i}` }, T0);
    sim.do({ t: 'start', by: 'p1' }, T0);
    for (let i = 1; i <= n; i++) sim.do({ t: 'move', id: `p${i}`, zone: 'ucla', p: at(50 + i * 20) }, T0 + 10);
    sim.do({ t: 'tick' }, T0 + cfg.countdownMs);
    expect(sim.s.phase).toBe('playing');
    return sim;
  }
  get it(): string { return this.s.itId!; }
  runner(): string { return this.s.players.find((p) => p.id !== this.s.itId)!.id; }
  posOf(id: string): [number, number, number] { return this.s.players.find((p) => p.id === id)!.p!; }
}

describe('tagStep: lobby', () => {
  it('first player hosts; only the host can start; needs two players', () => {
    const sim = new TagSim();
    expect(sim.do({ t: 'join', id: 'a' }, T0)).toEqual([{ t: 'joined', id: 'a' }, { t: 'host', id: 'a' }]);
    expect(sim.do({ t: 'join', id: 'a' }, T0)).toEqual([]);                       // duplicate join is a no-op
    expect(sim.do({ t: 'start', by: 'a' }, T0)[0]).toMatchObject({ t: 'rejected', id: 'a' });
    sim.do({ t: 'join', id: 'b' }, T0);
    expect(sim.do({ t: 'start', by: 'b' }, T0)[0]).toMatchObject({ t: 'rejected', reason: 'only the host can start' });
    expect(sim.do({ t: 'start', by: 'a' }, T0)).toEqual([{ t: 'countdown', endsAt: T0 + TC.countdownMs }]);
    expect(sim.do({ t: 'join', id: 'c' }, T0 + 1)[0]).toMatchObject({ t: 'rejected', id: 'c' }); // no joining mid-round
    expect(sim.do({ t: 'tick' }, T0 + TC.countdownMs - 1)).toEqual([]);
    const started = sim.do({ t: 'tick' }, T0 + TC.countdownMs);
    expect(started[0]).toMatchObject({ t: 'started', endsAt: T0 + TC.countdownMs + TC.durationMs });
    expect(['a', 'b']).toContain(sim.s.itId);
  });
  it('lobby is capped and the host role passes on when the host leaves', () => {
    const sim = new TagSim({ ...TC, maxPlayers: 3 });
    for (const id of ['a', 'b', 'c']) sim.do({ t: 'join', id }, T0);
    expect(sim.do({ t: 'join', id: 'd' }, T0)[0]).toMatchObject({ t: 'rejected', reason: 'the lobby is full' });
    expect(sim.do({ t: 'leave', id: 'a' }, T0)).toEqual([{ t: 'left', id: 'a' }, { t: 'host', id: 'b' }]);
    sim.do({ t: 'leave', id: 'b' }, T0);
    sim.do({ t: 'leave', id: 'c' }, T0);
    expect(sim.s.hostId).toBeNull();
    expect(sim.s.players).toEqual([]);
    expect(sim.do({ t: 'leave', id: 'zz' }, T0)).toEqual([]);
  });
  it('who starts as "it" depends only on the seed', () => {
    const pickFor = (seed: number): string => TagSim.playing(5, { ...TC, seed }).it;
    expect(pickFor(1)).toBe(pickFor(1));
    expect(new Set(Array.from({ length: 40 }, (_, i) => pickFor(i))).size).toBe(5);
  });
});

describe('tagStep: tagging', () => {
  it('a tag needs to be made by "it", in reach, after the freeze', () => {
    const sim = TagSim.playing(3);
    const it0 = sim.it, runner = sim.runner();
    const t = T0 + TC.countdownMs;
    expect(sim.do({ t: 'claim', by: runner, target: it0 }, t + 5000)[0]).toMatchObject({ t: 'rejected', reason: 'you are not "it"' });
    expect(sim.do({ t: 'claim', by: it0, target: it0 }, t + 5000)[0]).toMatchObject({ t: 'rejected' });
    expect(sim.do({ t: 'claim', by: it0, target: 'ghost' }, t + 5000)[0]).toMatchObject({ t: 'rejected' });
    expect(sim.do({ t: 'claim', by: it0, target: runner }, t + 5000)[0]).toMatchObject({ t: 'rejected', reason: 'too far away' });
    const rp = sim.posOf(runner);
    sim.do({ t: 'move', id: it0, zone: 'ucla', p: [rp[0] + TC.tagRadius + TAG_SLACK_M + 0.2, rp[1], rp[2]] }, t + 100);
    expect(sim.do({ t: 'claim', by: it0, target: runner }, t + 5000)[0]).toMatchObject({ t: 'rejected', reason: 'too far away' });
    sim.do({ t: 'move', id: it0, zone: 'ucla', p: [rp[0] + 1, rp[1] + 30, rp[2]] }, t + 100);    // right above, 30 m up: no
    expect(sim.do({ t: 'claim', by: it0, target: runner }, t + 5000)[0]).toMatchObject({ t: 'rejected' });
    sim.do({ t: 'move', id: it0, zone: 'rosebowl', p: [rp[0] + 1, rp[1], rp[2]] }, t + 100);    // other zone: no
    expect(sim.do({ t: 'claim', by: it0, target: runner }, t + 5000)[0]).toMatchObject({ t: 'rejected' });
    sim.do({ t: 'move', id: it0, zone: 'ucla', p: [rp[0] + 1, rp[1], rp[2]] }, t + 100);
    expect(sim.do({ t: 'claim', by: it0, target: runner }, t + TC.itFreezeMs - 1)[0]).toMatchObject({ t: 'rejected', reason: 'count to three first' });
    const ok = sim.do({ t: 'claim', by: it0, target: runner }, t + 5000);
    expect(ok).toEqual([{ t: 'tagged', by: it0, target: runner }, { t: 'it-changed', itId: runner, reason: 'tag' }]);
    expect(sim.it).toBe(runner);
    expect(sim.s.players.find((p) => p.id === it0)).toMatchObject({ itMs: 5000, tagsMade: 1 });
    // no instant tag-back: the new "it" is frozen
    expect(sim.do({ t: 'claim', by: runner, target: it0 }, t + 5000 + TC.itFreezeMs - 1)[0]).toMatchObject({ t: 'rejected', reason: 'count to three first' });
    expect(sim.do({ t: 'claim', by: runner, target: it0 }, t + 5000 + TC.itFreezeMs)[0]).toMatchObject({ t: 'tagged' });
  });
  it('the plinth is safe for exactly 5 s, then needs a cooldown', () => {
    const sim = TagSim.playing(2);
    const it0 = sim.it, runner = sim.runner();
    const t = T0 + TC.countdownMs + 10_000;
    const safe = sim.do({ t: 'move', id: runner, zone: 'ucla', p: at(1) }, t);
    expect(safe).toEqual([{ t: 'safe', id: runner, until: t + 5000 }]);
    sim.do({ t: 'move', id: it0, zone: 'ucla', p: at(2) }, t);                 // "it" on the plinth is never safe
    expect(sim.log.filter((e) => e.t === 'safe')).toHaveLength(1);
    expect(isTagSafe(sim.s, runner, t + 4999)).toBe(true);
    expect(isTagSafe(sim.s, it0, t + 1)).toBe(false);
    expect(sim.do({ t: 'claim', by: it0, target: runner }, t + 4999)[0]).toMatchObject({ t: 'rejected', reason: 'they are safe on the plinth' });
    expect(sim.do({ t: 'move', id: runner, zone: 'ucla', p: at(1.2) }, t + 2000)).toEqual([]); // standing there does not extend it
    expect(isTagSafe(sim.s, runner, t + 5000)).toBe(false);
    expect(sim.do({ t: 'claim', by: it0, target: runner }, t + 5000)[0]).toMatchObject({ t: 'tagged' });
  });
  it('stepping off the plinth ends safety early; safety returns only after the cooldown', () => {
    const sim = TagSim.playing(2);
    const it0 = sim.it, runner = sim.runner();
    const t = T0 + TC.countdownMs + 10_000;
    sim.do({ t: 'move', id: runner, zone: 'ucla', p: at(1) }, t);
    sim.do({ t: 'move', id: runner, zone: 'ucla', p: at(TC.plinthRadius + 1) }, t + 1000);
    expect(isTagSafe(sim.s, runner, t + 1001)).toBe(false);
    expect(sim.do({ t: 'move', id: runner, zone: 'ucla', p: at(1) }, t + 5000 + TC.safeCooldownMs - 1)).toEqual([]);
    expect(sim.do({ t: 'move', id: runner, zone: 'ucla', p: at(1) }, t + 5000 + TC.safeCooldownMs)[0]).toMatchObject({ t: 'safe' });
    sim.do({ t: 'move', id: it0, zone: 'ucla', p: at(1.5) }, t + 5000 + TC.safeCooldownMs);
    expect(sim.do({ t: 'claim', by: it0, target: runner }, t + 5000 + TC.safeCooldownMs + 1)[0]).toMatchObject({ t: 'rejected' });
  });
});

describe('tagStep: ending, disconnects, results', () => {
  it('time runs out: least time as "it" wins', () => {
    const sim = TagSim.playing(3);
    const start = T0 + TC.countdownMs;
    const it0 = sim.it, runner = sim.runner();
    const third = sim.s.players.find((p) => p.id !== it0 && p.id !== runner)!.id;
    const rp = sim.posOf(runner);
    sim.do({ t: 'move', id: it0, zone: 'ucla', p: [rp[0] + 1, 0, rp[2]] }, start + 100);
    sim.do({ t: 'claim', by: it0, target: runner }, start + 60_000);
    expect(sim.do({ t: 'tick' }, start + TC.durationMs - 1)).toEqual([]);
    const ended = sim.do({ t: 'tick' }, start + TC.durationMs + 700);   // a late tick still ends at the scheduled time
    expect(ended).toHaveLength(1);
    expect(sim.s.phase).toBe('ended');
    expect(sim.s.ranking!.map((r) => r.id)).toEqual([third, it0, runner]);
    expect(sim.s.ranking!.map((r) => r.itMs)).toEqual([0, 60_000, TC.durationMs - 60_000]);
    expect(tagOutcomeFor(sim.s, third)).toEqual({ outcome: 'win', points: 150 });
    expect(tagOutcomeFor(sim.s, it0)).toEqual({ outcome: 'loss', points: 60 });
    expect(tagOutcomeFor(sim.s, runner).outcome).toBe('loss');
    expect(tagOutcomeFor(sim.s, 'ghost').outcome).toBe('cancelled');
    // claims after the end are rejected, ticks are quiet
    expect(sim.do({ t: 'claim', by: runner, target: it0 }, start + TC.durationMs + 800)[0]).toMatchObject({ t: 'rejected' });
    expect(sim.do({ t: 'tick' }, start + TC.durationMs + 900)).toEqual([]);
    // host can reset to the lobby with the same players and clean stats
    expect(sim.do({ t: 'reset', by: 'p2' }, start + TC.durationMs + 1000)).toEqual([]);
    expect(sim.s.phase).toBe('ended');
    sim.do({ t: 'reset', by: 'p1' }, start + TC.durationMs + 1000);
    expect(sim.s.phase).toBe('lobby');
    expect(sim.s.players.map((p) => p.itMs + p.tagsMade + p.timesTagged)).toEqual([0, 0, 0]);
    expect(sim.do({ t: 'start', by: 'p1' }, start + TC.durationMs + 2000)[0]).toMatchObject({ t: 'countdown' });
  });
  it('"it" disconnects: a remaining player becomes "it" and the stint is closed', () => {
    const sim = TagSim.playing(4);
    const it0 = sim.it;
    const t = T0 + TC.countdownMs + 20_000;
    const ev = sim.do({ t: 'leave', id: it0 }, t);
    expect(ev.map((e) => e.t)).toEqual(it0 === 'p1' ? ['left', 'host', 'it-changed'] : ['left', 'it-changed']);
    expect(sim.s.players.map((p) => p.id)).not.toContain(it0);
    expect(sim.s.players.map((p) => p.id)).toContain(sim.it);
    expect(sim.s.itSince).toBe(t);
    expect(sim.s.itFrozenUntil).toBe(t + TC.itFreezeMs);
    expect(sim.s.phase).toBe('playing');
  });
  it('a runner disconnecting keeps the round going while two remain; below two it is cancelled', () => {
    const sim = TagSim.playing(3);
    const runner = sim.runner();
    sim.do({ t: 'leave', id: runner }, T0 + TC.countdownMs + 1000);
    expect(sim.s.phase).toBe('playing');
    const last = sim.runner();
    const ev = sim.do({ t: 'leave', id: last }, T0 + TC.countdownMs + 2000);
    expect(ev[ev.length - 1]).toMatchObject({ t: 'ended', reason: 'not-enough-players' });
    expect(sim.s.phase).toBe('ended');
    expect(tagOutcomeFor(sim.s, sim.s.players[0]!.id)).toEqual({ outcome: 'cancelled', points: 0 });
  });
  it('a leave during the countdown that drops below two cancels cleanly', () => {
    const sim = new TagSim();
    sim.do({ t: 'join', id: 'a' }, T0);
    sim.do({ t: 'join', id: 'b' }, T0);
    sim.do({ t: 'start', by: 'a' }, T0);
    const ev = sim.do({ t: 'leave', id: 'b' }, T0 + 100);
    expect(ev[ev.length - 1]).toMatchObject({ t: 'ended', reason: 'not-enough-players' });
    expect(sim.do({ t: 'tick' }, T0 + TC.countdownMs)).toEqual([]);
  });
  it('nobody ever tagged: the starting "it" loses, everyone else wins', () => {
    const sim = TagSim.playing(3);
    const it0 = sim.it;
    sim.do({ t: 'tick' }, T0 + TC.countdownMs + TC.durationMs);
    expect(tagOutcomeFor(sim.s, it0).outcome).toBe('loss');
    for (const p of sim.s.players) if (p.id !== it0) expect(tagOutcomeFor(sim.s, p.id).outcome).toBe('win');
  });
});

// ------------------------------------------------------------------ hide and seek
const hsGen = generateHideSeek(data, 31);
if (!hsGen.quest) throw new Error(hsGen.reason);
const HC: HideSeekConfig = hsGen.config;
const [R1, R2, R3] = HC.classroomIds as [string, string, string];

class HsSim {
  s: HideSeekState;
  log: HideSeekEvent[] = [];
  constructor(cfg: HideSeekConfig = HC) { this.s = createHideSeekState(cfg); }
  do(input: HideSeekInput, now: number): HideSeekEvent[] {
    const before = JSON.stringify(this.s);
    const r = hideSeekStep(this.s, input, now);
    expect(JSON.stringify(this.s)).toBe(before);
    this.s = r.state;
    this.log.push(...r.events);
    return r.events;
  }
  /** s = seeker, h1..hn hiders; started, in the hiding phase. */
  static hiding(nHiders: number): HsSim {
    const sim = new HsSim();
    sim.do({ t: 'join', id: 's' }, T0);
    for (let i = 1; i <= nHiders; i++) sim.do({ t: 'join', id: `h${i}` }, T0);
    expect(sim.do({ t: 'start', by: 's', seekerId: 's' }, T0)).toEqual([{ t: 'hiding', seekerId: 's', endsAt: T0 + HC.hideMs }]);
    return sim;
  }
  hide(id: string, room: string | null): void { this.do({ t: 'move', id, interior: room ? HC.buildingId : null, room }, T0 + 1000); }
  seek(): HideSeekEvent[] { return this.do({ t: 'tick' }, T0 + HC.hideMs); }
}
const SEEK0 = T0 + HC.hideMs;

describe('hideSeekStep', () => {
  it('lobby rules: host starts, two players minimum, seeded seeker when none is named', () => {
    const sim = new HsSim();
    sim.do({ t: 'join', id: 'a' }, T0);
    expect(sim.do({ t: 'start', by: 'a' }, T0)[0]).toMatchObject({ t: 'rejected' });
    sim.do({ t: 'join', id: 'b' }, T0);
    sim.do({ t: 'join', id: 'c' }, T0);
    expect(sim.do({ t: 'start', by: 'b' }, T0)[0]).toMatchObject({ t: 'rejected', reason: 'only the host can start' });
    const ev = sim.do({ t: 'start', by: 'a', seekerId: 'nobody' }, T0);
    expect(ev[0]).toMatchObject({ t: 'hiding' });
    expect(['a', 'b', 'c']).toContain(sim.s.seekerId);
    expect(sim.s.players.filter((p) => p.role === 'seeker')).toHaveLength(1);
    expect(sim.s.players.filter((p) => p.role === 'hider')).toHaveLength(2);
    expect(sim.do({ t: 'join', id: 'late' }, T0 + 5)[0]).toMatchObject({ t: 'rejected' });
    const seekers = new Set(Array.from({ length: 30 }, (_, seed) => {
      const x = new HsSim({ ...HC, seed });
      for (const id of ['a', 'b', 'c', 'd']) x.do({ t: 'join', id }, T0);
      x.do({ t: 'start', by: 'a' }, T0);
      return x.s.seekerId;
    }));
    expect(seekers.size).toBe(4);
  });
  it('seeker finds everyone => seeker wins', () => {
    const sim = HsSim.hiding(2);
    sim.hide('h1', R1);
    sim.hide('h2', R2);
    expect(sim.do({ t: 'claim', by: 's', target: 'h1' }, T0 + 2000)[0]).toMatchObject({ t: 'rejected', reason: 'still counting - no peeking' });
    expect(sim.do({ t: 'tick' }, SEEK0 - 1)).toEqual([]);
    expect(sim.seek()).toEqual([{ t: 'seeking', endsAt: SEEK0 + HC.seekMs, hiding: 2 }]);
    expect(sim.do({ t: 'claim', by: 's', target: 'h1' }, SEEK0 + 1)[0]).toMatchObject({ t: 'rejected', reason: 'they are not in this room' });
    sim.do({ t: 'move', id: 's', interior: HC.buildingId, room: R2 }, SEEK0 + 5000);
    expect(sim.do({ t: 'claim', by: 's', target: 'h1' }, SEEK0 + 5001)[0]).toMatchObject({ t: 'rejected' }); // wrong room
    expect(sim.do({ t: 'claim', by: 'h1', target: 'h2' }, SEEK0 + 5002)[0]).toMatchObject({ t: 'rejected', reason: 'you are not the seeker' });
    expect(sim.do({ t: 'claim', by: 's', target: 'h2' }, SEEK0 + 5003)).toEqual([{ t: 'found', id: 'h2', reason: 'found' }]);
    expect(sim.do({ t: 'claim', by: 's', target: 'h2' }, SEEK0 + 5004)[0]).toMatchObject({ t: 'rejected', reason: 'already found' });
    expect(sim.do({ t: 'claim', by: 's', target: 's' }, SEEK0 + 5004)[0]).toMatchObject({ t: 'rejected' });
    sim.do({ t: 'move', id: 's', interior: HC.buildingId, room: R1 }, SEEK0 + 9000);
    expect(sim.do({ t: 'claim', by: 's', target: 'h1' }, SEEK0 + 9001)).toEqual([
      { t: 'found', id: 'h1', reason: 'found' }, { t: 'ended', reason: 'all-found', winner: 'seeker', survivors: [] },
    ]);
    expect(hideSeekOutcomeFor(sim.s, 's')).toEqual({ outcome: 'win', points: 180 });
    expect(hideSeekOutcomeFor(sim.s, 'h1')).toEqual({ outcome: 'loss', points: 30 });
  });
  it('clock runs out => surviving hiders win, found ones do not', () => {
    const sim = HsSim.hiding(3);
    sim.hide('h1', R1);
    sim.hide('h2', R2);
    sim.hide('h3', R3);
    sim.seek();
    sim.do({ t: 'move', id: 's', interior: HC.buildingId, room: R3 }, SEEK0 + 100);
    sim.do({ t: 'claim', by: 's', target: 'h3' }, SEEK0 + 200);
    const ev = sim.do({ t: 'tick' }, SEEK0 + HC.seekMs + 50);
    expect(ev).toEqual([{ t: 'ended', reason: 'time', winner: 'hiders', survivors: ['h1', 'h2'] }]);
    expect(hideSeekOutcomeFor(sim.s, 'h1')).toEqual({ outcome: 'win', points: 150 });
    expect(hideSeekOutcomeFor(sim.s, 'h3').outcome).toBe('loss');
    expect(hideSeekOutcomeFor(sim.s, 's')).toEqual({ outcome: 'loss', points: 40 });
    expect(sim.do({ t: 'claim', by: 's', target: 'h1' }, SEEK0 + HC.seekMs + 60)[0]).toMatchObject({ t: 'rejected' });
  });
  it('hiders must be in a classroom OF THAT BUILDING when the count ends, and must stay put', () => {
    const sim = HsSim.hiding(4);
    sim.hide('h1', R1);
    sim.hide('h2', null);                         // still in the corridor
    sim.hide('h3', 'SOMEWHERE-ELSE-101');         // a classroom in another building
    sim.hide('h4', R2);
    const ev = sim.seek();
    expect(ev).toEqual([
      { t: 'seeking', endsAt: SEEK0 + HC.seekMs, hiding: 2 },
      { t: 'found', id: 'h2', reason: 'no-room' }, { t: 'found', id: 'h3', reason: 'no-room' },
    ]);
    expect(sim.do({ t: 'move', id: 'h1', interior: HC.buildingId, room: R1 }, SEEK0 + 10)).toEqual([]); // jitter in the same room is fine
    expect(sim.do({ t: 'move', id: 'h1', interior: HC.buildingId, room: null }, SEEK0 + 20)).toEqual([{ t: 'found', id: 'h1', reason: 'left-room' }]);
    expect(sim.s.phase).toBe('seeking');
    const last = sim.do({ t: 'move', id: 'h4', interior: HC.buildingId, room: R3 }, SEEK0 + 30);
    expect(last[last.length - 1]).toMatchObject({ t: 'ended', reason: 'all-found', winner: 'seeker' });
    expect(hideSeekOutcomeFor(sim.s, 's')).toEqual({ outcome: 'win', points: 100 }); // nobody was actually found by searching
  });
  it('nobody managed to hide => round ends at once for the seeker', () => {
    const sim = HsSim.hiding(2);
    const ev = sim.seek();
    expect(ev.map((e) => e.t)).toEqual(['seeking', 'found', 'found', 'ended']);
    expect(sim.s.winner).toBe('seeker');
  });
  it('the seeker never receives unfound hiders\' rooms', () => {
    const sim = HsSim.hiding(2);
    sim.hide('h1', R1);
    sim.hide('h2', R2);
    const duringHiding = hideSeekViewFor(sim.s, 's');
    expect(duringHiding.players.filter((p) => p.role === 'hider').every((p) => p.room === null && p.interior === null)).toBe(true);
    sim.seek();
    sim.do({ t: 'move', id: 's', interior: HC.buildingId, room: R1 }, SEEK0 + 10);
    sim.do({ t: 'claim', by: 's', target: 'h1' }, SEEK0 + 20);
    const view = hideSeekViewFor(sim.s, 's');
    expect(view.players.find((p) => p.id === 'h1')!.room).toBe(R1);          // found: visible
    expect(view.players.find((p) => p.id === 'h2')).toMatchObject({ room: null, hideRoom: null });
    expect(JSON.stringify(view.players)).not.toContain(R2);
    expect(hideSeekViewFor(sim.s, 'h1')).toBe(sim.s);                        // hiders see everything
    sim.do({ t: 'tick' }, SEEK0 + HC.seekMs);
    expect(hideSeekViewFor(sim.s, 's')).toBe(sim.s);                         // reveal at the end
  });
  it('disconnects: seeker leaving cancels; hiders leaving can end the round', () => {
    const a = HsSim.hiding(2);
    a.hide('h1', R1);
    const ev = a.do({ t: 'leave', id: 's' }, T0 + 3000);
    expect(ev).toEqual([{ t: 'left', id: 's' }, { t: 'host', id: 'h1' }, { t: 'ended', reason: 'seeker-left', winner: 'none', survivors: ['h1', 'h2'] }]);
    expect(hideSeekOutcomeFor(a.s, 'h1')).toEqual({ outcome: 'cancelled', points: 0 });

    const b = HsSim.hiding(2);
    b.hide('h1', R1);
    b.hide('h2', R2);
    b.seek();
    b.do({ t: 'move', id: 's', interior: HC.buildingId, room: R1 }, SEEK0 + 10);
    b.do({ t: 'claim', by: 's', target: 'h1' }, SEEK0 + 20);
    const ev2 = b.do({ t: 'leave', id: 'h2' }, SEEK0 + 30);                   // the only unfound hider leaves
    expect(ev2[ev2.length - 1]).toMatchObject({ t: 'ended', reason: 'all-found', winner: 'seeker' });

    const c = HsSim.hiding(1);
    const ev3 = c.do({ t: 'leave', id: 'h1' }, T0 + 500);                     // no hiders left at all
    expect(ev3[ev3.length - 1]).toMatchObject({ t: 'ended', reason: 'not-enough-players', winner: 'none' });
    expect(c.do({ t: 'tick' }, SEEK0 + HC.seekMs + 1)).toEqual([]);
    c.do({ t: 'reset', by: 's' }, SEEK0);
    expect(c.s.phase).toBe('lobby');
    expect(c.s.players).toEqual([{ id: 's', role: null, interior: null, room: null, hideRoom: null, found: false }]);
  });
  it('a single very late tick resolves hiding and seeking in order', () => {
    const sim = HsSim.hiding(1);
    sim.hide('h1', R1);
    const ev = sim.do({ t: 'tick' }, SEEK0 + HC.seekMs + 10_000);
    expect(ev.map((e) => e.t)).toEqual(['seeking', 'ended']);
    expect(sim.s.winner).toBe('hiders');
  });
});

// ================================================================ edge cases, fuzzing and regressions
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

  it('fuzz: 3 seeds x 800 random inputs keep every invariant, never mutate the input, replay identically', () => {
    const cfg = tagConfig();
    const ids = ['a', 'b', 'c', 'd', 'e', 'ghost'];
    for (let seed = 0; seed < 3; seed++) {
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
      if (seed > 0) continue;   // one seed is enough to prove the replay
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

  it('an emptied ended lobby is joinable again', () => {
    const cfg = hsConfig();
    let s = createHideSeekState(cfg);
    for (const id of ['s', 'h1']) s = hideSeekStep(s, { t: 'join', id }, T0).state;
    s = hideSeekStep(s, { t: 'start', by: 's', seekerId: 's' }, T0).state;
    s = hideSeekStep(s, { t: 'leave', id: 's' }, T0 + 5).state;
    expect(s.phase).toBe('ended');
    s = hideSeekStep(s, { t: 'leave', id: 'h1' }, T0 + 6).state;
    expect(s.phase).toBe('lobby');
    expect(hideSeekStep(s, { t: 'join', id: 'new' }, T0 + 7).state.hostId).toBe('new');
  });

  it('fuzz: 3 seeds x 800 random inputs keep every invariant, never mutate the input, replay identically', () => {
    const cfg = { ...hsConfig(), hideMs: 8000, seekMs: 20_000, maxPlayers: 4 };
    const ids = ['a', 'b', 'c', 'd', 'e', 'ghost'];
    const rooms = [...cfg.classroomIds.slice(0, 3), 'NOT-A-ROOM', null];
    for (let seed = 0; seed < 3; seed++) {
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
      if (seed > 0) continue;   // one seed is enough to prove the replay
      const b = run();
      expect(a.trace).toBe(b.trace);
      expect(a.final).toEqual(b.final);
    }
  });
});
