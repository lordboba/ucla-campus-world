// Hedrick Grand Prix join-in: grid slots, the AI field around the humans, the live place with human racers, the
// banner text and the frame checks (src/mount/streetRace.ts, src/mount/raceJoin.ts).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { HEDRICK_GRID_SIZE } from '../../shared/quests.ts';
import {
  aiRivalsFor, HEDRICK_GRID_RACERS, HEDRICK_RACE_HEADING, HEDRICK_RACE_START, hedrickGridSlot, HedrickStreetRace, racePlace, STREET_RIVALS,
} from '../src/mount/streetRace.ts';
import { buildRoadGraph, sampleRoadRoute } from '../src/bus/roadRouter.ts';
import {
  fmtRaceMs, gatherLine, inviteLine, inviteNote, isLobbyCleared, RACE_JOIN_CODE, resultsLine, saneRaceFrame, secondsLeft,
} from '../src/mount/raceJoin.ts';

const zone = JSON.parse(readFileSync(fileURLToPath(new URL('../public/world/ucla.json', import.meta.url)), 'utf8')) as { roads: Parameters<typeof buildRoadGraph>[0] };
const graph = buildRoadGraph(zone.roads);

describe('Hedrick grid slots', () => {
  it('the client grid has as many places as the server race (6)', () => {
    expect(HEDRICK_GRID_RACERS).toBe(HEDRICK_GRID_SIZE);
  });

  it('slot 0 is the solo racer spot beside the line; every slot is distinct, behind the line, alternating sides', () => {
    const [sx, sz] = HEDRICK_RACE_START;
    const rx = Math.cos(HEDRICK_RACE_HEADING), rz = -Math.sin(HEDRICK_RACE_HEADING);
    const fx = -Math.sin(HEDRICK_RACE_HEADING), fz = -Math.cos(HEDRICK_RACE_HEADING);
    const s0 = hedrickGridSlot(0);
    expect(s0.x).toBeCloseTo(sx - rx * 1.6, 6);
    expect(s0.z).toBeCloseTo(sz - rz * 1.6, 6);
    expect(s0.yaw).toBe(HEDRICK_RACE_HEADING);
    const slots = Array.from({ length: 6 }, (_, i) => hedrickGridSlot(i));
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i]!;
      const ahead = (s.x - sx) * fx + (s.z - sz) * fz;   // + is down the road
      const side = (s.x - sx) * rx + (s.z - sz) * rz;    // + is right of the centre line
      expect(ahead).toBeLessThanOrEqual(1e-9);
      expect(Math.sign(side)).toBe(i % 2 === 0 ? -1 : 1);
      if (i > 0) expect(ahead).toBeLessThan((slots[i - 1]!.x - sx) * fx + (slots[i - 1]!.z - sz) * fz);
      for (let j = 0; j < i; j++) expect(Math.hypot(s.x - slots[j]!.x, s.z - slots[j]!.z)).toBeGreaterThan(1.4);
    }
  });

  it('AI rivals fill the grid up to 6: fewer AI with more humans, the strongest stay', () => {
    expect(aiRivalsFor(1)).toEqual(STREET_RIVALS);
    expect(aiRivalsFor(2).map((r) => r.name)).toEqual(STREET_RIVALS.slice(1).map((r) => r.name));
    expect(aiRivalsFor(4).length).toBe(2);
    expect(aiRivalsFor(4).at(-1)!.name).toBe('Hill Kingpin');
    expect(aiRivalsFor(6).length).toBe(0);
    expect(aiRivalsFor(9).length).toBe(0);
    expect(aiRivalsFor(0).length).toBe(5); // nonsense in: the player is always a racer
  });
});

