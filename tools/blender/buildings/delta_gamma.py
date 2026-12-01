"""Delta Gamma (ΔΓ), address not published in OSM; OSM way/422245481 (built 1929 per OSM start_date,
height 15.1 m, 4 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/delta_gamma/refs/notes.json.
"""

import housekit as hk

h = hk.House('delta_gamma', 'way/422245481', hk.SPANISH, letters='ΔΓ', storeys=4)
h.roof()
h.door()
h.letters_default()
h.finish()
