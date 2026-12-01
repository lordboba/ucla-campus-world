// SocialSystem: the glue between the pure models, the network protocol and the avatars. No DOM, no WebGL (three.js
// scene-graph math only), so the whole flow is unit-testable with fake avatars. The UI pieces (wheel, editor,
// bubbles renderer, ping markers, photo mode) are separate classes that talk to this one.
import type * as THREE from 'three';
import {
  SOCIAL_LIMITS, decodeAppearance, encodeAppearance, isEmoteId,
  type Appearance, type C2SSocial, type EmoteId, type QuickChatId, type S2CSocial, type Vec3Tuple,
} from '../../../shared/social.ts';
import type { ZoneId } from '../../../shared/types.ts';
import { BubbleModel } from './bubbles.ts';
import { EIGHT_CLAP, EmotePlayback, getEmote, movementCancelsEmote, type PlayClaps } from './emotes.ts';
import { applyAppearance } from './outfit.ts';
import { PingModel, formatQuickChat, type PingMarker } from './pings.ts';
import { createPose, type Pose } from './pose.ts';
import { applyPose, findRig } from './rig.ts';
import { DEFAULT_SEAT_HEIGHT, SeatOccupancy, SitController, seatNetId, seatedPose, selectSeat, type Seat } from './seats.ts';

export interface SocialHost {
  /** Send a frame to the server (no-op offline). */
  send(msg: C2SSocial): void;
  /** Server clock (NetClient.serverNow()). */
  serverNow(): number;
  localId(): string | null;
  /** Avatar.group of the local player / of a remote player (null when it does not exist right now). */
  localAvatar(): THREE.Object3D | null;
  remoteAvatar(id: string): THREE.Object3D | null;
  zone(): ZoneId;
  interior(): string | null;
  /** Local player's feet position. */
  position(): readonly [number, number, number];
  /** Colour of a player (for ping markers); optional. */
  colorOf?(id: string): string | undefined;
  /** The server refused something ('taken' seat, rate limit): show it. Optional. */
  notify?(text: string): void;
  /** Procedural handclap at chest height, in the same space as the listener. */
  playClaps?: PlayClaps;
  onEightClap?(startMs: number): void;
}

interface RemoteSocial {
  emote: EmotePlayback;
  appearance: Appearance | null;
  appliedTo: THREE.Object3D | null;
  seat: string | null;
  sitBlend: number;
  posed: boolean;
}

export interface LocalMotion {
  /** PlayerState.anim of the local player this frame. */
  anim: string;
  /** Horizontal speed m/s. */
  speed: number;
  /** Any movement / jump input held (used to stand up from a seat). */
  wantsToMove: boolean;
}

type Reach = { x: number; y?: number; z: number; radius: number };

function eightClapTimeAt(emote: EmotePlayback, now: number, reach: Reach, x: number, y: number, z: number): number {
  if (emote.id !== 'eight-clap' || emote.cancelling || (x - reach.x) ** 2 + (z - reach.z) ** 2 > reach.radius ** 2) return -1;
  if (reach.y !== undefined && Math.abs(y - reach.y) > 3) return -1;
  const seconds = emote.time(now);
  return seconds >= 0 && seconds < EIGHT_CLAP.duration ? seconds : -1;
}

export class SocialSystem {
  readonly bubbles = new BubbleModel();
  readonly pings = new PingModel();
  readonly occupancy = new SeatOccupancy();
  readonly sit = new SitController();
  readonly emote = new EmotePlayback();
  appearance: Appearance | null = null;

  private remotes = new Map<string, RemoteSocial>();
  private pose: Pose = createPose();
  private seatPose: Pose = createPose();
  private localApplied: THREE.Object3D | null = null;
  private localPosed = false;
  private time = 0;
  private lastEmoteSent = -Infinity;
  private lastAppearanceSent = -Infinity;
  private appearanceDirty = false;
  /** Fired when the local player finished standing up: teleport them to `standAt` and re-enable movement. */
  onStood: ((seat: Seat) => void) | null = null;
  /** Fired when the local player starts sitting: snap them to the seat and freeze movement. */
  onSat: ((seat: Seat) => void) | null = null;
  /** Fired for every new world ping marker (e.g. to play a sound or flash the minimap). */
  onPing: ((marker: PingMarker) => void) | null = null;

