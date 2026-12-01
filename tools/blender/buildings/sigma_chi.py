"""Sigma Chi (ΣΧ), 459 (street not tagged); OSM way/231967303 (built 1959 per OSM start_date,
height 6.8 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The postwar style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/sigma_chi/refs/notes.json.
"""

import housekit as hk

h = hk.House('sigma_chi', 'way/231967303', hk.POSTWAR, letters='ΣΧ', storeys=1)
h.roof()
h.door()
h.letters_default()
h.finish()
