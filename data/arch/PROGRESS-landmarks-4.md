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
| Center for Health Sciences | center_for_health_sciences | relation/331542 | done r2 | 16655 | 0.44 | Becket brick/pier/louvre skin, lidar blocks (mk_chs) |
| UCLA School of Dentistry | school_of_dentistry | way/230758455 | done r2 | 2690 | 0.14 | photos x2 |
| Clinical Research (Dentistry Clinics) | clinical_research | way/964822668 | done r1 | 2268 | 0.12 | |
| School of Public Health | school_of_public_health | way/230758451 | done r1 | 8558 | 0.16 | ribbon windows |
| Factor Health Sciences Bldg | factor_health_sciences_building | way/184480980 | done r1 | 1910 | 0.08 | |
| Marion Davies Childrens Health Ctr | marion_davies_childrens_health_center | way/44669492 | done r1 | 1572 | 0.10 | no photos; OSM 68 m wrong, lidar 10.4 m |
| Wasserman Building | wasserman_building | way/422876545 | done (massing honest, facade estimated) | 6168 | 0.30 | no photo available; lidar zones 23.5/26.9/28.1/14.7; Meier white panels + glass assumed |
| Gold Hall | anderson_gold_hall | way/184446757 | done r1 | 5250 | 0.24 | Anderson complex, shared mk_anderson.py |
| Entrepreneurs Hall | anderson_entrepreneurs_hall | way/185081403 | done r1 | 4793 | 0.24 | Anderson complex, shared mk_anderson.py |
| Cornell Hall | anderson_cornell_hall | way/184488678 | done r1 | 5112 | 0.24 | Anderson complex, shared mk_anderson.py |
| Mullin Management Commons | anderson_mullin_management_commons | way/184488681 | done r1 | 5042 | 0.20 | Anderson complex, shared mk_anderson.py |
| MacGowan Hall | macgowan_hall | relation/6287589 | done | 6.4k | 0.18 | LIDAR stage houses + courtyard; south front from 1 distant photo; other faces estimated |
| Macgowan East | macgowan_east | way/422876727 | massing | 0.6k | 0.06 | honest massing, no photo |
| Melnitz Hall | melnitz_hall | way/422876598 | massing | 5.2k | 0.14 | honest massing, no photo; facade estimated after Macgowan |
| Melnitz East | melnitz_east | way/422876597 | massing | 1.7k | 0.09 | honest massing, no photo |
| School of Law (+ Darling Law Library) | school_of_law | way/422876640 | done (critique round applied) | 15770 | 0.46 | bold 45% cast-stone striping, single framed windows, shoulder ledges, raised portico + steps, deep cornice, 4-column tower windows, thin cap, SW wing hip roof |
| Vatche and Tamar Manoukian Medical Building (100 UCLA Medical Plaza) | ucla_medical_plaza_100 | way/422876595 | done (honest massing, no photos) | 9866 | 0.26 | lidar steps, rounded glass NE corner estimated |
| Wendy and Leonard Goldberg Medical Building (300 UCLA Medical Plaza) | ucla_medical_plaza_300 | way/422876596 | done (honest massing, no photos) | 5640 | 0.16 | lidar steps; 21 m lobby volume at OSM entrance |
| Doris Stein Eye Research Center | doris_stein_eye_research_center | way/422876543 | done (honest massing, facade guessed) | 4586 | 0.13 | no photo; lidar roof 19.25 |
| Semel Institute | semel_institute_for_neuroscience_and_human_behavior | way/44669501 | done (honest massing, facade generic) | 5533 | 0.45 | no photo; lidar slab 45.7, wings 40.9, penthouse 50.4, podium 2.7 |
| CHS block final | center_for_health_sciences 16739 / school_of_dentistry 2690 / clinical_research 2268 / school_of_public_health 9370 / factor_health_sciences_building 1910 / marion_davies_childrens_health_center 1572 | | done (CHS 3 rounds, others 2) | | 0.43/0.14/0.12/0.18/0.08/0.10 | assetcheck PASS all |
| Rosenfeld Library | anderson_rosenfeld_library | way/854806689 | done r2 | 3880 | 0.16 | Anderson complex |
| Collins Executive Education Center | anderson_collins_executive_education_center | way/422876536 | done r2 | 3246 | 0.16 | Anderson complex |
| Korn Convocation Hall (part) | anderson_korn_convocation_hall | way/1152240365 | done r1 | 951 | 0.07 | Anderson complex |
| Gold-Entrepreneurs bridge (part) | anderson_gold_entrepreneurs_bridge | way/1152741100 | done r2 | 166 | 0.05 | Anderson complex |
| Cornell-Entrepreneurs bridge (part) | anderson_cornell_entrepreneurs_bridge | way/1152240367 | done r2 | 166 | 0.05 | Anderson complex |
| Marion Anderson Hall (part) | anderson_marion_anderson_hall | way/1067733260 | done r2 | 5162 | 0.19 | Anderson complex |
| Peter Morton Medical Building (200 UCLA Medical Plaza) | ucla_medical_plaza_200 | way/422876623 | done (honest massing, no photos) | 13919 | 0.42 | serrated east bays from footprint, lidar penthouses |
| Gonda (Goldschmied) Neuroscience and Genetics Research Center | gonda_neuroscience_and_genetics_research_center | way/422876569 | done (honest massing, no photos) | 9428 | 0.40 | 45.5/35.3 lidar split; brick + diaper band estimated |
| MacDonald Medical Research Laboratory | macdonald_medical_research_laboratory | way/422876593 | done (honest massing, no photos) | 9324 | 0.38 | lidar ring/inner/core roofs; VSBA diaper brick estimated |
| Biomedical Sciences Research Building (OSM: Orthopaedic Hospital Research Center, 615 CEY Dr S) | biomedical_sciences_research_building | way/422876610 | done (honest massing, no photos; identification fair) | 12218 | 0.42 | curtain wall on curved SE front estimated |
| Neuroscience Research Building (Gordon NRB) | neuroscience_research_building | way/422876601 | done (honest massing, no photos) | 8900 | 0.36 | 5 storeys per Wikidata; glazed entrance facet estimated |
| California NanoSystems Institute | california_nanosystems_institute | relation/13007994 | done (6 Commons photos) | 8988 | 0.35 | lifted banded wings, brick towers, court with bridges under elevated blocks, lattice parking plinth |
| Public Affairs Building (Luskin) | public_affairs_building | way/422876627 | done | 6894 | 0.28 | 1958 fins + tan brick + grilles, entry canopy; 2 rounds |
| Reed Neurological Research Center | reed_neurological_research_center | way/44669498 | done (honest massing) | 4308 | 0.18 | no photo; lidar 30.9/26.3/34.6, annex 10.3/14.6 |
| Brain Research Institute | brain_research_institute | way/179088301 | done (honest massing) | 9811 | 0.30 | no photo; lidar 39.2, towers 46 |
| Ahmanson-Lovelace Brain Mapping Center | ahmanson_lovelace_brain_mapping_center | way/422876521 | done (honest massing) | 1424 | 0.06 | no photo; lidar 9.5/11.3/4.7 |
| Engineering VI | engineering_vi | way/184444681 | done | 14326 | 0.39 | 1 photo (E end) + second-hand SV notes; lidar blocks 24.9/30.3/10.6; 2 rounds; supersedes procgen overrides/engineering_vi |
| GSE&IS Building | gseis_building | way/422876567 | done (honest massing, no photo) | 2578 | 0.12 | footprint + LIDAR height, assumed brick skin |
| Gold Hall | anderson_gold_hall | way/184446757 | done r3 | 5654 | 0.25 | re-export: open plinth at loggias/entries, deep entries |
| Entrepreneurs Hall | anderson_entrepreneurs_hall | way/185081403 | done r3 | 5197 | 0.24 | re-export: open plinth at loggias/entries, deep entries |
| Cornell Hall | anderson_cornell_hall | way/184488678 | done r3 | 5110 | 0.24 | re-export: open plinth at loggias/entries, deep entries |
| Mullin Management Commons | anderson_mullin_management_commons | way/184488681 | done r2 | 5000 | 0.20 | re-export: open plinth at loggias/entries, deep entries |
| Engineering IV | engineering_iv | way/422260003 | done | 8482 | 0.35 | 2 photos (W front); terraced planter front + brick towers; N/E second-hand; 2 rounds; supersedes procgen overrides/engineering_iv |
| Geffen Hall (main) | geffen_hall | relation/12978307 | done (massing from lidar, facade from description) | 6545 | 0.36 | no photo; courtyard + tree; supersedes procgen override geffen_hall_12978307 |
| Geffen Hall west bar | geffen_hall_1 | relation/12978307#1 | done | 2866 | 0.11 | lidar 23.4 + plant strip 26.8 |
| Geffen Hall north block | geffen_hall_2 | relation/12978307#2 | done | 2073 | 0.10 | lidar 13.5 on upper grade |
| Engineering V | engineering_v | way/422876660 | done | 5061 | 0.21 | 1 photo (S entry: louvre screen between brick piers); brick wings estimated; lidar 22.8/19.0 + SW deck; 2 rounds; no procgen override (params/engineering_v only) |
| Moore Hall | moore_hall | way/422876599 | done | 14048 | 0.58 | Romanesque kit (no mullions, corbel table as texture for budget); placement verified vs Wikidata |
| Boelter Hall | boelter_hall | relation/6287582 | done | 8537 | 0.36 | 3 photos (E court front x2, entrance); ring of wings round open courtyard (lidar); E court level +12 m; W balcony frame second-hand; 2 rounds; supersedes procgen overrides/boelter_hall |
| Gold Hall | anderson_gold_hall | way/184446757 | done (critic round) | 2869 | 0.18 | stepped massing, striped plinth, sparse windows, circular arc, paired columns, 9 m pyramid |
| Entrepreneurs Hall | anderson_entrepreneurs_hall | way/185081403 | done (critic round) | 2908 | 0.19 | stepped massing, striped plinth, sparse windows, circular arc, paired columns, 9 m pyramid |
| Cornell Hall | anderson_cornell_hall | way/184488678 | done (critic round) | 2935 | 0.18 | sparse windows, striped plinth, circular arc, paired columns, 9 m pyramid; east tab dropped |
| Collins Executive Education Center | anderson_collins_executive_education_center | way/422876536 | done (critic round) | 1916 | 0.12 | 3-storey drum + rectangular block behind + glazed slot |
| Mullin Management Commons | anderson_mullin_management_commons | way/184488681 | done (critic round) | 1864 | 0.12 | sparse windows, striped plinth |
| Rosenfeld Library | anderson_rosenfeld_library | way/854806689 | done (critic round) | 1464 | 0.10 | sparse windows, striped plinth |
| Korn Convocation Hall (part) | anderson_korn_convocation_hall | way/1152240365 | done (critic round) | 559 | 0.06 | sparse windows |
| Gold-Entrepreneurs bridge (part) | anderson_gold_entrepreneurs_bridge | way/1152741100 | done (critic round) | 198 | 0.05 | stone coping |
| Cornell-Entrepreneurs bridge (part) | anderson_cornell_entrepreneurs_bridge | way/1152240367 | done (critic round) | 198 | 0.05 | stone coping |
| Marion Anderson Hall (part) | anderson_marion_anderson_hall | way/1067733260 | done (critic round) | 5130 | 0.19 | re-export (dense windows kept: 2018 building) |
