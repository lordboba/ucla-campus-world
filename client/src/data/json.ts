// ONE loader for the world's JSON files (world/*.json, the asset manifests): each URL is fetched and parsed once per
// page and every feature shares the result. Before this, a start at spawn asked for pois.json and facts.json six
// times each, dorms.json six, tunnels.json and classrooms.json five ... (38 redundant requests, each parsed again).
//
//  - `cache: 'no-cache'`: the browser revalidates with the server's ETag (a 304 when unchanged), never a stale copy.
//  - Resolves to null when the file is missing, is the SPA's HTML fallback, or does not parse; a null is NOT kept,
//    so a later call asks again (same as the separate fetches did).
//  - THE RESULT IS SHARED: callers must not write to it. Copy what you need to change ({ ...file, list: file.list.filter(..) }).

const cache = new Map<string, Promise<unknown>>();

/** The same key for 'world/x.json', './world/x.json' and '/world/x.json' (all relative to the page, which is the site root). */
const keyOf = (url: string): string => url.replace(/^(\.\/|\/)+/, '');

/** Fetch + parse a JSON file once per page (promise cache keyed by URL). Null when unavailable. Do not mutate the result. */
export function loadJson<T>(url: string): Promise<T | null> {
  const key = keyOf(url);
  let p = cache.get(key);
  if (!p) {
    p = (async (): Promise<unknown> => {
      try {
        const res = await fetch(url, { cache: 'no-cache' });
        if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) return null;
        return (await res.json()) as unknown;
      } catch {
        return null;
      }
    })();
    cache.set(key, p);
    const own = p;
    void p.then((v) => { if (v === null && cache.get(key) === own) cache.delete(key); });
  }
  return p as Promise<T | null>;
}

/** Like loadJson, for callers that treat a missing file as an error. */
export async function requireJson<T>(url: string): Promise<T> {
  const v = await loadJson<T>(url);
  if (v === null) throw new Error(`${keyOf(url)} is not available`);
  return v;
}

/** Tests: forget everything fetched so far. */
export function clearJsonCache(): void { cache.clear(); }
