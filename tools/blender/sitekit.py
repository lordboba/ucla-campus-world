"""Helpers for site landmarks (statues, fountains, gardens, stairways) built with the ucla_arch kit.

These things sit outside the kit's Romanesque facade vocabulary, so their specs
(buildings/bruin_bear.py, inverted_fountain.py, sculpture_garden.py, janss_steps.py) write geometry
straight into b.B / b.G. What they share lives here instead of in the kit's own files:

  smooth(*materials)         faces in these materials are smooth shaded (auto smooth keeps hard edges)
  organic(acc, balls, ...)   a metaball body (statue, rounded stones) meshed, decimated and added to an Acc
  lathe(acc, profile, ...)   a surface of revolution (basins, rims, urns, columns)
  disc / annulus / tube      round flat pieces and round bars
  terrain_h(x, y)            ground height of the game's terrain (Blender XY) for following real slopes
  materials: bronze, steel_*, granite, pebbles, water, lawn, ...  (see define_site_materials)
  manifest_extras(b, **fields)  extra optional fields for the landmark manifest (oriented walls, apron, ...)

Each of these is a feature request for the kit (see the commit message / landmark report).
"""

import math
import os

import numpy as np

from ucla_arch import geom, materials, site_data, textures

# ---------------------------------------------------------------------------------------------- shading

_SMOOTH = set()
_PATCHED = []


def smooth(*names, angle=50.0):
    """Faces in these materials are exported smooth shaded (vertex normals averaged across edges
    sharper than `angle` are kept split). The kit's pipeline builds every face flat; this wraps
    pipeline.build_mesh for the current run only."""
    from ucla_arch import pipeline
    _SMOOTH.update(names)
    if _PATCHED:
        return
    orig = pipeline.build_mesh

    def build_mesh(acc):
        ob = orig(acc)
        if ob is None:
            return ob
        me = ob.data
        mats = [m.name[5:] if m and m.name.startswith('ucla_') else '' for m in me.materials]
        flags = [mats[p.material_index] in _SMOOTH for p in me.polygons]
        if any(flags):
            me.polygons.foreach_set('use_smooth', flags)
            if hasattr(me, 'use_auto_smooth'):  # Blender < 4.1
                me.use_auto_smooth = True
                me.auto_smooth_angle = math.radians(angle)
            me.update()
        return ob

    pipeline.build_mesh = build_mesh
    _PATCHED.append(orig)


# ---------------------------------------------------------------------------------------------- organic


def organic(acc, balls, mat, res=0.05, threshold=0.6, ratio=None, xform=None, min_z=None):
    """Creates: the iso-surface of a set of metaball elements, triangulated, optionally decimated to
    `ratio` of its faces, transformed by xform(x, y, z) -> (x, y, z), into acc in `mat`.
    balls: dicts with co=(x, y, z), r (radius), and optionally type ('BALL', 'ELLIPSOID', 'CAPSULE'),
    size=(sx, sy, sz) for ellipsoids / capsules, rot=(rx, ry, rz) Euler radians, neg=True to subtract,
    stiff (default 2.0). min_z drops faces entirely below that height (hidden underside).
    Returns the number of triangles added."""
    import bmesh
    import bpy
    from mathutils import Euler
    mb = bpy.data.metaballs.new('sitekit_mb')
    mb.resolution = res
    mb.render_resolution = res
    mb.threshold = threshold
    for e in balls:
        el = mb.elements.new()
        el.type = e.get('type', 'BALL')
        el.co = e['co']
        el.radius = e['r']
        el.stiffness = e.get('stiff', 2.0)
        el.use_negative = e.get('neg', False)
        if 'size' in e:
            el.size_x, el.size_y, el.size_z = e['size']
        if 'rot' in e:
            el.rotation = Euler(e['rot']).to_quaternion()
    ob = bpy.data.objects.new('sitekit_mb', mb)
    bpy.context.scene.collection.objects.link(ob)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    bpy.data.objects.remove(ob)
    bpy.data.metaballs.remove(mb)
    mo = bpy.data.objects.new('sitekit_tmp', me)
    bpy.context.scene.collection.objects.link(mo)
    if ratio is not None and ratio < 1.0:
        mod = mo.modifiers.new('dec', 'DECIMATE')
        mod.ratio = ratio
        dg = bpy.context.evaluated_depsgraph_get()
        me2 = bpy.data.meshes.new_from_object(mo.evaluated_get(dg))
    else:
        me2 = me.copy()
    bm = bmesh.new()
    bm.from_mesh(me2)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    n = 0
    for f in bm.faces:
        pts = [tuple(v.co) for v in f.verts]
        if xform is not None:
            pts = [xform(*p) for p in pts]
        if min_z is not None and max(p[2] for p in pts) < min_z:
            continue
        acc.face(pts, mat)
        n += 1
    bm.free()
    bpy.data.objects.remove(mo)
    bpy.data.meshes.remove(me)
    bpy.data.meshes.remove(me2)
    return n


