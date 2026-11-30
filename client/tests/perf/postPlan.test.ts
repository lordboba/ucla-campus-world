import { describe, expect, it, vi } from 'vitest';
import { PassHealth, composerSamples, planPostChain, type PostPassId } from '../../src/perf/postPlan.ts';
import { applyOverrides, presetSettings } from '../../src/perf/settings.ts';

describe('planPostChain', () => {
  it('assembles the chain per preset', () => {
    expect(planPostChain(presetSettings('phone'))).toEqual([]);
    expect(planPostChain(presetSettings('laptop'))).toEqual(['render', 'bloom', 'output', 'fxaa']);
    expect(planPostChain(presetSettings('desktop'))).toEqual(['render', 'ao', 'bloom', 'output', 'smaa']);
  });

  it('honours individual toggles and keeps the order (AO + bloom before tone mapping, AA after)', () => {
    const d = presetSettings('desktop');
    expect(planPostChain(applyOverrides(d, '?post=0'))).toEqual([]);
    expect(planPostChain(applyOverrides(d, '?ao=0'))).toEqual(['render', 'bloom', 'output', 'smaa']);
    expect(planPostChain(applyOverrides(d, '?bloom=0&aa=fxaa'))).toEqual(['render', 'ao', 'output', 'fxaa']);
    expect(planPostChain(applyOverrides(d, '?bloomk=0'))).toEqual(['render', 'ao', 'output', 'smaa']);
    expect(planPostChain(applyOverrides(d, '?ao=0&bloom=0&aa=none'))).toEqual(['render', 'output']);
    expect(planPostChain(applyOverrides(presetSettings('laptop'), '?ao=1'))).toEqual(['render', 'ao', 'bloom', 'output', 'fxaa']);
    for (const q of ['', '?ao=0', '?bloom=0', '?aa=fxaa']) {
      const chain = planPostChain(applyOverrides(d, q));
      expect(chain[0]).toBe('render');
      const out = chain.indexOf('output');
      for (const hdr of ['ao', 'bloom'] as PostPassId[]) if (chain.includes(hdr)) expect(chain.indexOf(hdr)).toBeLessThan(out);
      for (const ldr of ['fxaa', 'smaa'] as PostPassId[]) if (chain.includes(ldr)) expect(chain.indexOf(ldr)).toBeGreaterThan(out);
    }
  });

  it('drops failed passes; a failed essential pass means no chain', () => {
    const d = presetSettings('desktop');
    expect(planPostChain(d, new Set<PostPassId>(['ao', 'smaa']))).toEqual(['render', 'bloom', 'output']);
    expect(planPostChain(d, new Set<PostPassId>(['output']))).toEqual([]);
    expect(planPostChain(d, new Set<PostPassId>(['render']))).toEqual([]);
  });

  it('composerSamples clamps to the device limit', () => {
    expect(composerSamples({ msaa: 4 }, 16)).toBe(4);
    expect(composerSamples({ msaa: 4 }, 2)).toBe(2);
    expect(composerSamples({ msaa: 0 }, 16)).toBe(0);
    expect(composerSamples({ msaa: 4 }, 0)).toBe(0);
  });
});

describe('PassHealth', () => {
  it('logs each failure once and tells the pipeline what to do', () => {
    const log = vi.fn();
    const h = new PassHealth(log);
    expect(h.fail('bloom', new Error('compile'))).toBe('disable-pass');
    expect(h.fail('bloom')).toBe('already-failed');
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
