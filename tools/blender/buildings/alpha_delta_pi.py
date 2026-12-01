"""Alpha Delta Pi (ΑΔΠ), address not published in OSM; OSM way/422242502 (built 1928 per OSM start_date,
height 8.7 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/alpha_delta_pi/refs/notes.json.
"""

import housekit as hk

h = hk.House('alpha_delta_pi', 'way/422242502', hk.SPANISH, letters='ΑΔΠ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
