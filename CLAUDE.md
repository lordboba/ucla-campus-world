# Agent rules

Run `npm run typecheck && npm test && npm run build` before you commit. CI (.github/workflows/ci.yml) runs the same three commands as parallel jobs; on a pull request it runs only the client tests the diff reaches. `npm run test:full` adds the slow whole-campus sweeps (`client/tests/slow.ts`), which CI runs on every push to main.

## Rule table

Each rule comes from a mistake agents made here more than once. When a rule's mistake can no longer happen, drop the rule. If you are corrected for something already in this table and nothing enforces it, make it enforced in the same change.

| Rule | Enforced by | Past mistakes |
|---|---|---|
| Every module under `client/src` is imported by the game (`src/main.ts`), usually from its `src/app/features/<name>.ts`. A module that only a harness page or a test imports is not in the game. | `npm --prefix client run check:reachable` (in `npm test`). Old exceptions: `client/scripts/reachable-baseline.txt` (may only shrink). New ones: a `reachable-exception:` header with a reason, an expiry date and a human approver. | 669a0c2 (11,477 lines never wired), 8b5fece, ffcc6ad, dc73c9c, 7517efb |
| Pick the ground layer on purpose: `ZoneWorld.groundAt(x, z, probe)` with `'floor'`, `'top'`, `'street'` or a feet height (see `GroundProbe` in `client/src/app/context.ts`). Doors use `world/doorSill.ts` `doorApproach()`. Don't write your own height formulas. | Type: `probe` is required. `client/tests/ground-probe.test.ts`. | 1a4580f, 3604553, 6e40d2b, b56a3af |
| Don't commit scratch or backup files (`bak_*`, `*.bak`, `client/scripts/_*`, `_critic_*` specs). | `.gitignore` | 19f9c65, 6214172, 3fefff5 |
| Player-facing text (strings in `client/src`, fun facts, credits) is plain prose with no em dashes. Use a period, comma, colon or parentheses. | `npm --prefix client run check:prose` (in `npm test`). | The em-dash sweep that added the check |
| Read geometry from its source: the landmark manifest (`client/src/world/landmarks/*.json`) or the exported data in `client/public/world/`. Don't port an exporter to TypeScript, and don't hard-code positions in tests or e2e scripts. | Nothing: judgment. | 339a7c1 (deleted a 222-line TS port of the Rose Bowl exporter), b58c957, e964812, 3a25a77 |
