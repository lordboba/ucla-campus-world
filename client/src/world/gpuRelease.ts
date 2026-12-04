// Keep a loaded model's pixels and vertices on the GPU only.
//
// three.js keeps every texture's decoded image (Texture.image) and every geometry's vertex arrays after it has
// uploaded them, so a model sits in memory twice: on the GPU and in the page. Measured 2026-12-03 on the phone preset
// at the spawn point: ~300 MB of decoded images and ~250 MB of vertex arrays held behind what was already on the GPU,
// ~1.9 GB for the whole tab, more than iOS lets Safari keep (it kills the tab and reloads it, over and over).
//
// Images: some seconds after a texture's upload, its Source's image is swapped for a { width, height } stand-in and
// Source.dataReady = false (three.js then allocates a texture without writing pixels into it). three.js calls
// Texture.onUpdate only when it really writes or allocates, never when a texture reuses the GPU copy of its Source,
// so an onUpdate with the stand-in in place means a new GPU copy without pixels (a texture with other sampler
// settings, or one drawn again after every user of it was disposed): the image is decoded again from its file and
// written in. Until then that one copy is blank.
//
// Geometry: after upload, each attribute's array is swapped for an empty one of the same type (`count` stays, three.js
// keeps drawing from its buffer). Only for meshes that are never read on the CPU once added, never changed and never
// drawn again once disposed (landmark and tree models): three.js cannot get those vertices back.

import * as THREE from 'three';
import { decodeOffThreadAt } from './cappedImages.ts';

/** Decodes a released image again at w x h, the size it was uploaded at. */
export type Redecode = (w: number, h: number) => Promise<ImageBitmap | HTMLCanvasElement>;

/** A Source keeps its image this long after its last upload: the other textures of an image usually upload within a few frames. */
export const RELEASE_DELAY_MS = 2000;

interface Held {
  redecode: Redecode;
  /** The stand-in while the image is released, else null. */
  standIn: { width: number; height: number } | null;
  restoring: boolean;
  /** Textures whose GPU copy is waiting for the image to be decoded again. */
  waiting: Set<THREE.Texture>;
  due: number;
}
const held = new WeakMap<THREE.Source, Held>();
const hookedTextures = new WeakSet<THREE.Texture>();
const pending = new Map<THREE.Source, Held>();
let timer: ReturnType<typeof setTimeout> | null = null;
let timerAt = Infinity;

/** Running totals (reports, tests): images released, decoded again, and the decoded bytes let go. */
export const gpuReleaseStats = { images: 0, restored: 0, imageBytes: 0, geometries: 0 };

/**
 * Release the texture's image once three.js has it on the GPU. The first registration of a Source decides how it is
 * decoded again; call after the image is final (after capTextures and image sharing).
 */
export function releaseImageAfterUpload(texture: THREE.Texture, redecode: Redecode): void {
  if (!held.has(texture.source)) held.set(texture.source, { redecode, standIn: null, restoring: false, waiting: new Set(), due: 0 });
  if (hookedTextures.has(texture)) return;
  hookedTextures.add(texture);
  const prev = texture.onUpdate as ((t?: THREE.Texture) => void) | null | undefined;
  texture.onUpdate = () => { prev?.call(texture, texture); uploaded(texture); };
}

function uploaded(t: THREE.Texture): void {
  const src = t.source, h = held.get(src);
  if (!h) return;
  if (h.standIn) {
    if (src.data === h.standIn) { h.waiting.add(t); restore(src, h); return; } // a GPU copy without pixels
    // the Source was given a new image by its owner: it is theirs again (and this upload skipped its pixels)
    held.delete(src); pending.delete(src);
    src.dataReady = true;
    queueMicrotask(() => { t.needsUpdate = true; }); // (three.js records the texture's version after onUpdate)
    return;
  }
  h.due = performance.now() + RELEASE_DELAY_MS;
  pending.set(src, h);
  schedule(h.due);
}

/** Run the sweep at `at` (performance.now() ms) unless one is due sooner. */
function schedule(at: number): void {
  if (at >= timerAt) return;
  if (timer !== null) clearTimeout(timer);
  timerAt = at;
  timer = setTimeout(sweep, Math.max(16, at - performance.now()));
}

function sweep(): void {
  timer = null; timerAt = Infinity;
  const now = performance.now();
  let next = Infinity;
  for (const [src, h] of pending) {
    if (now < h.due) { next = Math.min(next, h.due); continue; }
    pending.delete(src);
    if (h.standIn || h.restoring || h.waiting.size) continue;
    const img = src.data as { width?: number; height?: number } | null | undefined;
    if (!img || !(img.width! > 0) || !(img.height! > 0)) continue;
    h.standIn = { width: img.width!, height: img.height! };
    src.data = h.standIn;
    src.dataReady = false;
    gpuReleaseStats.images++;
    gpuReleaseStats.imageBytes += img.width! * img.height! * 4;
    (img as { close?: () => void }).close?.(); // an ImageBitmap's pixels go now (an image element's when collected)
  }
  if (next < Infinity) schedule(next);
}

