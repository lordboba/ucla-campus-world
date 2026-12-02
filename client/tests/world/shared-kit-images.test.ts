// Landmark models share the campus kit images (world/landmarks.ts shareImages): images are matched by the bytes
// stored in each GLB (glbImageKeys), never by name — some kit names have up to 4 different images.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { glbImageKeys } from '../../src/world/landmarks.ts';

/** A minimal GLB: one JSON chunk listing `images` as bufferViews into one BIN chunk. */
function glb(images: Uint8Array[], names: string[] = []): ArrayBuffer {
  let off = 0;
  const bufferViews = images.map((im) => { const v = { buffer: 0, byteOffset: off, byteLength: im.length }; off += (im.length + 3) & ~3; return v; });
  const json = JSON.stringify({ asset: { version: '2.0' }, images: images.map((_, i) => ({ bufferView: i, mimeType: 'image/png', name: names[i] })), bufferViews, buffers: [{ byteLength: off }] });
  const jsonBytes = new TextEncoder().encode(json + ' '.repeat((4 - (json.length % 4)) % 4));
  const out = new Uint8Array(12 + 8 + jsonBytes.length + 8 + off);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, jsonBytes.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(jsonBytes, 20);
  const bin = 20 + jsonBytes.length;
  dv.setUint32(bin, off, true); dv.setUint32(bin + 4, 0x004e4942, true);
  images.forEach((im, i) => out.set(im, bin + 8 + bufferViews[i].byteOffset));
  return out.buffer;
}

describe('glbImageKeys', () => {
  const a = new Uint8Array(1000).map((_, i) => (i * 7) & 255);
  const b = a.slice(); b[999] ^= 1; // one bit differs
  const c = a.slice(); c[0] ^= 1;

  it('the same bytes give the same key, in any file and at any position', () => {
    const [k1] = glbImageKeys(glb([a]));
    const [, k2] = glbImageKeys(glb([b, a]));
    expect(k1).toBeTruthy();
    expect(k2).toBe(k1);
  });

  it('one changed byte (odd or even position) gives another key, even under the same name', () => {
    const [ka, kb, kc] = glbImageKeys(glb([a, b, c], ['ucla_brick', 'ucla_brick', 'ucla_brick']));
    expect(new Set([ka, kb, kc]).size).toBe(3);
  });

  it('not a GLB: no keys', () => {
    expect(glbImageKeys(new TextEncoder().encode('{"asset":{}}').buffer)).toEqual([]);
  });

  it('real models: an image in several files gets one key, and the keys tell apart what the bytes tell apart', () => {
    const dir = fileURLToPath(new URL('../../public/models/gen/', import.meta.url));
    const byName = new Map<string, Set<string>>();
    const files = readdirSync(dir).filter((f) => f.endsWith('.glb')).slice(0, 40);
    for (const f of files) {
      const buf = readFileSync(dir + f);
      const ab = new ArrayBuffer(buf.byteLength); // a plain ArrayBuffer copy (glbImageKeys takes ArrayBuffer)
      new Uint8Array(ab).set(buf);
      const json = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 20, new DataView(ab).getUint32(12, true)))) as { images?: Array<{ name?: string }> };
      glbImageKeys(ab).forEach((k, i) => {
        const name = json.images?.[i]?.name;
        if (!k || !name) return;
        const set = byName.get(name) ?? new Set<string>(); set.add(k); byName.set(name, set);
      });
    }
    // ucla_brick_n has one image in every file that has it (checked by content hash when this was written)
    expect(byName.get('ucla_brick_n')?.size).toBe(1);
  });
});
