"""Blender-side runner for the ucla_arch kit. Use the `tools/blender/arch` wrapper instead of calling
this directly:  blender -b --factory-startup -P tools/blender/arch_run.py -- build SPEC [options]
"""

import argparse
import json
import os
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

T0 = time.time()


def split_views(text):
    """'aerial,cam:1,2,3>4,5,6@50,street:N' -> views; a cam: view swallows its six coordinates."""
    out, parts = [], [p for p in text.replace(';', ',').split(',') if p.strip()]
    while parts:
        p = parts.pop(0).strip()
        if p.startswith('cam:'):
            while p.count(',') < 4 and parts:
                p += ',' + parts.pop(0).strip()
        out.append(p)
    return out


def main(argv):
    ap = argparse.ArgumentParser(prog='arch build')
    ap.add_argument('cmd', choices=['build'])
    ap.add_argument('spec')
    ap.add_argument('--views', default='', help='comma list: aerial, aerial:NE, street:N, facade:E, corner:NW')
    ap.add_argument('--compare', default=None, help='poses.json: [{"file", "lat", "lon", "heading", "pitch", "fov"}]')
    ap.add_argument('--only', default=None, help='with --compare: comma list of ref file names to use')
    ap.add_argument('--export', action='store_true', help='bake AO, write the Draco GLB and the landmark manifest')
    ap.add_argument('--no-ao', action='store_true')
    ap.add_argument('--ao-size', type=int, default=4096)
    ap.add_argument('--ao-samples', type=int, default=96)
    ap.add_argument('--engine', default='eevee', choices=['eevee', 'cycles'])
    ap.add_argument('--res', default='1280x720')
    ap.add_argument('--sun-az', type=float, default=None, help='override sun azimuth (deg from north) for renders')
    ap.add_argument('--sun-el', type=float, default=None)
    ap.add_argument('--out', default=None, help='render output dir (default tools/blender/.out/<slug>)')
    ap.add_argument('--blend', action='store_true', help='also save a .blend of the result next to the renders')
    a = ap.parse_args(argv)

    import bpy  # noqa: F401
    from ucla_arch import building as building_mod, pipeline, render

    pipeline.clear_scene()
    spec = os.path.abspath(a.spec)
    g = {'__name__': 'spec', '__file__': spec}
    with open(spec) as f:
        exec(compile(f.read(), spec, 'exec'), g)
    b = building_mod.current()
    if b is None:
        raise SystemExit('spec %s did not create a Building' % spec)
    t_geom = time.time() - T0
    print(b.summary())
    objs = pipeline.build_objects(b)
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs)
    out_dir = a.out or os.path.join(HERE, '.out', b.slug)
    os.makedirs(out_dir, exist_ok=True)
    res = tuple(int(x) for x in a.res.split('x'))
    result = dict(slug=b.slug, triangles=tris, solids=len(b.solids), ramps=len(b.ramps),
                  warnings=b.summary().split('\n')[1:], renders=[], compares=[], geometry_s=round(t_geom, 1))
    for v in split_views(a.views):
        p = os.path.join(out_dir, v.replace(':', '_') + '.png')
        render.render(objs, p, v, res, a.engine, a.sun_az, a.sun_el)
        result['renders'].append(p)
    if a.compare:
        with open(a.compare) as f:
            poses = json.load(f)
        if isinstance(poses, dict):
            poses = [dict(file=k, **v) for k, v in poses.items()]
        only = set(a.only.split(',')) if a.only else None
        for pose in poses:
            if only and pose['file'] not in only and os.path.basename(pose['file']) not in only:
                continue
            ref = pose['file'] if os.path.isabs(pose['file']) else os.path.join(os.path.dirname(os.path.abspath(a.compare)), pose['file'])
            p = os.path.join(out_dir, 'cmp_' + os.path.splitext(os.path.basename(ref))[0] + '.png')
            render.compare(objs, ref, pose, p, a.engine, sun_azimuth=a.sun_az)
            result['compares'].append(p)
    if a.blend:
        p = os.path.join(out_dir, b.slug + '.blend')
        bpy.ops.wm.save_as_mainfile(filepath=p, copy=True)
        result['blend'] = p
    if a.export:
        if not a.no_ao:
            pipeline.bake_ao(objs, b.slug, a.ao_size, a.ao_samples)
        glb = os.path.join(pipeline.MODELS_DIR, b.slug + '.glb')
        mb = pipeline.export_glb(objs, glb, baked_ao=not a.no_ao)
        result['glb'] = glb
        result['glb_mb'] = round(mb, 2)
        result['manifest'] = pipeline.write_manifest(b, b.slug + '.glb', dict(triangles=tris, glb_mb=round(mb, 2)))
    result['total_s'] = round(time.time() - T0, 1)
    print('ARCH_RESULT ' + json.dumps(result))


if __name__ == '__main__':
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    try:
        main(argv)
    except SystemExit:
        raise
    except Exception:
        traceback.print_exc()
        sys.exit(1)
