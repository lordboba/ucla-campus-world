import { describe, expect, it } from 'vitest';
import {
  createHideSeekState, createTagState, currentObjective, generateBearTag, generateHideSeek, hideSeekOutcomeFor, hideSeekStep,
  hideSeekViewFor, tagOutcomeFor, tagStep,
} from '../../../shared/quests.ts';
import type { HideSeekState, LobbyInfo, S2CQuest, TagState } from '../../../shared/quests.ts';
import { makeFixtureQuestData } from '../../src/quests/fixture.ts';
import { initialLobbyState, lobbyView, reduceLobby } from '../../src/quests/lobbyModel.ts';
import type { LobbyState } from '../../src/quests/lobbyModel.ts';
import { buildBoard, hudModel, trackerModel } from '../../src/quests/models.ts';
import { makeRig } from './helpers.ts';

const data = makeFixtureQuestData();
const T0 = 1_700_000_000_000;
const names: Record<string, string> = { me: 'Maya', p2: 'Arjun', p3: 'Lucía' };
const nameOf = (id: string): string => names[id] ?? id;
const info = (over: Partial<LobbyInfo> = {}): LobbyInfo => ({ id: 'L1', activity: 'bear-tag', hostId: 'me', playerIds: ['me'], maxPlayers: 16, phase: 'lobby', ...over });
const run = (s: LobbyState, msgs: S2CQuest[], now = T0): LobbyState => msgs.reduce((acc, m) => reduceLobby(acc, m, now, nameOf), s);

/** A real Bear Tag round driven through the shared state machine, as the server would. */
function tagRound(): { lobbyStates: TagState[]; playing: TagState; ended: TagState } {
  const g = generateBearTag(data, 5);
  if (!g.quest) throw new Error(g.reason);
  let st = createTagState(g.config);
  for (const id of ['me', 'p2', 'p3']) st = tagStep(st, { t: 'join', id }, T0).state;
  const lobby = st;
  st = tagStep(st, { t: 'start', by: 'me' }, T0 + 1000).state;
  const countdown = st;
  st = tagStep(st, { t: 'tick' }, T0 + 1000 + g.config.countdownMs).state;
  const playing = st;
  const ended = tagStep(st, { t: 'tick' }, playing.phaseEndsAt + 1).state;
  return { lobbyStates: [lobby, countdown], playing, ended };
}

