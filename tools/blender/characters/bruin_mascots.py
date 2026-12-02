"""Joe Bruin and Josie Bruin: the costumed UCLA bear mascots as walking campus characters.

Original low-poly costumed bears in UCLA blue (#2774AE) and gold (#FFD100): Joe in a blue jersey with gold
stripes, Josie in a blue cheer top with a gold V and a pleated gold skirt, with a gold bow on her head.
Not a copy of the real costumes; the read is "friendly costumed bear in school colours".

The game drives them with the same articulated rig as the player avatar (client/src/player/avatar.ts) so the
existing emote poses (wave, cheer, dance, 8-clap) play on them. Each rig part is its own mesh object with its
origin at the joint it turns about, named for the client (client/src/life/mascotModel.ts):

    torso            origin at the feet (0, 0, 0); the hips and tail ride on it
    head             origin at the neck pivot
    arm_up_L/R       origin at the shoulder; arm_lo_L/R at the elbow (paw included)
    leg_up_L/R       origin at the hip;      leg_lo_L/R at the knee (foot included)

Colours come from one small palette texture (every face's UVs sit on its swatch) and the AO bake goes to a
second UV set, so a mascot is one material and one texture pair. Budget: a prop (<= 1.5k triangles, 0.25 MB).

    blender -b --factory-startup -P tools/blender/characters/bruin_mascots.py
    node tools/blender/draco_glb.cjs client/public/models/props/mascot/joe_bruin.glb client/public/models/props/mascot/josie_bruin.glb
    python3 tools/blender/check_assets.py props/mascot/joe_bruin props/mascot/josie_bruin
"""

import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
from ucla_arch import pipeline  # noqa: E402

OUT = os.path.join(pipeline.MODELS_DIR, 'props', 'mascot')

# ---- rig (game metres, three.js axes: x right, y up, z back; the character faces -z). Matches player/avatar.ts.
HIP, SHOULDER, NECK = 0.88, 1.42, 1.58
ARM_X, LEG_X = 0.34, 0.14
UPPER_ARM, FORE_ARM, THIGH, SHIN = 0.3, 0.3, 0.44, 0.44

# ---- palette (sRGB hex), one 8x8 swatch each in a 64x64 texture
PALETTE = {
    'fur': '9a6438', 'fur_dark': '6e4426', 'muzzle': 'e3c08c', 'nose': '1c1410', 'eye': '15110e', 'eye_hi': 'f5f5f0',
    'blue': '2774ae', 'blue_dark': '1d5a8a', 'gold': 'ffd100', 'gold_dark': 'e0b400', 'white': 'f2f2ee', 'pad': '3a2618',
}
NAMES = list(PALETTE)


