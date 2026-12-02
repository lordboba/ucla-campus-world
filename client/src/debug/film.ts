// Film mode: render a scripted camera move one frame at a time, for promo videos (promo/film.cjs).
// The game clock steps exactly 1/fps per frame (core/loop.ts step), so NPCs, flags and the bus move at real speed
// however slow the capture is. Shots are written relative to a named map feature (a building, path or area of the
// zone data), never in raw map coordinates.
//
//   __game.film.begin()                         stop real time
//   __game.film.shot({ zone, anchor, keys })    go there, warm up, return the shot's length (s)
//   __game.film.frame()                         advance one frame, return it as a JPEG data URL
//   __game.film.end()                           back to real time and the player's camera

import * as THREE from 'three';
import type { XZ, Zone, ZoneId } from '../../../shared/types.ts';
import type { Game } from '../core/game.ts';

export type Vec3 = [number, number, number];

/** One camera keyframe. Positions are metres from the anchor: x east, z south (game frame), y above the anchor's ground. */
export interface FilmKey {
  t: number;
  pos: Vec3;
  /** Point the camera looks at, same frame as pos. */
  at: Vec3;
  /** Vertical field of view in degrees (default 50). */
  fov?: number;
}

export interface FilmShot {
  zone: ZoneId;
  /** Name of a building, path or area in the zone data. */
  anchor: string;
  keys: FilmKey[];
  /** Where the (hidden) player stands, relative to the anchor: NPCs, trees and grass gather around it. Default: the first key's `at`. */
  stand?: [number, number];
  /** Seconds simulated before the first frame so walkers spawn and models stream in (default 4). */
  warmup?: number;
  /** Absolute origin [x, y, z] instead of the anchor's (e.g. the middle of the Rose Bowl field at field height). */
  origin?: Vec3;
  /** Map directions of the keys' x and z axes (unit vectors), e.g. across and along a field. Default: east and south. */
  basis?: { x: [number, number]; z: [number, number] };
}

const DEFAULT_FOV = 50;
/** Scene objects that guide a player but have no place in a film: name labels, return-point light pillars. */
const FILM_HIDDEN = new Set(['labels', 'return-beacons', 'field-gate-beacons', 'waypoint-beacon']);

/** Ease in and out, but keep some speed in the middle (half linear, half smoothstep). */
export function ease(u: number): number {
  const c = Math.min(1, Math.max(0, u));
  return 0.5 * c + 0.5 * c * c * (3 - 2 * c);
}

function catmull(p0: number, p1: number, p2: number, p3: number, s: number): number {
  const s2 = s * s, s3 = s2 * s;
  return 0.5 * (2 * p1 + (p2 - p0) * s + (2 * p0 - 5 * p1 + 4 * p2 - p3) * s2 + (3 * p1 - p0 - 3 * p2 + p3) * s3);
}

/** Camera at time t (s): a smooth curve through the keys, eased over the whole shot. Keys must be sorted by t. */
export function sampleKeys(keys: readonly FilmKey[], t: number): { pos: Vec3; at: Vec3; fov: number } {
  if (keys.length === 0) throw new Error('film: a shot needs at least one key');
  const first = keys[0], last = keys[keys.length - 1];
  if (keys.length === 1 || last.t <= first.t) return { pos: [...first.pos], at: [...first.at], fov: first.fov ?? DEFAULT_FOV };
  const tt = first.t + ease((t - first.t) / (last.t - first.t)) * (last.t - first.t);
  let i = 0;
  while (i < keys.length - 2 && tt > keys[i + 1].t) i++;
  const k0 = keys[Math.max(0, i - 1)], k1 = keys[i], k2 = keys[i + 1], k3 = keys[Math.min(keys.length - 1, i + 2)];
  const s = (tt - k1.t) / (k2.t - k1.t);
  const v = (f: (k: FilmKey) => Vec3): Vec3 => [0, 1, 2].map((a) => catmull(f(k0)[a], f(k1)[a], f(k2)[a], f(k3)[a], s)) as Vec3;
  const fov = (k: FilmKey) => k.fov ?? DEFAULT_FOV;
  return { pos: v((k) => k.pos), at: v((k) => k.at), fov: fov(k1) + (fov(k2) - fov(k1)) * s };
}

function centroid(points: readonly XZ[]): XZ {
  let x = 0, z = 0;
  for (const p of points) { x += p[0]; z += p[1]; }
  return [x / points.length, z / points.length];
}

