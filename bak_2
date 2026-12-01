// Photo mode camera (pure): free-fly controller with roll and FOV, kept near its anchor and above the ground,
// plus the composition-grid / caption / filter helpers. No three.js, no DOM: photoMode.ts applies the state.

export interface PhotoCamState {
  x: number; y: number; z: number;
  /** Heading as three.js rotation.y (0 looks north / -z, positive turns west). */
  yaw: number;
  /** Positive looks up. */
  pitch: number;
  /** Positive tilts the camera clockwise (its right side drops), so the horizon appears to rise on the right. */
  roll: number;
  /** Vertical field of view in degrees. */
  fov: number;
}

export interface PhotoCamInput {
  /** Local movement axes, each -1..1: forward (along the view direction), right, up (world y). */
  forward: number; right: number; up: number;
  /** Look deltas in radians (already scaled from pixels): positive yawDelta turns left, positive pitchDelta looks up. */
  yawDelta: number; pitchDelta: number;
  /** -1..1 roll rate. */
  roll: number;
  /** Zoom: > 0 narrows the FOV. */
  zoom: number;
  fast: boolean;
}

export const PHOTO_LIMITS = {
  minFov: 12, maxFov: 100, defaultFov: 50,
  maxPitch: 1.5, maxRoll: Math.PI / 2,
  speed: 4, fastSpeed: 14,
  rollRate: 0.9, zoomRate: 35,
  /** Leash: the camera stays within this distance of the anchor (the player). */
  maxDistance: 45,
  minClearance: 0.25,
  maxAbove: 60,
  /** Longest time step integrated at once (s). */
  maxStep: 1,
} as const;

export interface PhotoCamBounds {
  anchor: readonly [number, number, number];
  maxDistance?: number;
  /** Ground / floor height under a point (absolute y). */
  groundAt?: (x: number, z: number) => number;
  /** Optional ceiling (interiors). */
  ceilingAt?: (x: number, z: number) => number;
}

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
/** Input axis: -1..1, NaN / missing -> 0. */
const axis = (v: number): number => (v >= -1 ? (v <= 1 ? v : 1) : v < -1 ? -1 : 0);
/** Wrap to (-PI, PI]. */
export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a <= 0) a += Math.PI * 2;
  return a - Math.PI;
}

export function emptyPhotoInput(): PhotoCamInput { return { forward: 0, right: 0, up: 0, yawDelta: 0, pitchDelta: 0, roll: 0, zoom: 0, fast: false }; }

/** Unit view direction for yaw / pitch (written into out). */
export function viewDirection(yaw: number, pitch: number, out: [number, number, number]): [number, number, number] {
  const cp = Math.cos(pitch);
  out[0] = -Math.sin(yaw) * cp; out[1] = Math.sin(pitch); out[2] = -Math.cos(yaw) * cp;
  return out;
}

/** Start state: the game camera's pose (so entering photo mode does not jump). */
export function photoCamFrom(pos: readonly [number, number, number], yaw: number, pitch: number, fov: number = PHOTO_LIMITS.defaultFov): PhotoCamState {
  return { x: pos[0], y: pos[1], z: pos[2], yaw: wrapAngle(yaw), pitch: clamp(pitch, -PHOTO_LIMITS.maxPitch, PHOTO_LIMITS.maxPitch), roll: 0, fov: clamp(fov, PHOTO_LIMITS.minFov, PHOTO_LIMITS.maxFov) };
}

const _d: [number, number, number] = [0, 0, 0];

