// The client has no @types/node and this module may not add dependencies; the dorm tests only read the published
// data files from disk. Same minimal readFileSync signature as tests/terrain/node-shim.d.ts (identical ambient
// overloads merge harmlessly, also with the real declarations if @types/node is ever installed).
declare module 'node:fs' {
  export function readFileSync(path: URL | string): Uint8Array;
  export function existsSync(path: URL | string): boolean;
}
