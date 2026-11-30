// Emotes: original procedural animations as PURE pose functions of time (seconds since the emote started).
// No three.js here; rig.ts applies the resulting Pose on top of the base avatar animation.
import { EMOTE_IDS, LOOPING_EMOTES, type EmoteId } from '../../../shared/social.ts';
import { HIP_HEIGHT, ramp, setNeutral, smooth, squat, windowed, type Pose } from './pose.ts';

export interface EmoteDef {
  id: EmoteId;
  label: string;
  /** Two or three letters shown on the wheel segment (no emoji fonts needed). */
  glyph: string;
  /** Seconds; Infinity for emotes that run until cancelled. */
  duration: number;
  /** Runs until cancelled (dances, sitting down). */
  loop: boolean;
  /** Writes the full pose for time t into `out` (which is reset to neutral first by sampleEmote). */
  pose(t: number, out: Pose): void;
}

const PI = Math.PI, TAU = Math.PI * 2;
export const FADE_IN_S = 0.2;
export const FADE_OUT_S = 0.25;

// ---- the UCLA 8-clap: eight claps in rhythm, then a cheer -------------------------------------------------------
export const EIGHT_CLAP = { first: 0.4, interval: 0.3, count: 8, cheerFrom: 2.75, duration: 4.4 } as const;
/** Times (s) at which the hands meet. */
export function eightClapBeats(): number[] {
  const out: number[] = [];
  for (let i = 0; i < EIGHT_CLAP.count; i++) out.push(EIGHT_CLAP.first + i * EIGHT_CLAP.interval);
  return out;
}
/** 1 when the hands touch, 0 when fully apart (only during the clap section). */
export function clapCloseness(t: number): number {
  const ph = (t - EIGHT_CLAP.first) / EIGHT_CLAP.interval;
  if (ph < -0.5 || ph > EIGHT_CLAP.count - 0.5) return 0;
  const c = 0.5 + 0.5 * Math.cos(TAU * ph);
  return c * c;
}

function armsUp(p: Pose, spread: number, bend: number): void {
  // raised arms: outwards keeps its sign
  p.armLX = PI - 0.15; p.armRX = PI - 0.15; p.armLZ = -spread; p.armRZ = spread;
  p.elbowL = bend; p.elbowR = bend;
}

