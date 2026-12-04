// Landmark images decoded straight at the texture cap (world/cappedImages.ts): the header sizes, and that the
// capped decode asks for exactly the size capTextures used to draw the image down to (laptop 2048, phone 1024).
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { decodeImageAt } from '../../src/world/gpuRelease.ts';
import { CappedImageBitmapLoader, cappedDecodeStats, cappedImagesPlugin, decodeOptions, encodedImageSize, resetCappedImageWorker } from '../../src/world/cappedImages.ts';
import { cappedSize, gltfLoader } from '../../src/world/landmarks.ts';

const PUBLIC = new URL('../../public/', import.meta.url);
const LANDMARKS_DIR = new URL('../../src/world/landmarks/', import.meta.url);
const path = (u: URL): string => fileURLToPath(u);
/** Model URLs of every landmark manifest (read from the source, not hard-coded). */
const modelUrls = (): string[] => [...new Set(readdirSync(path(LANDMARKS_DIR)).filter((f) => f.endsWith('.json'))
  .map((f) => (JSON.parse(readFileSync(path(new URL(f, LANDMARKS_DIR)), 'utf8')) as { url?: string }).url)
  .filter((u): u is string => typeof u === 'string' && u.endsWith('.glb')))];
const bytes = (...xs: Array<number | string>): Uint8Array => {
  const out: number[] = [];
  for (const x of xs) {
    if (typeof x === 'string') for (const c of x) out.push(c.charCodeAt(0));
    else out.push(x);
  }
  return new Uint8Array(out);
};
const le16 = (v: number): number[] => [v & 255, (v >> 8) & 255];
const be16 = (v: number): number[] => [(v >> 8) & 255, v & 255];
const be32 = (v: number): number[] => [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255];
const pad = (n: number): number[] => new Array<number>(n).fill(0);

describe('encoded image size', () => {
  it('reads PNG, and refuses one with an EXIF chunk before its pixels', () => {
    const png = (...chunks: Array<[string, number]>): Uint8Array => bytes(0x89, 'PNG', 13, 10, 26, 10,
      ...be32(13), 'IHDR', ...be32(4096), ...be32(2048), ...pad(5), ...pad(4),
      ...chunks.flatMap(([type, n]) => [...be32(n), type, ...pad(n), ...pad(4)]));
    expect(encodedImageSize(png(['IDAT', 8]))).toEqual([4096, 2048]);
    expect(encodedImageSize(png(['tEXt', 20], ['IDAT', 8]))).toEqual([4096, 2048]);
    expect(encodedImageSize(png(['eXIf', 12], ['IDAT', 8]))).toBeNull(); // may be rotated
    expect(encodedImageSize(png(['tEXt', 20]))).toBeNull(); // pixels not in the header bytes: unknown
  });
  it('reads lossy, lossless and extended WebP', () => {
    const riff = (chunk: string, body: number[]): Uint8Array => bytes('RIFF', ...pad(4), 'WEBP', chunk, ...pad(4), ...body, ...pad(8));
    expect(encodedImageSize(riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(4096), ...le16(3000)]))).toEqual([4096, 3000]);
    const w = 4096 - 1, h = 1024 - 1, bits = (w | (h << 14)) >>> 0;
    expect(encodedImageSize(riff('VP8L', [0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >>> 24) & 255]))).toEqual([4096, 1024]);
    const vp8x = (flags: number): Uint8Array => riff('VP8X', [flags, 0, 0, 0, 4095 & 255, 4095 >> 8, 0, 2047 & 255, 2047 >> 8, 0]);
    expect(encodedImageSize(vp8x(0x10))).toEqual([4096, 2048]); // alpha
    expect(encodedImageSize(vp8x(0x08))).toBeNull(); // EXIF: may be rotated, decode at full size
  });
  it('reads JPEG past other segments, and refuses an EXIF one', () => {
    const app0 = [0xff, 0xe0, ...be16(16), 'JFIF', ...pad(10)];
    const sof = [0xff, 0xc0, ...be16(17), 8, ...be16(1500), ...be16(4000), 3, ...pad(9)];
    expect(encodedImageSize(bytes(0xff, 0xd8, ...app0, ...sof))).toEqual([4000, 1500]);
    expect(encodedImageSize(bytes(0xff, 0xd8, 0xff, 0xe1, ...be16(16), 'Exif', ...pad(10), ...sof))).toBeNull();
  });
  it('gives up on anything else', () => {
    expect(encodedImageSize(new Uint8Array(0))).toBeNull();
    expect(encodedImageSize(bytes('GIF89a', ...pad(30)))).toBeNull();
    expect(encodedImageSize(bytes('RIFF', ...pad(4), 'WEBP', 'VP8 ', ...pad(20)))).toBeNull(); // no start code
  });
});

