"""Delta Sigma Phi (ΔΣΦ), address not published in OSM; OSM way/230372386 (built 1930 per OSM start_date,
height 7.8 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/delta_sigma_phi/refs/notes.json.
"""

import housekit as hk

h = hk.House('delta_sigma_phi', 'way/230372386', hk.SPANISH, letters='ΔΣΦ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
