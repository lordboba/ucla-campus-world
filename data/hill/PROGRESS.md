# feature/hill-life progress log (resume from here after a restart)

Branch: feature/hill-life (from feature/dorms-facts-quests 4ad6fa8). No PR. Diff localised to
client/src/dorms/, client/src/dining/ (new), tools dorm pipeline, world/dorms.json + dining.json, tests.

## Status
- [ ] Part 1 research dossier (data/hill/refs/*.json) — subagents: dining, housing/reslife
- [ ] Baseline perf (client/e2e/hill-perf.cjs -> data/hill/perf-*.json)
- [ ] Dorm realism
- [ ] Dining module + provider (unshifted InteriorProvider; dorm 'dining' room -> venue foyer portal)
- [ ] Optimisation
- [ ] Tests / check:interiors extension
- [ ] Playwright walkthrough + screenshots + review
- [ ] Messages to gameplay + coordinating sessions

## Notes
- Interiors plug in via InteriorSystem.providers (see client/src/interior/dormProvider.ts).
- Hill buildings in ucla.json: Covel Commons way/422876876, De Neve Commons way/422876538, Rieber Hall way/422876628 ...