function restore(src: THREE.Source, h: Held): void {
  if (h.restoring || !h.standIn) return;
  h.restoring = true;
  const { width, height } = h.standIn;
  h.redecode(width, height).then((img) => {
    h.restoring = false;
    if (src.data !== h.standIn) { (img as { close?: () => void }).close?.(); return; } // replaced meanwhile
    src.data = img;
    src.dataReady = true;
    h.standIn = null;
    for (const t of h.waiting) t.needsUpdate = true;
    h.waiting.clear();
    gpuReleaseStats.restored++;
    // released again after those uploads (their onUpdate); and in any case later, should none of them be drawn
    h.due = performance.now() + RELEASE_DELAY_MS * 5;
    pending.set(src, h);
    schedule(h.due);
  }).catch((err) => {
    h.restoring = false;
    console.warn('[gpuRelease] an image could not be decoded again; its texture stays blank', err);
  });
}

/**
 * Decode an image file at w x h with the options GLTFLoader and capTextures use (no premultiplied alpha, no colour
 * conversion): in the capped-image worker like the first decode (world/cappedImages.ts), else on the page, drawn
 * down from the full decode like capTextures did.
 */
export async function decodeImageAt(blob: Blob, w: number, h: number): Promise<ImageBitmap | HTMLCanvasElement> {
  const off = await decodeOffThreadAt(blob, w, h).catch(() => null);
  if (off) return off;
  const opts: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
  const full = await createImageBitmap(blob, opts);
  if (full.width === w && full.height === h) return full;
  try {
    const small = await createImageBitmap(full, { ...opts, resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
    if (small.width === w && small.height === h) { full.close(); return small; }
    small.close();
  } catch { /* drawn on a canvas below */ }
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d')!.drawImage(full, 0, 0, w, h);
  full.close();
  return canvas;
}

// ---------------------------------------------------------------- geometry
const hookedGeometries = new WeakSet<THREE.BufferGeometry>();
/** True once a vertex array was let go: the GPU holds the only copy of some geometry from then on. */
let arraysDropped = false;

function dropArray(this: { array: THREE.TypedArray }): void {
  this.array = new (this.array.constructor as new (n: number) => THREE.TypedArray)(0);
  arraysDropped = true;
}

/** Whether some vertex array lives on the GPU only (a lost WebGL context loses it for good). */
export function geometryOnGpuOnly(): boolean { return arraysDropped; }

/**
 * Load the page again when the WebGL context of `canvas` is lost while some geometry lives on the GPU only. On a
 * restored context three.js uploads everything again from the CPU side: a released image comes back by itself
 * (its texture's onUpdate sees the stand-in and decodes it again, above), but a released vertex array is empty, so
 * every landmark and tree model would stay invisible (each draw an out-of-range error) for the rest of the session.
 * iOS drops the context of a tab under memory pressure or long in the background. A hidden tab waits until it is
 * shown (loading the world in the background invites the next kill). Returns a function that stops watching.
 */
export function reloadOnContextLoss(
  canvas: Pick<HTMLCanvasElement, 'addEventListener' | 'removeEventListener'>,
  reload: () => void = () => location.reload(),
  doc: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'> = document,
): () => void {
  let armed = false;
  const whenShown = (): void => { if (!doc.hidden) { doc.removeEventListener('visibilitychange', whenShown); reload(); } };
  const lost = (): void => {
    if (armed || !arraysDropped) return;
    armed = true;
    console.warn('[gpuRelease] WebGL context lost with geometry on the GPU only: loading the page again');
    doc.addEventListener('visibilitychange', whenShown);
    whenShown();
  };
  canvas.addEventListener('webglcontextlost', lost);
  return () => { canvas.removeEventListener('webglcontextlost', lost); doc.removeEventListener('visibilitychange', whenShown); };
}

/**
 * Free every mesh's vertex arrays under `root` once three.js has uploaded them. Bounds are computed first (culling and
 * Box3.setFromObject read them, not the arrays). Meshes with morph targets are left alone.
 */
export function releaseGeometryAfterUpload(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    const g = mesh.geometry as THREE.BufferGeometry | undefined;
    if (!mesh.isMesh || !g || hookedGeometries.has(g) || Object.keys(g.morphAttributes).length > 0) return;
    hookedGeometries.add(g);
    if (!g.boundingBox) g.computeBoundingBox();
    if (!g.boundingSphere) g.computeBoundingSphere();
    const attrs: Array<THREE.BufferAttribute | THREE.InterleavedBufferAttribute> = Object.values(g.attributes);
    if (g.index) attrs.push(g.index);
    for (const a of attrs) {
      if ((a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) {
        const data = (a as THREE.InterleavedBufferAttribute).data;
        // (InterleavedBuffer.onUpload exists in three.js r170, its typings leave it out)
        if (data.usage === THREE.StaticDrawUsage) (data as unknown as { onUpload(cb: () => void): unknown }).onUpload(dropArray);
      } else if ((a as THREE.BufferAttribute).usage === THREE.StaticDrawUsage) (a as THREE.BufferAttribute).onUpload(dropArray);
    }
    gpuReleaseStats.geometries++;
  });
}
