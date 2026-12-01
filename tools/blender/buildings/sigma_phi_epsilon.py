"""Sigma Phi Epsilon (ΣΦΕ), address not published in OSM; OSM way/231967266 (built 1929 per OSM start_date,
height 8.5 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/sigma_phi_epsilon/refs/notes.json.
"""

import housekit as hk

h = hk.House('sigma_phi_epsilon', 'way/231967266', hk.SPANISH, letters='ΣΦΕ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
