"""Live-Blender side of the touch-up loop (run inside the user's Blender, e.g. through BlenderMCP).

    import sys; sys.path.insert(0, '<repo>/tools/blender')
    from procgen import live
    live.build('moore_hall')        # (re)build into collection procgen/moore_hall, issue cameras too
    live.view_issue('moore_hall', 1)  # make that issue's camera the scene camera (look mode=camera)
    live.sample('moore_hall')       # sample heights on the lidar grid -> data/procgen/issues/<slug>_live.npy
    live.save_patches('moore_hall') # hand geometry in procgen_patch/<slug> -> data/procgen/patches/<slug>.blend

Rules it enforces:
- It only ever touches its own collections (procgen/<slug>, procgen_patch/<slug>); other objects in
  the scene are left alone.
- Generated meshes are disposable. Each build stores a checksum; if a generated mesh was edited by
  hand, build() refuses to overwrite it (force=True discards the edit). Put fixes in
  data/procgen/overrides/<slug>.json (numbers) or the patch collection (geometry) instead.
"""

import hashlib
import importlib
import json
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
REPO = os.path.dirname(os.path.dirname(TOOLS))
DATA = os.path.join(REPO, 'data', 'procgen')


def _fresh_kit():
    """Import ucla_arch from this checkout (drop any copy already loaded in the live session)."""
    for k in list(sys.modules):
        if k == 'ucla_arch' or k.startswith('ucla_arch.'):
            del sys.modules[k]
    if TOOLS not in sys.path:
        sys.path.insert(0, TOOLS)
    import ucla_arch  # noqa: F401
    from ucla_arch import building, pipeline
    return building, pipeline


def _coll(name, parent=None):
    c = bpy.data.collections.get(name)
    if c is None:
        c = bpy.data.collections.new(name)
        (parent or bpy.context.scene.collection).children.link(c)
    return c


def _checksum(ob):
    n = len(ob.data.vertices)
    co = np.zeros(n * 3, np.float32)
    ob.data.vertices.foreach_get('co', co)
    return hashlib.md5(np.round(co, 3).tobytes()).hexdigest()


def edited(slug):
    c = bpy.data.collections.get('procgen/' + slug)
    if not c:
        return []
    return [o.name for o in c.objects if o.type == 'MESH' and o.get('procgen_sum') and _checksum(o) != o['procgen_sum']]


def build(slug, force=False, issue_cams=True):
    ed = edited(slug)
    if ed and not force:
        raise RuntimeError('generated meshes edited by hand: %s. Move the change into overrides/%s.json or '
                           'procgen_patch/%s, or build(force=True) to discard it.' % (ed, slug, slug))
    root = _coll('procgen')
    c = _coll('procgen/' + slug, root)
    for o in list(c.all_objects):
        data = o.data
        bpy.data.objects.remove(o, do_unlink=True)
        if data is not None and data.users == 0:
            (bpy.data.meshes if isinstance(data, bpy.types.Mesh) else bpy.data.cameras).remove(data)
    building, pipeline = _fresh_kit()
    params = os.path.join(DATA, 'params', slug + '.json')
    os.environ['PROCGEN'] = params
    os.environ['PROCGEN_SLUG'] = slug
    os.environ['PROCGEN_LIVE'] = '1'
    spec = os.path.join(HERE, 'auto_spec.py')
    g = {'__name__': 'spec', '__file__': spec}
    exec(compile(open(spec).read(), spec, 'exec'), g)
    b = building.current()
    objs = pipeline.build_objects(b)
    for o in objs:
        for uc in list(o.users_collection):
            uc.objects.unlink(o)
        c.objects.link(o)
        o['procgen_slug'] = slug
        o['procgen_sum'] = _checksum(o)
    _coll('procgen_patch', None)
    _coll('procgen_patch/' + slug, bpy.data.collections['procgen_patch'])
    if issue_cams:
        cameras(slug)
    print('LIVE built %s: %d objects, warnings: %s' % (slug, len(objs), '; '.join(b.warnings) or 'none'))
    return objs


