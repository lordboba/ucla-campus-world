#!/usr/bin/env python3
"""Street View references at exact camera poses, for `arch build --compare`.

  svrefs.py serve [--root data/arch] [--port 8765]
        Local receiver. The Maps tab POSTs frames here (CORS + private-network headers set) and can
        GET /sv.js to load the capture script.
  svrefs.py near PANOS.json X Y [--r 60]
        Panos (from SV.crawl) within r metres of Blender point (X, Y), with the heading to it.
  svrefs.py aim LAT LON X Y [Z]
        Heading and pitch from a pano to a Blender point (X east, Y north, Z up).
  svrefs.py measure FRAME.pose.json W H P0X P0Y P1X P1Y [--h EYE] px,py[:label] ...
        Pixel -> (u along facade p0->p1, height z) for a captured frame: reads heights off a photo.
        Best with level frames (pitch 0); calibrate EYE so the wall base reads z = 0.
  svrefs.py poses data/arch/<slug>/refs
        Merge the per-frame *.pose.json files into refs/poses.json.

In the preview browser (any google.com/maps page; see README.md):
  1. load:     fetch('http://127.0.0.1:8765/sv.js').then(r => r.text()).then(t => (0, eval)(t))
  2. crawl:    SV.crawl(seedPanoId, {s, w, n, e}).then(p => SV.save(8765, 'sv/panos.json', p))
  3. capture:  SV.capture({panoid, dir: '<slug>/refs', views: [{name, heading, pitch, fov}]})
"""

import glob
import http.server
import importlib.util
import json
import math
import os
import sys
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..', '..'))


def site_data():
    spec = importlib.util.spec_from_file_location('site_data', os.path.join(HERE, '..', 'ucla_arch', 'site_data.py'))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def serve(root, port):
    root = os.path.abspath(root)

    class H(http.server.BaseHTTPRequestHandler):
        def cors(self):
            for k, v in (('Access-Control-Allow-Origin', '*'), ('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'),
                         ('Access-Control-Allow-Headers', '*'), ('Access-Control-Allow-Private-Network', 'true')):
                self.send_header(k, v)

        def do_OPTIONS(self):
            self.send_response(204); self.cors(); self.end_headers()

        def do_GET(self):
            # /sv.js (the capture script) or any file under root (e.g. a capture job list)
            rel = urllib.parse.unquote(self.path.split('?')[0]).lstrip('/')
            src = os.path.join(HERE, 'sv.js') if rel == 'sv.js' else os.path.abspath(os.path.join(root, rel))
            if not (rel == 'sv.js' or src.startswith(root + os.sep)) or not os.path.isfile(src):
                self.send_response(404); self.cors(); self.end_headers(); return
            body = open(src, 'rb').read()
            self.send_response(200); self.cors()
            ctype = 'text/javascript' if src.endswith('.js') else 'application/json'
            self.send_header('Content-Type', ctype); self.send_header('Content-Length', str(len(body)))
            self.end_headers(); self.wfile.write(body)

        def do_POST(self):
            rel = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)['p'][0]
            dst = os.path.abspath(os.path.join(root, rel))
            if not dst.startswith(root + os.sep):
                self.send_response(400); self.cors(); self.end_headers(); return
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            with open(dst, 'wb') as f:
                f.write(self.rfile.read(int(self.headers['Content-Length'])))
            print('saved', os.path.relpath(dst, REPO), flush=True)
            self.send_response(200); self.cors(); self.end_headers(); self.wfile.write(b'ok')

        def log_message(self, *a):
            pass

    print('serving %s on 127.0.0.1:%d' % (root, port), flush=True)
    http.server.ThreadingHTTPServer(('127.0.0.1', port), H).serve_forever()


def aim(lat, lon, X, Y, Z=None, height=2.5):
    sd = site_data()
    px, py = sd.geo_to_blender(lat, lon)
    dx, dy = X - px, Y - py
    d = math.hypot(dx, dy)
    heading = math.degrees(math.atan2(dx, dy)) % 360
    pitch = math.degrees(math.atan2((Z if Z is not None else height) - height, d))
    return px, py, d, heading, pitch