const DEFS: Record<EmoteId, EmoteDef> = {
  wave: {
    id: 'wave', label: 'Wave', glyph: 'Hi', duration: 2.4, loop: false,
    pose(t, p) {
      // upper arm out to the side, forearm up, swinging side to side from the elbow
      p.armRX = PI / 2; p.armRZ = PI / 2 - 0.15;
      p.elbowR = PI / 2 + 0.1 + Math.sin(t * TAU * 2.1) * 0.5;
      p.headRZ = -0.08; p.bodyRZ = -0.03; p.headRY = Math.sin(t * TAU * 1.05) * 0.05;
    },
  },
  cheer: {
    id: 'cheer', label: 'Cheer', glyph: 'Yay', duration: 2.4, loop: false,
    pose(t, p) {
      const hop = Math.abs(Math.sin(t * PI * 2.5));
      armsUp(p, 0.35 + 0.12 * Math.sin(t * TAU * 2.5), 0.25);
      squat(p, 0.28 * (1 - hop));
      p.bodyY += 0.2 * hop;
      p.headRX = 0.18;
    },
  },
  'dance-shuffle': {
    id: 'dance-shuffle', label: 'Shuffle', glyph: 'D1', duration: Infinity, loop: true,
    pose(t, p) {
      // side-to-side two-step with swinging bent arms
      const s = Math.sin(t * TAU / 1.2), c = Math.cos(t * TAU / 1.2), beat = Math.abs(Math.cos(t * TAU / 1.2));
      p.bodyRY = s * 0.35; p.bodyRZ = s * 0.07; p.headRY = -s * 0.2; p.headRZ = -s * 0.06;
      squat(p, 0.16 + 0.12 * beat);
      p.legLX += Math.max(0, s) * 0.5; p.kneeL -= Math.max(0, s) * 0.9; p.legLZ = -0.08 - Math.max(0, s) * 0.1;
      p.legRX += Math.max(0, -s) * 0.5; p.kneeR -= Math.max(0, -s) * 0.9; p.legRZ = 0.08 + Math.max(0, -s) * 0.1;
      p.armLX = 0.5 + c * 0.55; p.armRX = 0.5 - c * 0.55; p.elbowL = 1.5; p.elbowR = 1.5; p.armLZ = -0.25; p.armRZ = 0.25;
    },
  },
  'dance-bounce': {
    id: 'dance-bounce', label: 'Bounce', glyph: 'D2', duration: Infinity, loop: true,
    pose(t, p) {
      // alternating "reach for the sky" with a hand on the hip, bouncing on every beat
      const beat = t / 0.5, half = Math.floor(beat / 2) % 2 === 0, f = beat - Math.floor(beat);
      const bounce = Math.sin(f * PI);
      const sw = smooth(Math.min(1, (beat / 2 - Math.floor(beat / 2)) * 5));   // quick switch at the start of each 2 beats
      const r = half ? sw : 1 - sw;                                         // 1 = right arm up
      squat(p, 0.12 + 0.2 * (1 - bounce));
      const up = (k: number, side: number): [number, number, number] => [0.25 + (PI - 0.75) * k, side * (0.75 - 0.3 * k), 1.75 - 1.6 * k];
      const [rx, rz, re] = up(r, 1), [lx, lz, le] = up(1 - r, -1);
      p.armRX = rx; p.armRZ = rz; p.elbowR = re + 0.2 * bounce * r;
      p.armLX = lx; p.armLZ = lz; p.elbowL = le + 0.2 * bounce * (1 - r);
      p.bodyRZ = (r - 0.5) * -0.16; p.bodyRY = (r - 0.5) * 0.3; p.headRZ = (r - 0.5) * 0.14; p.headRX = 0.06 * bounce;
    },
  },
  'eight-clap': {
    id: 'eight-clap', label: '8-Clap', glyph: '8x', duration: EIGHT_CLAP.duration, loop: false,
    pose(t, p) {
      const cheer = ramp(t, EIGHT_CLAP.cheerFrom - 0.2, EIGHT_CLAP.cheerFrom + 0.1);
      const c = clapCloseness(t);
      // clap: forearms up in front of the chest, hands swing together
      const inward = 0.26 + 0.36 * c;
      p.armLX = 0.95; p.armRX = 0.95; p.elbowL = 1.25; p.elbowR = 1.25; p.armLZ = inward; p.armRZ = -inward;
      p.bodyY = -0.015 * c; p.headRX = -0.05 * c;
      if (cheer > 0) {
        // fists punched up, three small hops
        const tt = t - EIGHT_CLAP.cheerFrom, hop = tt > 0 ? Math.abs(Math.sin(tt * PI * 2.4)) : 0;
        const k = cheer;
        p.armLX += (PI - 0.2 - p.armLX) * k; p.armRX += (PI - 0.2 - p.armRX) * k;
        p.armLZ += (-0.4 - p.armLZ) * k; p.armRZ += (0.4 - p.armRZ) * k;
        p.elbowL += (0.15 + 0.5 * (1 - hop) - p.elbowL) * k; p.elbowR += (0.15 + 0.5 * (1 - hop) - p.elbowR) * k;
        squat(p, 0.22 * (1 - hop) * k);
        p.bodyY += 0.16 * hop * k; p.headRX = 0.2 * k;
      }
    },
  },
  point: {
    id: 'point', label: 'Point', glyph: 'Pt', duration: 2.2, loop: false,
    pose(t, p) {
      const k = windowed(t, 0, 2.2, 0.3), jab = Math.sin(t * TAU * 1.5) * 0.04;
      p.armRX = (PI / 2 + 0.08 + jab) * k; p.armRZ = 0.06 - 0.12 * k; p.elbowR = 0.08 * (1 - k);
      p.bodyRY = 0.22 * k; p.headRY = -0.2 * k; p.bodyRX = -0.05 * k;
      p.armLX = -0.15 * k; p.elbowL = 0.3 * k;
    },
  },
  shrug: {
    id: 'shrug', label: 'Shrug', glyph: '??', duration: 2.0, loop: false,
    pose(t, p) {
      const k = windowed(t, 0, 2.0, 0.35);
      p.armLX = 0.35 * k; p.armRX = 0.35 * k; p.armLZ = -0.06 - 0.5 * k; p.armRZ = 0.06 + 0.5 * k;
      p.elbowL = 0.08 + 1.5 * k; p.elbowR = 0.08 + 1.5 * k; p.armLY = 0.5 * k; p.armRY = -0.5 * k;
      p.bodyY = 0.035 * k; p.headRZ = 0.16 * k; p.headRX = 0.06 * k;
    },
  },
  sit: {
    id: 'sit', label: 'Sit down', glyph: 'Sit', duration: Infinity, loop: true,
    pose(t, p) {
      // sitting on the ground, knees up, hands on the knees; idle sway
      const k = ramp(t, 0, 0.55), sway = Math.sin(t * 0.9) * 0.02;
      p.bodyY = -0.6 * k; p.bodyRX = 0.1 * k; p.bodyZ = 0.1 * k;
      p.legLX = 2.0 * k; p.legRX = 2.0 * k; p.kneeL = -1.95 * k; p.kneeR = -1.95 * k; p.legLZ = -0.1 * k; p.legRZ = 0.1 * k;
      p.armLX = 1.05 * k; p.armRX = 1.05 * k; p.elbowL = 0.08 + 0.3 * k; p.elbowR = 0.08 + 0.3 * k;
      p.headRX = (-0.05 + sway) * k; p.headRY = Math.sin(t * 0.37) * 0.25 * k;
    },
  },
  'thumbs-up': {
    id: 'thumbs-up', label: 'Thumbs up', glyph: 'OK', duration: 2.0, loop: false,
    pose(t, p) {
      const k = windowed(t, 0, 2.0, 0.28), pump = Math.max(0, Math.sin(t * TAU * 1.6)) * 0.14;
      p.armRX = (0.75 + pump) * k; p.armRZ = 0.06 + 0.2 * k; p.elbowR = 0.08 + 1.55 * k; p.armRY = -0.25 * k;
      p.headRX = -0.1 * k * Math.max(0, Math.sin(t * TAU * 1.6)); p.bodyRZ = -0.03 * k;
    },
  },
  facepalm: {
    id: 'facepalm', label: 'Facepalm', glyph: 'Ugh', duration: 2.8, loop: false,
    pose(t, p) {
      const k = windowed(t, 0, 2.8, 0.4), shake = Math.sin(t * TAU * 1.3) * windowed(t, 0.6, 2.4, 0.3);
      p.armRX = 1.15 * k; p.armRZ = 0.06 - 0.5 * k; p.elbowR = 0.08 + 2.15 * k;
      p.headRX = -0.38 * k; p.headRY = 0.13 * shake; p.bodyRX = -0.07 * k;
      p.armLX = 0.1 * k; p.elbowL = 0.08 + 0.25 * k;
    },
  },
  bow: {
    id: 'bow', label: 'Bow', glyph: 'Bow', duration: 2.6, loop: false,
    pose(t, p) {
      // bend at the hips: the body leans forward while the legs stay vertical and the feet stay planted
      const th = 0.75 * windowed(t, 0, 2.6, 0.7);
      p.bodyRX = -th; p.legLX = th; p.legRX = th;
      p.bodyZ = HIP_HEIGHT * Math.sin(th); p.bodyY = HIP_HEIGHT * (1 - Math.cos(th));
      p.headRX = -0.25 * th;
      p.armRX = th; p.armLX = th * 0.9; p.armLZ = -0.06 + 0.55 * th; p.elbowL = 0.08 + 1.9 * th;   // left arm folded across
    },
  },
};

