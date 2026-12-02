// Game Day scrimmage (pure): 22 players run one passing play on the Rose Bowl field, jog back and run it again.
// Positions are field metres: u along the long axis (+u is the direction the offense drives), v across it.
// No three.js here: app/features/scrimmage.ts turns the poses into avatars.

/** One loop of the play (s): set, snap, the pass, the tackle, jog back, set again. */
export const PLAY_PERIOD = 18;
/** Time of the snap within the loop (s). */
export const SNAP_AT = 2;

export type Team = 'home' | 'away';
type Way = [t: number, u: number, v: number];

export interface ScrimmagePlayer { team: Team; role: string; path: Way[] }
export interface ScrimmagePose { u: number; v: number; /** heading in field terms: atan2(dv, du) of the last motion */ dir: number; speed: number }

const S = SNAP_AT;
/** Formation spot -> play -> back to the same spot, so the loop has no jump. */
function player(team: Team, role: string, u: number, v: number, play: Way[]): ScrimmagePlayer {
  // a tiny step towards the line during the set gives the pose a heading: everyone faces the ball before the snap
  const f = team === 'home' ? 0.01 : -0.01;
  return { team, role, path: [[0, u - f, v], [S, u, v], ...play, [16, u - 2 * f, v], [PLAY_PERIOD, u - f, v]] };
}

/** Line of scrimmage at u = 0, offense (home) below it. The pass goes to the right wideout. */
export function scrimmageRoster(): ScrimmagePlayer[] {
  const line = [-2.8, -1.4, 0, 1.4, 2.8];
  return [
    // home offense: line holds, QB drops and throws at S+2.3, right wideout catches at S+3.3 and is tackled at S+5.5
    ...line.map((v, i) => player('home', `OL${i}`, -0.6, v, [[S + 1.2, 0.6, v * 1.1], [S + 5.5, 1.2, v * 1.1], [S + 7, 1.2, v * 1.1]])),
    player('home', 'TE', -0.6, 4.4, [[S + 1.5, 6, 6], [S + 3.5, 14, 3], [S + 7, 16, 2]]),
    player('home', 'QB', -4.5, 0, [[S + 1.2, -7.5, 0], [S + 2.3, -7.5, 0.5], [S + 7, -4, 4]]),
    player('home', 'RB', -6, -1.5, [[S + 1.2, -4, -4], [S + 3, 2, -9], [S + 7, 6, -9]]),
    player('home', 'WR1', -0.6, 20, [[S + 2, 14, 20], [S + 3.3, 22, 15], [S + 5.5, 37, 12], [S + 7, 38.5, 11.5]]),
    player('home', 'WR2', -0.6, -20, [[S + 2, 14, -20], [S + 3.5, 20, -12], [S + 7, 26, -6]]),
    player('home', 'SL', -1.2, -14, [[S + 1.5, 6, -14], [S + 3, 10, -6], [S + 7, 18, -2]]),
    // away defense
    ...[-4.2, -1.5, 1.5, 4.2].map((v, i) => player('away', `DL${i}`, 0.6, v, [[S + 1.2, 0.2, v * 1.05], [S + 3, -1.5, v * 0.7], [S + 7, -1, v * 0.7]])),
    ...[-5, 0, 5].map((v, i) => player('away', `LB${i}`, 5, v, [[S + 1.5, 7, v * 1.2], [S + 3.5, 12, v + 4], [S + 7, 26, 9 + i]])),
    player('away', 'CB1', 6, 19, [[S + 2, 13, 19.5], [S + 3.3, 20, 17], [S + 5.5, 36.6, 12.6], [S + 7, 38, 11.8]]),
    player('away', 'CB2', 6, -19, [[S + 2, 14, -19], [S + 3.5, 18, -13], [S + 7, 22, -8]]),
    player('away', 'S1', 13, 8, [[S + 2.3, 15, 12], [S + 4.2, 26, 13], [S + 5.6, 36.2, 13.2], [S + 7, 37.5, 12.5]]),
    player('away', 'S2', 13, -8, [[S + 2.3, 15, -4], [S + 5, 24, 4], [S + 7, 30, 6]]),
  ];
}

const mod = (t: number): number => ((t % PLAY_PERIOD) + PLAY_PERIOD) % PLAY_PERIOD;

/** Pose of a player at loop time t (s, wraps). Writes into `out`. */
export function poseAt(p: ScrimmagePlayer, t: number, out: ScrimmagePose): ScrimmagePose {
  const tt = mod(t), w = p.path;
  let i = 0;
  while (i < w.length - 2 && tt > w[i + 1][0]) i++;
  const [t0, u0, v0] = w[i], [t1, u1, v1] = w[i + 1];
  const k = t1 > t0 ? Math.min(1, Math.max(0, (tt - t0) / (t1 - t0))) : 1;
  out.u = u0 + (u1 - u0) * k;
  out.v = v0 + (v1 - v0) * k;
  const du = u1 - u0, dv = v1 - v0, len = Math.hypot(du, dv);
  out.speed = t1 > t0 ? len / (t1 - t0) : 0;
  if (len > 1e-3) out.dir = Math.atan2(dv, du);
  return out;
}

/** The football: held by the QB, in the air from the throw to the catch, then carried by WR1. Height in metres. */
export function ballAt(roster: readonly ScrimmagePlayer[], t: number, pose: ScrimmagePose): { u: number; v: number; h: number } {
  const tt = mod(t), throwAt = S + 2.3, catchAt = S + 3.3;
  const qb = roster.find((p) => p.role === 'QB')!, wr = roster.find((p) => p.role === 'WR1')!;
  if (tt < throwAt || tt > S + 7) { poseAt(qb, tt, pose); return { u: pose.u, v: pose.v, h: 1.3 }; }
  if (tt > catchAt) { poseAt(wr, tt, pose); return { u: pose.u, v: pose.v, h: 1.2 }; }
  const a = poseAt(qb, throwAt, { ...pose }), b = poseAt(wr, catchAt, { ...pose }), k = (tt - throwAt) / (catchAt - throwAt);
  return { u: a.u + (b.u - a.u) * k, v: a.v + (b.v - a.v) * k, h: 1.8 + 6 * k * (1 - k) };
}
