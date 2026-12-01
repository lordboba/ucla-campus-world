"""Review renders under the shared golden-hour rig (tools/blender/golden_hour.py), from standard
views or from the exact pose of a reference photo (Street View), with side-by-side comparisons.

View names (all framed on the building's bounding box):
  aerial[:BEARING]     oblique from above, default from the NW (the lit side)
  street:N|E|S|W|NE..  eye level (1.7 m), 1.6x the facade width away, looking at that facade
  facade:N|E|S|W       orthographic elevation of that side (good for checking heights)
  corner:NW|NE|SE|SW   eye-level oblique of a corner
  fit[:BEARING[:ELEV]]  frame the whole building from a bearing/elevation (default 300 / 25 deg)
  cam:EX,EY,EZ>TX,TY,TZ[@FOV]   free camera (Blender coords, eye > target, horizontal fov), for close-ups
street/facade/corner views move the golden-hour sun to rake across the side they look at (35 deg off
its normal) unless sun_azimuth is given; aerial and matched-pose views keep the rig's WNW sun.
A pose dict {lat, lon, heading, pitch, fov[, height]} (Street View conventions: heading clockwise
from north, pitch up positive, fov horizontal degrees, camera ~2.5 m above ground) gives a matched view.
"""

import math
import os

import bpy
import numpy as np
from mathutils import Vector

from . import site_data

RIG = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'golden_hour.py')
BEARING = {'N': 0, 'NE': 45, 'E': 90, 'SE': 135, 'S': 180, 'SW': 225, 'W': 270, 'NW': 315}


def setup_lighting(sun_azimuth=None, sun_elevation=None):
    g = {'__name__': 'golden_hour', 'OUT_HDR': None, 'GOBO': False}
    with open(RIG) as f:
        exec(compile(f.read(), RIG, 'exec'), g)
    if sun_azimuth is not None or sun_elevation is not None:
        az = math.radians(sun_azimuth if sun_azimuth is not None else g['SUN_AZIMUTH'])
        el = math.radians(sun_elevation if sun_elevation is not None else g['SUN_ELEVATION'])
        d = Vector((math.sin(az) * math.cos(el), math.cos(az) * math.cos(el), math.sin(el)))
        sun = bpy.data.objects['preview_sun']
        sun.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
        sky = next((n for n in bpy.context.scene.world.node_tree.nodes if n.type == 'TEX_SKY'), None)
        if sky is not None:
            sky.sun_elevation = el
            sky.sun_rotation = math.atan2(d.x, d.y)


def ensure_ground(lo, hi, z=-0.02):
    if bpy.data.objects.get('review_ground'):
        return
    pad = 400.0
    me = bpy.data.meshes.new('review_ground')
    me.from_pydata([(lo[0] - pad, lo[1] - pad, z), (hi[0] + pad, lo[1] - pad, z), (hi[0] + pad, hi[1] + pad, z),
                    (lo[0] - pad, hi[1] + pad, z)], [], [(0, 1, 2, 3)])
    ob = bpy.data.objects.new('review_ground', me)
    m = bpy.data.materials.new('review_grass')
    m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (0.06, 0.11, 0.035, 1)
    bsdf.inputs['Roughness'].default_value = 0.95
    me.materials.append(m)
    bpy.context.scene.collection.objects.link(ob)


def _engine(sc, engine):
    if engine == 'cycles':
        sc.render.engine = 'CYCLES'
        sc.cycles.samples = 64
        try:
            # distro builds of Blender can lack OpenImageDenoise; rendering then fails if denoising is on
            # set ARCH_DENOISE=0 to render without it
            sc.cycles.use_denoising = os.environ.get('ARCH_DENOISE', '1') != '0'
        except Exception:
            pass
        return
    for e in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
        try:
            sc.render.engine = e
            break
        except TypeError:
            continue
    try:
        sc.eevee.taa_render_samples = 32
    except Exception:
        pass


def _camera(name='review_cam'):
    cam = bpy.data.objects.get(name)
    if cam is None:
        cam = bpy.data.objects.new(name, bpy.data.cameras.new(name))
        bpy.context.scene.collection.objects.link(cam)
    cam.data.type = 'PERSP'
    cam.data.sensor_fit = 'HORIZONTAL'
    cam.data.clip_end = 3000
    return cam


def look_at(cam, eye, target):
    cam.location = eye
    cam.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat('-Z', 'Y').to_euler()


