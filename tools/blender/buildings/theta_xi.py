"""Theta Xi (ΘΞ), 629 Gayley Avenue; OSM way/230058826 (built 1939 per OSM start_date,
height 8.2 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The colonial style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/theta_xi/refs/notes.json.
"""

import housekit as hk

h = hk.House('theta_xi', 'way/230058826', hk.COLONIAL, letters='ΘΞ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
