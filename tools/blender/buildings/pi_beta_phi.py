"""Pi Beta Phi (ΠΒΦ), 700 Hilgard Avenue (1938 yearbook); OSM way/422245342, built 1929.

GRADE B: a 1938 yearbook photo of the doorway (PDF p.416, public domain): thick smooth light stucco
with a deep, plain door reveal and no mouldings - a massive Spanish-style wall. Reproduced:
smooth light stucco, a deep plain arched-free door reveal. Roof (clay tile), windows and massing
are a Spanish Colonial Revival approximation, not seen.
References: data/arch/pi_beta_phi/refs/notes.json.
"""

import housekit as hk

S = hk.SPANISH.replace(wall_color=(0.92, 0.88, 0.80), door_arch=False, reveal=0.3)
h = hk.House('pi_beta_phi', 'way/422245342', S, letters='ΠΒΦ', storeys=2)
h.roof()
h.door(w=1.1, h=2.3, surround='none')
h.letters_default()
h.finish()
