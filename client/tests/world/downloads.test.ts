// The world's download queue (world/downloadQueue.ts, world/downloads.ts): nearest to the player first, a batch
// compared as a whole, at most MAX_DOWNLOADS at once, the player's zone before others; and the tree groves
// (world/greenery.ts speciesGroves) that place a species' model in the queue.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DownloadQueue, MAX_DOWNLOADS, OTHER_ZONE, downloadPriority, pickNext, type DownloadSpot } from '../../src/world/downloadQueue.ts';
import { queuedDownload, resetDownloads, setDownloadFocus } from '../../src/world/downloads.ts';
import { GROVE_CELL, speciesGroves, type TreeFile } from '../../src/world/greenery.ts';

const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));
const at = (x: number, z: number, r = 0, zone: 'ucla' | 'rosebowl' = 'ucla'): DownloadSpot => ({ zone, x, z, r });
const focus = { zone: 'ucla' as const, x: 0, z: 0 };
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('downloadPriority', () => {
  it('is the distance to the edge of the spot, 0 inside it', () => {
    expect(downloadPriority(at(300, 400), focus)).toBe(500);
    expect(downloadPriority(at(300, 400, 100), focus)).toBe(400);
    expect(downloadPriority(at(10, 0, 50), focus)).toBe(0);
  });
  it('takes the nearest of several spots; an empty list goes last', () => {
    expect(downloadPriority([at(1000, 0), at(0, 30), at(-500, 0)], focus)).toBe(30);
    expect(downloadPriority([], focus)).toBe(Infinity);
  });
  it("puts another zone's downloads behind every one of the player's zone", () => {
    expect(downloadPriority(at(0, 0, 0, 'rosebowl'), focus)).toBeGreaterThanOrEqual(OTHER_ZONE);
    expect(downloadPriority(at(0, 0, 0, 'rosebowl'), focus)).toBeGreaterThan(downloadPriority(at(50_000, 0), focus));
  });
  it("'here' and an unknown focus are the most urgent", () => {
    expect(downloadPriority('here', focus)).toBe(0);
    expect(downloadPriority(at(9000, 9000), null)).toBe(0);
  });
  it('pickNext: lowest priority, the first queued on a tie', () => {
    expect(pickNext([{ where: at(500, 0) }, { where: at(20, 0) }, { where: at(20, 0) }], focus)).toBe(1);
    expect(pickNext([{ where: 'here' }, { where: at(0, 0) }], focus)).toBe(0);
    expect(pickNext([], focus)).toBe(-1);
  });
});

describe('DownloadQueue', () => {
  /** A queue whose jobs finish when the test says so. */
  function harness(max = 2) {
    const started: string[] = [];
    const finish = new Map<string, () => void>();
    const q = new DownloadQueue<{ name: string; where: DownloadSpot }>((job) => new Promise<void>((done) => { started.push(job.name); finish.set(job.name, done); }), max);
    q.focus = focus;
    return { q, started, finish };
  }

  it('compares a whole batch: the nearest start first, not the first added', async () => {
    const { q, started } = harness(2);
    for (const [name, x] of [['far', 900], ['mid', 300], ['near', 10], ['next', 50]] as const) q.add({ name, where: at(x, 0) });
    await flush();
    expect(started).toEqual(['near', 'next']);
    expect(q.running).toBe(2);
    expect(q.waitingCount).toBe(2);
  });

  it('starts the nearest waiting one each time a slot frees, measured from where the player is then', async () => {
    const { q, started, finish } = harness(1);
    for (const [name, x] of [['a', 10], ['east', 400], ['west', -600]] as const) q.add({ name, where: at(x, 0) });
    await flush();
    expect(started).toEqual(['a']);
    q.focus = { zone: 'ucla', x: -700, z: 0 }; // the player walked west meanwhile
    finish.get('a')!();
    await flush();
    expect(started).toEqual(['a', 'west']);
  });

  it(`never runs more than its limit (default ${MAX_DOWNLOADS})`, async () => {
    const { q, started, finish } = harness(MAX_DOWNLOADS);
    for (let i = 0; i < 20; i++) q.add({ name: `j${i}`, where: at(i * 10, 0) });
    await flush();
    expect(started.length).toBe(MAX_DOWNLOADS);
    finish.get('j0')!(); finish.get('j1')!();
    await flush();
    expect(started.length).toBe(MAX_DOWNLOADS + 2);
    expect(q.running).toBe(MAX_DOWNLOADS);
  });

  it('keeps going after a job fails', async () => {
    const started: string[] = [];
    const q = new DownloadQueue<{ name: string; where: DownloadSpot }>(async (job) => { started.push(job.name); if (job.name === 'bad') throw new Error('x'); }, 1);
    q.add({ name: 'bad', where: at(0, 0) }); q.add({ name: 'good', where: at(5, 0) });
    await flush(); await flush();
    expect(started).toEqual(['bad', 'good']);
  });
});

describe('queuedDownload (no Worker: the page queue)', () => {
  afterEach(() => { vi.unstubAllGlobals(); resetDownloads(); });

  it('hands the whole body to `read`, nearest first', async () => {
    const order: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { order.push(url); return new Response(`body of ${url}`, { headers: { 'content-type': 'text/plain' } }); }));
    setDownloadFocus('ucla', 0, 0);
    const far = queuedDownload('far.bin', at(5000, 0), (r) => r.text());
    const near = queuedDownload('near.bin', at(5, 0), (r) => r.text());
    expect(await near).toBe('body of near.bin');
    expect(await far).toBe('body of far.bin');
    expect(order.indexOf('near.bin')).toBeLessThan(order.indexOf('far.bin'));
  });

  it('rejects on an HTTP error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })));
    await expect(queuedDownload('missing.bin', 'here', (r) => r.text())).rejects.toThrow(/404/);
  });
});

describe('speciesGroves', () => {
  it('puts every tree inside a grove of its own species', () => {
    const file: Pick<TreeFile, 'models' | 'trees'> = { models: ['a', 'b'], trees: [[10, 10, 9, 3, 0, 0], [260, -40, 9, 3, 0, 0], [-700, 900, 9, 3, 0, 1]] };
    const groves = speciesGroves(file, 'ucla');
    expect(groves[0].length).toBe(2);
    expect(groves[1].length).toBe(1);
    for (const t of file.trees) expect(downloadPriority(groves[t[5]], { zone: 'ucla', x: t[0], z: t[1] })).toBe(0);
  });

  it('on the published campus: one grove per occupied cell, covering every tree', () => {
    const file = JSON.parse(readFileSync(`${PUBLIC}world/ucla.trees.json`, 'utf8')) as TreeFile;
    const groves = speciesGroves(file, 'ucla');
    expect(groves.length).toBe(file.models.length);
    for (let i = 0; i < file.trees.length; i += 97) { // a spread sample of the ~12k trees
      const t = file.trees[i];
      expect(downloadPriority(groves[t[5]], { zone: 'ucla', x: t[0], z: t[1] })).toBe(0);
    }
    // a grove is one cell: far fewer groves than trees
    const total = groves.reduce((n, g) => n + g.length, 0);
    expect(total).toBeLessThan(file.trees.length / 10);
    expect(groves.flat().every((g) => g.r === (GROVE_CELL * Math.SQRT2) / 2)).toBe(true);
  });
});
