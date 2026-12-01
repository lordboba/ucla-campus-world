"""Triangle (no Greek letters), 519 Landfair Avenue; OSM way/231035202 (built 1949 per OSM start_date,
height 7.8 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The postwar style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/triangle/refs/notes.json.
"""

import housekit as hk

h = hk.House('triangle', 'way/231035202', hk.POSTWAR, letters=None, storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
