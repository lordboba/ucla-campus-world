// The client has no @types/node (and this module may not add dependencies); the venue tests only need to read the
// published data files from disk. Minimal ambient typing for that one call, with the same signature as
// tests/terrain/node-shim.d.ts so the declarations merge harmlessly.
declare module 'node:fs' {
  export function readFileSync(path: URL | string): Uint8Array;
}