/** The images embedded in a GLB (mime type + bytes). */
function glbImages(file: URL): Array<{ mime: string; data: Uint8Array }> {
  const buf = readFileSync(path(file));
  const jsonLen = new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(buf.subarray(20, 20 + jsonLen))) as { images?: Array<{ bufferView?: number; mimeType?: string }>; bufferViews: Array<{ byteOffset?: number; byteLength: number }> };
  const bin = 20 + jsonLen + 8;
  return (json.images ?? []).filter((im) => im.bufferView !== undefined).map((im) => {
    const bv = json.bufferViews[im.bufferView!];
    return { mime: im.mimeType ?? '', data: new Uint8Array(buf.subarray(bin + (bv.byteOffset ?? 0), bin + (bv.byteOffset ?? 0) + bv.byteLength)) };
  });
}

describe('the landmark models', () => {
  const urls = modelUrls();

  it('all have image headers the capped decode can read', () => {
    expect(urls.length).toBeGreaterThan(50);
    let n = 0, big = 0;
    for (const u of urls) {
      for (const im of glbImages(new URL(u, PUBLIC))) {
        const size = encodedImageSize(im.data);
        expect(size, `${u} ${im.mime}`).not.toBeNull();
        n++;
        if (Math.max(...size!) > 2048) big++;
      }
    }
    expect(n).toBeGreaterThan(100);
    expect(big).toBeGreaterThan(0); // the case this is for: authored above the laptop cap
  });
});

