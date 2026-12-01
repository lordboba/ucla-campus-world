"""Alpha Gamma Omega (ΑΓΩ), address not published in OSM; OSM way/231035247 (built 1952 per OSM start_date,
height 8.0 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The postwar style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/alpha_gamma_omega/refs/notes.json.
"""

import housekit as hk

h = hk.House('alpha_gamma_omega', 'way/231035247', hk.POSTWAR, letters='ΑΓΩ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
