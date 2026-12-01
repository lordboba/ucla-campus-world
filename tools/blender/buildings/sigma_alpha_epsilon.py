"""Sigma Alpha Epsilon (ΣΑΕ), address not published in OSM; OSM way/230372387 (built 1940 per OSM start_date,
height 11.5 m, 3 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The colonial style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/sigma_alpha_epsilon/refs/notes.json.
"""

import housekit as hk

h = hk.House('sigma_alpha_epsilon', 'way/230372387', hk.COLONIAL, letters='ΣΑΕ', storeys=3)
h.roof()
h.door()
h.letters_default()
h.finish()
