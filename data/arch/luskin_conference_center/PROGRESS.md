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
- Critique round (critique.md, bench photo): stepped 2/4/7 massing (south arm east end = 4-storey
  wing_low with 1 m eave), one framed window per bay + vertical stone strips + thin brick courses in the
  texture, brick ground floor with stone piers, light ribbed-metal 7th floor under a 1.5 m roof slab,
  plant set back, Westwood Plaza frontage (loop drive, planter wall, 6 cypresses, 3 benches, 4 m canopies),
  base down to terrain with south garage door at z -4.2, lighter brick. 33,185 tris, 4.11 -> 1.49 MB,
  no build warnings, check_assets ok (AO mean 83 std 62), vitest 10/10.
