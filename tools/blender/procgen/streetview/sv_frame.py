"""Cut pinhole frames with exact camera poses out of stitched Street View equirect panoramas.

    uv run --no-project --with numpy --with pillow python tools/blender/refs_tool/sv_frame.py \
        PANO_DIR META_JSON VIEWS_JSON OUT_DIR

Panoramas come from sv_browser.js (svCrawl / svStitch / svSaveMeta in a Maps preview tab).

PANO_DIR holds pano_<id>_z<zoom>.jpg (equirect, image centre = the pano's yaw heading);
META_JSON maps pano id -> {lat, lon, elev, yaw, pitch, roll} (Street View photometa);
VIEWS_JSON is a list of {name, pano, heading | target:[game x, game z], pitch, fov, w, h, note}.
Writes OUT_DIR/<name>.jpg and OUT_DIR/poses.json: a list of ucla_arch --compare poses
{file, lat, lon, heading, pitch, fov, height} plus pano id, game x/z and a note.
"""
import json
import math
import os
import sys

import numpy as np
from PIL import Image

ORIGIN = (34.071, -118.444)
M_LON = 111320 * math.cos(math.radians(ORIGIN[0]))
M_LAT = 110540
CAM_H = 2.5  # Street View camera height above the ground, metres (ucla_arch's default too)
# Pose heights are relative to this ground altitude (photometa elev, m): pass --ref-elev, else the
# camera's own ground is used. Royce Quad is 137.8; the NW service yard is ~10 m lower.
REF_ELEV = None


def game_xz(lat, lon):
    return (lon - ORIGIN[1]) * M_LON, (ORIGIN[0] - lat) * M_LAT


def rot(axis, deg):
    a = math.radians(deg); c, s = math.cos(a), math.sin(a)
    x, y, z = axis
    return np.array([[c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s],
                     [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s],
                     [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)]])


def render(pano, meta, heading, pitch, fov, w, h, tilt=True):
    H, W = pano.shape[:2]
    f = (w / 2) / math.tan(math.radians(fov) / 2)
    xs = (np.arange(w) + 0.5 - w / 2)
    ys = (h / 2 - np.arange(h) - 0.5)
    X, Y = np.meshgrid(xs, ys)
    # camera frame: x right, y up, z forward -> world ENU (e, n, u)
    d = np.stack([X, Y, np.full_like(X, f)], -1)
    d /= np.linalg.norm(d, axis=-1, keepdims=True)
    hd, pt = math.radians(heading), math.radians(pitch)
    fwd = np.array([math.sin(hd) * math.cos(pt), math.cos(hd) * math.cos(pt), math.sin(pt)])
    right = np.array([math.cos(hd), -math.sin(hd), 0.0])
    up = np.cross(right, fwd)
    world = d[..., 0:1] * right + d[..., 1:2] * up + d[..., 2:3] * fwd
    if tilt:
        # undo the vehicle tilt: photometa pitch is 90 for level, roll 0/360 for level
        yaw = meta['yaw']
        p = meta.get('pitch', 90.0) - 90.0
        r = (meta.get('roll', 0.0) + 180.0) % 360.0 - 180.0
        hy = math.radians(yaw)
        fwd_v = np.array([math.sin(hy), math.cos(hy), 0.0])
        right_v = np.array([math.cos(hy), -math.sin(hy), 0.0])
        R = rot(fwd_v, r) @ rot(right_v, p)
        world = world @ R  # world -> pano-sphere frame (R^T applied to row vectors)
    e, n, u = world[..., 0], world[..., 1], world[..., 2]
    az = np.degrees(np.arctan2(e, n))
    el = np.degrees(np.arcsin(np.clip(u, -1, 1)))
    px = (((az - meta['yaw']) / 360.0 + 0.5) % 1.0) * W - 0.5
    py = (90.0 - el) / 180.0 * H - 0.5
    x0 = np.floor(px).astype(int); y0 = np.clip(np.floor(py).astype(int), 0, H - 2)
    fx = (px - x0)[..., None]; fy = np.clip(py - y0, 0, 1)[..., None]
    x0 %= W; x1 = (x0 + 1) % W
    a = pano[y0, x0] * (1 - fx) + pano[y0, x1] * fx
    b = pano[y0 + 1, x0] * (1 - fx) + pano[y0 + 1, x1] * fx
    return (a * (1 - fy) + b * fy).astype(np.uint8)


