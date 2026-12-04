// world/gpuRelease.ts: a model's decoded images and vertex arrays go once three.js has them on the GPU, and an image
// comes back (decoded again) only when three.js allocates a new GPU copy of it without pixels.
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RELEASE_DELAY_MS, geometryOnGpuOnly, releaseGeometryAfterUpload, releaseImageAfterUpload, reloadOnContextLoss } from '../../src/world/gpuRelease.ts';

/** A decoded image as three.js sees it (node has no ImageBitmap). */
const image = (w: number, h: number) => ({ width: w, height: h, closed: false, close() { this.closed = true; } });
/** What three.js does after it wrote (or, with dataReady = false, only allocated) a texture: WebGLTextures.uploadTexture. */
const upload = (t: THREE.Texture) => (t.onUpdate as unknown as () => void)();
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }); });
afterEach(() => { vi.useRealTimers(); });

describe('releaseImageAfterUpload', () => {
  it('swaps the image for its size some seconds after the upload, and lets the bitmap go', () => {
    const img = image(1024, 512);
    const t = new THREE.Texture(img as unknown as HTMLImageElement);
    releaseImageAfterUpload(t, () => Promise.reject(new Error('not needed')));
    upload(t);
    expect(t.image).toBe(img); // (other textures of the image may still upload in the next frames)
    vi.advanceTimersByTime(RELEASE_DELAY_MS + 10);
    expect(t.image).toEqual({ width: 1024, height: 512 });
    expect(t.source.dataReady).toBe(false); // three.js now allocates without writing pixels
    expect(img.closed).toBe(true);
  });

  it('a texture sharing the GPU copy needs nothing; a new GPU copy without pixels gets the image decoded again', async () => {
    const t = new THREE.Texture(image(256, 256) as unknown as HTMLImageElement);
    const fresh = image(256, 256);
    const redecode = vi.fn(async (w: number, h: number) => { expect([w, h]).toEqual([256, 256]); return fresh as unknown as ImageBitmap; });
    releaseImageAfterUpload(t, redecode);
    upload(t);
    vi.advanceTimersByTime(RELEASE_DELAY_MS + 10);
    expect(t.source.dataReady).toBe(false);
    // three.js calls onUpdate only when it writes or allocates: here, a clone with other sampler settings got its own copy
    const clone = t.clone();
    releaseImageAfterUpload(clone, redecode);
    const v = clone.version;
    upload(clone);
    await settle();
    expect(redecode).toHaveBeenCalledTimes(1);
    expect(clone.image).toBe(fresh);
    expect(clone.source.dataReady).toBe(true);
    expect(clone.version).toBeGreaterThan(v); // written again, now with pixels
    upload(clone);
    vi.advanceTimersByTime(RELEASE_DELAY_MS + 10);
    expect(t.source.dataReady).toBe(false); // and released again
    expect(fresh.closed).toBe(true);
  });

  it('an owner that gives the texture a new image takes it back', async () => {
    const t = new THREE.Texture(image(64, 64) as unknown as HTMLImageElement);
    const redecode = vi.fn(async () => image(64, 64) as unknown as ImageBitmap);
    releaseImageAfterUpload(t, redecode);
    upload(t);
    vi.advanceTimersByTime(RELEASE_DELAY_MS + 10);
    const mine = image(32, 32);
    t.image = mine; t.needsUpdate = true;
    const v = t.version;
    upload(t);
    await settle();
    expect(redecode).not.toHaveBeenCalled();
    expect(t.source.dataReady).toBe(true);
    expect(t.version).toBeGreaterThan(v); // its pixels go in on the next upload
    upload(t);
    vi.advanceTimersByTime(RELEASE_DELAY_MS * 10);
    expect(t.image).toBe(mine);
    expect(mine.closed).toBe(false);
  });
});

describe('releaseGeometryAfterUpload', () => {
  it('empties static arrays on upload, keeps counts and bounds, leaves dynamic ones', () => {
    const g = new THREE.BoxGeometry(2, 4, 6);
    const dyn = new THREE.BufferAttribute(new Float32Array(g.attributes.position.count), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aDyn', dyn);
    const root = new THREE.Group().add(new THREE.Mesh(g));
    const n = g.attributes.position.count, ni = g.index!.count;
    releaseGeometryAfterUpload(root);
    expect(g.boundingSphere!.radius).toBeCloseTo(Math.hypot(1, 2, 3));
    expect(g.boundingBox!.max.y).toBeCloseTo(2);
    for (const a of [g.attributes.position, g.attributes.normal, g.index!, dyn] as THREE.BufferAttribute[]) a.onUploadCallback();
    expect(g.attributes.position.array).toBeInstanceOf(Float32Array);
    expect(g.attributes.position.array.length).toBe(0);
    expect(g.index!.array.length).toBe(0);
    expect(g.attributes.position.count).toBe(n); // what three.js draws from the buffer
    expect(g.index!.count).toBe(ni);
    expect(dyn.array.length).toBe(n);
  });
});

describe('reloadOnContextLoss', () => {
  it('loads the page again on a lost context once geometry lives on the GPU only, a hidden tab when shown', () => {
    const canvas = new EventTarget(), doc = Object.assign(new EventTarget(), { hidden: true });
    const reload = vi.fn();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stop = reloadOnContextLoss(canvas as unknown as HTMLCanvasElement, reload, doc as unknown as Document);
    // (the geometry test above already let arrays go: geometryOnGpuOnly() is true in this file)
    if (!geometryOnGpuOnly()) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
      releaseGeometryAfterUpload(new THREE.Mesh(g));
      (g.attributes.position as THREE.BufferAttribute).onUploadCallback();
    }
    expect(geometryOnGpuOnly()).toBe(true);
    canvas.dispatchEvent(new Event('webglcontextlost'));
    expect(reload).not.toHaveBeenCalled(); // hidden
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(reload).toHaveBeenCalledTimes(1);
    canvas.dispatchEvent(new Event('webglcontextlost'));
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(reload).toHaveBeenCalledTimes(1); // once
    stop();
  });
});