describe('lobby reducer against scripted S2CQuest sequences', () => {
  it('browse -> create -> others join -> start -> round -> result -> play again', () => {
    let s = initialLobbyState();
    s = run(s, [{ t: 'lobby:list', lobbies: [info({ id: 'L9', hostId: 'p2', playerIds: ['p2'] }), info({ id: 'L8', activity: 'hide-seek', hostId: 'p3', playerIds: ['p3'], buildingName: 'Boelter Hall' })] }]);
    let v = lobbyView(s, 'me', nameOf, T0, 'bear-tag');
    expect(v.screen).toBe('browse');
    expect(v.open).toEqual([{ id: 'L9', hostName: 'Arjun', countText: '1/16', joinable: true, note: 'Waiting for players' }]);
    expect(lobbyView(s, 'me', nameOf, T0, 'hide-seek').open[0]!.note).toBe('Boelter Hall');

    s = run(s, [{ t: 'lobby:state', lobby: info() }]);
    v = lobbyView(s, 'me', nameOf, T0);
    expect(v.screen).toBe('waiting');
    expect(v.isHost).toBe(true);
    expect(v.canStart).toBe(false);
    expect(v.startNote).toMatch(/1 more player/);
    expect(v.rows).toEqual([{ id: 'me', name: 'Maya', isMe: true, isHost: true, tag: '', tone: 'none', detail: '' }]);

    const round = tagRound();
    s = run(s, [
      { t: 'tag:event', lobbyId: 'L1', event: { t: 'joined', id: 'p2' } },
      { t: 'lobby:state', lobby: info({ playerIds: ['me', 'p2', 'p3'] }) },
      { t: 'tag:state', lobbyId: 'L1', state: round.lobbyStates[0]!, serverTime: T0 + 500 },
    ]);
    v = lobbyView(s, 'me', nameOf, T0);
    expect(v.canStart).toBe(true);
    expect(v.countText).toBe('3/16 players');
    expect(v.feed).toEqual(['Arjun joined']);

    // countdown, then playing; the server clock is 2 s ahead of ours
    const localAt = round.playing.itSince - 2000;
    s = run(s, [
      { t: 'lobby:state', lobby: info({ playerIds: ['me', 'p2', 'p3'], phase: 'running' }) },
      { t: 'tag:state', lobbyId: 'L1', state: round.lobbyStates[1]!, serverTime: T0 + 1000 },
      { t: 'tag:state', lobbyId: 'L1', state: round.playing, serverTime: round.playing.itSince },
      { t: 'tag:event', lobbyId: 'L1', event: { t: 'started', itId: round.playing.itId!, endsAt: round.playing.phaseEndsAt } },
    ], localAt);
    expect(s.clockOffset).toBe(2000);
    v = lobbyView(s, 'me', nameOf, localAt);
    expect(v.screen).toBe('playing');
    expect(v.timerLabel).toBe('Time left');
    expect(v.timerText).toBe('2:30');
    expect(v.rows.filter((r) => r.tag === 'it')).toHaveLength(1);
    expect(v.headline).toMatch(round.playing.itId === 'me' ? /You are "it"/ : /is "it"/);
    // 10 s later the clock shows 2:50 and whoever is "it" has 10 s on the meter
    v = lobbyView(s, 'me', nameOf, localAt + 10_000);
    expect(v.timerText).toBe('2:20');
    expect(v.rows.find((r) => r.tag === 'it')!.detail).toBe('10 s as "it"');

    // a stale state (older serverTime) is dropped; one for another lobby as well
    const before = s;
    s = run(s, [{ t: 'tag:state', lobbyId: 'L1', state: round.lobbyStates[1]!, serverTime: T0 + 1000 }, { t: 'tag:state', lobbyId: 'OTHER', state: round.ended, serverTime: T0 + 9e6 }], localAt);
    expect(s).toBe(before);

    const ranking = round.ended.ranking!.map((r) => ({ id: r.id, name: nameOf(r.id), ...tagOutcomeFor(round.ended, r.id) }));
    s = run(s, [
      { t: 'tag:state', lobbyId: 'L1', state: round.ended, serverTime: round.ended.phaseEndsAt + 1 },
      { t: 'lobby:state', lobby: info({ playerIds: ['me', 'p2', 'p3'], phase: 'ended' }) },
      { t: 'activity:result', lobbyId: 'L1', activity: 'bear-tag', ranking },
    ], localAt);
    v = lobbyView(s, 'me', nameOf, localAt);
    expect(v.screen).toBe('result');
    expect(v.ranking.map((r) => r.place)).toEqual([1, 2, 3]);
    expect(v.ranking.filter((r) => r.isMe)).toHaveLength(1);
    expect(v.myOutcome).toBe(ranking.find((r) => r.id === 'me')!.outcome);
    expect(v.canPlayAgain).toBe(true);

    s = run(s, [{ t: 'lobby:state', lobby: info({ playerIds: ['me', 'p2', 'p3'], phase: 'lobby' }) }, { t: 'tag:state', lobbyId: 'L1', state: round.lobbyStates[0]!, serverTime: round.ended.phaseEndsAt + 5000 }]);
    v = lobbyView(s, 'me', nameOf, localAt);
    expect(v.screen).toBe('waiting');
    expect(s.result).toBeNull();
  });

  it('errors are surfaced and cleared; leaving clears the round but keeps a result until dismissed', () => {
    let s = run(initialLobbyState(), [{ t: 'quest:error', code: 'lobby-full', message: 'That lobby is full.' }]);
    expect(lobbyView(s, 'me', nameOf, T0).error).toBe('That lobby is full.');
    s = run(s, [{ t: 'lobby:state', lobby: info({ hostId: 'p2', playerIds: ['p2', 'me'] }) }]);
    expect(s.error).toBeNull();
    const v = lobbyView(s, 'me', nameOf, T0);
    expect(v.isHost).toBe(false);
    expect(v.canStart).toBe(false);
    expect(v.startNote).toBe('Waiting for Arjun to start.');
    s = run(s, [{ t: 'activity:result', lobbyId: 'L1', activity: 'bear-tag', ranking: [{ id: 'me', name: 'Maya', outcome: 'cancelled', points: 0 }] }, { t: 'lobby:state', lobby: null }]);
    expect(s.lobby).toBeNull();
    expect(lobbyView(s, 'me', nameOf, T0).screen).toBe('result');
    expect(lobbyView(s, 'me', nameOf, T0).headline).toMatch(/cancelled/);
  });

  it('hide and seek: roles, phases and the seeker never seeing hidden rooms', () => {
    const g = generateHideSeek(data, 3);
    if (!g.quest) throw new Error(g.reason);
    let st: HideSeekState = createHideSeekState(g.config);
    for (const id of ['me', 'p2', 'p3']) st = hideSeekStep(st, { t: 'join', id }, T0).state;
    st = hideSeekStep(st, { t: 'start', by: 'me', seekerId: 'p2' }, T0).state;
    st = hideSeekStep(st, { t: 'move', id: 'me', interior: g.config.buildingId, room: g.config.classroomIds[0]! }, T0 + 1000).state;
    const lobby = info({ activity: 'hide-seek', playerIds: ['me', 'p2', 'p3'], phase: 'running', buildingId: g.config.buildingId, buildingName: g.config.buildingName });
    let s = run(initialLobbyState(), [{ t: 'lobby:state', lobby }, { t: 'hs:state', lobbyId: 'L1', state: hideSeekViewFor(st, 'me'), serverTime: T0 + 1000 }, { t: 'hs:event', lobbyId: 'L1', event: { t: 'hiding', seekerId: 'p2', endsAt: st.phaseEndsAt } }], T0 + 1000);
    let v = lobbyView(s, 'me', nameOf, T0 + 1000);
    expect(v.screen).toBe('playing');
    expect(v.timerLabel).toBe('Hiding time');
    expect(v.headline).toMatch(/Hide in any classroom/);
    expect(v.rows.find((r) => r.id === 'p2')!.tag).toBe('seeker');
    expect(v.rows.find((r) => r.id === 'me')!.tag).toBe('hiding');
    expect(v.feed).toEqual(['Arjun is the seeker. Hide!']);
    // the seeker's copy
    const seekerView = lobbyView(run(initialLobbyState(), [{ t: 'lobby:state', lobby }, { t: 'hs:state', lobbyId: 'L1', state: hideSeekViewFor(st, 'p2'), serverTime: T0 + 1000 }], T0 + 1000), 'p2', nameOf, T0 + 1000);
    expect(seekerView.headline).toMatch(/You are the seeker/);
    // seeking: p3 never found a room and is out, I am still hidden
    st = hideSeekStep(st, { t: 'tick' }, st.phaseEndsAt + 1).state;
    s = run(s, [{ t: 'hs:state', lobbyId: 'L1', state: hideSeekViewFor(st, 'me'), serverTime: st.phaseEndsAt - g.config.seekMs + 1 }], T0 + 2000);
    v = lobbyView(s, 'me', nameOf, T0 + 2000);
    expect(v.timerLabel).toBe('Seeking time');
    expect(v.rows.find((r) => r.id === 'p3')!.tag).toBe('found');
    expect(v.rows.find((r) => r.id === 'me')!.tag).toBe('hidden');
    expect(v.headline).toMatch(/Stay in your room/);
    expect(hideSeekOutcomeFor(st, 'me').outcome).toBe('cancelled'); // not ended yet
  });
});

