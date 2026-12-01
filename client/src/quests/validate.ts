// Shape checks for everything that reaches the quests client from OUTSIDE the running program: a persisted
// run (localStorage written by any build, or edited by hand) and server frames. The shared reducer and the
// view models index deep into these objects, so anything that fails here is dropped before it gets there.
// Pure and allocation-light; never throws.
import type { QuestInstance, S2CQuest } from '../../../shared/quests.ts';

type Rec = Record<string, unknown>;
const obj = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string';
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const zone = (v: unknown): boolean => v === 'ucla' || v === 'rosebowl' || v === 'jrs';
const xz = (v: unknown): boolean => Array.isArray(v) && v.length >= 2 && fin(v[0]) && fin(v[1]);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(str);
const opt = (v: unknown, check: (x: unknown) => boolean): boolean => v === undefined || check(v);

function place(v: unknown): boolean {
  return obj(v) && zone(v.zone) && xz(v.pos) && fin(v.radius) && str(v.label) && opt(v.y, fin) && opt(v.floor, fin) && opt(v.buildingId, str);
}
function target(v: unknown): boolean {
  if (!obj(v) || !place(v.place)) return false;
  switch (v.kind) {
    case 'point': return str(v.id);
    case 'building': return str(v.buildingId);
    case 'classroom': return str(v.classroomId);
    case 'dorm-room': return str(v.dormId) && str(v.room);
    case 'poi': return str(v.poiId);
    default: return false;
  }
}

/** True when an objective has every field the reducer, waypointFor and the tracker read for its kind. */
export function usableObjective(v: unknown): boolean {
  if (!obj(v) || !str(v.label) || !opt(v.timeLimitMs, fin) || !opt(v.points, fin)) return false;
  switch (v.kind) {
    case 'go-to': return str(v.pointId) && place(v.place);
    case 'enter-zone': return zone(v.zone) && opt(v.place, place);
    case 'enter-building': return str(v.buildingId) && place(v.place);
    case 'enter-classroom': return str(v.classroomId) && place(v.place);
    case 'enter-dorm-room': return str(v.dormId) && str(v.room) && place(v.place);
    case 'reach-poi': return str(v.poiId) && place(v.place) && opt(v.buildingId, str);
    case 'collect-stamp': return str(v.stampKey) && opt(v.place, place);
    case 'carry': {
      const it = v.item;
      return obj(it) && str(it.id) && str(it.label) && str(it.plural) && target(v.pickup) && target(v.dropoff) && fin(v.items) && opt(v.cartCapacity, fin);
    }
    case 'photo-identify':
      return str(v.photo) && str(v.classroomId) && place(v.place) && Array.isArray(v.hints)
        && v.hints.every((h) => obj(h) && fin(h.afterMs) && str(h.text) && (h.level === 'area' || h.level === 'building' || h.level === 'floor'));
    case 'read-plaque': return str(v.landmarkId) && str(v.plaqueTitle) && place(v.place);
    case 'tag-player': case 'hide-seek-role': return true;
    case 'reach-seat-section': return str(v.sectionId) && place(v.place);
    case 'kick-field-goal':
      return fin(v.needed) && opt(v.place, place) && Array.isArray(v.kicks) && v.kicks.every((k) => {
        if (!obj(k) || !str(k.label) || !obj(k.goal) || !obj(k.wind)) return false;
        const g = k.goal;
        return fin(g.distance) && fin(g.centerX) && fin(g.width) && fin(g.crossbarHeight) && opt(g.uprightHeight, fin);
      });
    case 'time-trial': {
      const m = v.medals;
      return zone(v.zone) && obj(m) && fin(m.goldMs) && fin(m.silverMs) && fin(m.bronzeMs) && Array.isArray(v.checkpoints)
        && v.checkpoints.every((c) => obj(c) && xz(c.pos) && fin(c.y) && fin(c.radius) && opt(c.label, str));
    }
    case 'tunnel-stamps':
      return strings(v.stampIds) && fin(v.needed) && obj(v.places) && Object.values(v.places).every(place) && opt(v.starredStampId, str);
    default: return false;
  }
}

