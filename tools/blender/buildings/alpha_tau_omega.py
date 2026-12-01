"""Alpha Tau Omega (ΑΤΩ), address not published in OSM; OSM way/231967283 (built 1957 per OSM start_date,
height 9.0 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The postwar style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/alpha_tau_omega/refs/notes.json.
"""

import housekit as hk

h = hk.House('alpha_tau_omega', 'way/231967283', hk.POSTWAR, letters='ΑΤΩ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
