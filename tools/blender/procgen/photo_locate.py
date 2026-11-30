"""Pixel in a Mapillary photo -> where it lands on the building (wall edge, u along it, height).

    python procgen/photo_locate.py SLUG IMAGE_ID col:COL ... [row:ROW ...] [--at COL] [--eye 1.6]

col:COL casts the image column onto the (lidar-registered) footprint and prints the wall edge it
hits, the distance and u along that edge. row:ROW gives the height of an image row on the wall hit
by --at COL (default: image centre), assuming a level camera at eye height (phone photos: about
1.6 m; good to ~0.5 m at 20 m). Uses the computed pose and focal length from mapillary/meta.json.
"""

import argparse
import importlib.util
import json
import math
import os

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(HERE))), 'data', 'procgen')
_s = importlib.util.spec_from_file_location('site_data', os.path.join(HERE, '..', 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_s); _s.loader.exec_module(site_data)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('slug'); ap.add_argument('image')
    ap.add_argument('px', nargs='+', help='col:N or row:N (full-resolution pixels)')
    ap.add_argument('--at', type=float, default=None)
    ap.add_argument('--eye', type=float, default=1.6)
    a = ap.parse_args()
    P = json.load(open(os.path.join(DATA, 'params', a.slug + '.json')))
    meta = json.load(open(os.path.join(DATA, 'mapillary', 'meta.json')))
    r = next(m for ms in meta.values() for m in ms if m['id'] == a.image)
    fp = P['footprint']
    f = r['cam'][0] * max(r['w'], r['h']); cx, cy = r['w'] / 2, r['h'] / 2
    print('camera at (%.1f, %.1f) heading %.1f, focal %.0f px' % (r['X'], r['Y'], r['heading'], f))

    def ray(col):
        ang = r['heading'] + math.degrees(math.atan((col - cx) / f))
        d = (math.sin(math.radians(ang)), math.cos(math.radians(ang)))
        best = None
        for i in range(len(fp)):
            p, q = fp[i], fp[(i + 1) % len(fp)]
            ex, ey = q[0] - p[0], q[1] - p[1]
            den = d[0] * ey - d[1] * ex
            if abs(den) < 1e-9:
                continue
            t = ((p[0] - r['X']) * ey - (p[1] - r['Y']) * ex) / den
            s = ((p[0] - r['X']) * d[1] - (p[1] - r['Y']) * d[0]) / den
            if t > 0 and 0 <= s <= 1 and (best is None or t < best[0]):
                best = (t, i, s * math.hypot(ex, ey), (r['X'] + d[0] * t, r['Y'] + d[1] * t), p, q)
        return ang, best

    for item in a.px:
        k, v = item.split(':'); v = float(v)
        if k == 'col':
            ang, b = ray(v)
            if b is None:
                print('col %d: bearing %.1f misses the footprint' % (v, ang)); continue
            print('col %d: bearing %.1f -> edge %d (%s -> %s) at u %.1f, dist %.1f m, point (%.1f, %.1f)' % (
                v, ang, b[1], b[4], b[5], b[2], b[0], b[3][0], b[3][1]))
        else:
            _, b = ray(a.at if a.at is not None else cx)
            print('row %d: height %.1f m (wall at %.1f m)' % (v, a.eye + (cy - v) / f * b[0], b[0]))


if __name__ == '__main__':
    main()