/** Keep the camera on its leash and out of the ground. Mutates and returns `s`. */
export function constrainPhotoCam(s: PhotoCamState, b: PhotoCamBounds): PhotoCamState {
  const max = b.maxDistance ?? PHOTO_LIMITS.maxDistance;
  const dx = s.x - b.anchor[0], dy = s.y - b.anchor[1], dz = s.z - b.anchor[2];
  const d = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(d)) { s.x = b.anchor[0]; s.y = b.anchor[1]; s.z = b.anchor[2]; }   // poisoned state: snap back to the anchor
  else if (d > max) { const k = max / d; s.x = b.anchor[0] + dx * k; s.y = b.anchor[1] + dy * k; s.z = b.anchor[2] + dz * k; }
  const g = b.groundAt ? b.groundAt(s.x, s.z) : -Infinity;
  if (Number.isFinite(g) && s.y < g + PHOTO_LIMITS.minClearance) s.y = g + PHOTO_LIMITS.minClearance;
  const c = b.ceilingAt ? b.ceilingAt(s.x, s.z) : Infinity;
  if (Number.isFinite(c) && s.y > c - PHOTO_LIMITS.minClearance) s.y = Math.max(Number.isFinite(g) ? g + PHOTO_LIMITS.minClearance : -Infinity, c - PHOTO_LIMITS.minClearance);
  if (s.y > b.anchor[1] + PHOTO_LIMITS.maxAbove) s.y = b.anchor[1] + PHOTO_LIMITS.maxAbove;
  return s;
}

/** Advance the free camera by dt seconds. Mutates and returns `s`. Allocation-free. */
export function stepPhotoCam(s: PhotoCamState, inp: PhotoCamInput, dt: number, bounds?: PhotoCamBounds): PhotoCamState {
  // a hidden tab / hitch / broken clock must never fling or poison the camera
  dt = dt > 0 ? (dt < PHOTO_LIMITS.maxStep ? dt : PHOTO_LIMITS.maxStep) : 0;
  const yawDelta = Number.isFinite(inp.yawDelta) ? inp.yawDelta : 0, pitchDelta = Number.isFinite(inp.pitchDelta) ? inp.pitchDelta : 0;
  // looking gets slower when zoomed in so a telephoto shot can be framed
  const lookScale = clamp(s.fov / PHOTO_LIMITS.defaultFov, 0.25, 1.5);
  s.yaw = wrapAngle(s.yaw + yawDelta * lookScale);
  s.pitch = clamp(s.pitch + pitchDelta * lookScale, -PHOTO_LIMITS.maxPitch, PHOTO_LIMITS.maxPitch);
  s.roll = clamp(s.roll + axis(inp.roll) * PHOTO_LIMITS.rollRate * dt, -PHOTO_LIMITS.maxRoll, PHOTO_LIMITS.maxRoll);
  s.fov = clamp(s.fov - axis(inp.zoom) * PHOTO_LIMITS.zoomRate * dt, PHOTO_LIMITS.minFov, PHOTO_LIMITS.maxFov);
  let f = axis(inp.forward), r = axis(inp.right), u = axis(inp.up);
  const len = Math.hypot(f, r, u);
  if (len > 1) { f /= len; r /= len; u /= len; }
  if (len > 0) {
    const v = (inp.fast ? PHOTO_LIMITS.fastSpeed : PHOTO_LIMITS.speed) * dt;
    viewDirection(s.yaw, s.pitch, _d);
    // right vector is horizontal (ignores roll, so strafing stays level)
    const rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
    s.x += (_d[0] * f + rx * r) * v; s.y += (_d[1] * f + u) * v; s.z += (_d[2] * f + rz * r) * v;
  }
  if (bounds) constrainPhotoCam(s, bounds);
  return s;
}

/** Euler angles (order 'YXZ') for a three.js camera: camera.rotation.set(x, y, z, 'YXZ'). */
export function photoCamEuler(s: PhotoCamState, out: [number, number, number]): [number, number, number] {
  out[0] = s.pitch; out[1] = s.yaw; out[2] = -s.roll;
  return out;
}

