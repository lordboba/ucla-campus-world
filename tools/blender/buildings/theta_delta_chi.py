"""Theta Delta Chi (ΘΔΧ), address not published in OSM; OSM way/231967244 (built 1935 per OSM start_date,
height 10.2 m, 3 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/theta_delta_chi/refs/notes.json.
"""

import housekit as hk

h = hk.House('theta_delta_chi', 'way/231967244', hk.SPANISH, letters='ΘΔΧ', storeys=3)
h.roof()
h.door()
h.letters_default()
h.finish()
