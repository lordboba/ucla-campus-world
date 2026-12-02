"""The Bruin Bear sculpt (used by bruin_bear.py): an original grizzly walking on all fours, head lowered
and turned to its right, mouth open in a roar. Not a copy of the statue; its size, pose and finish follow
data/arch/bruin_bear/refs/notes.json (3.05 m long, 1.83 m to the shoulder hump).

Authored facing +X, left = +Y, z up, paws on z = 0, metres. The masses are ellipsoids, radius-tapered tubes
(legs) and ellipsoid chains (muzzle, jaw), merged by voxel remesh; `fillet` fills the creases where they meet.
The mouth is carved, the fur is displaced as flow-aligned locks. build() gives the high-res sculpt
(~125k faces, material slots bronze / mouth / polished) and the teeth and claws as a separate mesh.
"""
import math

import bpy
from mathutils import Euler, Vector

# ---- volumes -----------------------------------------------------------------------------------------------
# ellipsoid: (centre, radii, euler xyz degrees)
ELL = {
    'rump':      ((-0.98, 0.00, 1.02), (0.36, 0.38, 0.38), (0, 8, 0)),
    'barrel':    ((-0.36, 0.00, 1.05), (0.66, 0.46, 0.44), (0, -5, 0)),
    'belly':     ((-0.28, 0.00, 0.80), (0.58, 0.42, 0.22), (0, 0, 0)),
    'chest':     ((0.36, 0.00, 1.06), (0.48, 0.48, 0.54), (0, 0, 0)),
    'brisket':   ((0.66, 0.00, 0.82), (0.28, 0.34, 0.32), (0, 0, 0)),
    'hump':      ((0.32, 0.00, 1.44), (0.58, 0.40, 0.36), (0, -8, 0)),
    'sh_l':      ((0.48, 0.25, 1.02), (0.34, 0.20, 0.42), (0, -10, 0)),
    'sh_r':      ((0.40, -0.25, 1.02), (0.34, 0.20, 0.42), (0, 10, 0)),
    'haunch_l':  ((-0.92, 0.22, 0.92), (0.33, 0.18, 0.36), (0, 15, 0)),
    'haunch_r':  ((-0.78, -0.22, 0.92), (0.33, 0.18, 0.36), (0, -15, 0)),
    'neck':      ((0.86, -0.04, 1.18), (0.36, 0.36, 0.38), (0, 25, -8)),
    'cranium':   ((1.14, -0.09, 1.22), (0.32, 0.31, 0.27), (0, 0, -10)),
    'mouth_web': ((1.26, -0.13, 1.08), (0.12, 0.14, 0.09), (0, 10, -10)),
    'nose':      ((1.60, -0.172, 1.24), (0.06, 0.085, 0.06), (0, 0, -8)),
    'tongue':    ((1.33, -0.135, 1.00), (0.13, 0.065, 0.035), (0, 12, -8)),
    'forearm_l': ((0.60, 0.30, 0.62), (0.18, 0.16, 0.26), (0, 12, 0)),
    'forearm_r': ((0.36, -0.30, 0.62), (0.18, 0.16, 0.26), (0, -8, 0)),
    'thigh_r':   ((-0.66, -0.28, 0.78), (0.28, 0.18, 0.30), (0, -30, 0)),
    'thigh_l':   ((-0.90, 0.28, 0.78), (0.28, 0.18, 0.30), (0, 10, 0)),
    'cheek_l':   ((1.18, 0.09, 1.14), (0.20, 0.14, 0.16), (0, 0, -10)),
    'cheek_r':   ((1.14, -0.28, 1.14), (0.20, 0.14, 0.16), (0, 0, -10)),
    'brow':      ((1.30, -0.12, 1.32), (0.12, 0.23, 0.08), (0, 0, -10)),
    'ear_l':     ((1.04, 0.14, 1.46), (0.05, 0.09, 0.09), (0, 0, -10)),
    'ear_r':     ((0.98, -0.30, 1.46), (0.05, 0.09, 0.09), (0, 0, -10)),
    'tail':      ((-1.34, 0.00, 1.06), (0.09, 0.08, 0.07), (0, 0, 0)),
}
# tube: list of (point, radius)
TUBES = {
    # fore legs: left forward, right back; thick near-vertical columns
    'fore_l': [((0.52, 0.28, 1.00), 0.30), ((0.62, 0.30, 0.58), 0.23), ((0.72, 0.31, 0.24), 0.17), ((0.80, 0.31, 0.12), 0.15)],
    'fore_r': [((0.40, -0.28, 1.00), 0.30), ((0.34, -0.30, 0.58), 0.23), ((0.28, -0.31, 0.24), 0.17), ((0.32, -0.31, 0.12), 0.15)],
    # hind legs: right forward, left back; knee forward, hock back
    'hind_r': [((-0.78, -0.26, 0.94), 0.30), ((-0.56, -0.30, 0.58), 0.23), ((-0.68, -0.31, 0.24), 0.16), ((-0.68, -0.31, 0.12), 0.14)],
    'hind_l': [((-0.95, 0.26, 0.94), 0.30), ((-0.86, 0.30, 0.58), 0.23), ((-1.08, 0.31, 0.26), 0.16), ((-1.08, 0.31, 0.12), 0.14)],
    # muzzle and lower jaw (mouth open: gap between them, closing at the corner)
}
# chains of ellipsoids: keypoints (centre, (half-length-ish unused, half-width, half-height)); n between each pair
CHAINS = {
    # upper muzzle: broad and flat-topped, lip lifted in the snarl
    'muzzle': [((1.24, -0.12, 1.19), (0.0, 0.17, 0.13)), ((1.42, -0.15, 1.20), (0.0, 0.14, 0.105)),
               ((1.55, -0.165, 1.21), (0.0, 0.115, 0.095))],
    # lower jaw: wide U, dropped open
    'jaw':    [((1.18, -0.12, 1.05), (0.0, 0.16, 0.10)), ((1.36, -0.15, 0.97), (0.0, 0.12, 0.07)),
               ((1.50, -0.17, 0.92), (0.0, 0.085, 0.055))],
}
# paws: flat pads (centre, radii, yaw degrees)
PAWS = {
    'paw_fl': ((0.90, 0.31, 0.07), (0.22, 0.17, 0.075), 4),
    'paw_fr': ((0.42, -0.31, 0.07), (0.22, 0.17, 0.075), -4),
    'paw_hr': ((-0.56, -0.31, 0.07), (0.28, 0.16, 0.075), -2),
    'paw_hl': ((-0.96, 0.31, 0.07), (0.28, 0.16, 0.075), 2),
}


