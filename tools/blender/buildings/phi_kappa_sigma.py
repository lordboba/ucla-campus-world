"""Phi Kappa Sigma (ΦΚΣ), 10938 Strathmore Drive; OSM way/230058822, built 1929; architects
Webber, Staunton & Spaulding (Wikidata Q123457167).

GRADE B: a 1938 yearbook detail photo of the front door (Southern Campus 1938, PDF p.380, public
domain): smooth white-painted stucco, a recessed panelled wooden door, a low concrete landing edged
with brick. Reproduced: white stucco, deep-set panelled wood door, brick-edged landing. Roof form
and material, windows and massing are a period approximation (Mediterranean), not seen.
References: data/arch/phi_kappa_sigma/refs/notes.json.
"""

import housekit as hk

S = hk.SPANISH.replace(wall_color=(0.95, 0.94, 0.91), door='panel', door_color=(0.36, 0.22, 0.12), door_arch=False)
h = hk.House('phi_kappa_sigma', 'way/230058822', S, letters='ΦΚΣ', storeys=3)
h.roof()
u = h.door(w=1.1, h=2.3, surround='none', landing=1.4)
fr = h.edge(h.front)
hk.fbox(h.G, fr, u - 0.85, u + 0.85, h.floor0 - 0.02, h.floor0 + 0.02, 1.45, 0.0, hk.brick('red'))
h.letters_default()
h.finish()
