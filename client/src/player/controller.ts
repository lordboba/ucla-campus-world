// Third-person character controller: camera-relative WASD movement, run, jump,
// circle-vs-footprint collision through the active scene's Collider, and an
// orbit camera with "collision-lite" (the boom is shortened when a building
// edge lies between the player and the camera).

import * as THREE from 'three';
import type { SceneBounds } from '../core/sceneManager.ts';
import { clamp, damp, lerpAngle, wrapAngle } from '../core/math.ts';
import type { LocalState } from '../core/state.ts';
import type { Collider } from '../world/collision.ts';
import { Avatar, type AvatarPose } from './avatar.ts';
import type { Input } from './input.ts';

import { PLAYER_RADIUS } from './playerConst.ts';
export { PLAYER_RADIUS };
const WALK_SPEED = 5, RUN_SPEED = 10.5, JUMP_SPEED = 6.2, GRAVITY = 18;
export const EYE = 1.55;
const MAX_STEP = 0.3; // collision sub-step (m) so fast movement cannot tunnel through thin walls
// Terrain following (only while a groundProbe is set, i.e. outdoors): the climb rule lives in ./climbRule.ts
// (shared with the traversal simulation). A refused move is retried along x and z separately so the player
// slides along the foot of a wall instead of sticking to it.
import { canClimb, type GroundProbe } from './climbRule.ts';
export { canClimb, CLIMB_RUN, MAX_CLIMB } from './climbRule.ts';
export type { GroundProbe } from './climbRule.ts';
/** Walking off an edge higher than this starts a fall instead of snapping the feet down. */
const DROP_SNAP = 0.6;

/** What the player wants this frame, as handed to a PlayerMover (already neutral while !canMove / input blocked). */
export interface MoveIntent { moveX: number; moveY: number; run: boolean; jump: boolean; grapple: boolean; camYaw: number; camPitch: number; }
/** What a PlayerMover reports back for the avatar and the shared state. */
export interface MoverResult { anim: LocalState['anim']; speed: number; height: number; pose: AvatarPose | null; }
/**
 * Outdoor movement hook (app/features/traversal.ts: the grapple-and-swing simulation). While one is set, a
 * groundProbe exists (exterior scenes) and ready() is true, it replaces the MOVEMENT half of update(): it moves
 * `position` / `yaw` / `groundY` itself. Camera angles, zoom, the avatar, the shared state and the orbit camera
 * stay with the controller; teleport() tells it where the player was put. Indoors the built-in walker runs.
 */
export interface PlayerMover {
  ready(): boolean;
  teleport(x: number, y: number, z: number, yaw: number): void;
  update(dt: number, ctl: PlayerController, intent: MoveIntent, out: MoverResult): void;
}
/** Camera feel written by the mover every frame (all neutral = the plain orbit camera). */
export interface CameraFx {
  /** Degrees added to the base field of view (speed kick). */
  fovAdd: number;
  /** Boom length multiplier (pull back at speed). */
  distScale: number;
  /** Look-at offset in metres (look-ahead along the motion). */
  lookX: number; lookY: number; lookZ: number;
  /** Follow lag time constant in seconds (0 = rigid). The target never trails by more than MAX_TRAIL metres. */
  lag: number;
}
const MAX_TRAIL = 2.2;

/**
 * Boom length (m) below which the own avatar (about 0.9 m across the shoulders) covers more than three quarters of
 * the view's WIDTH - at 16:9 that is under 0.6 m, on a phone held upright (9:19.5) over 2 m.
 */
export function avatarFillDist(fovDeg: number, aspect: number): number {
  const half = Math.tan((fovDeg * Math.PI) / 360) * aspect;
  return half > 1e-3 ? 0.6 / half : 0;
}

