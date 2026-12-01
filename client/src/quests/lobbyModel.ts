// Multiplayer lobby model (pure): a reducer over the server's S2CQuest messages plus a view model for the
// lobby UI. No sockets, no DOM: the manager feeds it messages, the UI renders `lobbyView(...)`.
import { getQuestDef } from '../../../shared/quests.ts';
import type { ActivityId, ActivityRanking, HideSeekState, LobbyInfo, S2CQuest, TagState } from '../../../shared/quests.ts';
import { fmtClock } from './format.ts';
import { saneServerFrame } from './validate.ts';

export interface LobbyState {
  /** Open lobbies from the last lobby:list. */
  lobbies: LobbyInfo[];
  /** The lobby this player is in (null = none). */
  lobby: LobbyInfo | null;
  tag: TagState | null;
  hs: HideSeekState | null;
  /** serverTime - local clock at the last authoritative state (ms). */
  clockOffset: number;
  /** serverTime of the last accepted tag:state / hs:state (older ones are dropped). */
  stateTime: number;
  result: { lobbyId: string; activity: ActivityId; ranking: ActivityRanking[] } | null;
  /** Last quest:error message (cleared by the next successful lobby change). */
  error: string | null;
  /** Short human-readable event lines, newest last (capped). */
  feed: string[];
}

export function initialLobbyState(): LobbyState {
  return { lobbies: [], lobby: null, tag: null, hs: null, clockOffset: 0, stateTime: 0, result: null, error: null, feed: [] };
}

export type NameOf = (id: string) => string;
const FEED_MAX = 6;
const pushFeed = (feed: string[], line: string): string[] => [...feed, line].slice(-FEED_MAX);

function tagEventLine(ev: Extract<S2CQuest, { t: 'tag:event' }>['event'], name: NameOf): string | null {
  switch (ev.t) {
    case 'joined': return `${name(ev.id)} joined`;
    case 'left': return `${name(ev.id)} left`;
    case 'host': return ev.id !== null ? `${name(ev.id)} is the host` : null;
    case 'countdown': return 'Get ready...';
    case 'started': return `${name(ev.itId)} is "it"`;
    case 'tagged': return `${name(ev.by)} tagged ${name(ev.target)}`;
    case 'it-changed': return ev.reason === 'left' ? `${name(ev.itId)} is "it" now` : null;
    case 'safe': return `${name(ev.id)} is safe on the plinth`;
    case 'rejected': return `Not counted: ${ev.reason}`;
    case 'ended': return ev.reason === 'time' ? 'Round over' : 'Round cancelled: not enough players';
  }
}
function hsEventLine(ev: Extract<S2CQuest, { t: 'hs:event' }>['event'], name: NameOf): string | null {
  switch (ev.t) {
    case 'joined': return `${name(ev.id)} joined`;
    case 'left': return `${name(ev.id)} left`;
    case 'host': return ev.id !== null ? `${name(ev.id)} is the host` : null;
    case 'hiding': return `${name(ev.seekerId)} is the seeker. Hide!`;
    case 'seeking': return `Ready or not: ${ev.hiding} hiding`;
    case 'found': return ev.reason === 'found' ? `${name(ev.id)} was found` : ev.reason === 'no-room' ? `${name(ev.id)} was not in a classroom in time` : `${name(ev.id)} left their hiding room`;
    case 'rejected': return `Not counted: ${ev.reason}`;
    case 'ended': return ev.winner === 'seeker' ? 'The seeker wins' : ev.winner === 'hiders' ? 'The hiders win' : 'Round cancelled';
  }
}

/**
 * Applies one server message. Messages for a lobby this player is not in, and authoritative states older
 * than the one already applied, are ignored; so are malformed frames (validate.ts). Always returns a new
 * object when something changed.
 */
