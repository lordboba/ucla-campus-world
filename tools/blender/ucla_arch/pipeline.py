"""Acc -> Blender meshes -> AO bake -> Draco GLB + landmark manifest (extracted from powell.py)."""

import json
import math
import os
import time

import bmesh
import bpy
import numpy as np
from mathutils import Vector

from . import materials, site_data
from .geom import newell

ZV = np.array((0.0, 0.0, 1.0))
MODELS_DIR = os.path.join(site_data.REPO, 'client', 'public', 'models')
MANIFEST_DIR = os.path.join(site_data.REPO, 'client', 'src', 'world', 'landmarks')


def clear_scene():
    """Remove our data blocks only (objects, meshes, materials, lights, cameras, images), so add-ons
    such as BlenderMCP keep running."""
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
        for item in list(coll):
            coll.remove(item)
    for img in list(bpy.data.images):
        if img.type == 'IMAGE':
            bpy.data.images.remove(img)


def build_mesh(acc):
    """Turn an Acc into a linked mesh object: planar UVs in metres (per material tile size), AO as a
    corner colour attribute, coincident vertices merged."""
    if not acc.F:
        return None
    me = bpy.data.meshes.new(acc.name)
    me.from_pydata(acc.V, [], acc.F)
    names = sorted(set(acc.M))
    for nme in names:
        me.materials.append(materials.make(nme))
    idx = {m: i for i, m in enumerate(names)}
    me.polygons.foreach_set('material_index', [idx[m] for m in acc.M])
    V = np.array(acc.V)
    uvs = np.zeros((len(acc.V), 2))
    cols = np.ones((len(acc.V), 4))
    for fi, f in enumerate(acc.F):
        ids = list(f)
        cols[ids, :3] = np.array(acc.AO[fi])[:, None]
        if fi in acc.UV:
            uvs[ids] = np.array(acc.UV[fi])
            continue
        p = V[ids]
        n = np.array(newell([Vector(x) for x in p]))
        n /= np.linalg.norm(n)
        if abs(n[2]) > 0.97:
            u = np.array((1.0, 0.0, 0.0)); v = np.array((0.0, 1.0, 0.0))
        else:
            u = np.cross(ZV, n); u /= np.linalg.norm(u); v = np.cross(n, u)
        tu, tv = materials.tile(acc.M[fi])
        uvs[ids, 0] = p @ u / tu
        uvs[ids, 1] = p @ v / tv
    loop_v = np.zeros(len(me.loops), dtype=np.int32)
    me.loops.foreach_get('vertex_index', loop_v)
    uvl = me.uv_layers.new(name='UVMap')
    uvl.data.foreach_set('uv', uvs[loop_v].ravel())
    ca = me.color_attributes.new('AO', 'FLOAT_COLOR', 'CORNER')
    ca.data.foreach_set('color', cols[loop_v].ravel().astype(np.float32))
    me.color_attributes.active_color = ca
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bm.to_mesh(me)
    bm.free()
    me.update()
    ob = bpy.data.objects.new(acc.name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def build_objects(b):
    t0 = time.time()
    objs = [o for o in (build_mesh(b.B), build_mesh(b.G)) if o is not None]
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs)
    print('meshes: %d triangles, %.1fs' % (tris, time.time() - t0))
    return objs


def bounds(objs):
    pts = np.array([o.matrix_world @ v.co for o in objs for v in o.data.vertices])
    return pts.min(axis=0), pts.max(axis=0)


