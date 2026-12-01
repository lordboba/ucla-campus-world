"""Alpha Gamma Delta (ΑΓΔ), address not published in OSM; OSM way/422245375 (built 1929 per OSM start_date,
height 11.9 m, 3 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/alpha_gamma_delta/refs/notes.json.
"""

import housekit as hk

h = hk.House('alpha_gamma_delta', 'way/422245375', hk.SPANISH, letters='ΑΓΔ', storeys=3)
h.roof()
h.door()
h.letters_default()
h.finish()
