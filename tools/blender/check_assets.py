#!/usr/bin/env python3
"""Automated asset check, run after every export (replaces subjective review for mechanical faults).

  python3 tools/blender/check_assets.py                 # every landmark manifest + every prop GLB
  python3 tools/blender/check_assets.py luskin_conference_center parking_8 props/bike/rack_u

Per GLB: KHR_draco_mesh_compression is listed; the <slug>_ao image (when present) is not blank or
constant (mean > 10/255, std > 2); triangle and file-size budgets by kind (prop <= 1.5k tris / 0.25 MB,
parking_* <= 25k tris / 3 MB, other landmarks <= 120k tris / 6 MB).
Per manifest: solids and ramps finite and well formed, inside the building footprint's bounding box
grown by MARGIN metres (grounds), and no solid inside a protected street corridor (Strathmore Place,
including sidewalks: road width / 2 + SIDEWALK). Exit code 1 if anything fails.
"""

import glob
import io
import json
import math
import os
import struct
import sys

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
MODELS = os.path.join(REPO, 'client', 'public', 'models')
MANIFESTS = os.path.join(REPO, 'client', 'src', 'world', 'landmarks')
MARGIN = 40.0
SIDEWALK = 2.5
CORRIDORS = ('Strathmore Place',)


def read_glb(path):
    data = open(path, 'rb').read()
    n = struct.unpack('<I', data[12:16])[0]
    js = json.loads(data[20:20 + n])
    binc = None
    off = 20 + n
    if off < len(data):
        bl = struct.unpack('<I', data[off:off + 4])[0]
        binc = data[off + 8:off + 8 + bl]
    return js, binc, len(data)


def triangles(js):
    t = 0
    for m in js.get('meshes', []):
        for p in m['primitives']:
            if p.get('mode', 4) != 4:
                continue
            if 'indices' in p:
                t += js['accessors'][p['indices']]['count'] // 3
            else:
                t += js['accessors'][p['attributes']['POSITION']]['count'] // 3
    return t


def ao_stats(js, binc):
    imgs = js.get('images', [])
    for im in imgs:
        if (im.get('name') or '').endswith('_ao') and 'bufferView' in im and binc is not None:
            bv = js['bufferViews'][im['bufferView']]
            raw = binc[bv.get('byteOffset', 0):bv.get('byteOffset', 0) + bv['byteLength']]
            from PIL import Image
            import numpy as np
            a = np.asarray(Image.open(io.BytesIO(raw)).convert('L'), dtype=float)
            return im['name'], float(a.mean()), float(a.std())
    return None


def seg_rect_dist(p, q, rect):
    """Distance between segment pq and an axis-aligned rectangle (0 if they touch)."""
    x0, x1, z0, z1 = rect
    def inside(pt):
        return x0 <= pt[0] <= x1 and z0 <= pt[1] <= z1
    if inside(p) or inside(q):
        return 0.0
    corners = [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]
    edges = list(zip(corners, corners[1:] + corners[:1]))

    def ss(a, b, c, d):
        def orient(u, v, w):
            return (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0])
        o1, o2, o3, o4 = orient(a, b, c), orient(a, b, d), orient(c, d, a), orient(c, d, b)
        if o1 * o2 < 0 and o3 * o4 < 0:
            return 0.0
        def pd(pt, u, v):
            dx, dz = v[0] - u[0], v[1] - u[1]
            L = dx * dx + dz * dz
            t = 0 if L == 0 else max(0, min(1, ((pt[0] - u[0]) * dx + (pt[1] - u[1]) * dz) / L))
            return math.hypot(pt[0] - u[0] - t * dx, pt[1] - u[1] - t * dz)
        return min(pd(a, c, d), pd(b, c, d), pd(c, a, b), pd(d, a, b))
    return min(ss(p, q, c, d) for c, d in edges)


