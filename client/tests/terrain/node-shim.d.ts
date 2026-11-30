// The client has no @types/node (and this module may not add dependencies); the terrain tests only need to read
// the published data files from disk. Minimal ambient typing for that one call; merges harmlessly with the real
// declarations if @types/node is ever installed.
declare module 'node:fs' {
  export function readFileSync(path: URL | string): Uint8Array;
}
