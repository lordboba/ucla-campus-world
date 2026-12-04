// Decode a model's images straight at their capped size (phone / laptop landmark texture cap).
//
// GLTFLoader decodes every image at full size (the atlases are authored at up to 4096 px), and the texture cap
// used to draw each one down afterwards with createImageBitmap(bitmap, { resize }), which runs on the MAIN thread:
// 380-500 ms per 4096 px image on a 4x-throttled CPU, once per image every time a landmark streams in (the phone
// profile: 68 ms per frame, a third of all attributable script time, and long freezes while walking). Here each
// capped image is decoded from its encoded bytes with the resize options, in a Web Worker
// (world/cappedImageWorker.ts): on the page, Chromium would still run the resize as a main-thread task when the
// decode finishes. Measured in Chromium (.claude/perf-run/phone/main-thread-cpu/engines.cjs): the longest
// main-thread stall per 4096 px image goes from 250-300 ms to under 11 ms (2048 cap) and from 125-165 ms to
// under 7 ms (1024 cap), and the 64 MB full-size bitmap is never held. Same output size and filter, so the picture
// is the same (identical pixels in Chromium and WebKit). Without a worker, or if the worker fails, the image is
// decoded on the page with the same options; images whose size cannot be read from their header (or browsers that
// refuse the resize options) decode at full size as before, and the caller's capTextures still draws them down.

import * as THREE from 'three';

/**
 * Width and height stored in an encoded PNG, JPEG or WebP header; null when unknown or when the decoder may
 * rotate the picture (an EXIF orientation), so the caller decodes at full size and resizes after.
 */
export function encodedImageSize(b: Uint8Array): [number, number] | null {
  const u16be = (i: number): number => (b[i] << 8) | b[i + 1];
  const u16le = (i: number): number => b[i] | (b[i + 1] << 8);
  const u24le = (i: number): number => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
  const u32be = (i: number): number => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const ascii = (i: number, s: string): boolean => {
    if (i + s.length > b.length) return false;
    for (let k = 0; k < s.length; k++) if (b[i + k] !== s.charCodeAt(k)) return false;
    return true;
  };
  const ok = (w: number, h: number): [number, number] | null => (w > 0 && h > 0 ? [w, h] : null);

  // PNG: signature, then the IHDR chunk (width, height big-endian). Chromium applies an eXIf chunk's orientation,
  // so walk the chunks to the first IDAT and refuse one that carries EXIF (or whose IDAT is not in these bytes).
  if (b.length >= 24 && b[0] === 0x89 && ascii(1, 'PNG') && ascii(12, 'IHDR')) {
    for (let i = 8; i + 8 <= b.length; i += 12 + u32be(i)) {
      if (ascii(i + 4, 'eXIf')) return null;
      if (ascii(i + 4, 'IDAT')) return ok(u32be(16), u32be(20));
    }
    return null;
  }

  // WebP: RIFF....WEBP then one of VP8 (lossy), VP8L (lossless), VP8X (extended)
  if (b.length >= 30 && ascii(0, 'RIFF') && ascii(8, 'WEBP')) {
    if (ascii(12, 'VP8 ')) {
      if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null; // key frame start code
      return ok(u16le(26) & 0x3fff, u16le(28) & 0x3fff);
    }
    if (ascii(12, 'VP8L')) {
      if (b[20] !== 0x2f) return null;
      const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
      return ok((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    if (ascii(12, 'VP8X')) {
      if (b[20] & 0x08) return null; // carries EXIF (possibly an orientation)
      return ok(u24le(24) + 1, u24le(27) + 1);
    }
    return null;
  }

  // JPEG: walk the segments to the first start-of-frame marker
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; } // fill byte
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; } // no length
      const len = u16be(i + 2);
      if (m === 0xe1 && ascii(i + 4, 'Exif')) return null; // may rotate the picture
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return ok(u16be(i + 7), u16be(i + 5));
      if (len < 2) return null;
      i += 2 + len;
    }
    return null;
  }
  return null;
}

/** Bytes read from the front of an image to find its size (a JPEG's frame header can sit behind large metadata). */
export const HEADER_BYTES = 64 * 1024;

/** createImageBitmap options for one image: three's ImageBitmapLoader ones, plus the resize when it is capped. */
export function decodeOptions(size: readonly [number, number] | null): ImageBitmapOptions {
  const base: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
  return size ? { ...base, resizeWidth: size[0], resizeHeight: size[1], resizeQuality: 'high' } : base;
}