describe('manager: multiplayer activities', () => {
  it('joining a lobby starts the activity quietly; the round and its result flow through the shared reducer', () => {
    const rig = makeRig(data);
    rig.manager.setOnline(true);
    rig.manager.setPlayers([{ id: 'me', name: 'Maya' }, { id: 'p2', name: 'Arjun' }, { id: 'p3', name: 'Lucía' }]);
    expect(rig.manager.start('bear-tag').ok).toBe(true);
    expect(rig.host.sent[0]).toMatchObject({ t: 'lobby:create', activity: 'bear-tag' });
    expect(rig.manager.getState().activity).toBeNull(); // nothing happens until the server answers

    rig.manager.handleServer({ t: 'lobby:state', lobby: info() });
    let s = rig.manager.getState();
    expect(s.activity?.questId).toBe('bear-tag');
    expect(currentObjective(s.activity!)!.label).toBe('Gather at the Bruin Bear');
    expect(rig.host.lastWaypoint?.label).toBe('the Bruin Bear');
    expect(buildBoard(s).find((c) => c.id === 'bear-tag')).toMatchObject({ status: 'in-lobby', actionLabel: 'Open lobby' });
    expect(trackerModel(s, rig.clock.now)!.items[0]!.actions).toEqual(['lobby', 'leave-lobby']);

    const round = tagRound();
    rig.manager.handleServer({ t: 'lobby:state', lobby: info({ playerIds: ['me', 'p2', 'p3'], phase: 'running' }) });
    rig.manager.handleServer({ t: 'tag:state', lobbyId: 'L1', state: round.playing, serverTime: round.playing.itSince });
    s = rig.manager.getState();
    expect(currentObjective(s.activity!)!.kind).toBe('tag-player'); // the optional gather step was skipped silently
    expect(rig.host.toasts.some((t) => /Skipped/.test(t.text))).toBe(false);
    expect(rig.host.lastWaypoint ?? null).toBeNull();

    rig.manager.handleServer({ t: 'tag:event', lobbyId: 'L1', event: { t: 'tagged', by: 'me', target: 'p2' } });
    expect(rig.manager.getState().activity!.progress.tags).toBe(1);
    expect(rig.host.toasts[rig.host.toasts.length - 1]!.text).toBe('Tagged Arjun!');
    rig.manager.handleServer({ t: 'tag:event', lobbyId: 'L1', event: { t: 'tagged', by: 'p2', target: 'me' } });
    expect(rig.host.toasts[rig.host.toasts.length - 1]!.text).toMatch(/You are "it"/);
    expect(rig.manager.claimTag('p3')).toBe(true);
    expect(rig.host.sent[rig.host.sent.length - 1]).toEqual({ t: 'tag:claim', targetId: 'p3' });

    rig.manager.handleServer({ t: 'activity:result', lobbyId: 'L1', activity: 'bear-tag', ranking: [{ id: 'me', name: 'Maya', outcome: 'win', points: 160 }, { id: 'p2', name: 'Arjun', outcome: 'loss', points: 50 }] });
    s = rig.manager.getState();
    expect(s.activity).toBeNull();
    expect(s.lastResult).toMatchObject({ slot: 'activity', questId: 'bear-tag', mastery: true });
    expect(s.rewards).toEqual(expect.arrayContaining(['trail-honey-paws', 'title-untaggable']));
    expect(s.records['bear-tag']).toMatchObject({ completions: 1 });
    expect(s.records['bear-tag']!.bestMs).toBeUndefined();          // wall time of a match is not a "best time"
    expect(rig.host.sent.some((m) => m.t === 'quest:done')).toBe(false); // activities are never self-reported

    // play again -> a fresh activity instance
    rig.manager.handleServer({ t: 'lobby:state', lobby: info({ playerIds: ['me', 'p2', 'p3'], phase: 'lobby' }) });
    expect(rig.manager.getState().activity?.index).toBe(0);
    // leaving is instant and free
    expect(rig.manager.leaveLobby()).toBe(true);
    rig.manager.handleServer({ t: 'lobby:state', lobby: null });
    s = rig.manager.getState();
    expect(s.activity).toBeNull();
    expect(rig.host.toasts[rig.host.toasts.length - 1]!.text).toMatch(/No penalty/);
    expect(hudModel(s, rig.clock.now).tracker).toBeNull();
  });

  // regression (fun review r1): Hide and Seek started with the hider far away and no waypoint to the building
  it('hide and seek: the guide points at the building from joining the lobby until the player is inside, round started or not', () => {
    const rig = makeRig(data);
    rig.manager.setOnline(true);
    const g = generateHideSeek(data, 3);
    if (!g.quest) throw new Error(g.reason);
    const lobby = info({ activity: 'hide-seek', hostId: 'p2', playerIds: ['p2', 'me'], buildingId: g.config.buildingId, buildingName: g.config.buildingName });
    rig.manager.handleServer({ t: 'lobby:state', lobby });
    expect(rig.host.lastWaypoint?.buildingId).toBe(g.config.buildingId);      // on joining
    let st: HideSeekState = createHideSeekState(g.config);
    for (const id of ['p2', 'me']) st = hideSeekStep(st, { t: 'join', id }, T0).state;
    st = hideSeekStep(st, { t: 'start', by: 'p2', seekerId: 'p2' }, T0).state;
    rig.manager.handleServer({ t: 'lobby:state', lobby: { ...lobby, phase: 'running' } });
    rig.manager.handleServer({ t: 'hs:state', lobbyId: 'L1', state: hideSeekViewFor(st, 'me'), serverTime: T0 + 1000 });
    expect(currentObjective(rig.manager.getState().activity!)!.kind).toBe('hide-seek-role');
    expect(rig.host.lastWaypoint?.buildingId).toBe(g.config.buildingId);      // still, now that the round runs
  });

  it('a solo quest keeps running next to an activity; a cancelled round costs nothing', () => {
    const rig = makeRig(data);
    rig.manager.setOnline(true);
    rig.manager.start('first-day', 1);
    const g = generateHideSeek(data, 3);
    if (!g.quest) throw new Error(g.reason);
    rig.manager.handleServer({ t: 'lobby:state', lobby: info({ activity: 'hide-seek', hostId: 'p2', playerIds: ['p2', 'me'], buildingId: g.config.buildingId, buildingName: g.config.buildingName }) });
    let s = rig.manager.getState();
    expect(s.solo?.questId).toBe('first-day');
    expect(s.activity?.questId).toBe('hide-seek');
    expect(trackerModel(s, rig.clock.now)!.items.map((i) => i.slot)).toEqual(['solo', 'activity']);
    expect(rig.host.lastWaypoint?.buildingId).toBe(g.config.buildingId); // the gather point wins while in a lobby
    rig.manager.feed({ t: 'entered-building', buildingId: g.config.buildingId });
    expect(currentObjective(rig.manager.getState().activity!)!.kind).toBe('hide-seek-role');
    expect(rig.host.lastWaypoint?.classroomId).toBeDefined();            // back to the solo quest's classroom
    rig.manager.handleServer({ t: 'activity:result', lobbyId: 'L1', activity: 'hide-seek', ranking: [{ id: 'me', name: 'Maya', outcome: 'cancelled', points: 0 }] });
    s = rig.manager.getState();
    expect(s.activity).toBeNull();
    expect(s.rewards).toEqual([]);
    expect(s.lastResult).toBeNull();
    expect(s.solo?.questId).toBe('first-day');
  });

  it('offline: multiplayer cards are disabled with a reason and nothing is sent', () => {
    const rig = makeRig(data);
    const cards = buildBoard(rig.manager.getState());
    for (const id of ['bear-tag', 'hide-seek'] as const) expect(cards.find((c) => c.id === id)).toMatchObject({ status: 'offline', disabled: true });
    expect(rig.manager.start('hide-seek').ok).toBe(false);
    expect(rig.host.sent).toEqual([]);
    expect(rig.host.toasts[0]!.text).toMatch(/needs a connection/i);
    // dropping offline mid-lobby forgets the lobby
    rig.manager.setOnline(true);
    rig.manager.handleServer({ t: 'lobby:state', lobby: info() });
    rig.manager.setOnline(false);
    expect(rig.manager.getState().activity).toBeNull();
    expect(rig.manager.getState().lobby.lobby).toBeNull();
  });

  it('server errors become one toast; junk frames are ignored', () => {
    const rig = makeRig(data);
    rig.manager.setOnline(true);
    rig.manager.handleServer({ t: 'quest:error', code: 'not-host', message: 'Only the host can start.' });
    expect(rig.host.toasts).toEqual([{ text: 'Only the host can start.', opts: { tone: 'warn' } }]);
    const before = rig.manager.getState();
    rig.manager.handleServer(null as never);
    rig.manager.handleServer({ t: 'moves', zone: 'ucla', players: [] } as never);
    expect(rig.manager.getState()).toBe(before);
    rig.manager.handleServer({ t: 'quest:board', questId: 'swing-trials', entries: [{ name: 'Maya', ms: 41_200, medal: 'gold', at: 1 }] });
    expect(rig.manager.getState().boards['swing-trials']).toHaveLength(1);
  });
});

