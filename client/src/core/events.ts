// Central typed event bus. Every cross-module notification goes through here so
// that systems (world, player, net, ui, and later: interiors, bus travel, game
// modes) stay decoupled. Add new events to GameEvents; payloads are plain objects.

import type { GameState as NetGameState, PlayerState, Zone, ZoneId } from '../../../shared/types.ts';
import type { Interactable } from '../player/interaction.ts';
import type { Weather } from '../../../shared/protocol-ext.ts';
import type { QualitySettings } from '../perf/settings.ts';
import type { QuestBusEvents } from '../quests/events.ts';
import type { S2CSocial } from '../../../shared/social.ts';
import type { S2CMini } from '../../../shared/minigames.ts';

export type NetStatus = 'offline' | 'connecting' | 'online';

export interface Waypoint {
  /** Target in the zone's exterior coordinates (for buildings/classrooms: the entrance to use). */
  x: number; z: number; label: string; zone: ZoneId;
  /** Building.id the target is (in), when the waypoint is a building or a classroom. */
  buildingId?: string;
  /** Classroom.id (or generic room key) when the waypoint is a room; floor/room give the indoor guidance. */
  classroomId?: string;
  floor?: number;
  room?: string;
  /** Set by the Class Rush mode for its automatic waypoint. */
  rush?: boolean;
  /** Set by the quests feature for the active objective: stays until the quest moves on (no "Arrived" auto-clear). */
  quest?: boolean;
  /** Set for targets outside every zone: the name of the directory action that takes the player there. */
  offCampus?: string;
}

/** What the guide bar / beacons currently point at, in the coordinates of the active scene. */
export interface Guide { text: string; x: number; z: number; y: number; arrived: boolean; }

/** Payload of the 'interact' event. A listener that acts on it must set handled = true. */
export interface InteractEvent { target: Interactable; handled: boolean; }

/** QuestBusEvents (quests/events.ts): quest:event / quest:server / quest:board / stamp:collected / plaque:read ... */
export interface GameEvents extends QuestBusEvents {
  /** Player pressed "Play" on the start screen (or __game.start was called). */
  'game:started': { name: string; color: string };
  /** A zone's data finished loading (real file or dev fixture). */
  'zone:loaded': { zone: Zone; fixture: boolean };
  /** The active scene changed (exterior <-> interior, or zone switch). */
  'scene:changed': { id: string; previous: string | null };
  /** A local teleport completed, including a map jump within the current scene. */
  'player:teleport': Record<string, never>;
  /** The interactable in reach changed (null = nothing in reach). */
  'interact:focus': { target: Interactable | null };
  /** Player pressed E (or tapped the prompt) while an interactable was focused. */
  'interact': InteractEvent;
  'waypoint:changed': { waypoint: Waypoint | null };
  'ui:toast': { text: string; ms?: number };
  'ui:map': { open: boolean };
  /** A modal panel started / stopped blocking gameplay input (Game.blockInput: 'menu', 'map', 'almanac', 'quests' ...). */
  'ui:panel': { reason: string; open: boolean };
  'net:status': { status: NetStatus };
  'net:welcome': { id: string; players: PlayerState[]; game: NetGameState };
  'net:joined': { player: PlayerState };
  'net:left': { id: string; name?: string };
  /** A 'moves' frame: `players` = everybody the server has placed in our zone (full states), `moved` = the ones it updated. */
  'net:snap': { players: PlayerState[]; moved: PlayerState[] };
  /** A player's equipped cosmetics changed ('look'); `player` is the updated full state. */
  'net:look': { player: PlayerState };
  'net:game': { game: NetGameState; event?: 'round-start' | 'round-won' | 'round-timeout' };
  'net:error': { message: string };
  /** A social frame from the server (emote / ping / appearance / sit / state / denied); app/features/social.ts consumes it. */
  'net:social': { msg: S2CSocial };
  /** The local avatar started the UCLA Eight Clap. startMs uses the synchronized server clock. */
  'social:eight-clap': { startMs: number };
  /** A minigame leaderboard frame from the server (mini:submitted / mini:top / mini:ghost); app/features/minigames.ts consumes it. */
  'net:mini': { msg: S2CMini };
  /** Server weather report (all zones), on join and whenever it changes. Also stored in AppContext.weather. */
  'net:weather': { weather: Weather[] };
  // ---- game feel (emitted by app/features/traversal.ts outdoors; audio / fx hook these) ----
  /** A footfall on the ground (walk / run cadence). surface: what is underfoot when known; intensity 0..1.5 (run > walk). */
  'player:step': { surface?: 'grass' | 'concrete' | 'brick' | 'wood' | 'tunnel'; intensity: number };
  /** The player left the ground with a jump (kind 'wall' = kicked off a wall-run / climb). */
  'player:jump': { kind: 'ground' | 'wall' };
  /** Touched down. speed = vertical impact speed (m/s), roll = a landing roll started, x/y/z = feet position. */
  'player:land': { speed: number; roll: boolean; x: number; y: number; z: number };
  /** A landing roll started (always preceded by 'player:land' with roll = true). */
  'player:roll': Record<string, never>;
  /** The swing button was pressed with a candidate anchor (the line is thrown). */
  'traversal:fire': Record<string, never>;
  /** The line attached to an anchor (zone coordinates); combo = swings chained so far without touching ground. */
  'traversal:attach': { x: number; y: number; z: number; combo: number };
  /** The line was released. boost = a well-timed release (factor > 1 in `factor`); speed = speed after release (m/s). */
  'traversal:release': { boost: boolean; factor: number; speed: number };
  /** Chained-swing combo changed: count >= 2 while chaining, 0 when the chain ended (touched ground); best = longest so far. */
  'traversal:combo': { count: number; best: number };
  /** Wind rush level changed noticeably (throttled, ~5 Hz at most): speed in m/s, fx 0..1 intensity for streaks / wind audio. */
  'traversal:wind': { speed: number; fx: number };
  /** Graphics settings changed (Game.applyQuality); the exterior layer, fog range and rain budget already follow them. */
  'quality:changed': { settings: QualitySettings; previous: QualitySettings };
}

type Handler<T> = (payload: T) => void;

export class EventBus<M> {
  private handlers = new Map<keyof M, Set<Handler<never>>>();

  /** Subscribe; returns an unsubscribe function. */
  on<K extends keyof M>(type: K, fn: Handler<M[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) { set = new Set(); this.handlers.set(type, set); }
    set.add(fn as Handler<never>);
    return () => this.off(type, fn);
  }

  once<K extends keyof M>(type: K, fn: Handler<M[K]>): () => void {
    const off = this.on(type, (p) => { off(); fn(p); });
    return off;
  }

  off<K extends keyof M>(type: K, fn: Handler<M[K]>): void {
    this.handlers.get(type)?.delete(fn as Handler<never>);
  }

  emit<K extends keyof M>(type: K, payload: M[K]): void {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      try { (fn as Handler<M[K]>)(payload); }
      catch (err) { console.error(`[bus] handler for "${String(type)}" threw`, err); }
    }
  }
}

export type GameBus = EventBus<GameEvents>;
