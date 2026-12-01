"""Review scene for the bike prop kit (not exported): every prop laid out by the same rules as
client/public/world/bike.json (_bike_placement.layout), with parked bikes, on a paved pad, so the
props can be judged together at game distance under the golden-hour rig.

  tools/blender/arch build buildings/_bike_review.py --engine cycles --views "fit,cam:..."
"""

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import _bikekit as bk  # noqa: E402
import _bike_placement as bp  # noqa: E402
from ucla_arch import building as bmod  # noqa: E402
from ucla_arch import *  # noqa: E402,F401

bk.setup()
_GEOM = {}


def geometry(model):
    """Faces of a prop spec (run in a scratch namespace; its Building is dropped again)."""
    if model not in _GEOM:
        path = os.path.join(HERE, 'bike_%s.py' % model)
        g = {'__name__': 'spec', '__file__': path}
        with open(path) as f:
            exec(compile(f.read(), path, 'exec'), g)
        s = bmod._CURRENT.pop()
        _GEOM[model] = [([s.B.V[i] for i in f], m, ao) for f, m, ao in zip(s.B.F, s.B.M, s.B.AO)]
    return _GEOM[model]


b = Building('bike_review', name='Bike kit review')
B = b.B


def place(model, x, z, h):
    put = bk.Put(B, x, -z, 0.0, heading=h)
    for pts, m, ao in geometry(model):
        put.face(pts, m, ao)


# a pad and a path along its north edge (game z = -6): everything faces the path (heading 0)
bk.box(b.G, -16, 16, -8, 9, -0.05, 0.0, 'concrete')
bk.box(b.G, -16, 16, 9, 11, -0.05, 0.01, 'bk_concrete')
blocks = [
    ('demo/racks', 'rack_u', 12, -10.0, 1.5, 0.0),
    ('demo/shelter', 'shelter', 20, 1.0, 1.5, 0.0),
    ('demo/wave', 'rack_wave', 10, 11.0, 1.5, 0.0),
    ('demo/lockers', 'lockers', 8, -10.0, -5.0, 0.0),
    ('demo/dock', 'share_dock', 12, 3.0, -5.0, 0.0),
    ('demo/repair', 'repair_stand', 0, -3.5, -5.0, 0.0),
    ('demo/corral', 'scooter_corral', 0, 12.5, -5.0, 0.0),
]
for fid, prop, cap, x, z, h in blocks:
    parts, _ = bp.layout(fid, prop, cap, x, z, h)
    for m, px, pz, ph in parts:
        place(m, px, pz, ph)
place('rack_two_tier', 13.0, 5.5, 0.0)