describe('manager: Class Rush is opt-in', () => {
  const room = data.classrooms[5]!;
  const game = (round: number, extra: object = {}): { round: number; targetClassroomId: string; endsAt: number; scores: Record<string, number> } =>
    ({ round, targetClassroomId: room.id, endsAt: T0 + 120_000, scores: {}, ...extra });

  it('opt in -> rounds are tracked, arrival claims, a win earns the title; opt out -> everything disappears', () => {
    const rig = makeRig(data);
    rig.manager.setOnline(true);
    rig.manager.setRushOptIn(true);
    expect(rig.host.sent).toEqual([{ t: 'rush:opt', in: true }]);
    let s = rig.manager.getState();
    expect(buildBoard(s).find((c) => c.id === 'class-rush')).toMatchObject({ status: 'on', action: 'rush-off' });
    expect(hudModel(s, rig.clock.now).tracker).toBeNull(); // opted in but no round yet: still nothing on the HUD

    rig.manager.handleServer({ t: 'rush:state', optedIn: true, players: 4, game: game(1), event: 'round-start' });
    s = rig.manager.getState();
    expect(s.rush.instance?.questId).toBe('class-rush');
    const hud = hudModel(s, rig.clock.now);
    expect(hud.rushVisible).toBe(true);
    expect(hud.tracker!.items[0]).toMatchObject({ slot: 'rush', title: 'Class Rush', timerText: '2:00', detail: '4 racing', actions: ['rush-off'] });
    expect(rig.host.lastWaypoint).toMatchObject({ rush: true, classroomId: room.id, room: room.room });
    // the same round again (score update) does not restart or re-toast
    const toasts = rig.host.toasts.length;
    rig.manager.handleServer({ t: 'rush:state', optedIn: true, players: 5, game: game(1, { scores: { p2: 1 } }) });
    expect(rig.host.toasts.length).toBe(toasts);

    rig.manager.feed({ t: 'entered-room', classroomId: room.id });
    s = rig.manager.getState();
    expect(rig.host.claims).toEqual([room.id]);
    expect(s.rush.arrived).toBe(true);
    expect(s.rush.instance).toBeNull();
    expect(s.rewards).toEqual([]);                       // arriving is not winning
    expect(s.lastResult).toBeNull();                     // and it never pops a results card
    rig.manager.handleServer({ t: 'rush:state', optedIn: true, players: 5, game: game(1, { lastWinner: 'me' }), event: 'round-won' });
    expect(rig.manager.getState().rewards).toEqual(['title-rush-regular']);

    rig.manager.handleServer({ t: 'rush:state', optedIn: true, players: 5, game: game(2), event: 'round-start' });
    expect(rig.manager.getState().rush.instance).not.toBeNull();
    rig.manager.setRushOptIn(false);
    s = rig.manager.getState();
    expect(rig.host.sent[rig.host.sent.length - 1]).toEqual({ t: 'rush:opt', in: false });
    expect(hudModel(s, rig.clock.now).tracker).toBeNull();
    expect(rig.host.lastWaypoint ?? null).toBeNull();
    expect(buildBoard(s).find((c) => c.id === 'class-rush')!.note).toBe('');
    // late frames for the old opt-in are ignored
    rig.manager.handleLegacyGame(game(3), 'round-start');
    expect(rig.manager.getState().rush.instance).toBeNull();
  });

  // (fun review r1: free roam is the default after a reload — the opt-in used to survive it)
  it('works against a server that only sends the legacy game frame; the opt-in does NOT survive a reload', () => {
    const rig = makeRig(data);
    rig.manager.setRushOptIn(true);
    rig.manager.handleLegacyGame(game(7), 'round-start');
    expect(rig.manager.getState().rush.instance).not.toBeNull();
    const again = makeRig(data, {}, rig.store);
    expect(again.manager.getState().rush.optedIn).toBe(false);
    expect(again.manager.getState().rush.instance).toBeNull(); // rounds are never persisted
    again.manager.setOnline(true);
    expect(again.host.sent).toEqual([]); // nothing to re-announce
  });

  it('the server can opt the player out (authoritative)', () => {
    const rig = makeRig(data);
    rig.manager.setOnline(true);
    rig.manager.setRushOptIn(true);
    rig.manager.handleServer({ t: 'rush:state', optedIn: true, players: 2, game: game(1) });
    rig.manager.handleServer({ t: 'rush:state', optedIn: false, players: 0, game: null });
    const s = rig.manager.getState();
    expect(s.rush).toEqual({ optedIn: false, players: 0, game: null, instance: null, arrived: false });
    expect(JSON.parse(Object.values(rig.store.dump())[0]!).rushOptIn).toBe(false);
  });
});
