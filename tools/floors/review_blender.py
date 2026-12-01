"""Review renders of the floor materials under the game's golden-hour sun (run by review.py).

    blender -b --factory-startup -P tools/floors/review_blender.py -- OUT_DIR [id ...]

Each material is a 4 x 4 m plane with its albedo, roughness and normal maps (the same maps the game
loads, no displacement), lit by tools/blender/golden_hour.py (sun az 303 el 13, AgX Punchy). The
camera stands 3 m south of the swatch, 3.3 m up, looking north and down, so the low WNW sun
rakes across from the left. A second, grazing view (`_far`) looks along 40 m of the same material
from eye height to show repetition and moire. Writes OUT_DIR/<id>.png and <id>_far.png.
"""

import json
import math
import os
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
TEX = os.path.join(REPO, 'client', 'public', 'textures', 'floors')

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0]
man = json.load(open(os.path.join(TEX, 'manifest.json')))['materials']
IDS = argv[1:] or list(man)
os.makedirs(OUT, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
exec(compile(open(os.path.join(REPO, 'tools', 'blender', 'golden_hour.py')).read(), 'golden_hour.py', 'exec'),
     {'__name__': 'golden_hour', 'bpy': bpy})
try:
    sc.render.engine = 'CYCLES'
except TypeError:
    pass
sc.cycles.samples = 48
sc.cycles.use_denoising = True
try:
    sc.cycles.device = 'GPU'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'
    prefs.get_devices()
    for d in prefs.devices:
        d.use = True
except Exception:
    pass
sc.render.film_transparent = False


def image(path, non_color):
    im = bpy.data.images.load(path, check_existing=True)
    if non_color:
        im.colorspace_settings.name = 'Non-Color'
    return im


def make_material(id, m):
    mat = bpy.data.materials.new(id)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    tc = nt.nodes.new('ShaderNodeTexCoord')
    mp = nt.nodes.new('ShaderNodeMapping')
    nt.links.new(tc.outputs['Object'], mp.inputs['Vector'])
    s = 1.0 / m['tile']
    mp.inputs['Scale'].default_value = (s, s, s)
    def tex(kind, non_color):
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = image(os.path.join(TEX, m['maps'][kind]), non_color)
        t.interpolation = 'Cubic' if kind == 'albedo' else 'Linear'
        nt.links.new(mp.outputs['Vector'], t.inputs['Vector'])
        return t
    a = tex('albedo', False)
    nt.links.new(a.outputs['Color'], bsdf.inputs['Base Color'])
    r = tex('rough', True)
    sep = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(r.outputs['Color'], sep.inputs['Color'])
    nt.links.new(sep.outputs[1], bsdf.inputs['Roughness'])
    n = tex('normal', True)
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nt.links.new(n.outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    for nm_ in ('Specular IOR Level', 'Specular'):
        if nm_ in bsdf.inputs:
            bsdf.inputs[nm_].default_value = 0.5
            break
    return mat


def plane(name, sx, sy, mat):
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0, 0))
    o = bpy.context.active_object
    o.name = name
    o.scale = (sx, sy, 1)
    bpy.ops.object.transform_apply(scale=True)
    o.data.materials.append(mat)
    bpy.ops.object.shade_smooth()
    return o


cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
sc.collection.objects.link(cam)
sc.camera = cam


def look(frm, to, lens):
    from mathutils import Vector
    cam.location = frm
    cam.rotation_euler = (Vector(to) - Vector(frm)).to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = lens


# neutral surroundings (albedo 0.18) so the horizon is not the black lower hemisphere
gm = bpy.data.materials.new('surround'); gm.use_nodes = True
next(n for n in gm.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = (0.18, 0.18, 0.18, 1)
gnd = plane('surround', 400, 400, gm); gnd.location = (0, 0, -0.002)

for id in IDS:
    m = man[id]
    mat = make_material(id, m)
    # near: 4 x 4 m swatch, square frame
    o = plane(id, 4, 4, mat)
    sc.render.resolution_x = sc.render.resolution_y = 640
    look((0.0, -2.9, 3.0), (0.0, 0.25, 0.0), 30)
    sc.render.filepath = os.path.join(OUT, id + '.png')
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(o)
    # far: a 6 x 24 m strip seen from eye height (repetition, moire, grazing light)
    o = plane(id + '_far', 14, 40, mat)
    o.location = (0, 18, 0)
    sc.render.resolution_x, sc.render.resolution_y = 640, 360
    look((0.0, -3.5, 1.65), (0.0, 8.0, 0.0), 28)
    sc.render.filepath = os.path.join(OUT, id + '_far.png')
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(o)
    print('rendered', id)