export class PlayerController {
  readonly avatar: Avatar;
  readonly position = new THREE.Vector3();
  /** Avatar heading (rotation.y; 0 = north/-z). */
  yaw = 0;
  /** Camera orbit angles: camYaw 0 looks north; camPitch > 0 looks down from above. */
  camYaw = 0;
  camPitch = 0.32;
  camDist = 7;
  /** Floor height under the player (interiors may set this per storey). */
  groundY = 0;
  /**
   * Height field of the active scene (Game sets it for outdoor scenes, null elsewhere). While set, groundY
   * follows it every frame, teleports land on it, steep steps are refused (MAX_CLIMB) and the camera
   * stays above it.
   */
  groundProbe: GroundProbe | null = null;
  /** Bare ground height anywhere in the scene (terrain), so the camera boom stays out of hillsides. */
  cameraGround: ((x: number, z: number) => number) | null = null;
  /**
   * Soft view blockers the collider does not know (tree crowns): given the look-at point, the unit boom direction
   * and the boom length wanted, returns the length that keeps the camera out of them (<= len). Set by the
   * traversal feature outdoors; null elsewhere.
   */
  cameraOcclusion: ((tx: number, ty: number, tz: number, dx: number, dy: number, dz: number, len: number) => number) | null = null;
  /**
   * Doorways the camera must stay on the inner side of: point on the door, unit normal pointing INTO the room, half
   * width (m). For interiors whose collider is open at the entrance door (the player leaves through it with E): the
   * boom of a player who has just stepped in would otherwise end outside, looking at the back of the door.
   */
  cameraDoors: Array<{ x: number; z: number; nx: number; nz: number; half: number }> | null = null;
  /** The own avatar is hidden while the camera boom is squeezed shorter than this (m). Scenes with tight rooms may raise it (signature interiors: 1.5) and must restore it. */
  avatarHideDist = 1.0;
  /** Set false to freeze movement (cut-scenes, bus ride) while keeping the camera. */
  canMove = true;
  speed = 0;
  /** Mouse/touch look multiplier (settings). */
  sensitivity = 1;
  /** When set, the avatar plays this animation regardless of movement (bus ride, emotes). */
  forcedAnim: LocalState['anim'] | null = null;
  /** Outdoor movement hook (see PlayerMover); null = the built-in walker everywhere. */
  mover: PlayerMover | null = null;
  /** Camera feel (FOV kick, look-ahead, follow lag); the mover writes it, anything else leaves it neutral. */
  readonly camFx: CameraFx = { fovAdd: 0, distScale: 1, lookX: 0, lookY: 0, lookZ: 0, lag: 0 };
  /** True while the mover (not the built-in walker) moved the player this frame. */
  moverActive = false;
  private baseFov = 60;
  private follow = new THREE.Vector3();
  private followValid = false;
  private intent: MoveIntent = { moveX: 0, moveY: 0, run: false, jump: false, grapple: false, camYaw: 0, camPitch: 0 };
  private moved: MoverResult = { anim: 'idle', speed: 0, height: 0, pose: null };
  private velX = 0; private velZ = 0; private velY = 0;
  private onGround = true;
  private curDist = 7;
  private look = { x: 0, y: 0 };
  private p2 = { x: 0, z: 0 };
  private target = new THREE.Vector3();

  constructor(private camera: THREE.PerspectiveCamera, private input: Input, private state: LocalState, private onTeleport?: () => void) {
    this.avatar = new Avatar(state.color);
    this.baseFov = camera.fov;
  }

  /** Move instantly; the collider (if given) pushes the player out of solids. */
  teleport(x: number, z: number, collider?: Collider, y = this.groundY): void {
    this.p2.x = x; this.p2.z = z;
    const probe = this.groundProbe;
    // on a height field the caller's y is only a hint: stand ON the ground, wherever that is
    if (probe) y = probe(x, z, Infinity);
    collider?.resolveCircle(this.p2, PLAYER_RADIUS, y);
    if (probe) {
      // pushed out of a solid: the ground there can be at another height (and may still be inside a
      // neighbour that only overlaps at that height), so settle a few times
      for (let i = 0; i < 3; i++) {
        const gy = probe(this.p2.x, this.p2.z, Infinity);
        if (Math.abs(gy - y) < 0.01) break;
        y = gy;
        if (!collider?.resolveCircle(this.p2, PLAYER_RADIUS, y)) break;
      }
      y = probe(this.p2.x, this.p2.z, Infinity);
      this.groundY = y;
    }
    this.position.set(this.p2.x, y, this.p2.z);
    this.velX = this.velZ = this.velY = 0; this.onGround = true;
    this.curDist = this.camDist;
    this.followValid = false; // the camera snaps with the player
    if (probe) this.mover?.teleport(this.position.x, y, this.position.z, this.yaw);
    this.syncState('idle');
    this.onTeleport?.();
  }

