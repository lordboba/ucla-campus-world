"""Delta Sigma Phi (ΔΣΦ), 620 Landfair Avenue (1950 yearbook); OSM way/230372386, built 1930.

GRADE B (text, weak): the 1950 yearbook calls it a "big white abode". Reproduced: white walls; the
rest - a period approximation in the Mediterranean idiom of the 1930 row (clay tile hipped roof,
casements) - is not from any source.
References: data/arch/delta_sigma_phi/refs/notes.json.
"""

import housekit as hk

S = hk.SPANISH.replace(wall_color=(0.95, 0.94, 0.92))
h = hk.House('delta_sigma_phi', 'way/230372386', S, letters='ΔΣΦ', storeys=2)
h.roof()
h.door()
h.letters_default()
h.finish()