def place_view(cam, view, lo, hi, aspect):
    """Position cam for a named view around the bbox lo..hi (Blender coords)."""
    c = (lo + hi) / 2
    size = hi - lo
    kind, _, arg = view.partition(':')
    if kind == 'cam':
        # cam:EX,EY,EZ>TX,TY,TZ[@FOV]  free camera in Blender coords (eye > target), horizontal fov deg
        spec, _, fov = arg.partition('@')
        eye, tgt = (Vector([float(v) for v in part.split(',')]) for part in spec.split('>'))
        cam.data.angle = math.radians(float(fov) if fov else 60.0)
        look_at(cam, eye, tgt)
        return
    if kind == 'fit':
        # fit[:BEARING[:ELEVATION]]  frame the whole bbox from that bearing / elevation (deg)
        parts = arg.split(':') if arg else []
        b = math.radians(float(parts[0]) if parts and parts[0] else 300.0)
        e = math.radians(float(parts[1]) if len(parts) > 1 else 25.0)
        cam.data.angle = math.radians(40)
        rad = Vector(hi - lo).length / 2 + 0.3
        dist = rad / math.tan(cam.data.angle / 2) * 1.05
        dvec = Vector((math.sin(b) * math.cos(e), math.cos(b) * math.cos(e), math.sin(e)))
        look_at(cam, Vector(c) + dvec * dist, Vector(c))
        return
    if kind == 'aerial':
        b = math.radians(float(arg) if arg and arg[0].isdigit() else BEARING.get(arg or 'NW', 315))
        r = max(size[0], size[1]) * 1.25 + 20
        eye = Vector((c[0] + math.sin(b) * r, c[1] + math.cos(b) * r, max(size[2], 10) * 1.6 + r * 0.55))
        cam.data.angle = math.radians(50)
        look_at(cam, eye, Vector((c[0], c[1], size[2] * 0.3)))
    elif kind in ('street', 'facade'):
        b = math.radians(BEARING[arg or 'N'])
        n = Vector((math.sin(b), math.cos(b), 0))
        width = abs(n.y) * size[0] + abs(n.x) * size[1]
        half_depth = abs(n.y) * size[1] / 2 + abs(n.x) * size[0] / 2
        if kind == 'facade':
            cam.data.type = 'ORTHO'
            cam.data.ortho_scale = max(width, size[2] * aspect) * 1.08
            eye = Vector((c[0], c[1], size[2] / 2)) + n * (half_depth + 200)
            look_at(cam, eye, Vector((c[0], c[1], size[2] / 2)))
        else:
            dist = half_depth + max(width * 0.75, size[2] * 1.6, 25)
            eye = Vector((c[0], c[1], 1.7)) + n * dist
            cam.data.angle = 2 * math.atan((width * 0.62) / (dist - half_depth))
            cam.data.angle = min(max(cam.data.angle, math.radians(40)), math.radians(80))
            look_at(cam, eye, Vector((c[0], c[1], size[2] * 0.42)))
    elif kind == 'corner':
        b = math.radians(BEARING[arg or 'NW'])
        r = max(size[0], size[1]) * 0.85 + 15
        eye = Vector((c[0] + math.sin(b) * r, c[1] + math.cos(b) * r, 1.7))
        cam.data.angle = math.radians(70)
        look_at(cam, eye, Vector((c[0], c[1], size[2] * 0.35)))
    else:
        raise ValueError('unknown view %r (aerial, street:N, facade:E, corner:NW, or a pose dict)' % view)


def place_pose(cam, pose, zone='ucla'):
    x, y = site_data.geo_to_blender(pose['lat'], pose['lon'], zone)
    cam.location = (x, y, pose.get('height', 2.5))
    cam.rotation_euler = (math.radians(90 + pose.get('pitch', 0.0)), 0.0, -math.radians(pose['heading']))
    cam.data.angle = math.radians(pose.get('fov', 90.0))


def render(objs, out_png, view='aerial', res=(1280, 720), engine='eevee', sun_azimuth=None, sun_elevation=None):
    sc = bpy.context.scene
    from .pipeline import bounds
    # frame on the building, not its grounds (fit: everything)
    lo, hi = bounds(objs if isinstance(view, str) and view.startswith('fit') else objs[:1])
    if sun_azimuth is None and isinstance(view, str) and ':' in view and view.split(':')[0] in ('street', 'facade', 'corner'):
        # light the side being inspected with the same low raking sun (35 deg off its normal)
        side = view.split(':')[1]
        if side in BEARING:
            sun_azimuth = (BEARING[side] + 35) % 360
    setup_lighting(sun_azimuth, sun_elevation)
    ensure_ground(*bounds(objs))
    _engine(sc, engine)
    cam = _camera()
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    if isinstance(view, dict):
        place_pose(cam, view)
    else:
        place_view(cam, view, lo, hi, res[0] / res[1])
    sc.camera = cam
    if out_png.lower().endswith(('.jpg', '.jpeg')):
        sc.render.image_settings.file_format = 'JPEG'
        sc.render.image_settings.quality = 86
    else:
        sc.render.image_settings.file_format = 'PNG'
    sc.render.filepath = out_png
    os.makedirs(os.path.dirname(os.path.abspath(out_png)), exist_ok=True)
    bpy.ops.render.render(write_still=True)
    print('render', out_png)
    return out_png


def _load_rgb(path):
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(h, w, 4)[..., :3]


def _resize(a, w, h):
    ys = (np.arange(h) * a.shape[0] / h).astype(int)
    xs = (np.arange(w) * a.shape[1] / w).astype(int)
    return a[ys][:, xs]


def compare(objs, ref_png, pose, out_png, engine='eevee', width=960, sun_azimuth=None):
    """Render from the reference photo's pose and write [photo | render | 50/50 blend] side by side."""
    img = bpy.data.images.load(ref_png, check_existing=False)
    rw, rh = img.size
    bpy.data.images.remove(img)
    h = int(round(width * rh / rw))
    tmp = out_png[:-4] + '_render.png'
    render(objs, tmp, pose, (width, h), engine, sun_azimuth)
    ref = _resize(_load_rgb(ref_png), width, h)
    ren = _load_rgb(tmp)
    # rendered PNGs come back display-referred already; photos too. Blend in display space.
    out = np.concatenate([ref, ren, 0.5 * ref + 0.5 * ren], axis=1)
    H, W = out.shape[:2]
    oimg = bpy.data.images.new('compare', W, H, alpha=False)
    rgba = np.ones((H, W, 4), dtype=np.float32)
    rgba[..., :3] = np.clip(out, 0, 1)
    oimg.pixels.foreach_set(rgba.ravel())
    oimg.filepath_raw = out_png
    oimg.file_format = 'PNG'
    oimg.save()
    bpy.data.images.remove(oimg)
    print('compare', out_png)
    return out_png
