"""Zeta Beta Tau (ΖΒΤ; OSM spells it "Zeta Beta Theta"), 10924 Strathmore Drive; OSM way/230058828, built 1938.

GRADE B (text): yearbooks call it a white "colonial structure", the "Strathmore White House".
Reproduced: white Colonial Revival - white painted walls, multi-pane sash windows with dark
shutters, a hipped shingle roof, a pedimented door. No photo: no portico or columns are added
(none described); proportions and details are an approximation.
References: data/arch/zeta_beta_tau/refs/notes.json.
"""

import housekit as hk

S = hk.COLONIAL.replace(wall=hk.clapboard((0.95, 0.95, 0.93)), roof_mat=hk.shingle((0.33, 0.33, 0.32)))
h = hk.House('zeta_beta_tau', 'way/230058828', S, letters='ΖΒΤ', storeys=3)
h.roof()
h.door(surround='pediment')
h.letters_default()
h.finish()