def cameras(slug, dist=38.0, elev=0.55):
    """One camera per rough spot, looking at it from the side its error is easiest to see."""
    path = os.path.join(DATA, 'issues', slug + '.json')
    if not os.path.exists(path):
        return []
    issues = json.load(open(path))['issues']
    c = _coll('procgen/' + slug)
    P = json.load(open(os.path.join(DATA, 'params', slug + '.json')))
    fp = P['footprint']
    cx = sum(p[0] for p in fp) / len(fp); cy = sum(p[1] for p in fp) / len(fp)
    made = []
    for k, iss in enumerate(issues[:12], 1):
        x, y = iss['center']
        z = max(iss['lidar_h'], iss['model_h'])
        out = Vector((x - cx, y - cy, 0))
        out = out.normalized() if out.length > 1 else Vector((-0.6, -0.8, 0))
        eye = Vector((x, y, z)) + out * dist + Vector((0, 0, dist * elev))
        name = 'issue_%s_%d' % (slug, k)
        old = bpy.data.cameras.get(name)
        if old is not None and old.users == 0:
            bpy.data.cameras.remove(old)
        cam = bpy.data.cameras.new(name)
        cam.lens = 28
        ob = bpy.data.objects.new(name, cam)
        c.objects.link(ob)
        ob.location = eye
        ob.rotation_euler = (Vector((x, y, z)) - eye).to_track_quat('-Z', 'Y').to_euler()
        ob['procgen_issue'] = json.dumps(iss)
        made.append(ob.name)
    return made


def view_issue(slug, k):
    """Make issue k's camera the scene camera; returns the previous camera's name to restore."""
    sc = bpy.context.scene
    prev = sc.camera.name if sc.camera else None
    sc.camera = bpy.data.objects['issue_%s_%d' % (slug, k)]
    return prev


def sample(slug, include_patches=True):
    """Height of the live model (generated + patches) on the lidar grid, for procgen/score.py --model-npy."""
    from mathutils.bvhtree import BVHTree
    G = json.load(open(os.path.join(DATA, 'massing', slug + '.json')))['grid']
    objs = [o for o in bpy.data.collections['procgen/' + slug].objects if o.type == 'MESH' and not o.name.endswith('_grounds')]
    pc = bpy.data.collections.get('procgen_patch/' + slug)
    if include_patches and pc:
        objs += [o for o in pc.all_objects if o.type == 'MESH']
    dg = bpy.context.evaluated_depsgraph_get()
    trees = []
    for o in objs:
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        trees.append(BVHTree.FromPolygons([o.matrix_world @ v.co for v in me.vertices], [tuple(p.vertices) for p in me.polygons]))
        ev.to_mesh_clear()
    P = json.load(open(os.path.join(DATA, 'params', slug + '.json')))
    sx, sy = P.get('shift', [0.0, 0.0]) if P.get('frame') == 'osm' else (0.0, 0.0)
    H = np.zeros((G['ny'], G['nx']), np.float32)
    d = Vector((0, 0, -1))
    for iy in range(G['ny']):
        y = G['y0'] + (iy + 0.5) * G['cell'] - sy
        for ix in range(G['nx']):
            x = G['x0'] + (ix + 0.5) * G['cell'] - sx
            best = 0.0
            for t in trees:
                h = t.ray_cast(Vector((x, y, 300.0)), d)
                if h[0] is not None and h[0].z > best:
                    best = h[0].z
            H[iy, ix] = best
    out = os.path.join(DATA, 'issues', slug + '_live.npy')
    np.save(out, H)
    return out


def save_patches(slug):
    pc = bpy.data.collections.get('procgen_patch/' + slug)
    if not pc or not pc.all_objects:
        return None
    os.makedirs(os.path.join(DATA, 'patches'), exist_ok=True)
    path = os.path.join(DATA, 'patches', slug + '.blend')
    bpy.data.libraries.write(path, {pc} | set(pc.all_objects), fake_user=True)
    return path
