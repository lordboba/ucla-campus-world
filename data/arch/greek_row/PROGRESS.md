# Greek row progress log (branch feature/blender-landmarks-5)

Resume: install Blender (see task), `npm run setup`; raw caches under data/raw/ are gitignored and may be gone.

- [x] OSM fetch + inventory draft (32 houses: 21 fraternity, 11 sorority, all OSM-name-tagged, all in zone)
- [ ] research agent: Wikipedia/Commons refs -> data/arch/<slug>/refs/notes.json
- [x] tools/blender/housekit.py (first version; smoke-tested on Beta Theta Pi footprint, 3.5k tris)
- [x] first-pass specs for all 32 houses (era-based style, grade C) in tools/blender/buildings/<slug>.py
- [x] research results -> restyle per house: 3 A, 9 B, 20 C
- [x] all 32 exported in 4 batches (c5e9c81, 6689833, 0f22129, batch 4), each reported to the integration session
- [x] final report to coordinator + integration (sent)

Policy update (owner via coordinator): ONE independent critique (best-referenced house only, one round, 5 diffs);
others <=3 build/look/fix rounds; grade C = one build + one look. Every export runs verify_glb.py (export.sh does).
Final report goes to coordinator session_01DKpsxenDWJrj6qFTaynaF8 AND integration session_01DKpsxdSvczpWcweAeBAPja,
with one line per critique (rough cost, what it changed).