export function reduceLobby(s: LobbyState, msg: S2CQuest, now: number, name: NameOf = (id) => id): LobbyState {
  if (!saneServerFrame(msg)) return s; // malformed or foreign frame: ignored
  switch (msg.t) {
    case 'lobby:list':
      return { ...s, lobbies: Array.isArray(msg.lobbies) ? msg.lobbies.slice() : [] };
    case 'lobby:state': {
      if (msg.lobby === null) {
        // left / closed: keep the result card (if any) until it is dismissed, drop everything else
        return { ...s, lobby: null, tag: null, hs: null, stateTime: 0, feed: [], error: null };
      }
      const changed = s.lobby?.id !== msg.lobby.id;
      const next: LobbyState = { ...s, lobby: msg.lobby, error: null };
      if (changed) { next.tag = null; next.hs = null; next.stateTime = 0; next.result = null; next.feed = []; }
      if (msg.lobby.phase === 'lobby') next.result = null;      // "play again": back to the waiting room
      const i = next.lobbies.findIndex((l) => l.id === msg.lobby!.id);
      if (i >= 0) { next.lobbies = next.lobbies.slice(); next.lobbies[i] = msg.lobby; }
      return next;
    }
    case 'tag:state': case 'hs:state': {
      if (!s.lobby || msg.lobbyId !== s.lobby.id) return s;
      if (Number.isFinite(msg.serverTime) && msg.serverTime < s.stateTime) return s;
      const base: LobbyState = { ...s, stateTime: Number.isFinite(msg.serverTime) ? msg.serverTime : s.stateTime };
      if (Number.isFinite(msg.serverTime) && Number.isFinite(now)) base.clockOffset = msg.serverTime - now;
      return msg.t === 'tag:state' ? { ...base, tag: msg.state } : { ...base, hs: msg.state };
    }
    case 'tag:event': {
      if (!s.lobby || msg.lobbyId !== s.lobby.id) return s;
      const line = tagEventLine(msg.event, name);
      return line !== null ? { ...s, feed: pushFeed(s.feed, line) } : s;
    }
    case 'hs:event': {
      if (!s.lobby || msg.lobbyId !== s.lobby.id) return s;
      const line = hsEventLine(msg.event, name);
      return line !== null ? { ...s, feed: pushFeed(s.feed, line) } : s;
    }
    case 'activity:result':
      if (s.lobby && msg.lobbyId !== s.lobby.id) return s;
      return { ...s, result: { lobbyId: msg.lobbyId, activity: msg.activity, ranking: Array.isArray(msg.ranking) ? msg.ranking.slice() : [] } };
    case 'quest:error':
      return { ...s, error: typeof msg.message === 'string' ? msg.message : 'Something went wrong' };
    default:
      return s;
  }
}

export function dismissLobbyResult(s: LobbyState): LobbyState { return s.result ? { ...s, result: null } : s; }
/** Connection lost: the server forgets the lobby, so does the client. */
export function resetLobby(s: LobbyState): LobbyState { return { ...initialLobbyState(), result: s.result }; }

// ---------------------------------------------------------------- view model
export interface LobbyPlayerRow {
  id: string; name: string; isMe: boolean; isHost: boolean;
  /** Short status chip: "it", "safe", "seeker", "hiding", "found", "hidden"... ('' = none). */
  tag: string;
  tone: 'none' | 'hot' | 'good' | 'dim';
  /** Secondary text, e.g. time as "it". */
  detail: string;
}
export interface LobbyView {
  screen: 'browse' | 'waiting' | 'playing' | 'result';
  activity: ActivityId | null;
  title: string;
  /** One sentence telling this player what is going on / what to do. */
  headline: string;
  rows: LobbyPlayerRow[];
  countText: string;
  /** Countdown for the current phase ("" when there is none). */
  timerText: string;
  timerLabel: string;
  isHost: boolean;
  canStart: boolean;
  /** Why Start is disabled, or what happens next. */
  startNote: string;
  canPlayAgain: boolean;
  /** Joinable lobbies of the browsed activity. */
  open: { id: string; hostName: string; countText: string; joinable: boolean; note: string }[];
  ranking: { place: number; name: string; isMe: boolean; outcome: ActivityRanking['outcome']; points: number }[];
  myOutcome: ActivityRanking['outcome'] | null;
  feed: string[];
  error: string | null;
}

const ACTIVITY_NOUN: Record<ActivityId, string> = { 'bear-tag': 'Bruin Bear Tag', 'hide-seek': 'Hide and Seek' };

/**
 * @param browse activity whose open lobbies are listed while this player is in no lobby
 * @param now    local clock (epoch ms); server deadlines are converted with LobbyState.clockOffset
 */
