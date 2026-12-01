"""Theta Chi (ΘΧ), address not published in OSM; OSM way/230372381 (built 1940 per OSM start_date,
height 11.4 m, 3 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The colonial style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/theta_chi/refs/notes.json.
"""

import housekit as hk

h = hk.House('theta_chi', 'way/230372381', hk.COLONIAL, letters='ΘΧ', storeys=3)
h.roof()
h.door()
h.letters_default()
h.finish()