def place(cx, cy, cz, heading_deg, scale=1.0):
    """xform for organic(): model authored facing +X at the origin -> rotated to face compass
    `heading_deg` (clockwise from north) and moved to (cx, cy, cz)."""
    a = math.radians(90.0 - heading_deg)  # +X (east, heading 90) -> heading
    ca, sa = math.cos(a), math.sin(a)

    def f(x, y, z):
        x, y, z = x * scale, y * scale, z * scale
        return (cx + x * ca - y * sa, cy + x * sa + y * ca, cz + z)
    return f


# ---------------------------------------------------------------------------------------------- round pieces


def circle(cx, cy, r, seg=32, a0=0.0):
    return [(cx + r * math.cos(a0 + 2 * math.pi * k / seg), cy + r * math.sin(a0 + 2 * math.pi * k / seg)) for k in range(seg)]


def lathe(acc, cx, cy, profile, mat, seg=32, close_top=False, close_bottom=False, mats=None, a0=0.0, a1=None):
    """Creates: a surface of revolution about the vertical axis through (cx, cy). profile is a list of
    (radius, z) walked so that the outside of the surface is to the right (e.g. bottom-to-top along an
    outer wall). mats: optional per-segment materials (len(profile) - 1). a0..a1: partial sweep."""
    full = a1 is None
    a1 = a0 + 2 * math.pi if full else a1
    n = seg if full else max(2, seg)
    angs = [a0 + (a1 - a0) * k / n for k in range(n + 1)]
    for i in range(len(profile) - 1):
        (r0, z0), (r1, z1) = profile[i], profile[i + 1]
        m = mats[i] if mats else mat
        for k in range(n):
            ca, sa = math.cos(angs[k]), math.sin(angs[k])
            cb, sb = math.cos(angs[k + 1]), math.sin(angs[k + 1])
            p = [(cx + r0 * ca, cy + r0 * sa, z0), (cx + r0 * cb, cy + r0 * sb, z0),
                 (cx + r1 * cb, cy + r1 * sb, z1), (cx + r1 * ca, cy + r1 * sa, z1)]
            if r0 < 1e-6:
                p = [p[0], p[2], p[3]]
            elif r1 < 1e-6:
                p = p[:3]
            # outward = to the right of the profile direction in the (r, z) plane
            dr, dz = r1 - r0, z1 - z0
            am = (angs[k] + angs[k + 1]) / 2
            want = (dz * math.cos(am), dz * math.sin(am), -dr)
            acc.oface(p, m, want)
    for (r, z), on, up in ((profile[-1], close_top, True), (profile[0], close_bottom, False)):
        if on and r > 1e-6:
            pts = [(cx + r * math.cos(a), cy + r * math.sin(a), z) for a in angs[:n]]
            acc.oface(pts, mat, (0, 0, 1 if up else -1))


def disc(acc, cx, cy, r, z, mat, seg=32, up=True):
    acc.oface([(x, y, z) for x, y in circle(cx, cy, r, seg)], mat, (0, 0, 1 if up else -1))


