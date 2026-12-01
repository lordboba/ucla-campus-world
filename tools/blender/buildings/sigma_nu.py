"""Sigma Nu (ΣΝ), 601 Gayley Avenue; OSM way/230058825 (built 1940 per OSM start_date,
height 12.1 m, 3 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The colonial style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/sigma_nu/refs/notes.json.
"""

import housekit as hk

h = hk.House('sigma_nu', 'way/230058825', hk.COLONIAL, letters='ΣΝ', storeys=3)
h.roof()
h.door()
h.letters_default()
h.finish()
