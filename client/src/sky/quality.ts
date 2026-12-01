// Per-preset budgets for the sky module (pure data + pure helpers).

import type { QualityPreset } from '../../../shared/protocol-ext.ts';

export interface SkyQuality {
  /** Sky dome tessellation (width, height segments). */
  domeSegments: [number, number];
  /** 0 = single noise fetch pair, 1 = + sun-side self shadowing, 2 = + high wispy layer. */
  cloudDetail: 0 | 1 | 2;
  starCount: number;
  /** Streaks drawn at rainIntensity 1. */
  rainMaxStreaks: number;
  /** Below this rainIntensity no rain is drawn at all (phone skips light drizzle). */
  rainMinIntensity: number;
  /** Shadow cascades: 0 = shadows off. */
  shadowCascades: 0 | 1 | 2;
  shadowMapSize: number;
  /** Half-extent in metres of each cascade's square footprint around the focus point. */
  shadowRadii: number[];
}

export const SKY_QUALITY: Readonly<Record<QualityPreset, SkyQuality>> = {
  phone: {
    domeSegments: [16, 10], cloudDetail: 0, starCount: 700, rainMaxStreaks: 1200, rainMinIntensity: 0.3,
    shadowCascades: 0, shadowMapSize: 0, shadowRadii: [],
  },
  laptop: {
    domeSegments: [24, 14], cloudDetail: 1, starCount: 1800, rainMaxStreaks: 4500, rainMinIntensity: 0.02,
    shadowCascades: 1, shadowMapSize: 1536, shadowRadii: [48],
  },
  desktop: {
    domeSegments: [32, 18], cloudDetail: 2, starCount: 3500, rainMaxStreaks: 9000, rainMinIntensity: 0.02,
    shadowCascades: 2, shadowMapSize: 2048, shadowRadii: [34, 150],
  },
};

/** Number of rain streaks to draw for a preset and a 0..1 rain intensity. */
export function rainStreakCount(preset: QualityPreset, rainIntensity: number): number {
  const q = SKY_QUALITY[preset];
  if (!(rainIntensity > 0) || rainIntensity < q.rainMinIntensity) return 0;
  const k = Math.min(1, rainIntensity);
  return Math.round(q.rainMaxStreaks * (0.15 + 0.85 * k));
}
