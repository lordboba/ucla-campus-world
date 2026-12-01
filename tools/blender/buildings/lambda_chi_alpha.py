"""Lambda Chi Alpha (ΛΧΑ), 10918 Strathmore Drive; OSM way/230058820 (built 1950 per OSM start_date,
height 11.3 m, 3 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The postwar style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/lambda_chi_alpha/refs/notes.json.
"""

import housekit as hk

h = hk.House('lambda_chi_alpha', 'way/230058820', hk.POSTWAR, letters='ΛΧΑ', storeys=3)
h.roof()
h.door()
h.letters_default()
h.finish()
