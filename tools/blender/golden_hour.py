"""Golden-hour lighting rig shared by the Blender previews and the game.

The game (client/src/world/sky.ts) mirrors these values exactly:
  * sun: azimuth / elevation / strength / colour below (Blender sun strength = irradiance,
    which is what a three.js DirectionalLight intensity means too)
  * sky: this world rendered to an equirectangular HDR (client/public/env/sky.hdr), used in
    the game as both the background and the image-based light
  * colour: AgX with the "Punchy" look and the exposure below

Run inside Blender (BlenderMCP execute_code or blender -b -P). With OUT_HDR set it also
renders the world to that file; with GOBO=True it adds the dappled-canopy shadow plane used
for hero previews (the game uses its real trees instead).
"""

import math
import os

import bpy
import numpy as np
from mathutils import Vector

SUN_AZIMUTH = 303.0      # degrees clockwise from north (WNW: a summer evening sun)
SUN_ELEVATION = 13.0     # degrees
SUN_STRENGTH = 11.0      # W/m^2 == three.js DirectionalLight intensity
SUN_COLOR = (1.0, 0.70, 0.45)  # linear RGB
SKY_STRENGTH = 0.11      # Nishita background strength
EXPOSURE = 0.15          # EV, AgX - Punchy
GROUND_ALBEDO = (0.22, 0.30, 0.16)  # linear; lawns + paving, for the lower half of the HDR

OUT_HDR = globals().get('OUT_HDR')
GOBO = globals().get('GOBO', False)

sc = bpy.context.scene
az, el = math.radians(SUN_AZIMUTH), math.radians(SUN_ELEVATION)
SUN_DIR = Vector((math.sin(az) * math.cos(el), math.cos(az) * math.cos(el), math.sin(el)))  # towards the sun

# --- world: physical sky without a sun disc (the sun is the light below) ---------------------
w = sc.world or bpy.data.worlds.new('World')
sc.world = w
w.use_nodes = True
nt = w.node_tree
nt.nodes.clear()
sky = nt.nodes.new('ShaderNodeTexSky')
for t in ('NISHITA', 'MULTIPLE_SCATTERING', 'SINGLE_SCATTERING'):
    try:
        sky.sky_type = t
        break
    except TypeError:
        pass
sky.sun_elevation = el
sky.sun_rotation = math.atan2(SUN_DIR.x, SUN_DIR.y)
sky.sun_disc = False
for attr, val in (('air_density', 1.4), ('dust_density', 2.0)):
    try:
        setattr(sky, attr, val)
    except Exception:
        pass
bg = nt.nodes.new('ShaderNodeBackground')
bg.inputs['Strength'].default_value = SKY_STRENGTH
out = nt.nodes.new('ShaderNodeOutputWorld')
nt.links.new(sky.outputs['Color'], bg.inputs['Color'])
nt.links.new(bg.outputs['Background'], out.inputs['Surface'])

# --- sun ----------------------------------------------------------------------------------------
sun = bpy.data.objects.get('preview_sun')
if sun is None:
    sun = bpy.data.objects.new('preview_sun', bpy.data.lights.new('preview_sun', 'SUN'))
    sc.collection.objects.link(sun)
sun.data.energy = SUN_STRENGTH
sun.data.angle = math.radians(0.5)
sun.data.color = SUN_COLOR
sun.rotation_euler = (-SUN_DIR).to_track_quat('-Z', 'Y').to_euler()

# --- render / colour management -----------------------------------------------------------------
ee = sc.eevee
for attr, val in (('use_shadows', True), ('use_raytracing', True), ('fast_gi_method', 'GLOBAL_ILLUMINATION'),
                  ('shadow_ray_count', 3), ('shadow_step_count', 12)):
    try:
        setattr(ee, attr, val)
    except Exception:
        pass
sc.view_settings.view_transform = 'AgX'
sc.view_settings.look = 'AgX - Punchy'
sc.view_settings.exposure = EXPOSURE

