// Atomic replacement of published files: write a temp file next to the target, then rename over it, so a reader
// (the dev server, a test, another generator) never sees a half-written world/*.json or *.bin.
import { renameSync, writeFileSync } from 'node:fs';

export function writeFileAtomic(file: string, data: string | Uint8Array): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}
