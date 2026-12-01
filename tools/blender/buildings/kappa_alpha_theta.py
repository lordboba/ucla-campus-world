"""Kappa Alpha Theta (ΚΑΘ), address not published in OSM; OSM way/422245573 (built 1930 per OSM start_date,
height 6.5 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/kappa_alpha_theta/refs/notes.json.
"""

import housekit as hk

h = hk.House('kappa_alpha_theta', 'way/422245573', hk.SPANISH, letters='ΚΑΘ', storeys=1)
h.roof()
h.door()
h.letters_default()
h.finish()