  constructor(private host: SocialHost) {}

  private remote(id: string): RemoteSocial {
    let r = this.remotes.get(id);
    if (!r) { r = { emote: new EmotePlayback(), appearance: null, appliedTo: null, seat: null, sitBlend: 0, posed: false }; this.remotes.set(id, r); }
    return r;
  }

  // ------------------------------------------------------------ emotes
  /**
   * Start an emote on the local avatar and tell the server. Returns false (nothing happens) while seated on a
   * seat, and when the previous emote started less than SOCIAL_LIMITS.emoteMinIntervalMs ago (the server would
   * drop it, so other players would never see it).
   */
  playEmote(id: EmoteId): boolean {
    if (this.sit.phase !== 'standing') return false;
    const now = this.host.serverNow();
    if (!Number.isFinite(now) || Math.abs(now - this.lastEmoteSent) < SOCIAL_LIMITS.emoteMinIntervalMs + 50) return false;
    this.lastEmoteSent = now;
    this.emote.start(id, now);
    this.host.send({ t: 'social:emote', id, ts: Math.round(now) });
    if (id === 'eight-clap') this.host.onEightClap?.(now);
    return true;
  }
  cancelEmote(): void {
    if (!this.emote.active || this.emote.cancelling) return;
    const now = this.host.serverNow();
    this.emote.cancel(now);
    this.host.send({ t: 'social:emote', id: null, ts: Math.round(now) });
  }
  /** Emote a remote player is currently playing (null when none). */
  remoteEmote(id: string): EmoteId | null { return this.remotes.get(id)?.emote.id ?? null; }

  /** The earliest active cheer in reach drives a shared exhibit, regardless of which visitor is watching. */
  nearbyEightClapTime(reach: Reach): number | null {
    const now = this.host.serverNow(), [x, y, z] = this.host.position();
    let elapsed = eightClapTimeAt(this.emote, now, reach, x, y, z);
    for (const [id, { emote }] of this.remotes) {
      if (emote.id !== 'eight-clap') continue;
      const avatar = this.host.remoteAvatar(id);
      if (avatar?.visible) elapsed = Math.max(elapsed, eightClapTimeAt(emote, now, reach, avatar.position.x, avatar.position.y, avatar.position.z));
    }
    return elapsed >= 0 ? elapsed : null;
  }

  // ------------------------------------------------------------ appearance
  /**
   * Set (and broadcast) the local appearance. The avatar is re-dressed on the next update(). Broadcasts are
   * coalesced to the server's rate limit: rapid changes send only the latest look (from update()).
   */
  setAppearance(a: Appearance, announce = true): void {
    this.appearance = a; this.localApplied = null;
    if (announce) { this.appearanceDirty = true; this.flushAppearance(this.host.serverNow()); }
  }
  private flushAppearance(now: number): void {
    if (!this.appearanceDirty || !this.appearance) return;
    if (Math.abs(now - this.lastAppearanceSent) < SOCIAL_LIMITS.appearanceMinIntervalMs + 50) return;
    this.appearanceDirty = false; this.lastAppearanceSent = now;
    this.host.send({ t: 'social:appearance', a: encodeAppearance(this.appearance) });
  }
  /** Re-send the local state after a (re)connect: appearance and seat. */
  announce(): void {
    if (this.appearance) { this.appearanceDirty = true; this.lastAppearanceSent = -Infinity; this.flushAppearance(this.host.serverNow()); }
    if (this.sit.sitting && this.sit.seat) this.host.send({ t: 'social:sit', seat: seatNetId(this.host.zone(), this.host.interior(), this.sit.seat.id) });
  }
  remoteAppearance(id: string): Appearance | null { return this.remotes.get(id)?.appearance ?? null; }

  // ------------------------------------------------------------ sitting
  /** Predicate for selectSeat / seatInteractables: is this LOCAL seat id taken by somebody else here? */
  seatTaken = (seatId: string): boolean => this.occupancy.takenIn(this.host.zone(), this.host.interior(), this.host.localId())(seatId);

