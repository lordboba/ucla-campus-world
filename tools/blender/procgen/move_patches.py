"""Translate every object in a patches .blend (e.g. lidar frame -> OSM frame after a regeneration).

    blender -b --factory-startup -P tools/blender/procgen/move_patches.py -- data/procgen/patches/<slug>.blend DX DY
"""

import sys

import bpy

path, dx, dy = sys.argv[sys.argv.index('--') + 1:][:3]
dx, dy = float(dx), float(dy)
with bpy.data.libraries.load(path, link=False) as (src, dst):
    dst.objects = list(src.objects)
    dst.collections = list(src.collections)
objs = [o for o in dst.objects if o is not None]
for o in objs:
    o.location.x += dx
    o.location.y += dy
blocks = set(objs) | {c for c in dst.collections if c is not None}
bpy.data.libraries.write(path, blocks, fake_user=True)
print('moved %d objects by (%.2f, %.2f) in %s' % (len(objs), dx, dy, path))
