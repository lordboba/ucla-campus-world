// Inverse of the exterior grading for neutral colours (world/grading.ts: AgX "Punchy" = three.js AgX with
// power 1.35 after the sigmoid, then the sRGB transfer). Needed for ONE thing: fog and the plain sky colour
// are authored as DISPLAY values (three.js mixes fog after tone mapping when it renders straight to the
// screen), but with the post-processing chain the scene is rendered to a linear HDR target and graded
// afterwards — so there the same display colour has to be given as the linear value that grades to it.
// Exact for greys, a per-channel approximation for tinted colours. Pure; unit tested (tests/sky/look.test.ts).

const AGX_MIN_EV = -12.47393, AGX_MAX_EV = 4.026069, PUNCHY_POWER = 1.35;

function contrast(x: number): number {
  const x2 = x * x, x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

const srgbToLinear = (d: number): number => (d <= 0.04045 ? d / 12.92 : ((d + 0.055) / 1.055) ** 2.4);
const linearToSrgb = (l: number): number => (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055);

/** Display value (0..1) a neutral linear scene value `l` grades to at tone mapping exposure `exposure`. */
export function gradeNeutral(l: number, exposure: number): number {
  const x = Math.min(1, Math.max(0, (Math.log2(Math.max(l * exposure, 1e-10)) - AGX_MIN_EV) / (AGX_MAX_EV - AGX_MIN_EV)));
  const y = Math.max(0, contrast(x)) ** PUNCHY_POWER;
  return linearToSrgb(Math.min(1, y ** 2.2));
}

/** Linear scene value that grades to display value `d` (bisection on the monotonic curve). */
export function ungradeNeutral(d: number, exposure: number): number {
  const target = Math.min(0.999, Math.max(0, d));
  let lo = AGX_MIN_EV, hi = AGX_MAX_EV;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (gradeNeutral(2 ** mid / exposure, exposure) < target) lo = mid; else hi = mid;
  }
  return 2 ** ((lo + hi) / 2) / exposure;
}

/** A display colour as three.js needs it for scene.background (an sRGB colour whose LINEAR value grades to it). */
export function ungradeToSrgb(d: number, exposure: number): number { return linearToSrgb(Math.min(1, ungradeNeutral(d, exposure))); }

export { srgbToLinear };
