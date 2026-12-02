"""The Bruin Bear statue at Bruin Plaza (bronze grizzly walking on all fours on a low stone plinth).

An original bear sculpt (_bearform.py) of the statue's size, pose and finish; not a copy of the sculpture.
Research: data/arch/bruin_bear/refs/notes.json. The game gets the sculpt decimated to BODY_TRIS triangles,
with its fur baked into a normal map (on its own UV set, FurUV) when exporting.
"""

import math
import os
import sys

import bpy
from mathutils import Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ucla_arch import *  # noqa: E402,F401,F403
from ucla_arch import pipeline  # noqa: E402
import sitekit as sk  # noqa: E402
import _bearform as bf  # noqa: E402

sk.define_site_materials()
materials.define('plinth', texture=sk._noise_tex((0.80, 0.77, 0.70), 0.05, 30, 14), tile=(2.0, 2.0), rough=0.8)
sk.smooth('bronze', 'bronze_dark', 'bronze_light')
materials.define('bronze', color=(0.23, 0.18, 0.14), metal=0.6, rough=0.55)
materials.define('bronze_dark', color=(0.12, 0.08, 0.06), metal=0.4, rough=0.7)      # inside the mouth
materials.define('bronze_light', color=(0.61, 0.48, 0.31), metal=0.85, rough=0.3)   # rubbed: nose, fangs, claws

CX, CY = -94.2, 0.3          # where the model is authored, Blender XY (the game moves it to the statue's POI)
HEADING = 110.0              # walks east-south-east into Bruin Plaza (estimated from photos)
PLINTH = 0.95                # 1984 photo: pale stone block, clipped corners, projecting top course
BODY_TRIS = 18000

b = Building('bruin_bear', name='Bruin Bear')

# the sculpt, authored at the origin facing +X with its paws on z = 0
sculpt = bpy.data.collections.new('bruin_bear_sculpt')
bpy.context.scene.collection.children.link(sculpt)
hi, teeth = bf.build(sculpt)
lo = bf.decimated(hi, BODY_TRIS, 'bear_lo')
SLOT = {'bear_bronze': 'bronze', 'bear_mouth': 'bronze_dark', 'bear_polished': 'bronze_light'}
xf = sk.place(CX, CY, PLINTH, HEADING)
n = 0
for ob in (lo, teeth):
    me = ob.data
    mats = [SLOT[m.name] for m in me.materials]
    for p in me.polygons:
        b.B.face([xf(*me.vertices[i].co) for i in p.vertices], mats[p.material_index])
        n += 1
print('bear triangles', n)
for ob in (lo, teeth):
    bpy.data.objects.remove(ob)
# the high-res sculpt stays, out of renders, placed like the model: the source of the fur normal bake
hi.matrix_world = Matrix.Translation((CX, CY, PLINTH)) @ Matrix.Rotation(math.radians(90.0 - HEADING), 4, 'Z')
hi.hide_render = True

_bake_ao = pipeline.bake_ao


def bake_ao(objs, name, *a, **kw):
    _bake_ao(objs, name, *a, **kw)
    bf.bake_normals(objs[0], hi, {'ucla_bronze', 'ucla_bronze_dark'}, name)


pipeline.bake_ao = bake_ao

# --- plinth (clipped corners, projecting top course) --------------------------------------------------------------------------------------
def clipped(cx, cy, hx, hy, c):
    return [(cx - hx + c, cy - hy), (cx + hx - c, cy - hy), (cx + hx, cy - hy + c), (cx + hx, cy + hy - c),
            (cx + hx - c, cy + hy), (cx - hx + c, cy + hy), (cx - hx, cy + hy - c), (cx - hx, cy - hy + c)]


a = math.radians(90 - HEADING)
rot = lambda pts: [(CX + (x - CX) * math.cos(a) - (y - CY) * math.sin(a), CY + (x - CX) * math.sin(a) + (y - CY) * math.cos(a)) for x, y in pts]
geom.prism(b.B, rot(clipped(CX, CY, 1.75, 0.95, 0.35)), -0.2, PLINTH - 0.12, 'plinth')
geom.prism(b.B, rot(clipped(CX, CY, 1.85, 1.05, 0.38)), PLINTH - 0.12, PLINTH, 'plinth', bottom=True)
b.solid(CX - 1.75, CX + 1.75, CY - 1.15, CY + 1.15, PLINTH + 1.8)
b.paving(sk.circle(CX, CY, 6.0, 24))