describe('Hedrick live place with human racers', () => {
  it('racePlace counts finishers and anyone further down the road, AI and humans alike', () => {
    expect(racePlace({ dist: 100, finished: false }, [])).toBe(1);
    expect(racePlace({ dist: 100, finished: false }, [{ dist: 50, finished: false }, { dist: 150, finished: false }, { dist: 20, finished: true }])).toBe(3);
    expect(racePlace({ dist: 500, finished: true }, [{ dist: 900, finished: false }, { dist: 0, finished: true }])).toBe(2);
  });

  it('a 3-human race puts the player on their slot with 3 AI, and the other humans count in the place', () => {
    const race = new HedrickStreetRace(() => 0, graph);
    try {
      const grid = race.start('v8', { slot: 2, humans: 3, countdown: 4.2 });
      const s2 = hedrickGridSlot(2);
      expect(grid.x).toBeCloseTo(s2.x, 6);
      expect(grid.z).toBeCloseTo(s2.z, 6);
      expect(race.countdown).toBeCloseTo(4.2, 6);
      expect(race.racerPositions().map((r) => r.name)).toEqual(aiRivalsFor(3).map((r) => r.name));
      expect(race.racerCount()).toBe(4); // the other humans arrive with setRemoteRacers
      // the AI take the slots behind the humans
      for (const [i, r] of race.racerPositions().entries()) {
        const s = hedrickGridSlot(3 + i);
        expect(Math.hypot(r.x - s.x, r.z - s.z)).toBeLessThan(0.01);
      }
      // the server clock keeps the countdown in step
      race.setCountdown(1.5);
      expect(race.countdown).toBeCloseTo(1.5, 6);
      for (let i = 0; i < 40; i++) race.update(0.05, grid.x, grid.z, () => {}, () => {});
      expect(race.phase).toBe('racing');

      // one human rides 200 m down the road (position reports every few metres), one is still on the grid
      const b0 = hedrickGridSlot(0);
      for (let d = 0; d <= 200; d += 10) {
        const at = sampleRoadRoute(race.track, d);
        race.setRemoteRacers([{ id: 'a', x: at.x, z: at.z, finished: false }, { id: 'b', x: b0.x, z: b0.z, finished: false }]);
      }
      const far = sampleRoadRoute(race.track, 200);
      expect(race.racerCount()).toBe(6);
      expect(race.remoteRacerPositions().map((r) => r.id)).toEqual(['a', 'b']);
      const p = sampleRoadRoute(race.track, 120);
      race.update(0.05, p.x, p.z, () => {}, () => {});
      expect(race.playerPlace()).toBe(2); // behind 'a', ahead of 'b' and the AI that just set off
      race.setRemoteRacers([{ id: 'a', x: far.x, z: far.z, finished: true }, { id: 'b', x: far.x, z: far.z, finished: true }]);
      expect(race.playerPlace()).toBe(3);
    } finally {
      race.dispose();
    }
  });

  it('a solo race is unchanged: 5 AI, 6 racers, the 3 s countdown', () => {
    const race = new HedrickStreetRace(() => 0);
    try {
      race.start('electric');
      expect(race.racerPositions().length).toBe(5);
      expect(race.racerCount()).toBe(6);
      expect(race.countdown).toBe(3);
      race.cancel();
      race.start('electric', { humans: 6, slot: 5 });
      expect(race.racerPositions().length).toBe(0);
    } finally {
      race.dispose();
    }
  });
});

describe('Grand Prix banner text and frames', () => {
  it('joins with Y and words the invitation plainly', () => {
    expect(RACE_JOIN_CODE).toBe('KeyY');
    expect(inviteLine('Ann', 10)).toBe('Ann is starting a Hedrick Grand Prix! Press Y to join (10 s)');
    expect(inviteNote('v8', 'rosebowl', false)).toMatch(/V8 6-speed scooter.*Rose Bowl.*start line/);
    expect(inviteNote('electric', 'ucla', true)).toMatch(/outside/);
    expect(gatherLine(3, 7, true)).toMatch(/3 racers, starting in 7 s/);
    expect(secondsLeft(10_000, 500)).toBe(10);
    expect(secondsLeft(10_000, 10_001)).toBe(0);
    expect(fmtRaceMs(72_840)).toBe('72.8 s');
    expect(resultsLine([{ id: 'x', ms: 72_840 }, { id: 'me', ms: 75_000 }, { id: 'y', ms: null }], (id) => id.toUpperCase(), 'me'))
      .toBe('1. X 72.8 s, 2. You 75.0 s, 3. Y DNF');
    for (const t of [inviteLine('A', 3), inviteNote('v8', 'jrs', false), gatherLine(1, 2, false), resultsLine([{ id: 'a', ms: 1 }], () => 'A', null)]) {
      expect(t).not.toMatch(/—/);
    }
  });

  it('accepts well-formed hr frames and drops junk', () => {
    const state = { phase: 'racing', config: { engine: 'v8' }, hostId: 'a', players: [{ id: 'a', slot: 0, finishMs: null, left: false }], joinClosesAt: 1, startAt: 2, endsAt: 3 };
    expect(saneRaceFrame({ t: 'hr:state', lobbyId: 'L1', state, serverTime: 5 })).toBe(true);
    expect(saneRaceFrame({ t: 'hr:state', lobbyId: 'L1', state: { ...state, players: [{ id: 'a' }] }, serverTime: 5 })).toBe(false);
    expect(saneRaceFrame({ t: 'hr:invite', lobbyId: 'L1', hostId: 'a', hostName: 'Ann', hostZone: 'ucla', engine: 'electric', closesAt: 9, serverTime: 1 })).toBe(true);
    expect(saneRaceFrame({ t: 'hr:invite', lobbyId: 'L1', hostId: 'a', hostName: 'Ann', hostZone: 'mars', engine: 'electric', closesAt: 9, serverTime: 1 })).toBe(false);
    expect(saneRaceFrame({ t: 'hr:invite-end', lobbyId: 'L1', reason: 'started' })).toBe(true);
    expect(saneRaceFrame({ t: 'hr:event', lobbyId: 'L1', event: { t: 'finished', id: 'a', ms: 70_000, place: 1 } })).toBe(true);
    expect(saneRaceFrame({ t: 'hr:event', lobbyId: 'L1', event: { t: 'boom' } })).toBe(false);
    expect(saneRaceFrame({ t: 'tag:state' })).toBe(false);
    expect(saneRaceFrame(null)).toBe(false);
    expect(isLobbyCleared({ t: 'lobby:state', lobby: null })).toBe(true);
    expect(isLobbyCleared({ t: 'lobby:state', lobby: { id: 'L1' } })).toBe(false);
  });
});