describe('capped image loader', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  /** Load `data` through the loader with fetch / createImageBitmap stubbed; returns the createImageBitmap options. */
  async function decode(data: Uint8Array, cap: number, refuseResize = false): Promise<ImageBitmapOptions[]> {
    const calls: ImageBitmapOptions[] = [];
    vi.stubGlobal('fetch', async () => new Response(new Blob([data.slice().buffer as ArrayBuffer])));
    vi.stubGlobal('createImageBitmap', async (_blob: Blob, o: ImageBitmapOptions) => {
      calls.push(o);
      if (refuseResize && o.resizeWidth) throw new Error('resize not supported');
      return { width: o.resizeWidth ?? 1, height: o.resizeHeight ?? 1, close() {} };
    });
    const loader = new CappedImageBitmapLoader(new THREE.LoadingManager(), (w, h) => cappedSize(w, h, cap));
    await new Promise<void>((resolve, reject) => loader.load('blob:x', () => resolve(), undefined, reject));
    return calls;
  }

  const sample = (): Uint8Array => {
    for (const url of modelUrls()) {
      for (const im of glbImages(new URL(url, PUBLIC))) {
        const s = encodedImageSize(im.data);
        if (s && s[0] > 2048 && s[1] > 2048) return im.data;
      }
    }
    throw new Error('no landmark image above 2048 px');
  };

  it('decodes at the size capTextures drew it down to (laptop 2048, phone 512), with three\'s decode options', async () => {
    const img = sample();
    const [w, h] = encodedImageSize(img)!;
    for (const cap of [2048, 512]) {
      const calls = await decode(img, cap);
      expect(calls).toHaveLength(1);
      const want = cappedSize(w, h, cap)!;
      expect([calls[0].resizeWidth, calls[0].resizeHeight]).toEqual(want);
      expect(calls[0]).toMatchObject({ premultiplyAlpha: 'none', colorSpaceConversion: 'none', resizeQuality: 'high' });
    }
  });
  it('decodes small images as they are', async () => {
    const calls = await decode(sample(), 8192);
    expect(calls).toEqual([decodeOptions(null)]);
    expect(calls[0].resizeWidth).toBeUndefined();
  });
  it('falls back to a full-size decode when the browser refuses the resize (capTextures draws it down)', async () => {
    const calls = await decode(sample(), 1024, true);
    expect(calls.map((c) => c.resizeWidth)).toEqual([1024, undefined]);
  });

  /** A stand-in Worker: answers each decode with the given result (or fails to start) and records what it got. */
  function fakeWorker(answer: 'ok' | 'refuse' | 'crash', got: ImageBitmapOptions[]): void {
    vi.stubGlobal('Worker', class {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      postMessage(m: { id: number; opt: ImageBitmapOptions }): void {
        got.push(m.opt);
        queueMicrotask(() => {
          if (answer === 'crash') this.onerror?.({});
          else if (answer === 'refuse') this.onmessage?.({ data: { id: m.id, ok: false, error: 'no' } } as MessageEvent);
          else this.onmessage?.({ data: { id: m.id, ok: true, bmp: { width: m.opt.resizeWidth, height: m.opt.resizeHeight, fromWorker: true } } } as MessageEvent);
        });
      }
    });
  }

  it('decodes capped images in the worker, with the same options (nothing on the page)', async () => {
    resetCappedImageWorker();
    const inWorker: ImageBitmapOptions[] = [];
    fakeWorker('ok', inWorker);
    const before = cappedDecodeStats.worker;
    const img = sample();
    const onPage = await decode(img, 1024);
    expect(onPage).toEqual([]);
    const [w, h] = encodedImageSize(img)!;
    expect(inWorker).toEqual([decodeOptions(cappedSize(w, h, 1024))]);
    expect(cappedDecodeStats.worker).toBe(before + 1);
    expect((await decode(sample(), 8192))).toEqual([decodeOptions(null)]); // small: on the page as before
    resetCappedImageWorker();
  });
  it('decodes on the page when the worker refuses or fails', async () => {
    for (const answer of ['refuse', 'crash'] as const) {
      resetCappedImageWorker();
      const inWorker: ImageBitmapOptions[] = [];
      fakeWorker(answer, inWorker);
      const onPage = await decode(sample(), 1024);
      expect(inWorker).toHaveLength(1);
      expect(onPage.map((c) => c.resizeWidth)).toEqual([1024]);
    }
    resetCappedImageWorker();
  });
  it('an image world/gpuRelease.ts decodes again goes through the worker too, at the size it was uploaded at', async () => {
    resetCappedImageWorker();
    const inWorker: ImageBitmapOptions[] = [];
    fakeWorker('ok', inWorker);
    vi.stubGlobal('createImageBitmap', async () => { throw new Error('not on the page'); });
    const bmp = await decodeImageAt(new Blob([sample().slice().buffer as ArrayBuffer]), 512, 256);
    expect(inWorker).toEqual([decodeOptions([512, 256])]);
    expect([bmp.width, bmp.height]).toEqual([512, 256]);
    resetCappedImageWorker();
  });
});

describe('the landmark GLTF loader', () => {
  it('only a capped loader swaps in the capped image loader, and only over an ImageBitmapLoader', () => {
    expect(gltfLoader()).toBe(gltfLoader(Infinity));
    expect(gltfLoader(2048)).toBe(gltfLoader(2048));
    expect(gltfLoader(2048)).not.toBe(gltfLoader());
    expect(gltfLoader(1024)).not.toBe(gltfLoader(2048));
    vi.stubGlobal('createImageBitmap', async () => ({}));
    const plugin = cappedImagesPlugin(() => null);
    const withBitmaps = { textureLoader: Object.assign(Object.create(THREE.ImageBitmapLoader.prototype) as THREE.ImageBitmapLoader, { isImageBitmapLoader: true }), options: { manager: new THREE.LoadingManager() } };
    expect(plugin(withBitmaps).name).toBeTruthy();
    expect(withBitmaps.textureLoader).toBeInstanceOf(CappedImageBitmapLoader);
    const withImages = { textureLoader: new THREE.TextureLoader(), options: { manager: new THREE.LoadingManager() } };
    plugin(withImages);
    expect(withImages.textureLoader).toBeInstanceOf(THREE.TextureLoader);
    vi.unstubAllGlobals();
  });
});