def main(pano_dir, meta_json, views_json, out_dir):
    meta = json.load(open(meta_json))
    views = json.load(open(views_json))
    os.makedirs(out_dir, exist_ok=True)
    poses_path = os.path.join(out_dir, 'poses.json')
    poses = json.load(open(poses_path)) if os.path.exists(poses_path) else []
    poses = [p for p in poses if p['file'] not in {v['name'] + '.jpg' for v in views}]
    cache = {}
    for v in views:
        pid = v['pano']
        if pid not in cache:
            fn = next(f for f in os.listdir(pano_dir) if f.startswith(f'pano_{pid}_'))
            cache = {pid: np.asarray(Image.open(os.path.join(pano_dir, fn)).convert('RGB')).astype(np.float32)}
        m = meta[pid]
        x, z = game_xz(m['lat'], m['lon'])
        heading = v.get('heading')
        if heading is None:
            tx, tz = v['target']
            heading = round(math.degrees(math.atan2(tx - x, -(tz - z))) % 360, 1)
        w, h = v.get('w', 1600), v.get('h', 1000)
        img = render(cache[pid], m, heading, v.get('pitch', 0.0), v['fov'], w, h)
        Image.fromarray(img).save(os.path.join(out_dir, v['name'] + '.jpg'), quality=88)
        poses.append(dict(
            file=v['name'] + '.jpg', lat=round(m['lat'], 7), lon=round(m['lon'], 7), heading=heading,
            pitch=v.get('pitch', 0.0), fov=v['fov'], height=v.get('height', round(CAM_H + (m['elev'] - REF_ELEV if REF_ELEV is not None else 0.0), 2)),
            pano=pid, date=m.get('date'), x=round(x, 2), z=round(z, 2), w=w, h=h, note=v.get('note', '')))
        print('wrote', v['name'], 'heading', heading)
    poses.sort(key=lambda p: p['file'])
    json.dump(poses, open(poses_path, 'w'), indent=1)


def ortho(pano_path, meta_json, pano_id, p0, p1, v0, v1, ppm, out, cam_h=CAM_H, ground=0.0, grid=1.0):
    """Rectify a vertical wall plane (game xz p0 -> p1, heights v0..v1 m) seen from a pano into a
    metric elevation image (ppm pixels per metre), with a grid every `grid` m for measuring."""
    from PIL import ImageDraw
    m = json.load(open(meta_json))[pano_id]
    pano = np.asarray(Image.open(pano_path).convert('RGB')).astype(np.float32)
    H, W = pano.shape[:2]
    cx, cz = game_xz(m['lat'], m['lon'])
    L = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
    w, h = int(L * ppm), int((v1 - v0) * ppm)
    us = (np.arange(w) + 0.5) / ppm
    vs = v1 - (np.arange(h) + 0.5) / ppm
    U, V = np.meshgrid(us, vs)
    X = p0[0] + (p1[0] - p0[0]) * U / L
    Z = p0[1] + (p1[1] - p0[1]) * U / L
    e, n, u = X - cx, -(Z - cz), V - (ground + cam_h)
    r = np.sqrt(e * e + n * n + u * u)
    d = np.stack([e / r, n / r, u / r], -1)
    p_ = m.get('pitch', 90.0) - 90.0
    rl = (m.get('roll', 0.0) + 180.0) % 360.0 - 180.0
    hy = math.radians(m['yaw'])
    R = rot(np.array([math.sin(hy), math.cos(hy), 0.0]), rl) @ rot(np.array([math.cos(hy), -math.sin(hy), 0.0]), p_)
    d = d @ R
    az = np.degrees(np.arctan2(d[..., 0], d[..., 1]))
    el = np.degrees(np.arcsin(np.clip(d[..., 2], -1, 1)))
    px = ((((az - m['yaw']) / 360.0 + 0.5) % 1.0) * W).astype(int) % W
    py = np.clip(((90.0 - el) / 180.0 * H).astype(int), 0, H - 1)
    img = Image.fromarray(pano[py, px].astype(np.uint8))
    dr = ImageDraw.Draw(img)
    k = 0.0
    while k <= v1 - v0 + 1e-6:
        y = int((v1 - (v0 + k)) * ppm)
        dr.line([(0, y), (w, y)], fill=(0, 255, 255) if round(v0 + k) % 5 == 0 else (0, 120, 160), width=1)
        dr.text((2, y - 10), '%g' % round(v0 + k, 2), fill=(255, 255, 0))
        k += grid
    k = 0.0
    while k <= L:
        x = int(k * ppm)
        dr.line([(x, 0), (x, h)], fill=(255, 0, 255) if round(k) % 5 == 0 else (120, 0, 120), width=1)
        if round(k) % 5 == 0:
            dr.text((x + 2, 2), '%g' % round(k), fill=(255, 255, 0))
        k += grid
    img.save(out, quality=90)
    print('ortho', out, w, h)


if __name__ == '__main__':
    if sys.argv[1] == 'ortho':
        a = sys.argv[2:]
        ortho(a[0], a[1], a[2], tuple(map(float, a[3].split(','))), tuple(map(float, a[4].split(','))),
              float(a[5]), float(a[6]), float(a[7]), a[8], *(float(x) for x in a[9:]))
    else:
        if '--ref-elev' in sys.argv:
            REF_ELEV = float(sys.argv[sys.argv.index('--ref-elev') + 1])
        main(*sys.argv[1:5])
