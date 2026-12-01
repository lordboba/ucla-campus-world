# feature/blender-landmarks-4 progress log (medical + graduate-school buildings)

Resume notes: helper module tools/blender/modernkit.py; specs in tools/blender/buildings/<slug>.py;
refs in data/arch/<slug>/refs/notes.json. Per building: spec -> look/fix rounds -> --export ->
node tools/blender/draco_glb.cjs -> verify AO + Draco -> commit + push -> line below.

| building | slug | OSM id | status | tris | glb MB | notes |
|---|---|---|---|---|---|---|
| Broad Art Center | broad_art_center | relation/12967372 | done | 13.8k | 0.50 | Meier galleries+wood louvres, white boxes, concrete core, sawtooth canopy wing; 3 rounds; supersedes procgen params/broad_art_center |
| Schoenberg Music Building | schoenberg_music_building | way/422876611 | done | 1.6k | 0.10 | brick box + north portico from 1 photo; other faces plain brick (unseen); LIDAR roof steps |
| Ostin Music Center A (Ensemble Center) | ostin_music_center_a | way/1026506167 | done | 0.4k | 0.06 | red plank boxes, white entry canopy at Schoenberg; 1 photo |
| Ostin Music Center B | ostin_music_center_b | way/1026506158 | done | 2.3k | 0.08 | glazed NW corner + white blade racks, red plank boxes, braced south opening; 2 photos |
| Ronald Reagan UCLA Medical Center | ronald_reagan_medical_center | relation/2389785 | done (critique fixed) | 15671 | 0.57 | 3 rounds + critique round; lidar heights; 5 Commons photos; supersedes procgen ronald_reagan_ucla_medical_center |
| Jules Stein Eye Institute | jules_stein_eye_institute | way/422876579 | done | 12498 | 0.42 | peristyle + rose marble from 1 Commons photo; lidar roof 16.3; south podium deck; colonnade assumed on all sides |
