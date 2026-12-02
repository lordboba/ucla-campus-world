// Slow whole-campus sweeps (10 s or more each) run only when SLOW_TESTS=1: on every push to main in CI, and
// locally with `npm run test:full`. Pull requests and plain `npm test` skip them. (Vitest fills import.meta.env
// from process.env; the client's types are vite/client, so process itself is not typed here.)
export const SLOW = import.meta.env.SLOW_TESTS === '1';
