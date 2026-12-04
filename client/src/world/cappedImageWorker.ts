// Web Worker of world/cappedImages.ts: decodes one landmark image at its capped size and hands the bitmap back.
//
// createImageBitmap(blob, { resizeWidth, resizeHeight }) on the page returns at once, but Chromium still does the
// resize as a task on the page's main thread when the decode finishes (100-250 ms per 4096 px image unthrottled).
// In a worker the whole decode and resize runs on the worker's thread.
//
// Messages in:  { id, blob, opt (ImageBitmapOptions) }
// Messages out: { id, ok: true, bmp (transferred) }  { id, ok: false, error }

type Out = { id: number; ok: true; bmp: ImageBitmap } | { id: number; ok: false; error: string };
const port = self as unknown as { postMessage(m: Out, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent) => void) | null };

port.onmessage = (e: MessageEvent) => {
  const { id, blob, opt } = e.data as { id: number; blob: Blob; opt: ImageBitmapOptions };
  createImageBitmap(blob, opt).then(
    (bmp) => port.postMessage({ id, ok: true, bmp }, [bmp]),
    (err: unknown) => port.postMessage({ id, ok: false, error: String(err) }),
  );
};
