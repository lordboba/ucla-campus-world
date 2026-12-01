"""Phi Delta Theta (ΦΔΘ), address not published in OSM; OSM way/231967287 (built 1950 per OSM start_date,
height 8.0 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The postwar style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/phi_delta_theta/refs/notes.json.
"""

import housekit as hk

h = hk.House('phi_delta_theta', 'way/231967287', hk.POSTWAR, letters='ΦΔΘ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
