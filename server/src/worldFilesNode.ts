// WorldFiles read from a directory on disk (Node only; the Worker build never imports this file).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { WorldFiles } from './worldFiles.ts';

/** The world files in `dir`, read on every call (so a file that appears later is picked up by the loaders' retries). */
export function worldDir(dir: string): WorldFiles {
  return {
    label: dir,
    read: (name) => {
      try { return JSON.parse(readFileSync(path.join(dir, name), 'utf8')); } catch { return null; }
    },
  };
}