def _link(ob, coll):
    coll.objects.link(ob)
    return ob


def ellipsoid(name, c, r, rot, coll, seg=32):
    me = bpy.data.meshes.new(name)
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2, radius=1.0)
    bm.to_mesh(me); bm.free()
    ob = _link(bpy.data.objects.new(name, me), coll)
    ob.location = c
    ob.rotation_euler = Euler([math.radians(a) for a in rot])
    ob.scale = r
    return ob


def tube(name, pts, coll):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = 1.0
    cu.bevel_resolution = 6
    cu.use_fill_caps = True
    sp = cu.splines.new('NURBS')
    sp.points.add(len(pts) - 1)
    for p, (co, r) in zip(sp.points, pts):
        p.co = (*co, 1.0)
        p.radius = r
    sp.use_endpoint_u = True
    sp.order_u = 3
    sp.resolution_u = 8
    ob = _link(bpy.data.objects.new(name, cu), coll)
    # end caps: balls so the tube ends are round
    out = [ob]
    for co, r in (pts[0], pts[-1]):
        out.append(ellipsoid(name + '_cap', co, (r, r, r), (0, 0, 0), coll, seg=24))
    return out


def chain(name, keys, coll, n=4):
    out = []
    for (c0, r0), (c1, r1) in zip(keys, keys[1:]):
        a, b = Vector(c0), Vector(c1)
        d = b - a
        q = d.to_track_quat('X', 'Z')
        for k in range(n + 1):
            t = k / n
            c = a.lerp(b, t)
            ry = r0[1] + (r1[1] - r0[1]) * t
            rz = r0[2] + (r1[2] - r0[2]) * t
            ob = ellipsoid(name, c, (max(rz, ry) * 0.9, ry, rz), (0, 0, 0), coll, seg=24)
            ob.rotation_mode = 'QUATERNION'
            ob.rotation_quaternion = q
            out.append(ob)
    return out


