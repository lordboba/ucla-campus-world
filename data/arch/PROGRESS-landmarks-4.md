# feature/blender-landmarks-4 progress log (medical + graduate-school buildings)

Resume notes: helper module tools/blender/modernkit.py; specs in tools/blender/buildings/<slug>.py;
refs in data/arch/<slug>/refs/notes.json. Per building: spec -> look/fix rounds -> --export ->
node tools/blender/draco_glb.cjs -> verify AO + Draco -> commit + push -> line below.

| building | slug | OSM id | status | tris | glb MB | notes |
|---|---|---|---|---|---|---|
| Broad Art Center | broad_art_center | relation/12967372 | done | 13.8k | 0.50 | Meier galleries+wood louvres, white boxes, concrete core, sawtooth canopy wing; 3 rounds; supersedes procgen params/broad_art_center |
