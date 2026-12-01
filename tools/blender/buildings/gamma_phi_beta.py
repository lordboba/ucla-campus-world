"""Gamma Phi Beta (ΓΦΒ), 616 (street not tagged); OSM relation/6277700 (built 1929 per OSM start_date,
height 8.0 m, 2 levels).

GRADE C (first pass): footprint, height and OSM start_date only. The spanish style is a
period approximation chosen from the build year, not from a photograph of this house.
References: data/arch/gamma_phi_beta/refs/notes.json.
"""

import housekit as hk

h = hk.House('gamma_phi_beta', 'relation/6277700', hk.SPANISH, letters='ΓΦΒ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