def main(args):
    worlds = {}

    def zone(z):
        if z not in worlds:
            w = json.load(open(os.path.join(REPO, 'client', 'public', 'world', z + '.json')))
            worlds[z] = ({b['id']: b for b in w['buildings']},
                         [r for r in w['roads'] + w['paths'] if (r.get('name') or '') in CORRIDORS])
        return worlds[z]
    fails = 0
    targets = []
    if args:
        for a in args:
            targets.append(a)
    else:
        targets = sorted(os.path.basename(p)[:-5] for p in glob.glob(os.path.join(MANIFESTS, '*.json')))
        targets += sorted('props/' + os.path.relpath(p, os.path.join(MODELS, 'props'))[:-4]
                          for p in glob.glob(os.path.join(MODELS, 'props', '**', '*.glb'), recursive=True))
    for name in targets:
        prop = name.startswith('props/')
        glb = os.path.join(MODELS, name + '.glb')
        problems, info = [], []
        if not os.path.exists(glb):
            print('FAIL %-40s missing %s' % (name, glb)); fails += 1; continue
        js, binc, size = read_glb(glb)
        tris = triangles(js)
        mb = size / 1e6
        info.append('%d tris, %.2f MB' % (tris, mb))
        if 'KHR_draco_mesh_compression' not in js.get('extensionsUsed', []):
            problems.append('no KHR_draco_mesh_compression (run draco_glb.cjs)')
        lim_t, lim_mb = (1500, 0.25) if prop else (25000, 3.0) if name.startswith('parking_') else (120000, 6.0)
        if tris > lim_t:
            problems.append('triangles %d > %d' % (tris, lim_t))
        if mb > lim_mb:
            problems.append('size %.2f MB > %.2f' % (mb, lim_mb))
        ao = ao_stats(js, binc)
        if ao:
            info.append('AO mean %.0f std %.0f' % (ao[1], ao[2]))
            if ao[1] < 10 or ao[2] < 2:
                problems.append('AO image %s blank/constant' % ao[0])
        else:
            problems.append('no embedded *_ao image')
        if not prop:
            man = json.load(open(os.path.join(MANIFESTS, name + '.json')))
            bld, corridors = zone(man.get('zone', 'ucla'))
            b = bld.get(man.get('buildingId'))
            bb = None
            if b:
                xs = [p[0] for p in b['footprint']]; zs = [p[1] for p in b['footprint']]
                bb = (min(xs) - MARGIN, max(xs) + MARGIN, min(zs) - MARGIN, max(zs) + MARGIN)
            elif man.get('buildingId'):
                problems.append('buildingId %s not in %s.json (model will not show)' % (man['buildingId'], man.get('zone')))
            for s in man.get('solids', []):
                if len(s) != 5 or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in s) or s[0] >= s[1] or s[2] >= s[3]:
                    problems.append('bad solid %s' % (s,)); continue
                if bb and (s[0] < bb[0] or s[1] > bb[1] or s[2] < bb[2] or s[3] > bb[3]):
                    problems.append('solid %s outside footprint bounds' % (s,))
                for r in corridors:
                    pts = r['points']
                    for p, q in zip(pts, pts[1:]):
                        if seg_rect_dist(p, q, s[:4]) < r['width'] / 2 + SIDEWALK:
                            problems.append('solid %s blocks %s (%s)' % (s, r.get('name'), r['id'])); break
            for r in man.get('ramps', []):
                vals = [r.get(k) for k in ('x0', 'x1', 'z0', 'z1', 'a0', 'a1', 'h0', 'h1')]
                if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in vals) or r['x0'] >= r['x1'] or r['z0'] >= r['z1'] or r.get('axis') not in ('x', 'z'):
                    problems.append('bad ramp %s' % (r,)); continue
                if bb and (r['x0'] < bb[0] or r['x1'] > bb[1] or r['z0'] < bb[2] or r['z1'] > bb[3]):
                    problems.append('ramp outside footprint bounds %s' % (r,))
            info.append('%d solids, %d ramps' % (len(man.get('solids', [])), len(man.get('ramps', []))))
        status = 'FAIL' if problems else 'ok  '
        fails += bool(problems)
        print('%s %-40s %s' % (status, name, '; '.join(info)))
        for p in problems[:12]:
            print('       - ' + p)
        if len(problems) > 12:
            print('       - ... %d more' % (len(problems) - 12))
    print('%d of %d failed' % (fails, len(targets)))
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
