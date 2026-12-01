"""Side-by-side sheets (real photo | our render) from photo_compare.py pairs output.

    python procgen/sbs_sheets.py GALLERY_DIR OUT_PREFIX [--per 8]
"""

import argparse
import json
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
DATA = os.path.join(REPO, 'data', 'procgen')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('gallery')
    ap.add_argument('out')
    ap.add_argument('--per', type=int, default=8)
    a = ap.parse_args()
    idx = json.load(open(os.path.join(a.gallery, 'index.json')))
    sel = {s['slug']: s for s in json.load(open(os.path.join(DATA, 'campus.json')))}
    styles = json.load(open(os.path.join(DATA, 'styles.json')))
    W = 1100
    tiles = []
    for b in idx:
        for p in b['pairs']:
            im = Image.open(os.path.join(a.gallery, p['img']))
            im = im.resize((W, int(im.height * W / im.width)))
            t = Image.new('RGB', (W, im.height + 26), 'white')
            t.paste(im, (0, 26))
            s = sel.get(b['slug'], {})
            ImageDraw.Draw(t).text((6, 6), '%s  |  style: %s  |  lidar %s%% within 1 m  |  photo: Mapillary/%s' % (
                b['name'], styles.get(b['slug'], 'guessed'), s.get('within_1m', '?'), p.get('creator') or '?'), fill='black')
            tiles.append(t)
    outs = []
    for k in range(0, len(tiles), a.per):
        ch = tiles[k:k + a.per]
        rows = (len(ch) + 1) // 2
        h = max(t.height for t in ch)
        sh = Image.new('RGB', (W * 2, h * rows), 'white')
        for i, t in enumerate(ch):
            sh.paste(t, ((i % 2) * W, (i // 2) * h))
        p = '%s_%d.jpg' % (a.out, k // a.per + 1)
        sh.save(p, quality=80)
        outs.append(p)
    print(len(tiles), 'pairs ->', ' '.join(outs))


if __name__ == '__main__':
    main()