/** Map position of a named building (its centroid), path or area (mean of its points) in the zone data. */
export function anchorOf(zone: Pick<Zone, 'buildings' | 'paths' | 'areas'>, name: string): XZ {
  const b = zone.buildings.find((x) => x.name === name);
  if (b) return b.centroid;
  const path = zone.paths.filter((x) => x.name === name);
  if (path.length) return centroid(path.flatMap((x) => x.points));
  const area = zone.areas.find((x) => x.name === name);
  if (area) return centroid(area.ring);
  throw new Error(`film: no building, path or area named "${name}"`);
}

/** Street-level ground height at (x, z) of a zone (main.ts passes ZoneWorld.groundAt with the 'street' probe). */
export type FilmGround = (zone: ZoneId, x: number, z: number) => number;

export function createFilm(game: Game, groundAt: FilmGround) {
  const camTarget = new THREE.Vector3();
  let keys: FilmKey[] = [];
  let origin: Vec3 = [0, 0, 0];
  let bx: [number, number] = [1, 0], bz: [number, number] = [0, 1];
  const world = (v: Vec3, out: THREE.Vector3) =>
    out.set(origin[0] + v[0] * bx[0] + v[2] * bz[0], origin[1] + v[1], origin[2] + v[0] * bx[1] + v[2] * bz[1]);
  let t = 0, fps = 30;

  const place = (camera: THREE.PerspectiveCamera): void => {
    const c = sampleKeys(keys, t);
    world(c.pos, camera.position);
    world(c.at, camTarget);
    camera.lookAt(camTarget);
    // ambient life spawns and retires walkers outside the player's view cone: make that cone the film camera's
    game.player.camYaw = Math.atan2(camera.position.x - camTarget.x, camera.position.z - camTarget.z);
    if (Math.abs(camera.fov - c.fov) > 1e-3) { camera.fov = c.fov; camera.updateProjectionMatrix(); }
    // the player stands at the shot's focus only so the world gathers there: keep them and the game's guides out of frame
    game.player.avatar.group.visible = false;
    // (several features keep their own label group: walk the whole scene, film mode is capture-bound anyway)
    game.scenes.current?.scene.traverse((o) => { if (FILM_HIDDEN.has(o.name)) o.visible = false; });
  };

  return {
    /** Stop real time; from now on only frame() advances the game. */
    begin(framesPerSecond = 30): void {
      fps = framesPerSecond;
      game.loop.step(0);
    },
    /** Move to the shot's zone and anchor and simulate the warm-up. Returns the shot's length in seconds. */
    async shot(s: FilmShot): Promise<number> {
      if (game.state.zone !== s.zone) { game.net.markTeleport(4000); await game.setZone(s.zone); }
      const zone = game.zoneData(s.zone);
      if (!zone) throw new Error(`film: zone ${s.zone} is not loaded`);
      const [ax, az] = s.origin ? [s.origin[0], s.origin[2]] : anchorOf(zone, s.anchor);
      origin = s.origin ?? [ax, groundAt(s.zone, ax, az), az];
      [bx, bz] = s.basis ? [s.basis.x, s.basis.z] : [[1, 0], [0, 1]];
      keys = [...s.keys].sort((a, b) => a.t - b.t);
      const stand = s.stand ?? [keys[0].at[0], keys[0].at[2]];
      const p = world([stand[0], 0, stand[1]], camTarget);
      game.teleport(p.x, p.z);
      t = keys[0].t;
      game.cameraOverride = place;
      const warm = Math.round((s.warmup ?? 4) * fps);
      for (let i = 0; i < warm; i++) {
        game.loop.step(1 / fps);
        await new Promise((r) => setTimeout(r, 15)); // real time for model / texture loads and decodes to land
      }
      return keys[keys.length - 1].t - keys[0].t;
    },
    /** Render the frame at the current time, then advance by one frame. JPEG data URL of the canvas ('' when quality is 0: render only). */
    frame(quality = 0.92): string {
      game.loop.step(1 / fps);
      const url = quality > 0 ? game.renderer.domElement.toDataURL('image/jpeg', quality) : '';
      t += 1 / fps;
      return url;
    },
    /** Back to real time and the player's own camera. */
    end(): void {
      game.cameraOverride = null;
      game.player.avatar.group.visible = true;
      game.loop.start();
    },
  };
}
