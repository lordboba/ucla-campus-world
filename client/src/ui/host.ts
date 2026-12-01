// What the UI needs from the game. Implemented by core/game.ts; keeping it an
// interface means UI modules never import the engine (and can be reused/tested).

import type { PlayerState, Zone } from '../../../shared/types.ts';
import type { GameBus, Waypoint } from '../core/events.ts';
import type { LocalState } from '../core/state.ts';

export interface UiHost {
  readonly bus: GameBus;
  readonly state: LocalState;
  /** Zone of the active exterior (null while loading). */
  currentZone(): Zone | null;
  /** The current zone as the maps draw it: without the outlines its exterior scene dropped (ui/mapDraw.ts zoneWithout). Optional for tests. */
  mapZone?(): Zone | null;
  /** Camera heading as rotation.y (0 = north). */
  cameraYaw(): number;
  /** Other players' latest states. */
  remoteStates(): PlayerState[];
  setWaypoint(w: Waypoint | null): void;
  /** Move the local player to (x, z) in the current zone (outdoors), optionally facing (faceX, faceZ). */
  teleportTo(x: number, z: number, face?: { x: number; z: number }): void;
  /** Block/unblock gameplay input for a named reason ('map', 'menu', ...). */
  blockInput(reason: string, blocked: boolean): void;
  start(name: string, color: string): void;
  /** Gameplay input (false while a panel / menu / modal holds it): hotkeys that OPEN something check it. Optional for tests. */
  readonly input?: { readonly enabled: boolean };
  /** Trigger the focused interactable (touch button / prompt click). */
  interact(): void;
}
