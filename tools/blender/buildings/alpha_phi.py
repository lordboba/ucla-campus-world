"""Alpha Phi (ΑΦ), address not published in OSM; OSM way/422245580 (built 1929 per OSM start_date,
height 10.9 m, 3 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/alpha_phi/refs/notes.json.
"""

import housekit as hk

h = hk.House('alpha_phi', 'way/422245580', hk.SPANISH, letters='ΑΦ', storeys=3)
h.roof()
h.door()
h.letters_default()
h.finish()