def pixel_to_facade(pose, size, p0, p1, px, py, height=None):
    """Intersect the ray through pixel (px, py) of a captured frame with the vertical plane through the
    facade line p0 -> p1 (Blender XY). Returns (u metres along p0 -> p1, z metres above the camera's ground,
    depth metres)."""
    sd = site_data()
    cx, cy = sd.geo_to_blender(pose['lat'], pose['lon'])
    H = pose.get('height', 2.5) if height is None else height
    w, h = size
    D = math.pi / 180
    f = (w / 2) / math.tan(pose['fov'] * D / 2)
    hd, pt = pose['heading'] * D, pose['pitch'] * D
    fwd = (math.sin(hd) * math.cos(pt), math.cos(hd) * math.cos(pt), math.sin(pt))
    rgt = (math.cos(hd), -math.sin(hd), 0.0)
    up = (rgt[1] * fwd[2] - rgt[2] * fwd[1], rgt[2] * fwd[0] - rgt[0] * fwd[2], rgt[0] * fwd[1] - rgt[1] * fwd[0])
    x, y = (px + 0.5 - w / 2) / f, -(py + 0.5 - h / 2) / f
    d = [fwd[k] + x * rgt[k] + y * up[k] for k in range(3)]
    ex, ey = p1[0] - p0[0], p1[1] - p0[1]
    den = d[0] * ey - d[1] * ex
    t = ((p0[0] - cx) * ey - (p0[1] - cy) * ex) / den
    hx, hy = cx + t * d[0] - p0[0], cy + t * d[1] - p0[1]
    L = math.hypot(ex, ey)
    return (hx * ex + hy * ey) / L, H + t * d[2], t * math.hypot(d[0], d[1])


def main(a):
    if not a or a[0] in ('-h', '--help'):
        print(__doc__); return 0
    if a[0] == 'serve':
        root = a[a.index('--root') + 1] if '--root' in a else os.path.join(REPO, 'data', 'arch')
        port = int(a[a.index('--port') + 1]) if '--port' in a else 8765
        serve(root, port)
    elif a[0] == 'near':
        panos = json.load(open(a[1])); X, Y = float(a[2]), float(a[3])
        r = float(a[a.index('--r') + 1]) if '--r' in a else 60
        rows = []
        for p in panos:
            px, py, d, h, _ = aim(p['lat'], p['lon'], X, Y)
            if d <= r:
                rows.append((d, p['id'], px, py, h, p.get('date', '')))
        for d, i, px, py, h, date in sorted(rows):
            print('%5.1f m  %s  at (%7.2f, %7.2f)  heading %5.1f  %s' % (d, i, px, py, h, date))
    elif a[0] == 'aim':
        lat, lon, X, Y = map(float, a[1:5])
        Z = float(a[5]) if len(a) > 5 else None
        px, py, d, h, p = aim(lat, lon, X, Y, Z)
        print('camera at (%.2f, %.2f)  distance %.1f m  heading %.1f  pitch %.1f' % (px, py, d, h, p))
    elif a[0] == 'measure':
        # measure FRAME.pose.json W H P0X P0Y P1X P1Y [--h EYE] px,py[:label] ...
        pose = json.load(open(a[1])); size = (int(a[2]), int(a[3]))
        p0, p1 = (float(a[4]), float(a[5])), (float(a[6]), float(a[7]))
        H = float(a[a.index('--h') + 1]) if '--h' in a else None
        pts = [s for s in a[8:] if ',' in s]
        for s in pts:
            xy, _, label = s.partition(':')
            px, py = map(float, xy.split(','))
            u, z, dep = pixel_to_facade(pose, size, p0, p1, px, py, H)
            print('%-14s px (%6.0f,%6.0f)  u %6.2f m  z %6.2f m  depth %5.1f m' % (label, px, py, u, z, dep))
    elif a[0] == 'poses':
        d = a[1]
        poses = [json.load(open(f)) for f in sorted(glob.glob(os.path.join(d, '*.pose.json')))]
        json.dump(poses, open(os.path.join(d, 'poses.json'), 'w'), indent=1)
        print('%d poses -> %s' % (len(poses), os.path.join(d, 'poses.json')))
    else:
        print(__doc__); return 2
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
