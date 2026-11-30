"""Blender side of the lidar score: build a spec and sample the model's height on the lidar grid.

    blender -b --factory-startup -P tools/blender/procgen/score_run.py -- SPEC MASSING_JSON OUT_NPY

(Use procgen/score.py, which runs this and then compares against the lidar.)
Casts a ray straight down at every 0.5 m cell centre of the massing grid; misses are 0 (ground).
Heights are above the model's ground (Z = 0), like the lidar nDSM.
"""

import json
import os
import sys

import bpy  # noqa: F401
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

from ucla_arch import building as building_mod, pipeline  # noqa: E402


def main(spec, massing_json, out_npy, live=False):
    if not live:
        pipeline.clear_scene()
        g = {'__name__': 'spec', '__file__': spec}
        exec(compile(open(spec).read(), spec, 'exec'), g)
        b = building_mod.current()
        objs = pipeline.build_objects(b)
    else:
        objs = [o for o in bpy.data.collections[live].all_objects if o.type == 'MESH']
    dg = bpy.context.evaluated_depsgraph_get()
    trees = []
    for o in objs:
        if o.name.endswith('_grounds'):
            continue
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        verts = [o.matrix_world @ v.co for v in me.vertices]
        polys = [tuple(p.vertices) for p in me.polygons]
        trees.append(BVHTree.FromPolygons(verts, polys))
        ev.to_mesh_clear()
    G = json.load(open(massing_json))['grid']
    P = json.load(open(os.environ['PROCGEN'])) if os.environ.get('PROCGEN') else {}
    sx, sy = P.get('shift', [0.0, 0.0]) if P.get('frame') == 'osm' else (0.0, 0.0)
    nx, ny, c = G['nx'], G['ny'], G['cell']
    H = np.zeros((ny, nx), np.float32)
    down = Vector((0, 0, -1))
    for iy in range(ny):
        y = G['y0'] + (iy + 0.5) * c - sy
        for ix in range(nx):
            x = G['x0'] + (ix + 0.5) * c - sx
            best = 0.0
            for t in trees:
                hit = t.ray_cast(Vector((x, y, 300.0)), down)
                if hit[0] is not None and hit[0].z > best:
                    best = hit[0].z
            H[iy, ix] = best
    np.save(out_npy, H)
    print('SCORE_GRID %s %dx%d' % (out_npy, nx, ny))


if __name__ == '__main__':
    argv = sys.argv[sys.argv.index('--') + 1:]
    main(*argv[:3])
