// Mutable game state shared by all systems. Systems write the fields they own
// (documented per field) and everybody may read. Changes that others must react
// to immediately are announced on the event bus; the rest is polled per frame.

import type { GameState as NetGameState, PlayerState, ZoneId } from '../../../shared/types.ts';
import type { Guide, NetStatus, Waypoint } from './events.ts';

export interface LocalState {
  /** True once the player pressed Play. (Game) */
  started: boolean;
  name: string;
  color: string;
  /** Current zone. (Game.setZone) */
  zone: ZoneId;
  /** Building.id when inside a building, else null. (interior system — next agent) */
  interior: string | null;
  /** Classroom.id when inside a classroom, else null. (interior system — next agent) */
  room: string | null;
  /** Feet position in zone-local metres. (PlayerController) */
  pos: [number, number, number];
  /** Avatar heading, radians; 0 faces north (-z), positive turns towards west (three.js rotation.y). */
  yaw: number;
  anim: PlayerState['anim'];
  /** Smoothed frames per second. (MainLoop) */
  fps: number;
  /** Our id as assigned by the server, null while offline. (NetClient) */
  playerId: string | null;
  netStatus: NetStatus;
  /** Round-trip latency estimate in ms, -1 when unknown. (NetClient) */
  pingMs: number;
  /** All players known from the server, including ourselves. (NetClient) */
  players: Map<string, PlayerState>;
  /** Latest "Class Rush" game state from the server. (NetClient) */
  game: NetGameState | null;
  waypoint: Waypoint | null;
  /** Current step of the waypoint guidance (game/guidance.ts); null without a waypoint. */
  guide: Guide | null;
  /** Storey the player is on while indoors (interior/plan.ts numbering), else null. (Travel) */
  floor: number | null;
  /** Short label of where the player is indoors, e.g. "Boelter Hall · Floor 3 · Room 3400". (Travel) */
  indoorLabel: string | null;
  /**
   * Second HUD line while state.interior is set and is not a building floor (optional; e.g. the tunnels set
   * "Underground · imagined layout"). Unset / null: "Indoors · procedural interior" with a floor, else "On the bus".
   */
  indoorNote?: string | null;
  /** Name of the named building the player is next to, if any. (ExteriorScene) */
  nearBuilding: string | null;
  /** Grapple anchor (zone coordinates) while a line is attached outdoors, else null / unset. (traversal feature) */
  g?: [number, number, number] | null;
  /** Equipped cosmetic reward ids, sent with our state so others see our title / trail. (quests feature) */
  cos?: string[];
  /** Riding the mini Bruin Bear: 1 + variant (shared/mount.ts), unset on foot. (mount feature) */
  m?: number;
}

export function createState(): LocalState {
  return {
    started: false, name: 'Bruin', color: '#2774ae', zone: 'ucla', interior: null, room: null,
    pos: [0, 0, 0], yaw: 0, anim: 'idle', fps: 0, playerId: null, netStatus: 'offline', pingMs: -1,
    players: new Map(), game: null, waypoint: null, nearBuilding: null, guide: null, floor: null, indoorLabel: null,
  };
}