def build(coll, voxel=0.012, fillet_iters=140, do_fur=True):
    for o in list(coll.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    parts = []
    for n, (c, r, rot) in ELL.items():
        parts.append(ellipsoid(n, c, r, rot, coll))
    for n, pts in TUBES.items():
        parts += tube(n, pts, coll)
    for n, keys in CHAINS.items():
        parts += chain(n, keys, coll)
    for n, (c, r, yaw) in PAWS.items():
        parts.append(ellipsoid(n, c, r, (0, 0, yaw), coll))
    # to meshes, join, remesh
    dg = bpy.context.evaluated_depsgraph_get()
    meshes = []
    for o in parts:
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
        me.transform(o.matrix_world)
        meshes.append(me)
    for o in parts:
        bpy.data.objects.remove(o, do_unlink=True)
    import bmesh
    bm = bmesh.new()
    for me in meshes:
        bm.from_mesh(me)
        bpy.data.meshes.remove(me)
    body = bpy.data.meshes.new('bear_body')
    bm.to_mesh(body); bm.free()
    ob = _link(bpy.data.objects.new('bear_body', body), coll)
    ob.data.remesh_voxel_size = voxel
    with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob]):
        bpy.ops.object.voxel_remesh()
    fillet(ob.data, iters=fillet_iters)
    relax(ob.data, iters=4)
    carve_mouth(ob, coll)
    if do_fur:
        fur(ob.data)
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob, details(coll)


def decimated(ob, tris, name):
    """A copy of ob reduced to about `tris` triangles (materials kept), linked next to it."""
    d = ob.modifiers.new('dec', 'DECIMATE')
    d.ratio = min(1.0, tris / sum(len(p.vertices) - 2 for p in ob.data.polygons))
    d.use_collapse_triangulate = True
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    ob.modifiers.remove(d)
    me.name = name
    lo = bpy.data.objects.new(name, me)
    for c in ob.users_collection:
        c.objects.link(lo)
    lo.matrix_world = ob.matrix_world
    return lo


def _adj(me):
    import numpy as np
    nv = len(me.vertices)
    co = np.empty(nv * 3); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    ed = np.empty(len(me.edges) * 2, dtype=np.int64); me.edges.foreach_get('vertices', ed); ed = ed.reshape(-1, 2)
    deg = np.bincount(ed.ravel(), minlength=nv).astype(float)
    return np, co, ed, deg


def _lap(np, co, ed, deg):
    s = np.zeros_like(co)
    np.add.at(s, ed[:, 0], co[ed[:, 1]])
    np.add.at(s, ed[:, 1], co[ed[:, 0]])
    return s / deg[:, None] - co


def _normals(me, co):
    import numpy as np
    me.vertices.foreach_set('co', co.ravel())
    me.update()
    n = np.empty(len(me.vertices) * 3); me.vertices.foreach_get('normal', n)
    return n.reshape(-1, 3)


def fillet(me, iters=120, step=0.6):
    """Fill the creases where volumes meet: smooth, keeping only outward motion (convex forms stay)."""
    np, co, ed, deg = _adj(me)
    for i in range(iters):
        if i % 10 == 0:
            nrm = _normals(me, co)
        L = _lap(np, co, ed, deg)
        d = (L * nrm).sum(1)
        co += step * np.where(d > 0, 1.0, 0.0)[:, None] * L
    me.vertices.foreach_set('co', co.ravel()); me.update()


def relax(me, iters=4, step=0.5):
    np, co, ed, deg = _adj(me)
    for i in range(iters):
        co += step * _lap(np, co, ed, deg)
    me.vertices.foreach_set('co', co.ravel()); me.update()


# ---- mouth ---------------------------------------------------------------------------------------------------
CORNER = Vector((1.20, -0.115, 1.0))          # mouth corner on the head axis
YAW = math.atan2(-0.05, 0.34)                 # head axis (turned to the bear's right)
FWD = Vector((math.cos(YAW), math.sin(YAW), 0.0))
LEFT = Vector((-math.sin(YAW), math.cos(YAW), 0.0))
UP = Vector((0.0, 0.0, 1.0))