def annulus(acc, cx, cy, r0, r1, z, mat, seg=32, up=True):
    a = circle(cx, cy, r0, seg); b = circle(cx, cy, r1, seg)
    for k in range(seg):
        j = (k + 1) % seg
        acc.oface([(a[k][0], a[k][1], z), (b[k][0], b[k][1], z), (b[j][0], b[j][1], z), (a[j][0], a[j][1], z)], mat,
                  (0, 0, 1 if up else -1))


def tube(acc, pts, r, mat, seg=8, caps=True):
    """Creates: a round bar of radius r along a polyline of 3D points (handrails, steel tubes)."""
    from mathutils import Vector
    P = [Vector(p) for p in pts]
    rings = []
    for i, p in enumerate(P):
        t = (P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]).normalized()
        side = t.cross(Vector((0, 0, 1)))
        if side.length < 1e-6:
            side = t.cross(Vector((1, 0, 0)))
        side.normalize()
        up = side.cross(t).normalized()
        rings.append([p + (side * math.cos(2 * math.pi * k / seg) + up * math.sin(2 * math.pi * k / seg)) * r for k in range(seg)])
    for i in range(len(P) - 1):
        a, b = rings[i], rings[i + 1]
        for k in range(seg):
            j = (k + 1) % seg
            mid = (a[k] + a[j] + b[k] + b[j]) / 4
            ctr = (P[i] + P[i + 1]) / 2
            acc.oface([a[k], a[j], b[j], b[k]], mat, mid - ctr)
    if caps:
        acc.oface(rings[0], mat, P[0] - P[1])
        acc.oface(rings[-1], mat, P[-1] - P[-2])


# ---------------------------------------------------------------------------------------------- terrain

_TERRAIN = {}


def terrain_h(X, Y, zone='ucla'):
    """Ground height (game y, metres above the zone's h0) at Blender (X, Y), interpolated on the same
    triangles as client/src/world/terrain.ts heightAt()."""
    if zone not in _TERRAIN:
        base = os.path.join(site_data.REPO, 'client', 'public', 'world', zone + '.terrain')
        import json
        with open(base + '.json') as f:
            m = json.load(f)
        h = np.fromfile(base + '.bin', dtype='<i2').astype(float) * m['scale']
        _TERRAIN[zone] = (m, h.reshape(m['nz'], m['nx']))
    m, h = _TERRAIN[zone]
    x, z = X, -Y
    c = m['cell']
    fx = min(max((x - m['x0']) / c, 0), m['nx'] - 1.001)
    fz = min(max((z - m['z0']) / c, 0), m['nz'] - 1.001)
    i, j = int(fx), int(fz)
    u, v = fx - i, fz - j
    h00, h10, h01, h11 = h[j, i], h[j, i + 1], h[j + 1, i], h[j + 1, i + 1]
    return float(h00 + u * (h10 - h00) + v * (h11 - h10) if u >= v else h00 + v * (h01 - h00) + u * (h11 - h01))


# ---------------------------------------------------------------------------------------------- materials