  /** Sit on the nearest free seat of `seats` (the seats of the current space). Returns the seat or null. */
  sitNearest(seats: readonly Seat[], yaw?: number): Seat | null {
    const p = this.host.position();
    const seat = selectSeat(seats, { x: p[0], y: p[1], z: p[2], occupied: this.seatTaken, yaw });
    return seat && this.sitOn(seat) ? seat : null;
  }
  sitOn(seat: Seat): boolean {
    if (this.seatTaken(seat.id) || !this.sit.request(seat)) return false;
    if (this.emote.active) {                       // e.g. the ground-sit loop: other players must stop seeing it too
      this.emote.stop();
      this.host.send({ t: 'social:emote', id: null, ts: Math.round(this.host.serverNow()) });
    }
    this.host.send({ t: 'social:sit', seat: seatNetId(this.host.zone(), this.host.interior(), seat.id) });
    this.onSat?.(seat);
    return true;
  }
  stand(): void { if (this.sit.stand()) this.host.send({ t: 'social:sit', seat: null }); }

  // ------------------------------------------------------------ quick-chat bubbles / pings
  /** Send a quick-chat (`arg`: a place reference for race-you / meet-at). Returns false when rate limited. The own bubble appears with the server echo (at once offline). */
  quickChat(id: QuickChatId, arg?: string): boolean {
    const now = this.host.serverNow(), p = this.host.position();
    const msg = this.pings.compose(id, now, [p[0], p[1], p[2]], arg, this.host.interior());
    if (!msg) return false;
    this.host.send(msg);
    const me = this.host.localId();
    if (me === null) this.receivePing({ t: 'social:ping', from: 'local', name: 'You', zone: this.host.zone(), phrase: msg.phrase, arg: msg.arg, p: msg.p, space: msg.space, ts: now });   // offline echo
    return true;
  }
  /** Send a bare world marker at a position (e.g. a map click). */
  pingAt(pos: Vec3Tuple): boolean {
    const msg = this.pings.composeMarker(this.host.serverNow(), pos, this.host.interior());
    if (!msg) return false;
    this.host.send(msg);
    if (this.host.localId() === null) this.receivePing({ t: 'social:ping', from: 'local', name: 'You', zone: this.host.zone(), p: msg.p, space: msg.space, ts: this.host.serverNow() });
    return true;
  }
  private receivePing(msg: Extract<S2CSocial, { t: 'social:ping' }>): void {
    const now = this.host.serverNow();
    if (msg.phrase) this.bubbles.add(msg.from, formatQuickChat(msg.phrase, this.pings.placeNameOf(msg)), now, 'quick');
    const m = this.pings.receive(msg, now, this.host.zone(), this.host.colorOf?.(msg.from) ?? '#ffd100', this.host.interior());
    if (m) this.onPing?.(m);
  }

  // ------------------------------------------------------------ network
  /** Feed every S2CSocial frame here. Frames about the local player (server echo) are handled too. */
  handleServer(msg: S2CSocial): void {
    const me = this.host.localId();
    switch (msg.t) {
      case 'social:emote': {
        if (msg.from === me) break;                      // already playing locally
        const r = this.remote(msg.from);
        if (msg.id === null) r.emote.cancel(this.host.serverNow());
        else if (isEmoteId(msg.id)) r.emote.start(msg.id, this.host.serverNow(), msg.ts);
        break;
      }
      case 'social:ping': this.receivePing(msg); break;
      case 'social:appearance': {
        if (msg.from === me) break;
        const a = decodeAppearance(msg.a);
        if (a) { const r = this.remote(msg.from); r.appearance = a; r.appliedTo = null; }
        break;
      }
      case 'social:sit': {
        this.occupancy.set(msg.from, msg.seat);
        if (msg.from !== me) this.remote(msg.from).seat = msg.seat;
        break;
      }
      case 'social:state': {
        for (const p of msg.players) {
          if (p.id === me) continue;
          const r = this.remote(p.id);
          if (p.a) { const a = decodeAppearance(p.a); if (a) { r.appearance = a; r.appliedTo = null; } }
          if (p.seat) { r.seat = p.seat; this.occupancy.set(p.id, p.seat); }
          if (p.emote && isEmoteId(p.emote.id)) r.emote.start(p.emote.id, this.host.serverNow(), p.emote.ts);
        }
        break;
      }
      case 'social:denied': {
        if (msg.what === 'sit') { this.sit.denied(); this.host.notify?.(msg.reason === 'taken' ? 'That seat is taken' : 'Could not sit there'); }
        else if (msg.what === 'ping' && msg.reason === 'rate') this.host.notify?.('Slow down a little');
        break;
      }
    }
  }
  /** A player left (bus event 'net:left'). */
  onPlayerLeft(id: string): void { this.remotes.get(id)?.emote.stop(); this.remotes.delete(id); this.occupancy.remove(id); this.bubbles.removeOwner(id); }
  /** Connection lost / new welcome: forget everything known about other players. */
  reset(): void {
    // give back the joint channels this module owns on avatars that outlive the reset
    for (const [id, r] of this.remotes) {
      r.emote.stop();
      if (!r.posed) continue;
      const g = this.host.remoteAvatar(id), rig = g ? findRig(g) : null;
      if (rig) applyPose(rig, this.pose, 0);
    }
    this.remotes.clear(); this.occupancy.clear(); this.bubbles.clear(); this.pings.clear();
  }