export function lobbyView(s: LobbyState, me: string | null, name: NameOf, now: number, browse: ActivityId = 'bear-tag'): LobbyView {
  const lobby = s.lobby;
  const activity = lobby?.activity ?? s.result?.activity ?? browse;
  const def = getQuestDef(activity);
  const view: LobbyView = {
    screen: 'browse', activity, title: ACTIVITY_NOUN[activity], headline: '', rows: [], countText: '', timerText: '', timerLabel: '',
    isHost: false, canStart: false, startNote: '', canPlayAgain: false, open: [], ranking: [], myOutcome: null, feed: s.feed, error: s.error,
  };
  const left = (endsAt: number): string => (endsAt > 0 ? fmtClock(endsAt - (now + s.clockOffset)) : '');

  if (s.result) {
    view.ranking = s.result.ranking.map((r, i) => ({ place: i + 1, name: r.name || name(r.id), isMe: r.id === me, outcome: r.outcome, points: r.points }));
    view.myOutcome = s.result.ranking.find((r) => r.id === me)?.outcome ?? null;
  }
  if (!lobby) {
    if (s.result) {
      view.screen = 'result';
      view.headline = resultHeadline(view.myOutcome);
      return view;
    }
    view.headline = `${def.minPlayers}-${def.maxPlayers} players. Create a lobby or join one below. Leave any time, no penalty.`;
    view.open = s.lobbies.filter((l) => l.activity === browse).map((l) => {
      const full = l.playerIds.length >= l.maxPlayers;
      const joinable = l.phase === 'lobby' && !full;
      return {
        id: l.id, hostName: name(l.hostId), countText: `${l.playerIds.length}/${l.maxPlayers}`, joinable,
        note: l.phase !== 'lobby' ? 'Round in progress' : full ? 'Full' : l.buildingName !== undefined ? l.buildingName : 'Waiting for players',
      };
    });
    return view;
  }

  view.isHost = me !== null && lobby.hostId === me;
  view.countText = `${lobby.playerIds.length}/${lobby.maxPlayers} players`;
  const tag = lobby.activity === 'bear-tag' ? s.tag : null;
  const hs = lobby.activity === 'hide-seek' ? s.hs : null;
  const serverNow = now + s.clockOffset;
  view.rows = lobby.playerIds.map((id) => {
    const row: LobbyPlayerRow = { id, name: name(id), isMe: id === me, isHost: id === lobby.hostId, tag: '', tone: 'none', detail: '' };
    if (tag && tag.phase !== 'lobby') {
      const p = tag.players.find((x) => x.id === id);
      if (tag.itId === id) { row.tag = 'it'; row.tone = 'hot'; }
      else if (p && serverNow < p.safeUntil) { row.tag = 'safe'; row.tone = 'good'; }
      if (p) {
        const itMs = p.itMs + (tag.itId === id && tag.phase === 'playing' ? Math.max(0, serverNow - tag.itSince) : 0);
        row.detail = `${Math.round(itMs / 1000)} s as "it"`;
      }
    } else if (hs && hs.phase !== 'lobby') {
      const p = hs.players.find((x) => x.id === id);
      if (p?.role === 'seeker') { row.tag = 'seeker'; row.tone = 'hot'; }
      else if (p?.found) { row.tag = 'found'; row.tone = 'dim'; }
      else if (p?.role === 'hider') { row.tag = hs.phase === 'hiding' ? 'hiding' : 'hidden'; row.tone = 'good'; }
    }
    return row;
  });

  const phase = tag?.phase ?? hs?.phase ?? 'lobby';
  if (s.result && (lobby.phase === 'ended' || phase === 'ended')) {
    view.screen = 'result';
    view.headline = resultHeadline(view.myOutcome);
    view.canPlayAgain = view.isHost;
    view.startNote = view.isHost ? '' : `Waiting for ${name(lobby.hostId)} to start another round.`;
    return view;
  }
  if (lobby.phase === 'lobby' && (phase === 'lobby' || phase === 'ended')) {
    view.screen = 'waiting';
    const need = def.minPlayers - lobby.playerIds.length;
    view.canStart = view.isHost && need <= 0;
    view.startNote = need > 0 ? `Needs ${need} more player${need === 1 ? '' : 's'} to start.`
      : view.isHost ? 'Everyone here? Start whenever you like.' : `Waiting for ${name(lobby.hostId)} to start.`;
    view.headline = lobby.activity === 'hide-seek' && lobby.buildingName !== undefined
      ? `Playing in ${lobby.buildingName}. Head over while you wait.`
      : lobby.activity === 'bear-tag' ? 'Gather at the Bruin Bear while you wait.' : 'Waiting for players.';
    return view;
  }

  view.screen = 'playing';
  if (tag) {
    view.timerText = left(tag.phaseEndsAt);
    if (tag.phase === 'countdown') { view.timerLabel = 'Starts in'; view.headline = 'Spread out! Someone is about to be "it".'; }
    else if (tag.phase === 'playing') {
      view.timerLabel = 'Time left';
      const frozen = serverNow < tag.itFrozenUntil;
      view.headline = tag.itId === me
        ? (frozen ? 'You are "it"! Count to three, then chase.' : 'You are "it"! Tag someone.')
        : `${tag.itId !== null ? name(tag.itId) : 'Somebody'} is "it". The Bear's plinth is safe for 5 seconds.`;
    } else view.headline = 'Round over.';
  } else if (hs) {
    view.timerText = left(hs.phaseEndsAt);
    const mine = hs.players.find((p) => p.id === me);
    const where = hs.config.buildingName;
    if (hs.phase === 'hiding') {
      view.timerLabel = 'Hiding time';
      view.headline = mine?.role === 'seeker' ? `You are the seeker. Wait outside ${where} until the timer ends.` : `Hide in any classroom of ${where} and stay put.`;
    } else if (hs.phase === 'seeking') {
      view.timerLabel = 'Seeking time';
      const hiding = hs.players.filter((p) => p.role === 'hider' && !p.found).length;
      view.headline = mine?.role === 'seeker' ? `Check the classrooms of ${where}: ${hiding} still hiding.`
        : mine?.found ? 'You were found. Watch the rest of the round.' : 'Stay in your room. Do not get found!';
    } else view.headline = 'Round over.';
  } else {
    view.headline = 'The round is starting...';
  }
  return view;
}

function resultHeadline(outcome: ActivityRanking['outcome'] | null): string {
  switch (outcome) {
    case 'win': return 'You won the round!';
    case 'draw': return 'A draw. Well played.';
    case 'loss': return 'Good round. Go again?';
    case 'cancelled': return 'The round was cancelled. Nothing lost.';
    default: return 'Round over.';
  }
}
