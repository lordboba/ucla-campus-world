import { clamp01, smooth, type Pose } from './pose.ts';

// Gesture order and handedness: UCLA Magazine, The Official Illustrated Guide to the Eight-Clap.
// https://newsroom.ucla.edu/magazine/official-illustrated-guide-eight-clap
// Times are an original arrangement. Each event marks palm contact or the apex of a fist pump.
type ClapBeat =
  | { ms: number; kind: 'clap' }
  | { ms: number; kind: 'pump'; side: 'right' | 'left'; call: string };

const FIRST_MS = 1400;
const BEAT_MS = 280;
const beats: ClapBeat[] = [];
let nextMs = FIRST_MS;
function clap(): void {
  beats.push({ ms: nextMs, kind: 'clap' });
  nextMs += BEAT_MS;
}
function pump(call: string, side: 'left' | 'right', hold: number): void {
  beats.push({ ms: nextMs, kind: 'pump', side, call });
  nextMs += hold;
}
for (let i = 0; i < 8; i++) clap();
const firstCallMs = nextMs;
for (const slow of [true, false]) {
  for (const [i, letter] of [...'UCLA'].entries()) {
    pump(letter, i % 2 === 0 ? 'right' : 'left', slow ? BEAT_MS * 2 : BEAT_MS);
    if (slow) { clap(); clap(); clap(); }
  }
}
for (let i = 0; i < 3; i++) pump('Fight!', 'right', BEAT_MS * 2);

export const EIGHT_CLAP_BEATS: readonly ClapBeat[] = beats;
export const EIGHT_CLAP = { first: FIRST_MS / 1000, interval: BEAT_MS / 1000, count: 8, cheerFrom: firstCallMs / 1000, duration: nextMs / 1000 } as const;
/** Contact times of the opening eight, retained for consumers of the social module. */
export function eightClapBeats(): number[] { return beats.slice(0, 8).map(b => b.ms / 1000); }

/** Index of the latest beat, or -1 during the lead-in. */
export function lastEightClapBeat(ms: number): number {
  let i = 0;
  while (i < beats.length && beats[i].ms <= ms) i++;
  return i - 1;
}

function strength(beat: ClapBeat | undefined, ms: number): number {
  if (!beat) return 0;
  const halfWidth = beat.kind === 'clap' ? BEAT_MS / 2 : BEAT_MS * 0.88;
  return smooth(1 - Math.abs(ms - beat.ms) / halfWidth);
}

/** 0..1 palm contact envelope, including the three claps following each of the first four letters. */
export function clapCloseness(t: number): number {
  const ms = t * 1000, i = lastEightClapBeat(ms);
  const a = beats[i], b = beats[i + 1];
  return Math.max(a?.kind === 'clap' ? strength(a, ms) : 0, b?.kind === 'clap' ? strength(b, ms) : 0);
}

export function eightClapPose(t: number, p: Pose): void {
  const ms = t * 1000;
  const contact = clapCloseness(t);
  const inward = 0.26 + 0.36 * contact;
  p.armLX = p.armRX = 0.95;
  p.elbowL = p.elbowR = 1.25;
  p.armLZ = inward; p.armRZ = -inward;
  p.bodyY = -0.015 * contact; p.headRX = -0.05 * contact;

  if (ms < FIRST_MS) {
    const dip = Math.sin(Math.PI * clamp01(ms / 1000));
    const up = smooth((FIRST_MS - ms) / 350);
    p.armLX += (1.99 - 1.4 * dip) * up; p.armRX = p.armLX;
    p.elbowL -= 1.04 * up; p.elbowR = p.elbowL;
    p.armLZ -= 0.62 * up; p.armRZ = -p.armLZ;
    p.bodyRX = -0.22 * dip; p.headRX -= 0.11 * dip;
    return;
  }

  const previous = lastEightClapBeat(ms);
  for (let i = Math.max(0, previous); i <= previous + 1 && i < beats.length; i++) {
    const beat = beats[i];
    if (beat.kind !== 'pump') continue;
    const up = strength(beat, ms);
    if (beat.side === 'right') {
      p.armRX += 1.99 * up; p.armRZ += 0.54 * up; p.elbowR -= 1.01 * up;
    } else {
      p.armLX += 1.99 * up; p.armLZ -= 0.54 * up; p.elbowL -= 1.01 * up;
    }
    p.headRX += 0.09 * up;
  }
}