  // ------------------------------------------------------------ frame
  private poseAvatar(owner: string, group: THREE.Object3D | null, emote: EmotePlayback, sitBlend: number, seatHeight: number, now: number, wasPosed: boolean): boolean {
    emote.syncClaps(now, group?.visible ? group.position : null, this.host.playClaps);
    if (!group) return false;
    const call = emote.takeEightClapCall(now);
    if (call && group.visible) this.bubbles.add(owner, call.call, emote.startMs + call.ms, 'emote', 620);
    const w = emote.active ? emote.sample(now, this.pose) : 0;
    if (w <= 0 && sitBlend <= 0 && !wasPosed) return false;
    const rig = findRig(group);
    if (!rig) return false;
    if (sitBlend > 0) { seatedPose(this.seatPose, seatHeight, 1, this.time); applyPose(rig, this.seatPose, sitBlend); }
    if (w > 0) applyPose(rig, this.pose, w);
    else if (sitBlend <= 0) applyPose(rig, this.pose, 0);      // one last call restores the channels we own
    return w > 0 || sitBlend > 0;
  }

  /**
   * Per-frame update. MUST run after the local Avatar.update() and RemotePlayers.update() of the same frame
   * (Game.addSystem callbacks do): it applies emote / seated poses on top and (re)dresses avatars.
   */
  update(dt: number, motion: LocalMotion): void {
    const now = this.host.serverNow();
    dt = dt > 0 ? Math.min(dt, 1) : 0;            // NaN / negative / absurd frame times must not poison the blends
    this.time += dt;
    // local: movement cancels emotes; the seat state machine advances
    if (this.emote.active && !this.emote.cancelling && movementCancelsEmote(motion.anim, motion.speed) && this.emote.time(now) > 0.15) this.cancelEmote();
    const seat = this.sit.seat;
    const wasSitting = this.sit.sitting;
    const ev = this.sit.update(dt, motion.wantsToMove);
    if (wasSitting && !this.sit.sitting && this.sit.phase === 'standing-up') this.host.send({ t: 'social:sit', seat: null });
    if (ev === 'stood' && seat) { this.sit.seat = null; this.onStood?.(seat); }
    const local = this.host.localAvatar();
    if (local && this.appearance && this.localApplied !== local) { if (applyAppearance(local, this.appearance)) this.localApplied = local; }
    this.localPosed = this.poseAvatar(this.host.localId() ?? 'local', local, this.emote, this.sit.blend, seat?.height ?? DEFAULT_SEAT_HEIGHT, now, this.localPosed);
    // remotes
    const k = Math.min(1, dt * 6);
    for (const [id, r] of this.remotes) {
      const g = this.host.remoteAvatar(id);
      if (!g) { r.emote.silence(); r.appliedTo = null; continue; }
      if (r.appearance && r.appliedTo !== g) { if (applyAppearance(g, r.appearance)) r.appliedTo = g; }
      r.sitBlend += ((r.seat ? 1 : 0) - r.sitBlend) * k;
      if (!r.seat && r.sitBlend < 0.01) r.sitBlend = 0;
      r.posed = this.poseAvatar(id, g, r.emote, r.sitBlend, DEFAULT_SEAT_HEIGHT, now, r.posed);
    }
    this.flushAppearance(now);
    this.pings.update(now, this.host.zone(), this.host.interior());
  }

  /** Label for the HUD while an emote is running (e.g. "8-Clap"), else null. */
  currentEmoteLabel(): string | null { return this.emote.id ? getEmote(this.emote.id).label : null; }
}