export const EMOTES: readonly EmoteDef[] = EMOTE_IDS.map((id) => DEFS[id]);
export function getEmote(id: EmoteId): EmoteDef { return DEFS[id]; }
export function isLoopingEmote(id: EmoteId): boolean { return LOOPING_EMOTES.has(id); }

/** Full pose of emote `id` at `t` seconds (t is clamped to >= 0). Allocation-free. */
export function sampleEmote(id: EmoteId, t: number, out: Pose): Pose {
  setNeutral(out);
  DEFS[id].pose(Math.max(0, t), out);
  return out;
}

/**
 * Blend weight 0..1 of an emote at `t` seconds. `sinceSeen` (s) = how long the viewer has known about it (a late
 * joiner fades in instead of popping); `sinceCancel` (s) >= 0 once cancelled. 0 means "finished: drop it".
 */
export function emoteWeight(id: EmoteId, t: number, sinceSeen: number = t, sinceCancel = -1): number {
  if (!(t >= 0)) return 0;             // also rejects NaN (a broken clock must not write NaN into the rig)
  const d = DEFS[id].duration;
  if (t >= d) return 0;
  let w = smooth(Math.min(t, sinceSeen) / FADE_IN_S);
  if (Number.isFinite(d)) w *= smooth((d - t) / FADE_OUT_S);
  if (sinceCancel >= 0) w *= 1 - smooth(sinceCancel / FADE_OUT_S);
  return w;
}