def bake_ao(objs, name, size=4096, samples=96, distance=4.0):
    """Cycles AO into a lightmap atlas (second UV set), wired into every material as the glTF
    occlusion input so it exports as occlusionTexture (three.js aoMap)."""
    t0 = time.time()
    sc = bpy.context.scene
    vl = bpy.context.view_layer
    lo, hi = bounds(objs)
    pad = 40.0
    gme = bpy.data.meshes.new('ao_ground')
    gme.from_pydata([(lo[0] - pad, lo[1] - pad, -0.01), (hi[0] + pad, lo[1] - pad, -0.01),
                     (hi[0] + pad, hi[1] + pad, -0.01), (lo[0] - pad, hi[1] + pad, -0.01)], [], [(0, 1, 2, 3)])
    ground = bpy.data.objects.new('ao_ground', gme)
    sc.collection.objects.link(ground)
    for o in objs:
        lm = o.data.uv_layers.new(name='Lightmap')
        o.data.uv_layers['UVMap'].active_render = True
        o.data.uv_layers.active = lm
    for o in sc.objects:
        o.select_set(o in objs)
    vl.objects.active = objs[0]
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.0015, area_weight=0.0,
                             correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    img = bpy.data.images.new(name + '_ao', size, size, alpha=False)
    img.colorspace_settings.name = 'Non-Color'
    group = bpy.data.node_groups.get('glTF Material Output') or bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
    if 'Occlusion' not in [i.name for i in group.interface.items_tree]:
        group.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    used = {m for o in objs for m in o.data.materials}
    for m in used:
        nt = m.node_tree
        uvn = nt.nodes.new('ShaderNodeUVMap'); uvn.uv_map = 'Lightmap'; uvn.location = (-900, -500)
        tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = img; tn.location = (-700, -500)
        nt.links.new(uvn.outputs['UV'], tn.inputs['Vector'])
        sep = nt.nodes.new('ShaderNodeSeparateColor'); sep.location = (-450, -500)
        nt.links.new(tn.outputs['Color'], sep.inputs['Color'])
        gn = nt.nodes.new('ShaderNodeGroup'); gn.node_tree = group; gn.location = (-250, -500)
        nt.links.new(sep.outputs['Red'], gn.inputs['Occlusion'])
        nt.nodes.active = tn
    prev_engine = sc.render.engine
    sc.render.engine = 'CYCLES'
    try:
        cp = bpy.context.preferences.addons['cycles'].preferences
        cp.compute_device_type = 'METAL'
        cp.get_devices()
        for dev in cp.devices:
            dev.use = True
        sc.cycles.device = 'GPU'
    except Exception as e:
        print('cycles GPU unavailable, using CPU:', e)
    sc.cycles.samples = samples
    if sc.world is None:
        sc.world = bpy.data.worlds.new('World')
    sc.world.light_settings.distance = distance
    bpy.ops.object.bake(type='AO', margin=6, margin_type='EXTEND', target='IMAGE_TEXTURES')
    px = np.empty(size * size * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    a = px.reshape(size, size, 4)[..., 0]
    blur = sum(np.roll(np.roll(a, dy, 0), dx, 1) for dy in (-1, 0, 1) for dx in (-1, 0, 1)) / 9.0
    a = np.clip(0.18 + 0.82 * blur, 0, 1)
    px4 = np.repeat(a[..., None], 4, axis=2); px4[..., 3] = 1.0
    img.pixels.foreach_set(px4.ravel())
    img.filepath_raw = os.path.join(bpy.app.tempdir or '/tmp', name + '_ao.png'); img.file_format = 'PNG'; img.save()
    sc.render.engine = prev_engine
    bpy.data.objects.remove(ground)
    print('ao baked %dpx in %.1fs' % (size, time.time() - t0))


def export_glb(objs, path, baked_ao=True):
    t0 = time.time()
    for o in bpy.context.scene.objects:
        o.select_set(o in objs)
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
        export_image_format='WEBP', export_image_quality=80,
        export_vertex_color=('NONE' if baked_ao else 'ACTIVE'), export_all_vertex_colors=False,
        export_materials='EXPORT', export_cameras=False, export_lights=False,
        # Draco: 16-bit positions/UVs keep ~3 mm precision across the site (UVs are world-space metres)
        export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
        export_draco_position_quantization=16, export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=16)
    mb = os.path.getsize(path) / 1e6
    print('exported %s (%.2f MB) in %.1fs' % (path, mb, time.time() - t0))
    return mb


def write_manifest(b, glb_name, stats):
    """client/src/world/landmarks/<slug>.json: picked up by the game's landmark registry."""
    os.makedirs(MANIFEST_DIR, exist_ok=True)
    m = dict(slug=b.slug, name=b.name, zone=b.zone, buildingId=b.osm.get('id') if b.osm else None,
             url='models/' + glb_name, solids=b.solids, ramps=b.ramps, stats=stats)
    path = os.path.join(MANIFEST_DIR, b.slug + '.json')
    lines = ['{']
    keys = list(m)
    for i, k in enumerate(keys):
        v = m[k]
        comma = ',' if i < len(keys) - 1 else ''
        if isinstance(v, list):
            items = [json.dumps(x, separators=(', ', ': ')) for x in v]
            body = ('\n' + ',\n'.join('    ' + x for x in items) + '\n  ') if items else ''
            lines.append('  %s: [%s]%s' % (json.dumps(k), body, comma))
        else:
            lines.append('  %s: %s%s' % (json.dumps(k), json.dumps(v), comma))
    lines.append('}')
    with open(path, 'w') as f:
        f.write('\n'.join(lines) + '\n')
    print('manifest', path)
    return path
