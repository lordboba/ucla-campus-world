// Pure planning + health bookkeeping for the post-processing chain (no three.js imports; unit tested).

import type { QualitySettings } from './settings.ts';

export type PostPassId = 'render' | 'ao' | 'bloom' | 'output' | 'fxaa' | 'smaa';

/** Passes whose failure makes the whole chain unusable (fall back to direct rendering). */
export const ESSENTIAL_PASSES: ReadonlySet<PostPassId> = new Set<PostPassId>(['render', 'output']);

/**
 * Ordered pass list for the given settings; empty = no composer (direct render, renderer tone mapping).
 * Order: scene render -> AO (linear HDR) -> bloom (linear HDR) -> output (tone mapping + sRGB) -> AA (on LDR).
 * A chain that would contain nothing but render + output is still built (it is where MSAA + tone mapping
 * happen), unless post is off.
 */
export function planPostChain(s: Pick<QualitySettings, 'post' | 'ao' | 'bloom' | 'bloomStrength' | 'aa'>, failed?: ReadonlySet<PostPassId>): PostPassId[] {
  if (!s.post) return [];
  if (failed && (failed.has('render') || failed.has('output'))) return [];
  const chain: PostPassId[] = ['render'];
  if (s.ao) chain.push('ao');
  if (s.bloom && s.bloomStrength > 0) chain.push('bloom');
  chain.push('output');
  if (s.aa === 'fxaa' || s.aa === 'smaa') chain.push(s.aa);
  return failed ? chain.filter((id) => !failed.has(id)) : chain;
}

/** MSAA samples for the composer target: only meaningful when the chain exists. */
export function composerSamples(s: Pick<QualitySettings, 'msaa'>, maxSamples: number): number {
  return Math.max(0, Math.min(s.msaa, maxSamples | 0));
}

export type FailureAction = 'disable-pass' | 'disable-chain' | 'already-failed';

/** Remembers failed passes for the lifetime of the pipeline and logs each failure exactly once. */
export class PassHealth {
  readonly failed = new Set<PostPassId>();
  constructor(private log: (message: string, error?: unknown) => void = (m, e) => console.warn(m, e ?? '')) {}

  /** Record a failure; returns what the pipeline has to do. */
  fail(id: PostPassId, error?: unknown): FailureAction {
    if (this.failed.has(id)) return 'already-failed';
    this.failed.add(id);
    const essential = ESSENTIAL_PASSES.has(id);
    this.log(`[perf] post-processing pass "${id}" failed and was disabled${essential ? ' (falling back to direct rendering)' : ''}`, error);
    return essential ? 'disable-chain' : 'disable-pass';
  }

  get chainDisabled(): boolean { return this.failed.has('render') || this.failed.has('output'); }
}