# --- optional canopy gobo for hero previews --------------------------------------------------------
g = bpy.data.objects.get('preview_gobo')
if g is not None:
    g.hide_render = g.hide_viewport = not GOBO
if GOBO and g is None:
    print('golden_hour: GOBO requested but preview_gobo does not exist; skipping')


def export_sky(path, width=1024):
    """Render the world to an equirectangular HDR (centre = east, three.js convention) and fill the
    lower hemisphere with sunlit-ground radiance so the image-based light includes ground bounce."""
    hidden = {o: o.hide_render for o in sc.objects}
    for o in sc.objects:
        o.hide_render = True
    cam = bpy.data.objects.new('sky_cam', bpy.data.cameras.new('sky_cam'))
    sc.collection.objects.link(cam)
    cam.data.type = 'PANO'
    try:
        cam.data.panorama_type = 'EQUIRECTANGULAR'
    except Exception:
        cam.data.cycles.panorama_type = 'EQUIRECTANGULAR'
    cam.location = (0, 0, 2)
    cam.rotation_euler = (math.radians(90), 0, math.radians(-90))  # look east
    prev = (sc.camera, sc.render.engine, sc.render.resolution_x, sc.render.resolution_y,
            sc.render.resolution_percentage, sc.render.filepath, sc.render.image_settings.file_format)
    sc.camera = cam
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = 16
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = width, width // 2, 100
    tmp = os.path.join(bpy.app.tempdir or '/tmp', 'sky_raw.exr')
    sc.render.image_settings.file_format = 'OPEN_EXR'
    sc.render.filepath = tmp
    bpy.ops.render.render(write_still=True)
    (sc.camera, sc.render.engine, sc.render.resolution_x, sc.render.resolution_y,
     sc.render.resolution_percentage, sc.render.filepath, sc.render.image_settings.file_format) = prev
    bpy.data.objects.remove(cam)
    for o, h in hidden.items():
        o.hide_render = h

    img = bpy.data.images.load(tmp, check_existing=False)
    W, H = img.size
    px = np.empty(W * H * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(H, W, 4)  # row 0 = bottom (nadir)
    lat = ((np.arange(H) + 0.5) / H - 0.5) * math.pi
    # irradiance on an upward-facing surface from the sky half: E = sum L cos(theta) dOmega
    dom = (2 * math.pi / W) * (math.pi / H) * np.cos(lat)
    upper = lat > 0
    e_sky_up = (px[upper, :, :3] * (np.sin(lat[upper]) * dom[upper])[:, None, None]).sum(axis=(0, 1))
    e_sun_ground = SUN_STRENGTH * math.sin(el) * np.array(SUN_COLOR)
    l_ground = np.array(GROUND_ALBEDO) * (e_sky_up + e_sun_ground) / math.pi
    lower = lat < 0
    # blend into the horizon over a few degrees so there is no seam
    t = np.clip(-lat / math.radians(4), 0, 1)[:, None, None]
    px[lower, :, :3] = (px[lower, :, :3] * (1 - t[lower]) + l_ground * t[lower])
    img.pixels.foreach_set(px.ravel())
    img.filepath_raw = path
    img.file_format = 'HDR'
    img.save()
    bpy.data.images.remove(img)
    print('sky: E_sky_up=%s E_sun_ground=%s ground radiance=%s' % (np.round(e_sky_up, 4), np.round(e_sun_ground, 4), np.round(l_ground, 4)))
    print('sky: shadowed/lit ground ratio %.3f' % float((e_sky_up / (e_sky_up + e_sun_ground)).mean()))
    print('wrote', path, os.path.getsize(path) // 1024, 'KB')


if OUT_HDR:
    os.makedirs(os.path.dirname(OUT_HDR), exist_ok=True)
    export_sky(OUT_HDR)
print('golden hour rig set: sun az %.0f el %.0f strength %.1f' % (SUN_AZIMUTH, SUN_ELEVATION, SUN_STRENGTH))
