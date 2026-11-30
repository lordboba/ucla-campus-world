// The client has no @types/node and this module may not add dependencies; the landmark tests only read the
// published zone file from disk. Same minimal signature as tests/terrain/node-shim.d.ts (identical ambient
// overloads merge harmlessly, also with the real declarations if @types/node is ever installed).
declare module 'node:fs' {
  export function readFileSync(path: URL | string): Uint8Array;
}
