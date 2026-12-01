# feature/hill-life progress log (resume from here after a restart)

Branch: feature/hill-life (from feature/dorms-facts-quests 4ad6fa8). No PR. Diff localised to
client/src/dorms/, client/src/dining/ (new), tools dorm pipeline, world/dorms.json + dining.json, tests.

## Status
- [x] Part 1 research dossier (data/hill/refs/*.json) — dining (11 venues), housing (hall-types, 24 buildings, reslife)
- [x] Baseline perf (client/e2e/hill-perf.cjs, scripts/dorm-gen-bench.ts -> data/hill/perf-baseline.*)
- [ ] Dorm realism (subagent in progress: client/src/dorms + tests/dorms)
- [x] Dining module + provider + dorm foyer hook + tests + check:interiors gate (tools/src/dining*.ts -> world/dining.json)
- [ ] Dining realism pass per venue (ceiling heights, palettes), exterior venue signs
- [ ] Optimisation
- [ ] Tests / check:interiors extension
- [ ] Playwright walkthrough + screenshots + review
- [ ] Messages to gameplay + coordinating sessions

## Notes
- Interiors plug in via InteriorSystem.providers (see client/src/interior/dormProvider.ts).
- Hill buildings in ucla.json: Covel Commons way/422876876, De Neve Commons way/422876538, Rieber Hall way/422876628 ...
