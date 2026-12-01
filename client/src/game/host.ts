// What the gameplay slice (directory + waypoints, Class Rush, menu/settings)
// needs from the game. core/game.ts `Game` satisfies this structurally, so
// registerGameplay(game, campus, ...) type-checks without touching the core.

import type * as THREE from 'three';
import type { Building, Classroom, Zone, ZoneId } from '../../../shared/types.ts';
import type { DirectoryEntry } from '../data/campus.ts';
import type { GameBus, Guide, Waypoint } from '../core/events.ts';
import type { LocalState } from '../core/state.ts';

export interface GameplayHost {
  readonly bus: GameBus;
  readonly state: LocalState;
  readonly canvas: HTMLCanvasElement;
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  readonly scenes: { readonly current: { readonly id: string; readonly scene: THREE.Scene; groundAt?(x: number, z: number): number } | null };
  readonly player: { sensitivity: number };
  readonly input: { readonly enabled: boolean; readonly locked: boolean; requestLock(): void; releaseLock(): void };
  readonly net: { readonly online: boolean; serverNow(): number; claim(classroomId: string): boolean };
  readonly quality: { ratio: number; setMaxRatio?(max: number): void };
  readonly ui: {
    readonly root: HTMLElement;
    readonly fullmap?: { readonly el: HTMLElement; readonly open: boolean; setOpen(open: boolean): void; centerOn(x: number, z: number, minScale?: number): void };
    readonly hud?: { toggleFps(): void };
  };
  addSystem(fn: (dt: number, now: number) => void): () => void;
  blockInput(reason: string, blocked: boolean): void;
  currentZone(): Zone | null;
  zoneData(id: ZoneId): Zone | undefined;
  cameraYaw(): number;
}

/** The part of data/campus.ts `Campus` used here. */
export interface GameplayCampus {
  readonly zone: Zone;
  readonly classrooms: Classroom[];
  readonly classroomById: Map<string, Classroom>;
  readonly buildingById: Map<string, Building>;
  readonly hostOf: Map<string, string>;
  readonly approximate: Set<string>;
  hostBuilding(classroomId: string): Building | undefined;
  directory(): DirectoryEntry[];
}

/** The part of interior/index.ts `InteriorSystem` used here (optional: without it guidance stops at the door). */
export interface IndoorGuideProvider {
  guide(w: Waypoint | null): Guide | null;
  locate(classroomId: string): { buildingId: string; floor: number; floorLabel: string; label: string } | null;
}

/** Set / clear the waypoint without the generic "Waypoint set" toast of Game.setWaypoint. */
export function applyWaypoint(host: Pick<GameplayHost, 'bus' | 'state'>, w: Waypoint | null): void {
  host.state.waypoint = w;
  host.bus.emit('waypoint:changed', { waypoint: w });
}
