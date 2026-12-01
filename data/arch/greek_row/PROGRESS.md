# Greek row progress log (branch feature/blender-landmarks-5)

Resume: install Blender (see task), `npm run setup`; raw caches under data/raw/ are gitignored and may be gone.

- [x] OSM fetch + inventory draft (32 houses: 21 fraternity, 11 sorority, all OSM-name-tagged, all in zone)
- [ ] research agent: Wikipedia/Commons refs -> data/arch/<slug>/refs/notes.json
- [x] tools/blender/housekit.py (first version; smoke-tested on Beta Theta Pi footprint, 3.5k tris)
- [x] first-pass specs for all 32 houses (era-based style, grade C) in tools/blender/buildings/<slug>.py
- [ ] research results -> restyle per house, grade A/B/C
- [ ] houses (spec -> render -> export (data/arch/greek_row/export.sh) -> verify -> commit)