/** True when a movement state must cancel the running emote (any locomotion or traversal). */
export function movementCancelsEmote(anim: string, speed: number): boolean {
  return anim !== 'idle' || speed > 0.35;
}

/**
 * One avatar's emote playback (local or remote). Times are epoch ms on the SERVER clock, so every client that
 * knows (id, startMs) shows the same pose at the same moment.
 */
export class EmotePlayback {
  id: EmoteId | null = null;
  startMs = 0;
  private seenMs = 0;
  private cancelMs = -1;

  /** `nowMs` = server clock now; `startMs` defaults to now (a remote start passes the sender's timestamp). */
  start(id: EmoteId, nowMs: number, startMs: number = nowMs): void {
    // never trust a start in the future or one that is already over
    const s = Math.min(startMs, nowMs);
    if (Number.isFinite(DEFS[id].duration) && (nowMs - s) / 1000 >= DEFS[id].duration) { this.id = null; return; }
    this.id = id; this.startMs = s; this.seenMs = nowMs; this.cancelMs = -1;
  }

  /** Begin fading out (no-op when idle or already cancelling). */
  cancel(nowMs: number): void { if (this.id && this.cancelMs < 0) this.cancelMs = nowMs; }
  stop(): void { this.id = null; }
  get active(): boolean { return this.id !== null; }
  get cancelling(): boolean { return this.id !== null && this.cancelMs >= 0; }
  /** Seconds into the emote. */
  time(nowMs: number): number { return (nowMs - this.startMs) / 1000; }

  /** Writes the pose and returns its blend weight; 0 = nothing to apply (and the playback is cleared). */
  sample(nowMs: number, out: Pose): number {
    if (!this.id) return 0;
    const t = this.time(nowMs);
    if (!Number.isFinite(t)) return 0;           // broken clock this frame: apply nothing, keep the emote
    const w = emoteWeight(this.id, t, (nowMs - this.seenMs) / 1000 + 1e-6, this.cancelMs >= 0 ? (nowMs - this.cancelMs) / 1000 : -1);
    if (w <= 0 && (t > 0 || this.cancelMs >= 0)) { if (t >= FADE_IN_S || this.cancelMs >= 0) this.id = null; return 0; }
    sampleEmote(this.id, t, out);
    return w;
  }
}
