"""Alpha Chi Omega (ΑΧΩ), address not published in OSM; OSM way/422245394 (built 1930 per OSM start_date,
height 8.3 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/alpha_chi_omega/refs/notes.json.
"""

import housekit as hk

h = hk.House('alpha_chi_omega', 'way/422245394', hk.SPANISH, letters='ΑΧΩ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
