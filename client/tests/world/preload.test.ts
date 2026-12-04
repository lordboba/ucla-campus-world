// index.html preloads the start zone's world files so they download beside the entry script. A preload nobody
// fetches is wasted (and the file is then downloaded twice), so the hrefs must match what the loaders request:
// world/loader.ts fetches world/<zone>.json, world/terrain.ts world/<zone>.terrain.json and then world/<meta.file>.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createState } from '../../src/core/state.ts';

const local = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const read = (rel: string): string => readFileSync(local(rel), 'utf8');

describe('index.html world preloads', () => {
  const html = read('../../index.html');
  const preloads = [...html.matchAll(/<link\s+rel="preload"[^>]*href="([^"]+)"/g)].map((m) => m[1]);

  it('are exactly the start zone file, its terrain meta and the terrain .bin the meta names', () => {
    const zone = createState().zone;
    const meta = JSON.parse(read(`../../public/world/${zone}.terrain.json`)) as { file: string };
    expect(preloads.sort()).toEqual([`world/${zone}.json`, `world/${zone}.terrain.json`, `world/${meta.file}`].sort());
  });

  it('each point at a file that exists', () => {
    for (const href of preloads) expect(existsSync(local(`../../public/${href}`)), href).toBe(true);
  });
});