def _noise_tex(base, var, cells=24, seed=0, size=256, streak=None):
    def make():
        n1 = textures.vnoise(size, size, cells, cells, 4, seed)
        n2 = textures.vnoise(size, size, max(2, cells // 6), max(2, cells // 6), 3, seed + 5)
        col = np.array(base)[None, None, :] * (1 - var + 2 * var * n1)[..., None] * (0.92 + 0.16 * n2)[..., None]
        if streak is not None:
            s = textures.vnoise(size, size, 64, 4, 2, seed + 9)
            col = col * (1 - streak * s)[..., None]
        return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(n1, 1.5)}
    return make


def _pebbles(seed=31, size=512, tile=1.2, tones=None, n=140, rmin=0.05, rvar=0.05):
    """River-stone bed: packed rounded stones of mixed greys and tans, dark wet gaps."""
    def make():
        r = np.random.default_rng(seed)
        U, V = textures.uv_grid(size, size, tile, tile)
        best = np.full((size, size), 9.0); second = np.full((size, size), 9.0); idx = np.zeros((size, size), int)
        pts = r.random((n, 2)) * tile
        rad = rmin + rvar * r.random(n)
        for k in range(n):
            for ox in (-tile, 0, tile):
                for oy in (-tile, 0, tile):
                    d = np.hypot(U - pts[k, 0] - ox, V - pts[k, 1] - oy) / rad[k]
                    closer = d < best
                    second = np.where(closer, best, np.minimum(second, d))
                    idx = np.where(closer, k, idx)
                    best = np.where(closer, d, best)
        tn = np.array(tones) if tones is not None else np.array([(0.55, 0.52, 0.47), (0.42, 0.40, 0.37), (0.63, 0.57, 0.48), (0.35, 0.33, 0.31),
                          (0.52, 0.45, 0.38), (0.66, 0.63, 0.58), (0.47, 0.39, 0.33)])
        col = tn[r.integers(0, len(tn), n)][idx]
        dome = np.clip(1.0 - best ** 2, 0, 1)
        gap = np.clip((second - best) * 3.0, 0, 1)
        hgt = np.sqrt(dome) * gap
        col = col * (0.55 + 0.45 * hgt)[..., None]
        col = col * (0.9 + 0.2 * textures.vnoise(size, size, 64, 64, 2, seed + 1))[..., None]
        return {'color': np.clip(col, 0, 1), 'normal': textures.normal_from_height(hgt, 6.0)}
    return make


def _lawn(seed=41, size=512):
    def make():
        n1 = textures.vnoise(size, size, 96, 96, 3, seed)
        n2 = textures.vnoise(size, size, 6, 6, 3, seed + 2)
        base = np.array((0.20, 0.33, 0.11)); hi = np.array((0.30, 0.42, 0.16))
        col = base + (hi - base) * (0.5 * n1 + 0.5 * n2)[..., None]
        return {'color': col, 'normal': textures.normal_from_height(n1, 3.0)}
    return make


def _water(seed=51, size=256):
    def make():
        n = textures.vnoise(size, size, 16, 16, 4, seed)
        col = np.array((0.55, 0.48, 0.38))[None, None, :] * (0.85 + 0.3 * n)[..., None]
        return {'color': col, 'normal': textures.normal_from_height(n, 4.0)}
    return make


def _granite(base, seed=61, size=256):
    def make():
        r = np.random.default_rng(seed)
        n = textures.vnoise(size, size, 64, 64, 2, seed)
        speck = r.random((size, size))
        col = np.array(base)[None, None, :] * (0.9 + 0.15 * n)[..., None]
        col = np.where((speck > 0.93)[..., None], col * 0.55, col)
        col = np.where((speck < 0.05)[..., None], np.minimum(col * 1.25, 1), col)
        return {'color': col, 'normal': textures.normal_from_height(n, 1.0)}
    return make


def _bricktread(seed=71):
    """Herringbone-free brick paver field (running bond, 0.2 x 0.1 m) for stair treads and landings."""
    def make():
        W = H = 512
        U, V = textures.uv_grid(W, H, 2.0, 2.0)
        c, h = textures.brick_field(U, V, 0.1, 0.2, 10, seed=seed)
        col = textures.finish_color(c, h, W, H, seed + 1)
        return {'color': col, 'normal': textures.normal_from_height(textures.relief(h, W, H, seed + 2), 5.0)}
    return make


BUFF_TONES = np.array([(0.74, 0.55, 0.42), (0.70, 0.50, 0.38), (0.78, 0.60, 0.46), (0.66, 0.47, 0.36),
                       (0.72, 0.57, 0.45), (0.80, 0.62, 0.47)])


def _brickset(tones, course=0.1, blen=0.2, nbx=10, tile=2.0, seed=81, mortar=0.008, stack=False):
    """Brick pavers / brick wall face in the given tones (running bond; stack=True for stack bond)."""
    def make():
        W = H = 512
        U, V = textures.uv_grid(W, H, tile, tile)
        if stack:
            U = U + 0.0
        c, h = textures.brick_field(U, V, course, blen, nbx, mortar=mortar, seed=seed, tones=np.array(tones))
        col = textures.finish_color(c, h, W, H, seed + 1, mortar=np.array((0.66, 0.62, 0.56)))
        return {'color': col, 'normal': textures.normal_from_height(textures.relief(h, W, H, seed + 2), 5.0)}
    return make


def _waterfall(seed=91, size=256, light=False):
    """Falling water curtain: white vertical streaks over dark water (for a well's wall); light=True
    is a mostly white curtain."""
    def make():
        s = textures.vnoise(size, size, 48, 3, 3, seed)
        n = textures.vnoise(size, size, 16, 16, 2, seed + 1)
        w = np.clip((s - (0.1 if light else 0.35)) * 2.2, 0, 1) * (0.7 + 0.3 * n)
        if light:
            w = 0.55 + 0.45 * w
        col = np.array((0.12, 0.16, 0.17))[None, None, :] * (1 - w[..., None]) + np.array((0.85, 0.88, 0.88))[None, None, :] * w[..., None]
        return {'color': col, 'normal': textures.normal_from_height(s, 3.0)}
    return make


_ALPHA = {}


def translucent(name, alpha):
    """Material `name` is exported alpha-blended (glTF alphaMode BLEND) with this opacity."""
    import bpy
    _ALPHA[name] = alpha
    smooth()  # make sure the build_mesh wrapper is installed
    from ucla_arch import pipeline
    if getattr(pipeline, '_sitekit_alpha', False):
        return
    orig_make = materials.make

    def make(nm):
        m = orig_make(nm)
        if nm in _ALPHA:
            bsdf = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
            bsdf.inputs['Alpha'].default_value = _ALPHA[nm]
            m.blend_method = 'BLEND'
            m.shadow_method = 'NONE'
        return m
    materials.make = make
    pipeline._sitekit_alpha = True


def export_compat():
    """Export fixes for this run. (1) The kit's AO bake fails silently without OpenImageDenoise. (2) The kit's pipeline.export_glb passes glTF exporter options of Blender >= 4.2
    (export_vertex_color / export_all_vertex_colors). On older Blender (4.0 here) map them to the
    old names for this run, so --export works."""
    import bpy
    from ucla_arch import pipeline
    if getattr(pipeline, '_sitekit_export', False):
        return
    pipeline._sitekit_export = True
    # the AO bake renders with the scene's Cycles settings: without OpenImageDenoise (distro Blender)
    # the bake silently writes nothing unless denoising is off, so honour ARCH_DENOISE=0 there too
    orig_bake = pipeline.bake_ao

    def bake_ao(*a, **kw):
        if os.environ.get('ARCH_DENOISE', '1') == '0':
            bpy.context.scene.cycles.use_denoising = False
        return orig_bake(*a, **kw)
    pipeline.bake_ao = bake_ao
    if bpy.app.version >= (4, 2, 0):
        return
    op = bpy.ops.export_scene.gltf

    class _Shim:
        def __call__(self, **kw):
            vc = kw.pop('export_vertex_color', None)
            kw.pop('export_all_vertex_colors', None)
            if vc is not None:
                kw['export_colors'] = vc != 'NONE'
            return op(**kw)

    class _Ops:
        gltf = _Shim()

    class _Bpy:
        def __getattr__(self, k):
            return getattr(bpy, k)
    shim = _Bpy()
    shim.ops = type('O', (), {'export_scene': _Ops(), '__getattr__': lambda self, k: getattr(bpy.ops, k)})()
    pipeline.bpy = shim


def manifest_extras(b, **fields):
    """Extra top-level fields for building b's landmark manifest (oriented walls, an apron polygon, a frame
    note, ...). The kit's pipeline.write_manifest only knows solids and ramps; this wraps it for this run and
    inserts `fields` before "stats", one list item per line like the kit's own lists. Loaders ignore keys they
    do not know (client/src/world/landmarks.ts reads named fields only). Call again to add / replace fields."""
    import json
    from ucla_arch import pipeline
    store = getattr(pipeline, '_sitekit_manifest_extras', None)
    if store is None:
        store = pipeline._sitekit_manifest_extras = {}
        orig = pipeline.write_manifest

        def write_manifest(bb, glb_name, stats):
            path = orig(bb, glb_name, stats)
            extra = store.get(bb.slug)
            if not extra:
                return path
            with open(path) as f:
                m = json.load(f)
            st = m.pop('stats', None)
            m.update(extra)
            if st is not None:
                m['stats'] = st
            lines, keys = ['{'], list(m)
            for i, k in enumerate(keys):
                v, comma = m[k], (',' if i < len(keys) - 1 else '')
                if isinstance(v, list) and k in ('solids', 'ramps'):          # exactly as the kit writes them
                    body = ('\n' + ',\n'.join('    ' + json.dumps(x, separators=(', ', ': ')) for x in v) + '\n  ') if v else ''
                    lines.append('  %s: [%s]%s' % (json.dumps(k), body, comma))
                elif isinstance(v, list):
                    body = ('\n' + ',\n'.join('    ' + json.dumps(x, separators=(',', ':')) for x in v) + '\n  ') if v else ''
                    lines.append('  %s: [%s]%s' % (json.dumps(k), body, comma))
                else:
                    lines.append('  %s: %s%s' % (json.dumps(k), json.dumps(v), comma))
            lines.append('}')
            with open(path, 'w') as f:
                f.write('\n'.join(lines) + '\n')
            print('manifest + %s' % ', '.join(extra))
            return path
        pipeline.write_manifest = write_manifest
    store.setdefault(b.slug, {}).update(fields)


def define_site_materials():
    """bronze (dark statuary patina), bronze_light, steel_rust (Cor-ten), steel_paint (red/black/
    white/blue painted steel), steel_bright (stainless), granite (pink-grey), concrete, pebbles (river
    stones), water (own material so the game can animate it), lawn, bark, foliage, bricktread."""
    export_compat()
    d = materials.define
    d('bronze', texture=_noise_tex((0.30, 0.20, 0.12), 0.18, 20, 3, streak=0.25), tile=(1.5, 1.5), metal=0.75, rough=0.42)
    d('bronze_light', texture=_noise_tex((0.46, 0.31, 0.17), 0.15, 20, 4), tile=(1.5, 1.5), metal=0.8, rough=0.38)
    d('bronze_green', texture=_noise_tex((0.24, 0.30, 0.24), 0.2, 20, 5, streak=0.3), tile=(1.5, 1.5), metal=0.5, rough=0.5)
    d('steel_rust', texture=_noise_tex((0.40, 0.19, 0.09), 0.2, 30, 6), tile=(2.0, 2.0), metal=0.2, rough=0.8)
    d('steel_red', color=(0.62, 0.10, 0.06), metal=0.3, rough=0.45)
    d('steel_black', color=(0.05, 0.05, 0.05), metal=0.4, rough=0.45)
    d('steel_white', color=(0.88, 0.87, 0.84), metal=0.1, rough=0.45)
    d('steel_blue', color=(0.12, 0.22, 0.45), metal=0.3, rough=0.45)
    d('steel_yellow', color=(0.85, 0.62, 0.12), metal=0.2, rough=0.45)
    d('steel_bright', color=(0.75, 0.75, 0.74), metal=1.0, rough=0.22)
    d('granite', texture=_granite((0.62, 0.50, 0.46)), tile=(1.5, 1.5), rough=0.6)
    d('granite_grey', texture=_granite((0.55, 0.54, 0.52), seed=62), tile=(1.5, 1.5), rough=0.6)
    d('marble', texture=_noise_tex((0.86, 0.84, 0.80), 0.05, 12, 7), tile=(2.0, 2.0), rough=0.4)
    d('concrete', texture=_noise_tex((0.70, 0.68, 0.63), 0.08, 40, 8), tile=(3.0, 3.0), rough=0.9)
    d('pebbles', texture=_pebbles(), tile=(1.2, 1.2), rough=0.55, nstrength=1.2)
    d('water', texture=_water(), tile=(2.5, 2.5), rough=0.05, metal=0.0)
    d('lawn', texture=_lawn(), tile=(4.0, 4.0), rough=0.95, nstrength=0.8)
    d('bark', texture=_noise_tex((0.25, 0.20, 0.16), 0.2, 8, 9, streak=0.4), tile=(1.0, 2.0), rough=0.95)
    d('foliage', texture=_noise_tex((0.17, 0.29, 0.10), 0.3, 48, 10), tile=(2.0, 2.0), rough=0.9)
    d('bricktread', texture=_bricktread(), tile=(2.0, 2.0), rough=0.85, nstrength=1.2)
    d('brick_buff', texture=_brickset(BUFF_TONES, course=0.075, blen=0.23, nbx=9, tile=2.07), tile=(2.07, 2.07), rough=0.88, nstrength=1.4)
    d('paver_buff', texture=_brickset(BUFF_TONES * 0.95, course=0.1, blen=0.2, nbx=10, seed=83), tile=(2.0, 2.0), rough=0.9, nstrength=1.2)
    d('waterfall', texture=_waterfall(), tile=(1.5, 1.2), rough=0.1)


# ---------------------------------------------------------------------------------------------- site on slopes


def stair_at(b, z0, riser=None, **kw):
    """b.stair(**kw) raised by z0: the kit's stair always starts at z = 0, so this builds it on a
    scratch Building and copies the geometry, ramps and solids over with the offset."""
    from ucla_arch import building as bmod
    s = bmod.Building('_scratch', name='_scratch')
    bmod._CURRENT.remove(s)
    s.stair(**kw)
    for f, m, ao in zip(s.G.F, s.G.M, s.G.AO):
        pts = [(s.G.V[i][0], s.G.V[i][1], s.G.V[i][2] + z0) for i in f]
        if riser is not None:
            from mathutils import Vector
            n = geom.newell([Vector(p) for p in pts])
            if n.length > 0 and abs(n.normalized().z) < 0.1:
                m = riser   # vertical faces (risers, step ends) in their own, darker material
        b.G.face(pts, m, ao)
    for r in s.ramps:
        r = dict(r); r['h0'] = round(r['h0'] + z0, 3); r['h1'] = round(r['h1'] + z0, 3)
        b.ramps.append(r)
    for x0, x1, y0, y1, top in s.solids:
        b.solids.append([x0, x1, y0, y1, round(top + z0, 2)])


def exporting():
    import sys
    return '--export' in sys.argv


def terrain_drape(acc, x0, x1, y0, y1, mat, dz=0.0, skip=None, zone='ucla'):
    """Creates: the game's terrain surface over the Blender-XY rectangle, on the terrain's own grid
    triangles (so it lies in the same planes as the game ground), raised by dz. skip(x, y) -> True
    leaves out a triangle (e.g. under a stair). Used for review renders of sloped sites."""
    terrain_h(0, 0, zone)
    m, h = _TERRAIN[zone]
    c = m['cell']
    i0 = int(math.floor((x0 - m['x0']) / c)); i1 = int(math.ceil((x1 - m['x0']) / c))
    j0 = int(math.floor((-y1 - m['z0']) / c)); j1 = int(math.ceil((-y0 - m['z0']) / c))
    P = lambda i, j: (m['x0'] + i * c, -(m['z0'] + j * c), float(h[j, i]) + dz)
    for j in range(j0, j1):
        for i in range(i0, i1):
            a, b_, cc, d = P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)
            for tri in ((a, b_, cc), (a, cc, d)):
                cx = sum(p[0] for p in tri) / 3; cy = sum(p[1] for p in tri) / 3
                if skip is not None and skip(cx, cy):
                    continue
                acc.oface(list(tri), mat, (0, 0, 1))
