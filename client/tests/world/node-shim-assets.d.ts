// Additional minimal typings for tests/world/landmark-assets.test.ts (see node-shim.d.ts for why there is no @types/node).
declare module 'node:fs' {
  export function readFileSync(path: string): Uint8Array;
  export function readdirSync(path: string): string[];
  export function statSync(path: string): { size: number };
  export function existsSync(path: string): boolean;
}
