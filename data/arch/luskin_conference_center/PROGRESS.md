# Luskin Conference Center: progress log

Spec: tools/blender/buildings/luskin_conference_center.py. Research: refs/notes.json (photos in
data/raw/arch/luskin_conference_center/, gitignored).

- Research done: 7 storeys / 295k sq ft / 254 rooms verified (UCLA Newsroom 2016). Architect and
  height not verified. Photos: newsroom entry + magazine brick facade + 2012 sketch.
- Round 1: hotel U (eave 26.7) + 2-storey podium (11.0) via b.parts; forecourt gate/walls; 25k tris.
  Known false-positive warnings: "roof passes through hotel edge#8..12 over podium" (parapet over
  the podium roof: check sees the podium roof outside and the hotel roof inside).
