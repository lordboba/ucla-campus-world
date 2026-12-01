import { describe, expect, it, vi } from 'vitest';
import { PassHealth, composerSamples, planPostChain, type PostPassId } from '../../src/perf/postPlan.ts';
import { applyOverrides, presetSettings, type QualityPreset } from '../../src/perf/settings.ts';

describe('planPostChain', () => {
  it('assembles the chain from preset, toggles and failed passes (AO + bloom before tone mapping, AA after)', () => {
    const cases: [QualityPreset, string, PostPassId[], PostPassId[]][] = [
      // preset, URL overrides, failed passes, expected chain
      ['phone', '', [], []],
      ['laptop', '', [], ['render', 'bloom', 'output', 'fxaa']],
      ['desktop', '', [], ['render', 'ao', 'bloom', 'output', 'smaa']],
      ['desktop', '?post=0', [], []],
      ['desktop', '?ao=0', [], ['render', 'bloom', 'output', 'smaa']],
      ['desktop', '?bloom=0&aa=fxaa', [], ['render', 'ao', 'output', 'fxaa']],
      ['desktop', '?bloomk=0', [], ['render', 'ao', 'output', 'smaa']], // zero-strength bloom = no bloom pass
      ['desktop', '?ao=0&bloom=0&aa=none', [], ['render', 'output']],
      ['laptop', '?ao=1', [], ['render', 'ao', 'bloom', 'output', 'fxaa']],
      ['desktop', '', ['ao', 'smaa'], ['render', 'bloom', 'output']],
      ['desktop', '', ['output'], []], // a failed essential pass means no chain
      ['desktop', '', ['render'], []],
    ];
    for (const [preset, q, failed, expected] of cases) {
      const s = applyOverrides(presetSettings(preset), q);
      expect(planPostChain(s, failed.length ? new Set(failed) : undefined), `${preset}${q} -${failed}`).toEqual(expected);
    }
  });

  it('composerSamples clamps to the device limit', () => {
    for (const [msaa, max, want] of [[4, 16, 4], [4, 2, 2], [0, 16, 0], [4, 0, 0]] as [0 | 2 | 4, number, number][]) expect(composerSamples({ msaa }, max)).toBe(want);
  });
});

describe('PassHealth', () => {
  it('logs each failure once and tells the pipeline what to do', () => {
    const log = vi.fn();
    const h = new PassHealth(log);
    expect(h.fail('bloom', new Error('compile'))).toBe('disable-pass');
    expect(h.fail('bloom')).toBe('already-failed');
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toContain('"bloom"');
    expect(h.chainDisabled).toBe(false);
    expect(h.fail('output')).toBe('disable-chain');
    expect(h.chainDisabled).toBe(true);
    expect(log).toHaveBeenCalledTimes(2);
    expect([...h.failed]).toEqual(['bloom', 'output']);
  });
});
