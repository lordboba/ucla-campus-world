"""Sigma Pi (ΣΠ), address not published in OSM; OSM way/230372388 (built 1930 per OSM start_date,
height 9.7 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/sigma_pi/refs/notes.json.
"""

import housekit as hk

h = hk.House('sigma_pi', 'way/230372388', hk.SPANISH, letters='ΣΠ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
