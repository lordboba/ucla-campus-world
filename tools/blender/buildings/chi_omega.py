"""Chi Omega (ΧΩ), address not published in OSM; OSM way/422245544 (built 1929 per OSM start_date,
height 8.4 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/chi_omega/refs/notes.json.
"""

import housekit as hk

h = hk.House('chi_omega', 'way/422245544', hk.SPANISH, letters='ΧΩ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
