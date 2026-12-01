# Luskin Conference Center: progress log

Spec: tools/blender/buildings/luskin_conference_center.py. Research: refs/notes.json (photos in
data/raw/arch/luskin_conference_center/, gitignored).

- Research done: 7 storeys / 295k sq ft / 254 rooms verified (UCLA Newsroom 2016). Architect and
  height not verified. Photos: newsroom entry + magazine brick facade + 2012 sketch.
- Round 1: hotel U (eave 26.7) + 2-storey podium (11.0) via b.parts; forecourt gate/walls; 25k tris.
  Known false-positive warnings: "roof passes through hotel edge#8..12 over podium" (parapet over
  the podium roof: check sees the podium roof outside and the hotel roof inside).
- Round 2: paired hotel windows per 4.2 m room bay, stone bands at floor and sill lines, lighter glass,
  open gate leaves + stone gate posts, lower planting beds with shrub mounds; 34k tris.
- Round 3: SE garage portal narrowed (inside-corner warning gone), courtyard terrace in brick-banded paving,
  planters with lawn + shrubs. Exported: 34,949 tris, GLB 3.94 MB -> 1.25 MB Draco; AO image
  luskin_conference_center_ao 4096^2 mean 72.1/255, std 52.8; landmarks vitest passes.
- Placement: model y=0 at terrain base -1.97 (game y); Blender XY = (game x, -game z).