// ---------------------------------------------------------------- composition grid
export type GridKind = 'off' | 'thirds' | 'golden' | 'center' | 'diagonal';
export const GRID_KINDS: readonly GridKind[] = ['off', 'thirds', 'golden', 'center', 'diagonal'];
export interface GridLine { x1: number; y1: number; x2: number; y2: number }
/** Guide lines in normalised 0..1 viewport coordinates. */
export function gridLines(kind: GridKind): GridLine[] {
  const v = (x: number): GridLine => ({ x1: x, y1: 0, x2: x, y2: 1 }), h = (y: number): GridLine => ({ x1: 0, y1: y, x2: 1, y2: y });
  switch (kind) {
    case 'off': return [];
    case 'thirds': return [v(1 / 3), v(2 / 3), h(1 / 3), h(2 / 3)];
    case 'golden': { const g = 1 / 1.618033988749895; return [v(1 - g), v(g), h(1 - g), h(g)]; }
    case 'center': return [v(0.5), h(0.5)];
    case 'diagonal': return [{ x1: 0, y1: 0, x2: 1, y2: 1 }, { x1: 0, y1: 1, x2: 1, y2: 0 }];
  }
}

// ---------------------------------------------------------------- filters (CSS / canvas 2D `filter` strings)
export interface PhotoTone { brightness: number; contrast: number; saturation: number; warmth: number; vignette: number }
export interface PhotoFilter { id: string; label: string; tone: PhotoTone }
export const PHOTO_FILTERS: readonly PhotoFilter[] = [
  { id: 'none', label: 'Natural', tone: { brightness: 1, contrast: 1, saturation: 1, warmth: 0, vignette: 0 } },
  { id: 'golden-hour', label: 'Golden hour', tone: { brightness: 1.04, contrast: 1.06, saturation: 1.18, warmth: 0.35, vignette: 0.25 } },
  { id: 'marine-layer', label: 'Marine layer', tone: { brightness: 1.06, contrast: 0.9, saturation: 0.72, warmth: -0.15, vignette: 0.1 } },
  { id: 'postcard', label: 'Postcard', tone: { brightness: 1.02, contrast: 1.2, saturation: 1.4, warmth: 0.1, vignette: 0.35 } },
  { id: 'yearbook', label: 'Yearbook', tone: { brightness: 1.05, contrast: 1.15, saturation: 0, warmth: 0, vignette: 0.4 } },
  { id: 'late-night', label: 'Late night', tone: { brightness: 0.9, contrast: 1.15, saturation: 0.85, warmth: -0.3, vignette: 0.5 } },
];

/** CSS filter string for a tone (works as `element.style.filter` and as CanvasRenderingContext2D.filter). */
export function toneToCssFilter(t: PhotoTone): string {
  const parts: string[] = [];
  const f = (n: number): string => String(Math.round(n * 1000) / 1000);
  if (t.brightness !== 1) parts.push(`brightness(${f(t.brightness)})`);
  if (t.contrast !== 1) parts.push(`contrast(${f(t.contrast)})`);
  if (t.saturation !== 1) parts.push(`saturate(${f(t.saturation)})`);
  if (t.warmth > 0) parts.push(`sepia(${f(Math.min(1, t.warmth) * 0.6)})`);
  else if (t.warmth < 0) parts.push(`hue-rotate(${f(t.warmth * 28)}deg)`);
  return parts.length ? parts.join(' ') : 'none';
}

// ---------------------------------------------------------------- caption
/** "3:07 PM · Nov 30, 2026" in Los Angeles time, whatever the device's time zone. */
export function formatLaTime(epochMs: number): string {
  try {
    const d = new Date(epochMs);
    const time = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' }).format(d);
    const date = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', year: 'numeric' }).format(d);
    return `${time} · ${date}`;
  } catch { return new Date(epochMs).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'; }
}

export interface PhotoCaption { title: string; lines: string[] }
export function photoCaption(place: string | null, epochMs: number): PhotoCaption {
  const p = (place ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);
  return { title: 'UCLA Campus World', lines: p ? [p, formatLaTime(epochMs) + ' PT'] : [formatLaTime(epochMs) + ' PT'] };
}

export function photoFileName(place: string | null, epochMs: number): string {
  const slug = (place ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  const d = new Date(epochMs);
  const p = (n: number): string => String(n).padStart(2, '0');
  const stamp = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
  return `ucla-campus-world${slug ? '-' + slug : ''}-${stamp}.png`;
}