  /** Point avatar and camera in a compass direction (yaw convention: 0 = north). */
  face(yaw: number): void { this.yaw = yaw; this.camYaw = yaw; }

  update(dt: number, collider: Collider | null, bounds?: SceneBounds): void {
    const input = this.input;
    // ---- camera angles ----
    input.consumeLook(this.look);
    this.camYaw = wrapAngle(this.camYaw - this.look.x * 0.0026 * this.sensitivity);
    this.camPitch = clamp(this.camPitch + this.look.y * 0.0022 * this.sensitivity, -0.25, 1.35);
    const zoom = input.consumeZoom();
    if (zoom) this.camDist = clamp(this.camDist * (1 + zoom * 0.12), 2.2, 60);

    // ---- desired velocity (camera relative) ----
    let mx = this.canMove ? input.moveX : 0, my = this.canMove ? input.moveY : 0;
    const mag = Math.hypot(mx, my);
    if (mag > 1) { mx /= mag; my /= mag; }
    const sin = Math.sin(this.camYaw), cos = Math.cos(this.camYaw);
    // sprinting is unlimited: hold Shift to run for as long as you like
    const running = input.run && mag > 0.05 && this.canMove;
    const top = running ? RUN_SPEED : WALK_SPEED;
    const wantX = (-sin * my + cos * mx) * top, wantZ = (-cos * my - sin * mx) * top;
    // ---- outdoors with a mover (traversal): it owns position / yaw / groundY; the rest stays here ----
    const probe = this.groundProbe;
    const mover = probe && this.mover && this.mover.ready() ? this.mover : null;
    this.moverActive = !!mover;
    if (mover) {
      const it = this.intent, pressed = input.consume('jump');
      it.moveX = mx; it.moveY = my; it.run = running; it.camYaw = this.camYaw; it.camPitch = this.camPitch;
      it.jump = this.canMove && (input.jumpHeld || pressed);
      it.grapple = this.canMove && input.grappleHeld;
      const out = this.moved;
      mover.update(dt, this, it, out);
      this.speed = out.speed;
      this.velX = this.velZ = this.velY = 0; this.onGround = true; // a clean hand-over to the walker indoors
      const anim = this.forcedAnim ?? out.anim;
      this.avatar.group.position.copy(this.position);
      this.avatar.group.rotation.y = this.yaw;
      this.avatar.update(dt, anim, this.speed, out.height, this.forcedAnim ? null : out.pose);
      this.syncState(anim);
      this.updateCamera(dt, collider);
      return;
    }
    this.resetCamFx();
    const k = damp(this.onGround ? 14 : 3, dt);
    this.velX += (wantX - this.velX) * k; this.velZ += (wantZ - this.velZ) * k;

    // ---- jump / gravity ----
    if (probe) {
      this.groundY = probe(this.position.x, this.position.z, this.position.y);
      // walked off a ledge: fall instead of snapping down
      if (this.onGround && this.position.y - this.groundY > DROP_SNAP) { this.onGround = false; this.velY = 0; }
    }
    if (this.canMove && input.consume('jump') && this.onGround) { this.velY = JUMP_SPEED; this.onGround = false; }
    if (!this.onGround) {
      // 50 ms slices: a jump keeps its arc when the frame rate is very low (dt can be up to MAX_DT)
      for (let left = dt; left > 1e-6 && !this.onGround; left -= 0.05) {
        const h = Math.min(left, 0.05);
        this.velY -= GRAVITY * h;
        this.position.y += this.velY * h;
        if (this.position.y <= this.groundY) { this.position.y = this.groundY; this.velY = 0; this.onGround = true; }
      }
    } else {
      this.position.y = this.groundY;
    }

    // ---- horizontal move with sub-stepped collision ----
    const dx = this.velX * dt, dz = this.velZ * dt;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / MAX_STEP));
    const p = this.p2; p.x = this.position.x; p.z = this.position.z;
    const sx = dx / steps, sz = dz / steps, feet = this.position.y;
    for (let i = 0; i < steps; i++) {
      const ox = p.x, oz = p.z;
      p.x += sx; p.z += sz;
      collider?.resolveCircle(p, PLAYER_RADIUS, feet);
      if (probe && !canClimb(probe, ox, oz, p.x, p.z, feet)) {
        // too steep: slide along whichever axis is still walkable, else stay
        p.x = ox + sx; p.z = oz;
        collider?.resolveCircle(p, PLAYER_RADIUS, feet);
        if (Math.abs(sx) < 1e-6 || !canClimb(probe, ox, oz, p.x, p.z, feet)) {
          p.x = ox; p.z = oz + sz;
          collider?.resolveCircle(p, PLAYER_RADIUS, feet);
          if (Math.abs(sz) < 1e-6 || !canClimb(probe, ox, oz, p.x, p.z, feet)) { p.x = ox; p.z = oz; }
        }
      }
    }
    if (bounds) { p.x = clamp(p.x, bounds.minX, bounds.maxX); p.z = clamp(p.z, bounds.minZ, bounds.maxZ); }
    // actual speed after collision (so the walk cycle stops when pushing a wall)
    this.speed = dt > 0 ? Math.hypot(p.x - this.position.x, p.z - this.position.z) / dt : 0;
    this.position.x = p.x; this.position.z = p.z;
    if (probe) {
      // follow the ground under the new position in the same frame (no one-frame lag on slopes)
      const feetY = this.position.y;
      this.groundY = probe(p.x, p.z, feetY);
      if (this.onGround) {
        // a ledge (drop steeper than ~50 degrees over this frame's move) starts a fall; a slope is followed,
        // however far one low-fps frame carried the player down it
        const drop = feetY - this.groundY;
        if (drop > DROP_SNAP && drop > Math.hypot(dx, dz) * 1.2) { this.onGround = false; this.velY = 0; }
        else this.position.y = this.groundY;
      } else if (feetY < this.groundY) { this.position.y = this.groundY; this.velY = 0; this.onGround = true; }
    }

    // ---- facing + animation ----
    const moving = mag > 0.05;
    if (moving) this.yaw = lerpAngle(this.yaw, Math.atan2(-wantX, -wantZ), damp(12, dt));
    const anim = this.forcedAnim ?? (moving && this.speed > 0.4 ? (running ? 'run' : 'walk') : 'idle');
    this.avatar.group.position.copy(this.position);
    this.avatar.group.rotation.y = this.yaw;
    this.avatar.update(dt, anim, this.speed, this.position.y - this.groundY);
    this.syncState(anim);

    this.updateCamera(dt, collider);
  }

  /** Undo this frame's horizontal move (the caller refused it, e.g. a step that is too tall). */
  blockMove(x: number, z: number): void {
    this.position.x = x; this.position.z = z;
    this.avatar.group.position.copy(this.position);
    this.speed = 0;
    this.state.pos[0] = x; this.state.pos[2] = z;
  }

  /** Orbit camera only (used while the start screen is up / when movement is not wanted). */
  updateCamera(dt: number, collider: Collider | null): void {
    const fx = this.camFx;
    const t = this.target.set(this.position.x, this.position.y + EYE, this.position.z);
    if (fx.lag > 0 && this.followValid && dt > 0) {
      // slight follow lag: the camera eases after the player, but never trails far (and never through a teleport)
      const f = this.follow.lerp(t, damp(1 / fx.lag, dt));
      const dx = t.x - f.x, dy = t.y - f.y, dz = t.z - f.z, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > MAX_TRAIL * MAX_TRAIL) { const k = 1 - MAX_TRAIL / Math.sqrt(d2); f.x += dx * k; f.y += dy * k; f.z += dz * k; }
      t.copy(f);
    } else { this.follow.copy(t); this.followValid = true; }
    // look-ahead, scaled down while the boom is squeezed in (walls, tree crowns) so the player stays in frame
    const la = this.curDist >= 6 ? 1 : this.curDist / 6;
    t.x += fx.lookX * la; t.y += fx.lookY * la; t.z += fx.lookZ * la;
    const fov = this.baseFov + fx.fovAdd;
    if (Math.abs(this.camera.fov - fov) > 0.01) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
    const cp = Math.cos(this.camPitch), sp = Math.sin(this.camPitch);
    const ox = Math.sin(this.camYaw) * cp, oz = Math.cos(this.camYaw) * cp;
    let want = this.camDist * fx.distScale;
    if (collider) {
      const hit = collider.segmentCast(t.x, t.z, t.x + ox * want, t.z + oz * want, t.y, t.y + sp * want);
      if (hit < 1) want = Math.max(0.6, want * hit - 0.35);
    }
    if (this.cameraDoors) {
      for (const dr of this.cameraDoors) {
        const inside = (t.x - dr.x) * dr.nx + (t.z - dr.z) * dr.nz, out = -(ox * dr.nx + oz * dr.nz);
        if (inside <= 0 || out <= 1e-3) continue;               // the player is not in front of this door / the boom does not point at it
        const lim = (inside - 0.35) / out;
        if (lim >= want) continue;
        const hx = t.x + ox * lim - dr.x, hz = t.z + oz * lim - dr.z;
        if (Math.abs(hz * dr.nx - hx * dr.nz) <= dr.half) want = Math.max(0.6, lim);
      }
    }
    const ground = this.cameraGround;
    if (ground) {
      // hillsides: shorten the boom where it would pass under the ground
      const n = Math.min(24, Math.ceil(want / 1.5));
      for (let k = 1; k <= n; k++) {
        const f = (k / n) * want;
        if (t.y + sp * f < ground(t.x + ox * f, t.z + oz * f) - 0.5) { want = Math.max(0.6, ((k - 1) / n) * want); break; }
      }
    }
    if (this.cameraOcclusion && this.groundProbe) want = Math.max(0.6, this.cameraOcclusion(t.x, t.y, t.z, ox, sp, oz, want));
    // snap in immediately, ease back out
    this.curDist = want < this.curDist ? want : this.curDist + (want - this.curDist) * damp(4, dt);
    const d = this.curDist;
    const cx = t.x + ox * d, cz = t.z + oz * d;
    // never below the floor; on a height field: never under the terrain behind / beside the player either
    const floor = this.groundProbe ? Math.max(this.groundProbe(cx, cz, this.position.y) + 0.35, Math.min(this.groundY, this.position.y) - 40) : this.groundY + 0.25;
    this.camera.position.set(cx, Math.max(floor, t.y + sp * d), cz);
    this.camera.lookAt(t);
    // do not look through our own head when squeezed against a wall; on upright phones the horizontal field of view
    // is so narrow that the avatar fills the frame long before that, so the limit grows with a narrow aspect
    this.avatar.group.visible = d > Math.max(this.avatarHideDist, avatarFillDist(this.camera.fov, this.camera.aspect));
  }

  /** Back to the plain orbit camera (the built-in walker is moving the player). */
  private resetCamFx(): void {
    const fx = this.camFx;
    fx.fovAdd = 0; fx.distScale = 1; fx.lookX = fx.lookY = fx.lookZ = 0; fx.lag = 0;
  }

  private syncState(anim: LocalState['anim']): void {
    const s = this.state;
    s.pos[0] = this.position.x; s.pos[1] = this.position.y; s.pos[2] = this.position.z;
    s.yaw = this.yaw; s.anim = anim;
  }
}