def H(u, v, w):
    """Head frame: u forward along the muzzle from the mouth corner, v to the bear's left, w up (z offset)."""
    return CORNER + FWD * u + LEFT * v + UP * w


def _cavity_section(u):
    t = min(max(u / 0.42, 0.0), 1.0)
    zc = 0.10 - 0.06 * t            # centre between the jaws, dropping forward as the jaw opens
    hh = 0.012 + 0.058 * t ** 0.8   # half height
    hw = 0.035 + 0.05 * t ** 0.6    # half width (inside the lips)
    return zc, hh, hw


def cavity(coll, seg=20, nu=14):
    import bmesh
    bm = bmesh.new()
    rings = []
    for i in range(nu + 1):
        u = 0.02 + 0.62 * i / nu
        zc, hh, hw = _cavity_section(u)
        ring = [bm.verts.new(H(u, hw * math.cos(2 * math.pi * k / seg), zc + hh * math.sin(2 * math.pi * k / seg))) for k in range(seg)]
        rings.append(ring)
    for r0, r1 in zip(rings, rings[1:]):
        for k in range(seg):
            bm.faces.new((r0[k], r0[(k + 1) % seg], r1[(k + 1) % seg], r1[k]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new('bear_cavity'); bm.to_mesh(me); bm.free()
    return _link(bpy.data.objects.new('bear_cavity', me), coll)


def carve_mouth(body, coll):
    cv = cavity(coll)
    m = body.modifiers.new('mouth', 'BOOLEAN')
    m.operation = 'DIFFERENCE'; m.solver = 'EXACT'; m.object = cv
    with bpy.context.temp_override(object=body, active_object=body):
        bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.data.objects.remove(cv, do_unlink=True)
    # interior faces: inside a slightly grown cavity
    import numpy as np
    body.data.materials.clear()
    for name in ('bronze', 'mouth', 'polished'):
        body.data.materials.append(bpy.data.materials.get('bear_' + name) or bpy.data.materials.new('bear_' + name))
    nc, nr, _ = ELL['nose']
    for p in body.data.polygons:
        c = Vector(p.center) - CORNER
        u, v, w = c.dot(FWD), c.dot(LEFT), c.z
        if -0.02 < u < 0.70:
            zc, hh, hw = _cavity_section(max(u, 0.02))
            inside = (v / (hw + 0.02)) ** 2 + ((w - zc) / (hh + 0.02)) ** 2 < 1.0
            p.material_index = 1 if inside else 0
        else:
            p.material_index = 0
        # the nose pad is rubbed bright by visitors
        if p.material_index == 0 and sum(((p.center[i] - nc[i]) / nr[i]) ** 2 for i in range(3)) < 1.0 \
                and (Vector(p.center) - CORNER).dot(FWD) > 0.42 and p.center[2] > nc[2] - 0.02:
            p.material_index = 2


def cone(bm, base, tip, r, seg=8):
    base, tip = Vector(base), Vector(tip)
    d = (tip - base).normalized()
    a = d.orthogonal().normalized(); b = d.cross(a)
    ring = [bm.verts.new(base + (a * math.cos(2 * math.pi * k / seg) + b * math.sin(2 * math.pi * k / seg)) * r) for k in range(seg)]
    t = bm.verts.new(tip)
    for k in range(seg):
        bm.faces.new((ring[k], ring[(k + 1) % seg], t))
    bm.faces.new(list(reversed(ring)))


def details(coll):
    """Teeth and claws (polished bronze) as one mesh; the tongue is added to the body set."""
    import bmesh
    bm = bmesh.new()
    zc, hh, hw = _cavity_section(0.36)
    for s in (-1, 1):
        cone(bm, H(0.35, s * 0.062, zc + hh + 0.02), H(0.37, s * 0.058, zc - 0.005), 0.018)       # upper canines
        cone(bm, H(0.30, s * 0.055, zc - hh - 0.02), H(0.31, s * 0.050, zc + 0.02), 0.016)        # lower canines
        for k, v in enumerate((0.012, 0.03)):                                                       # incisors
            cone(bm, H(0.40 - 0.01 * k, s * v, zc + hh + 0.01), H(0.40 - 0.01 * k, s * v, zc + hh - 0.025), 0.009)
        for k in range(3):                                                                          # cheek teeth
            u = 0.27 - 0.06 * k
            z2, h2, w2 = _cavity_section(u)
            cone(bm, H(u, s * (w2 + 0.005), z2 + h2 + 0.012), H(u, s * (w2 - 0.002), z2 + h2 - 0.015), 0.011)
    # claws: four long curved-ish claws per paw, pointing forward and down
    for n, (c, r, yaw) in PAWS.items():
        c = Vector(c); yw = math.radians(yaw)
        f = Vector((math.cos(yw), math.sin(yw), 0)); l = Vector((-math.sin(yw), math.cos(yw), 0))
        for j, dv in enumerate((-0.09, -0.03, 0.03, 0.09)):
            base = c + f * (r[0] * 0.80) + l * dv + Vector((0, 0, 0.0))
            tip = base + f * 0.10 + Vector((0, 0, -0.055))
            cone(bm, base, tip, 0.022, seg=6)
    me = bpy.data.meshes.new('bear_detail'); bm.to_mesh(me); bm.free()
    ob = _link(bpy.data.objects.new('bear_detail', me), coll)
    mat = bpy.data.materials.get('bear_polished') or bpy.data.materials.new('bear_polished')
    me.materials.append(mat)
    return ob


# ---- fur -----------------------------------------------------------------------------------------------------
def _smoothstep(a, b, x):
    t = min(max((x - a) / (b - a), 0.0), 1.0)
    return t * t * (3 - 2 * t)


def fur_amp(p):
    """Depth of the fur locks at p (metres)."""
    x, y, z = p
    head = _smoothstep(0.95, 1.30, x)                      # face: short fur
    a = 0.020 * (1 - 0.75 * head)
    a *= 1 + 0.5 * _smoothstep(1.15, 1.55, z) * (1 - head)  # shaggy hump and back
    a *= 1 + 0.6 * math.exp(-((x - 0.80) ** 2) / 0.04) * (1 - head)   # neck ruff
    a *= 0.25 + 0.75 * _smoothstep(0.10, 0.35, z)           # short on the paws
    return a


def fur_flow(p, n):
    x, y, z = p
    head = _smoothstep(0.95, 1.30, x)
    leg = 1 - _smoothstep(0.55, 0.85, z)
    side = abs(n.y)
    t = Vector((-1.0, 0.0, 0.0)) * (1 - leg) + Vector((-0.2, 0.0, -1.0)) * leg
    t += Vector((0, 0, -0.9)) * side * (1 - leg) * (1 - head)   # flanks drape down
    t = t.lerp(-FWD, head)
    t -= n * t.dot(n)
    if t.length < 1e-6:
        t = n.orthogonal()
    return t.normalized()


def fur(me, seed=3):
    """Displace the surface into fur locks (Voronoi cells stretched along fur_flow, raised toward their tips)."""
    from mathutils import noise
    import numpy as np
    me.update()
    nv = len(me.vertices)
    skip = np.zeros(nv, bool)
    for pl in me.polygons:
        if pl.material_index != 0:   # mouth and nose pad stay smooth
            skip[list(pl.vertices)] = True
    off = Vector((seed * 17.3, seed * 5.1, seed * 9.7))
    disp = np.zeros((nv, 3))
    ACROSS, ALONG = 9.0, 3.2          # lock width ~11 cm, length ~30 cm
    for i, v in enumerate(me.vertices):
        if skip[i]:
            continue
        p, n = v.co, v.normal
        t = fur_flow(p, n)
        along = p.dot(t)
        q = (p - t * along) * ACROSS + t * along * ALONG + off
        dist, pts = noise.voronoi(q, distance_metric='DISTANCE', exponent=2.5)
        c1 = Vector(pts[0])
        crease = min((dist[1] - dist[0]) / 0.35, 1.0)        # 0 on the cell edge, 1 inside
        crease = crease ** 0.6
        ramp = min(max(0.5 + (q - c1).dot(t) * 0.9, 0.0), 1.0)  # rises toward the lock tip
        fine = 1.0 - abs(noise.noise(q * 3.0))               # strands within a lock
        d = crease * (0.45 + 0.55 * ramp) + 0.12 * fine ** 2 - 0.55
        disp[i] = tuple(n * (fur_amp(p) * 1.6 * d))
    co = np.empty(nv * 3); me.vertices.foreach_get('co', co)
    me.vertices.foreach_set('co', co + disp.ravel()); me.update()


# ---- fur normal map (game model) -------------------------------------------------------------------------------
def bake_normals(lo, hi, mats, name, size=2048, extrusion=0.04, ray=0.08):
    """Bake the sculpt `hi` onto the faces of `lo` in materials `mats` as a tangent-space normal map on a new
    UV set 'FurUV', and wire it into those materials (glTF normalTexture on that UV set). The bake runs on a
    copy holding only those faces, so the other materials' images (the AO atlas) are not written."""
    import bmesh
    t0 = __import__('time').time()
    sc = bpy.context.scene
    want = {i for i, m in enumerate(lo.data.materials) if m and m.name in mats}
    uv = lo.data.uv_layers.new(name='FurUV')
    # unwrap the bear faces into FurUV: a copy with only those faces, smart projected, copied back
    tmp_me = lo.data.copy()
    tmp = bpy.data.objects.new(name + '_furbake', tmp_me)
    sc.collection.objects.link(tmp)
    tmp.matrix_world = lo.matrix_world
    bm = bmesh.new(); bm.from_mesh(tmp_me)
    bm.faces.ensure_lookup_table()
    keep_ids = [f.index for f in bm.faces if f.material_index in want]
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index not in want], context='FACES')
    bm.to_mesh(tmp_me); bm.free()
    tmp_me.uv_layers.active = tmp_me.uv_layers['FurUV']
    tmp_me.uv_layers['FurUV'].active_render = True
    for o in sc.objects:
        o.select_set(o is tmp)
    bpy.context.view_layer.objects.active = tmp
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.004, area_weight=0.0,
                             correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    # copy FurUV back face by face (the copy kept the order of the kept faces)
    src = tmp_me.uv_layers['FurUV'].data
    dst = uv.data
    for new_i, old_i in enumerate(keep_ids):
        pn, po = tmp_me.polygons[new_i], lo.data.polygons[old_i]
        for k in range(po.loop_total):
            dst[po.loop_start + k].uv = src[pn.loop_start + k].uv
    # bake onto the copy through one plain material
    img = bpy.data.images.new(name + '_fur_n', size, size, alpha=False)
    img.colorspace_settings.name = 'Non-Color'
    bm_mat = bpy.data.materials.new(name + '_furbake')
    bm_mat.use_nodes = True
    tn = bm_mat.node_tree.nodes.new('ShaderNodeTexImage'); tn.image = img
    bm_mat.node_tree.nodes.active = tn
    tmp_me.materials.clear(); tmp_me.materials.append(bm_mat)
    hi.hide_render = False
    hi.select_set(True)
    tmp.select_set(True)
    bpy.context.view_layer.objects.active = tmp
    prev = sc.render.engine
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = 1
    sc.render.bake.use_selected_to_active = True
    sc.render.bake.cage_extrusion = extrusion
    sc.render.bake.max_ray_distance = ray
    sc.render.bake.normal_space = 'TANGENT'
    bpy.ops.object.bake(type='NORMAL', margin=8, margin_type='EXTEND', target='IMAGE_TEXTURES', use_selected_to_active=True)
    sc.render.engine = prev
    hi.hide_render = True
    img.filepath_raw = __import__('os').path.join(bpy.app.tempdir or '/tmp', img.name + '.png'); img.file_format = 'PNG'; img.save()
    bpy.data.objects.remove(tmp); bpy.data.meshes.remove(tmp_me); bpy.data.materials.remove(bm_mat)
    # wire the map into the bear materials
    for m in lo.data.materials:
        if not m or m.name not in mats:
            continue
        nt = m.node_tree
        bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
        uvn = nt.nodes.new('ShaderNodeUVMap'); uvn.uv_map = 'FurUV'; uvn.location = (-1100, -250)
        it = nt.nodes.new('ShaderNodeTexImage'); it.image = img; it.location = (-850, -250)
        nm = nt.nodes.new('ShaderNodeNormalMap'); nm.uv_map = 'FurUV'; nm.location = (-500, -250)
        nt.links.new(uvn.outputs['UV'], it.inputs['Vector'])
        nt.links.new(it.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    print('fur normals baked %dpx in %.1fs' % (size, __import__('time').time() - t0))
    return img
