// Minimal typings for the two Node built-ins used by tests that read the published data files
// (the client has no @types/node on purpose: browser code must not use Node APIs).
declare module 'node:fs' { export function readFileSync(path: string, encoding: 'utf8'): string; }
declare module 'node:url' { export function fileURLToPath(url: URL | string): string; }
