"""Contact sheet of derived parts over the lidar height map (for eyeballing derive_params output).

    python procgen/plot_params.py --massing data/procgen/massing --params data/procgen/params --out sheet.png SLUG ...
"""

import argparse
import json
import os

import numpy as np
from PIL import Image, ImageDraw

COLORS = [(230, 80, 60), (60, 160, 230), (240, 200, 40), (120, 220, 90), (200, 90, 220), (250, 140, 40), (40, 220, 200)]


def panel(slug, massing, params, T=520):
    M = json.load(open(os.path.join(massing, slug + '.json')))
    P = json.load(open(os.path.join(params, slug + '.json')))
    h = np.load(os.path.join(massing, slug + '_ndsm.npy'))
    g = M['grid']
    top = max(1.0, float(np.nanpercentile(h, 99.5)))
    img = (np.nan_to_num(np.clip(h / top, 0, 1), nan=0.0) * 200).astype(np.uint8)
    rgb = np.stack([img] * 3, -1)[::-1]
    S = 2
    im = Image.fromarray(rgb).resize((rgb.shape[1] * S, rgb.shape[0] * S), Image.NEAREST)
    d = ImageDraw.Draw(im)

    def px(x, y):
        return ((x - g['x0']) / g['cell'] * S, (g['ny'] - (y - g['y0']) / g['cell']) * S)

    for k, p in enumerate(P['parts']):
        c = COLORS[k % len(COLORS)]
        pts = [px(*q) for q in p['poly']]
        if len(pts) >= 3:
            d.polygon(pts, outline=c, width=3)
            cx = sum(q[0] for q in pts) / len(pts); cy = sum(q[1] for q in pts) / len(pts)
            d.text((cx - 20, cy - 6), '%s %s %.1f' % (p['name'], p['roof'][:4], p['eave']), fill=c)
    im.thumbnail((T, T))
    out = Image.new('RGB', (T, T + 18), 'white')
    out.paste(im, (0, 18))
    ImageDraw.Draw(out).text((3, 3), P['name'], fill='black')
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--massing', required=True)
    ap.add_argument('--params', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('slugs', nargs='+')
    a = ap.parse_args()
    ps = [panel(s, a.massing, a.params) for s in a.slugs]
    cols = min(4, len(ps))
    rows = (len(ps) + cols - 1) // cols
    W, H = ps[0].size
    sheet = Image.new('RGB', (W * cols, H * rows), 'white')
    for i, p in enumerate(ps):
        sheet.paste(p, ((i % cols) * W, (i // cols) * H))
    sheet.save(a.out)


if __name__ == '__main__':
    main()