/** Deep check of a revived run (reviveQuestInstance only looks at the top level and at objective kinds). */
export function usableInstance(inst: QuestInstance | null): inst is QuestInstance {
  if (!inst || !Array.isArray(inst.objectives) || !fin(inst.seed)) return false;
  if (!inst.objectives.every(usableObjective)) return false;
  const p = inst.progress as unknown as Rec;
  return fin(p.carrying) && fin(p.delivered) && fin(p.hintsUnlocked) && fin(p.checkpoint) && fin(p.trialStartedAt) && fin(p.kicksTaken) && fin(p.kicksGood) && fin(p.tags);
}

// ---------------------------------------------------------------- server frames
function lobbyInfo(v: unknown): boolean {
  return obj(v) && str(v.id) && (v.activity === 'bear-tag' || v.activity === 'hide-seek') && str(v.hostId) && strings(v.playerIds)
    && fin(v.maxPlayers) && (v.phase === 'lobby' || v.phase === 'running' || v.phase === 'ended') && opt(v.buildingId, str) && opt(v.buildingName, str);
}
const idOrNull = (v: unknown): boolean => v === null || str(v);

function tagState(v: unknown): boolean {
  return obj(v) && str(v.phase) && idOrNull(v.itId) && fin(v.itSince) && fin(v.itFrozenUntil) && fin(v.phaseEndsAt)
    && Array.isArray(v.players) && v.players.every((p) => obj(p) && str(p.id) && fin(p.itMs) && fin(p.safeUntil));
}
function hsState(v: unknown): boolean {
  return obj(v) && str(v.phase) && fin(v.phaseEndsAt) && idOrNull(v.seekerId) && obj(v.config) && str(v.config.buildingName)
    && Array.isArray(v.players) && v.players.every((p) => obj(p) && str(p.id) && (p.role === null || str(p.role)));
}
function tagEvent(e: unknown): boolean {
  if (!obj(e)) return false;
  switch (e.t) {
    case 'joined': case 'left': case 'safe': return str(e.id);
    case 'host': return idOrNull(e.id);
    case 'countdown': return true;
    case 'started': case 'it-changed': return str(e.itId);
    case 'tagged': return str(e.by) && str(e.target);
    case 'rejected': return str(e.id) && str(e.reason);
    case 'ended': return str(e.reason);
    default: return false;
  }
}
function hsEvent(e: unknown): boolean {
  if (!obj(e)) return false;
  switch (e.t) {
    case 'joined': case 'left': return str(e.id);
    case 'host': return idOrNull(e.id);
    case 'hiding': return str(e.seekerId);
    case 'seeking': return fin(e.hiding);
    case 'found': return str(e.id) && str(e.reason);
    case 'rejected': return str(e.id) && str(e.reason);
    case 'ended': return str(e.winner);
    default: return false;
  }
}
function gameState(v: unknown): boolean {
  return obj(v) && fin(v.round) && (v.targetClassroomId === null || str(v.targetClassroomId)) && fin(v.endsAt) && opt(v.lastWinner, str);
}

/**
 * True when `msg` is a well-formed S2CQuest frame. Frames of other protocols (unknown `t`) and malformed quest
 * frames both return false: the manager ignores them.
 */
export function saneServerFrame(msg: unknown): msg is S2CQuest {
  if (!obj(msg)) return false;
  switch (msg.t) {
    case 'rush:state': return typeof msg.optedIn === 'boolean' && (msg.game === null || msg.game === undefined || gameState(msg.game)) && opt(msg.event, str);
    case 'lobby:list': return Array.isArray(msg.lobbies) && msg.lobbies.every(lobbyInfo);
    case 'lobby:state': return msg.lobby === null || lobbyInfo(msg.lobby);
    case 'tag:state': return str(msg.lobbyId) && tagState(msg.state);
    case 'hs:state': return str(msg.lobbyId) && hsState(msg.state);
    case 'tag:event': return str(msg.lobbyId) && tagEvent(msg.event);
    case 'hs:event': return str(msg.lobbyId) && hsEvent(msg.event);
    case 'activity:result':
      return str(msg.lobbyId) && (msg.activity === 'bear-tag' || msg.activity === 'hide-seek') && Array.isArray(msg.ranking)
        && msg.ranking.every((r) => obj(r) && str(r.id) && str(r.outcome) && fin(r.points) && opt(r.name, str));
    case 'quest:board':
      return str(msg.questId) && Array.isArray(msg.entries) && msg.entries.every((e) => obj(e) && str(e.name) && fin(e.ms));
    case 'quest:error': return true;
    default: return false;
  }
}
