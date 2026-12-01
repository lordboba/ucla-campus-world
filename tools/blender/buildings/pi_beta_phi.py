"""Pi Beta Phi (ΠΒΦ), address not published in OSM; OSM way/422245342 (built 1929 per OSM start_date,
height 8.7 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/pi_beta_phi/refs/notes.json.
"""

import housekit as hk

h = hk.House('pi_beta_phi', 'way/422245342', hk.SPANISH, letters='ΠΒΦ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