interface Pending { resolve: (bmp: ImageBitmap) => void; reject: (err: Error) => void }
const pending = new Map<number, Pending>();
let nextId = 1;
let worker: Worker | null | undefined;
/** Counts for tests and the profiler. */
export const cappedDecodeStats = { worker: 0, page: 0 };

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  worker = null;
  if (typeof Worker === 'undefined') return null;
  try {
    const w = new Worker(new URL('./cappedImageWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent) => {
      const m = e.data as { id: number; ok: true; bmp: ImageBitmap } | { id: number; ok: false; error: string };
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.ok) p.resolve(m.bmp); else p.reject(new Error(m.error));
    };
    // a worker that cannot start (a blocked script, an old browser): everything waiting decodes on the page
    w.onerror = () => {
      worker = null;
      for (const [id, p] of pending) { pending.delete(id); p.reject(new Error('capped image worker failed')); }
    };
    worker = w;
  } catch { worker = null; }
  return worker;
}

/** Decode `blob` with `opt` in the worker; rejects when there is none or it fails (the caller decodes on the page). */
function decodeInWorker(blob: Blob, opt: ImageBitmapOptions): Promise<ImageBitmap> {
  const w = getWorker();
  if (!w) { cappedDecodeStats.page++; return Promise.reject(new Error('no worker')); }
  const id = nextId++;
  return new Promise<ImageBitmap>((resolve, reject) => {
    pending.set(id, { resolve: (bmp) => { cappedDecodeStats.worker++; resolve(bmp); }, reject: (err) => { cappedDecodeStats.page++; reject(err); } });
    w.postMessage({ id, blob, opt });
  });
}

/**
 * Decode `blob` at exactly w x h in the worker, with the options of the first capped decode (so an image decoded
 * again, world/gpuRelease.ts decodeImageAt, gets the same pixels and keeps the main thread free); rejects when
 * there is no worker or it fails (the caller decodes on the page).
 */
export function decodeOffThreadAt(blob: Blob, w: number, h: number): Promise<ImageBitmap> {
  return decodeInWorker(blob, decodeOptions([w, h])).then((bmp) => {
    if (bmp.width === w && bmp.height === h) return bmp;
    bmp.close();
    throw new Error('resize options ignored');
  });
}

/** Tests: forget the worker so the next decode creates one again. */
export function resetCappedImageWorker(): void { worker = undefined; pending.clear(); }

/**
 * Drop-in for GLTFLoader's ImageBitmapLoader: decodes each image at `capped(width, height)` straight from its
 * encoded bytes (see the top of this file). Not cached (GLTFLoader's blob: URLs are used once).
 */
export class CappedImageBitmapLoader extends THREE.ImageBitmapLoader {
  constructor(manager: THREE.LoadingManager | undefined, private readonly capped: (w: number, h: number) => [number, number] | null) {
    super(manager);
  }

  override load(url: string, onLoad?: (data: ImageBitmap) => void, _onProgress?: (event: ProgressEvent) => void, onError?: (err: unknown) => void): void {
    url = this.manager.resolveURL((this.path ?? '') + url);
    this.manager.itemStart(url);
    void (async () => {
      const blob = await (await fetch(url)).blob();
      const size = encodedImageSize(new Uint8Array(await blob.slice(0, HEADER_BYTES).arrayBuffer()));
      const capped = size && this.capped(size[0], size[1]);
      if (capped) {
        const off = await decodeInWorker(blob, decodeOptions(capped)).catch(() => null);
        if (off) return off;
      }
      try {
        return await createImageBitmap(blob, decodeOptions(capped));
      } catch (err) {
        if (!capped) throw err;
        return createImageBitmap(blob, decodeOptions(null)); // resize options refused: full size, drawn down later
      }
    })().then((bmp) => {
      onLoad?.(bmp);
      this.manager.itemEnd(url);
    }, (err: unknown) => {
      onError?.(err);
      this.manager.itemError(url);
      this.manager.itemEnd(url);
    });
  }
}

/**
 * GLTFLoader plugin factory: every parse of the loader it is registered on decodes its images capped (only where
 * GLTFLoader would use an ImageBitmapLoader; the HTMLImageElement path of older Safari is left as it is).
 */
export function cappedImagesPlugin(capped: (w: number, h: number) => [number, number] | null) {
  return (parser: { textureLoader: THREE.TextureLoader | THREE.ImageBitmapLoader; options: { manager: THREE.LoadingManager } }): { name: string } => {
    if ((parser.textureLoader as THREE.ImageBitmapLoader).isImageBitmapLoader) {
      parser.textureLoader = new CappedImageBitmapLoader(parser.options.manager, capped);
    }
    return { name: 'UCW_capped_images' };
  };
}
