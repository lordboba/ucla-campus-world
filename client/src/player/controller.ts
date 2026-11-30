// Third-person character controller: camera-relative WASD movement, run, jump,
// circle-vs-footprint collision through the active scene's Collider, and an
// orbit camera with "collision-lite" (the boom is shortened when a building
// edge lies between the player and the camera).

import * as THREE from 'three';
import type { SceneBounds } from '../core/sceneManager.ts';
import { clamp, damp, lerpAngle, wrapAngle } from '../core/math.ts';
import type { LocalState } from '../core/state.ts';
import type { Collider } from '../world/collision.ts';
import { Avatar } from './avatar.ts';
import type { Input } from './input.ts';

export const PLAYER_RADIUS = 0.4;
const WALK_SPEED = 5, RUN_SPEED = 10.5, JUMP_SPEED = 6.2, GRAVITY = 18;
const EYE = 1.55;
const MAX_STEP = 0.3; // collision sub-step (m) so fast movement cannot tunnel through thin walls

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
  /** Ground height anywhere in the scene (terrain), so the camera boom stays out of hillsides. */
  cameraGround: ((x: number, z: number) => number) | null = null;
  /** Set false to freeze movement (cut-scenes, bus ride) while keeping the camera. */
  canMove = true;
  speed = 0;
  /** Mouse/touch look multiplier (settings). */
  sensitivity = 1;
  /** When set, the avatar plays this animation regardless of movement (bus ride, emotes). */
  forcedAnim: LocalState['anim'] | null = null;
  /** Sprint stamina 0..1: drains while running, refills otherwise; running needs > 0. */
  stamina = 1;
  private exhausted = false;
  private velX = 0; private velZ = 0; private velY = 0;
  private onGround = true;
  private curDist = 7;
  private look = { x: 0, y: 0 };
  private p2 = { x: 0, z: 0 };
  private target = new THREE.Vector3();

  constructor(private camera: THREE.PerspectiveCamera, private input: Input, private state: LocalState) {
    this.avatar = new Avatar(state.color);
  }

  /** Move instantly; the collider (if given) pushes the player out of solids. */
  teleport(x: number, z: number, collider?: Collider, y = this.groundY): void {
    this.p2.x = x; this.p2.z = z;
    collider?.resolveCircle(this.p2, PLAYER_RADIUS, y);
    this.position.set(this.p2.x, y, this.p2.z);
    this.velX = this.velZ = this.velY = 0; this.onGround = true;
    this.curDist = this.camDist;
    this.syncState('idle');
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
    // sprint stamina: ~9 s of running, ~5 s to refill; once empty you must recover to 25 % first
    const wantRun = input.run && mag > 0.05 && this.canMove;
    if (this.exhausted && this.stamina > 0.25) this.exhausted = false;
    const running = wantRun && !this.exhausted;
    this.stamina = clamp(this.stamina + (running ? -dt / 9 : dt / 5), 0, 1);
    if (this.stamina <= 0) this.exhausted = true;
    this.state.stamina = this.stamina;
    const top = running ? RUN_SPEED : WALK_SPEED;
    const wantX = (-sin * my + cos * mx) * top, wantZ = (-cos * my - sin * mx) * top;
    const k = damp(this.onGround ? 14 : 3, dt);
    this.velX += (wantX - this.velX) * k; this.velZ += (wantZ - this.velZ) * k;

    // ---- jump / gravity ----
    if (this.canMove && input.consume('jump') && this.onGround) { this.velY = JUMP_SPEED; this.onGround = false; }
    if (!this.onGround) {
      this.velY -= GRAVITY * dt;
      this.position.y += this.velY * dt;
      if (this.position.y <= this.groundY) { this.position.y = this.groundY; this.velY = 0; this.onGround = true; }
    } else {
      this.position.y = this.groundY;
    }

    // ---- horizontal move with sub-stepped collision ----
    const dx = this.velX * dt, dz = this.velZ * dt;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / MAX_STEP));
    const p = this.p2; p.x = this.position.x; p.z = this.position.z;
    for (let i = 0; i < steps; i++) {
      p.x += dx / steps; p.z += dz / steps;
      collider?.resolveCircle(p, PLAYER_RADIUS, this.position.y);
    }
    if (bounds) { p.x = clamp(p.x, bounds.minX, bounds.maxX); p.z = clamp(p.z, bounds.minZ, bounds.maxZ); }
    // actual speed after collision (so the walk cycle stops when pushing a wall)
    this.speed = dt > 0 ? Math.hypot(p.x - this.position.x, p.z - this.position.z) / dt : 0;
    this.position.x = p.x; this.position.z = p.z;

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

  /** Undo this frame's horizontal move (the game refused it, e.g. a step that is too tall). */
  blockMove(x: number, z: number): void {
    this.position.x = x; this.position.z = z;
    this.avatar.group.position.copy(this.position);
    this.speed = 0;
    this.state.pos[0] = x; this.state.pos[2] = z;
  }

  /** Orbit camera only (used while the start screen is up / when movement is not wanted). */
  updateCamera(dt: number, collider: Collider | null): void {
    const t = this.target.set(this.position.x, this.position.y + EYE, this.position.z);
    const cp = Math.cos(this.camPitch), sp = Math.sin(this.camPitch);
    const ox = Math.sin(this.camYaw) * cp, oz = Math.cos(this.camYaw) * cp;
    let want = this.camDist;
    if (collider) {
      const hit = collider.segmentCast(t.x, t.z, t.x + ox * want, t.z + oz * want, t.y, t.y + sp * want);
      if (hit < 1) want = Math.max(0.6, want * hit - 0.35);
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
    // snap in immediately, ease back out
    this.curDist = want < this.curDist ? want : this.curDist + (want - this.curDist) * damp(4, dt);
    const d = this.curDist;
    const cx = t.x + ox * d, cz = t.z + oz * d;
    const floor = Math.max(this.groundY, ground ? ground(cx, cz) : -Infinity) + 0.25;
    this.camera.position.set(cx, Math.max(floor, t.y + sp * d), cz);
    this.camera.lookAt(t);
    this.avatar.group.visible = d > 1.0; // do not look through our own head when squeezed against a wall
  }

  private syncState(anim: LocalState['anim']): void {
    const s = this.state;
    s.pos[0] = this.position.x; s.pos[1] = this.position.y; s.pos[2] = this.position.z;
    s.yaw = this.yaw; s.anim = anim;
  }
}