def swatch_uv(col):
    i = NAMES.index(col)
    return ((i % 8) * 8 + 4) / 64.0, 1.0 - ((i // 8) * 8 + 4) / 64.0


def to_b(p):
    """three.js (x, y, z) -> Blender (x, -z, y)."""
    return Vector((p[0], -p[2], p[1]))


class Part:
    """One rig part: primitives in body space, re-based on the part's pivot."""

    def __init__(self, name, pivot):
        self.name, self.pivot = name, pivot
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new('UVMap')

    def _finish(self, verts, col, m):
        for v in verts:
            v.co = m @ v.co
        faces = {f for v in verts for f in v.link_faces}
        u = swatch_uv(col)
        for f in faces:
            for lp in f.loops:
                lp[self.uv].uv = u

    def _matrix(self, centre, rot=(0, 0, 0)):
        c = to_b(centre) - to_b(self.pivot)
        # rot = rotations about the three.js x / y / z axes, which are Blender x / z / -y
        r = Matrix.Rotation(rot[0], 4, 'X') @ Matrix.Rotation(-rot[2], 4, 'Y') @ Matrix.Rotation(rot[1], 4, 'Z')
        return Matrix.Translation(c) @ r

    def ellipsoid(self, centre, radii, col, seg=8, rings=6, rot=(0, 0, 0)):
        res = bmesh.ops.create_uvsphere(self.bm, u_segments=seg, v_segments=rings, radius=1.0)
        s = Matrix.Diagonal((radii[0], radii[2], radii[1], 1.0))   # three (x, y, z) radii -> Blender (x, y=z3, z=y3)
        self._finish(res['verts'], col, self._matrix(centre, rot) @ s)

    def cylinder(self, centre, r_top, r_bot, height, col, seg=10, sz=1.0, rot=(0, 0, 0), caps=True):
        res = bmesh.ops.create_cone(self.bm, cap_ends=caps, cap_tris=False, segments=seg, radius1=r_bot, radius2=r_top, depth=height)
        s = Matrix.Diagonal((1.0, sz, 1.0, 1.0))
        self._finish(res['verts'], col, self._matrix(centre, rot) @ s)

    def box(self, centre, size, col, rot=(0, 0, 0)):
        res = bmesh.ops.create_cube(self.bm, size=1.0)
        s = Matrix.Diagonal((size[0], size[2], size[1], 1.0))
        self._finish(res['verts'], col, self._matrix(centre, rot) @ s)

    def build(self, mat):
        me = bpy.data.meshes.new(self.name)
        self.bm.normal_update()
        self.bm.to_mesh(me)
        self.bm.free()
        me.materials.append(mat)
        for p in me.polygons:
            p.use_smooth = True
        ob = bpy.data.objects.new(self.name, me)
        ob.location = to_b(self.pivot)
        bpy.context.scene.collection.objects.link(ob)
        return ob


def palette_material(slug):
    img = bpy.data.images.new(slug + '_palette', 64, 64, alpha=False)
    px = [0.0] * (64 * 64 * 4)
    for i, name in enumerate(NAMES):
        h = PALETTE[name]
        rgb = [int(h[k:k + 2], 16) / 255.0 for k in (0, 2, 4)]
        rgb = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]   # image pixels are linear
        sx, sy = (i % 8) * 8, 63 - (i // 8) * 8
        for y in range(sy - 7, sy + 1):
            for x in range(sx, sx + 8):
                o = (y * 64 + x) * 4
                px[o:o + 4] = [rgb[0], rgb[1], rgb[2], 1.0]
    img.pixels = px
    img.pack()
    mat = bpy.data.materials.new(slug)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes['Principled BSDF']
    bsdf.inputs['Roughness'].default_value = 0.92
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = img
    tex.interpolation = 'Closest'
    uvn = nt.nodes.new('ShaderNodeUVMap')
    uvn.uv_map = 'UVMap'
    nt.links.new(uvn.outputs['UV'], tex.inputs['Vector'])
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    return mat


def bear(slug, girl):
    fur = 'fur'
    parts = []
    # ---- torso (feet origin): costume top, hips, tail
    t = Part('torso', (0, 0, 0))
    if girl:
        t.ellipsoid((0, 1.17, 0), (0.30, 0.34, 0.24), 'blue')                        # cheer top
        for s in (-1, 1):                                                             # gold V on the chest
            t.box((s * 0.085, 1.27, -0.225), (0.05, 0.26, 0.03), 'gold', rot=(0, 0, s * 0.5))
        t.ellipsoid((0, 1.02, 0), (0.29, 0.12, 0.23), fur, seg=8, rings=4)           # midriff
        t.cylinder((0, 0.86, 0), 0.29, 0.42, 0.28, 'gold', seg=14, sz=0.82, caps=False)           # pleated skirt
        t.cylinder((0, 0.735, 0), 0.425, 0.43, 0.04, 'blue', seg=14, sz=0.82, caps=False)   # skirt hem stripe
    else:
        t.ellipsoid((0, 1.13, 0), (0.33, 0.40, 0.26), 'blue')                        # jersey
        t.cylinder((0, 1.06, 0), 0.315, 0.318, 0.06, 'gold', seg=12, sz=0.80, caps=False)   # chest stripe
        t.cylinder((0, 1.47, 0), 0.13, 0.17, 0.05, 'gold', seg=10, sz=0.9)          # collar
        t.ellipsoid((0, 0.90, 0), (0.30, 0.17, 0.24), fur, seg=10, rings=5)           # hips
    t.ellipsoid((0, 0.92, 0.25), (0.07, 0.07, 0.06), 'fur_dark', seg=6, rings=4)     # tail
    parts.append(t)

    # ---- head: big costume head with muzzle, nose, eyes, round ears (Josie: a gold bow)
    h = Part('head', (0, NECK, 0))
    h.cylinder((0, NECK + 0.02, 0), 0.12, 0.14, 0.1, fur, seg=8, caps=False)        # neck
    h.ellipsoid((0, NECK + 0.2, 0), (0.27, 0.25, 0.25), fur, seg=10, rings=7)
    h.ellipsoid((0, NECK + 0.14, -0.21), (0.13, 0.095, 0.11), 'muzzle', seg=8, rings=4)
    h.ellipsoid((0, NECK + 0.18, -0.315), (0.05, 0.035, 0.03), 'nose', seg=6, rings=4)
    h.box((0, NECK + 0.08, -0.305), (0.07, 0.012, 0.02), 'nose')                     # smile
    for s in (-1, 1):
        h.ellipsoid((s * 0.095, NECK + 0.27, -0.215), (0.034, 0.042, 0.02), 'eye', seg=6, rings=4)
        h.ellipsoid((s * 0.095 + 0.01, NECK + 0.285, -0.232), (0.011, 0.011, 0.006), 'eye_hi', seg=4, rings=3)
        h.ellipsoid((s * 0.19, NECK + 0.4, 0.02), (0.085, 0.085, 0.045), fur, seg=6, rings=4)       # ear
        h.ellipsoid((s * 0.19, NECK + 0.395, -0.02), (0.05, 0.05, 0.015), 'muzzle', seg=5, rings=3)
    if girl:
        bx, by = 0.11, NECK + 0.43
        for s in (-1, 1):
            h.ellipsoid((bx + s * 0.085, by, -0.02), (0.085, 0.06, 0.035), 'gold', seg=6, rings=4, rot=(0, 0, s * -0.35))
        h.ellipsoid((bx, by, -0.03), (0.035, 0.035, 0.035), 'gold_dark', seg=5, rings=3)
        for s in (-1, 1):                                                             # eyelashes
            h.box((s * 0.095, NECK + 0.32, -0.225), (0.05, 0.012, 0.01), 'eye', rot=(0, 0, s * 0.3))
    parts.append(h)

    # ---- arms (left = -x) and legs
    for s, side in ((-1, 'L'), (1, 'R')):
        sx = s * ARM_X
        au = Part('arm_up_' + side, (sx, SHOULDER, 0))
        au.ellipsoid((sx, SHOULDER - 0.03, 0), (0.1, 0.1, 0.1), 'blue' if not girl else fur, seg=6, rings=4)   # shoulder
        au.cylinder((sx, SHOULDER - UPPER_ARM / 2, 0), 0.09, 0.08, UPPER_ARM, 'blue' if not girl else fur, seg=8, caps=False)
        if not girl:
            au.cylinder((sx, SHOULDER - UPPER_ARM + 0.04, 0), 0.084, 0.084, 0.04, 'gold', seg=8, caps=False)  # sleeve stripe
        else:
            au.cylinder((sx, SHOULDER - 0.06, 0), 0.098, 0.1, 0.1, 'blue', seg=8, caps=False)               # cap sleeve
        parts.append(au)
        el = SHOULDER - UPPER_ARM
        al = Part('arm_lo_' + side, (sx, el, 0))
        al.cylinder((sx, el - FORE_ARM / 2 + 0.02, 0), 0.078, 0.07, FORE_ARM - 0.04, fur, seg=8, caps=False)
        if girl:
            al.cylinder((sx, el - FORE_ARM + 0.07, 0), 0.074, 0.074, 0.035, 'gold', seg=8, caps=False)      # wristband
        al.ellipsoid((sx, el - FORE_ARM - 0.02, -0.01), (0.085, 0.085, 0.075), fur, seg=6, rings=4)          # paw
        al.ellipsoid((sx, el - FORE_ARM - 0.03, -0.065), (0.055, 0.05, 0.02), 'pad', seg=5, rings=3)
        parts.append(al)

        lx = s * LEG_X
        lu = Part('leg_up_' + side, (lx, HIP, 0))
        lu.cylinder((lx, HIP - THIGH / 2, 0), 0.13, 0.11, THIGH, fur, seg=8, caps=False)
        lu.ellipsoid((lx, HIP - 0.02, 0), (0.13, 0.1, 0.13), fur, seg=6, rings=4)
        parts.append(lu)
        kn = HIP - THIGH
        ll = Part('leg_lo_' + side, (lx, kn, 0))
        ll.cylinder((lx, kn - SHIN / 2 + 0.04, 0), 0.105, 0.095, SHIN - 0.08, fur, seg=8, caps=False)
        ll.ellipsoid((lx, kn, 0), (0.11, 0.07, 0.11), fur, seg=6, rings=4)
        if girl:
            ll.cylinder((lx, kn - SHIN + 0.14, 0), 0.1, 0.1, 0.05, 'white', seg=8, caps=False)            # cheer socks
        ll.ellipsoid((lx, kn - SHIN + 0.06, -0.07), (0.12, 0.075, 0.18), 'fur_dark', seg=7, rings=4)     # big foot
        ll.ellipsoid((lx, kn - SHIN + 0.025, -0.08), (0.1, 0.02, 0.15), 'pad', seg=6, rings=3)           # sole
        parts.append(ll)

    mat = palette_material(slug)
    objs = [p.build(mat) for p in parts]
    tris = sum(sum(len(f.vertices) - 2 for f in o.data.polygons) for o in objs)
    print('%s: %d parts, %d triangles' % (slug, len(objs), tris), {o.name: sum(len(f.vertices) - 2 for f in o.data.polygons) for o in objs})
    return objs, tris


def export(objs, path):
    for o in bpy.context.scene.objects:
        o.select_set(o in objs)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
        export_image_format='WEBP', export_image_quality=90, export_colors=False,
        export_materials='EXPORT', export_cameras=False, export_lights=False,
        export_draco_mesh_compression_enable=False)   # Draco: draco_glb.cjs afterwards (distro Blender lacks it)
    print('exported %s (%.3f MB)' % (path, os.path.getsize(path) / 1e6))


def main():
    for slug, girl in (('joe_bruin', False), ('josie_bruin', True)):
        pipeline.clear_scene()
        objs, tris = bear(slug, girl)
        assert tris <= 1500, '%s: %d triangles > prop budget 1500' % (slug, tris)
        bpy.context.scene.cycles.use_denoising = False   # the AO bake silently writes nothing with it on (sitekit.py)
        pipeline.bake_ao(objs, slug, size=256, samples=48, distance=0.25)
        export(objs, os.path.join(OUT, slug + '.glb'))


main()
