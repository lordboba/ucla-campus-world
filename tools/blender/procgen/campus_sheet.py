"""Review sheets for the campus batch: aerial render + lidar error map per building, worst first.

    python procgen/campus_sheet.py OUT_DIR [--per-page 24]

Writes OUT_DIR/sheet_01.jpg, ... Each tile: the full model's aerial render (left) and its height
error map against the lidar (right: grey ok, red too high, blue too low, green trees), labelled
with the building, style and score. Sorted worst score first, so the top of the first sheet is the
touch-up queue.
"""

import argparse
import json
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
REPO = os.path.dirname(os.path.dirname(TOOLS))
DATA = os.path.join(REPO, 'data', 'procgen')


def tile(s, W=640, H=260):
    t = Image.new('RGB', (W, H), (24, 24, 24))
    d = ImageDraw.Draw(t)
    r = os.path.join(TOOLS, '.out', 'campus', s['slug'], 'aerial_SW.png')
    if os.path.exists(r):
        im = Image.open(r).convert('RGB'); im.thumbnail((W // 2 + 60, H - 22)); t.paste(im, (0, 22))
    e = os.path.join(DATA, 'issues', s['slug'] + '_err.png')
    if os.path.exists(e):
        im = Image.open(e).convert('RGB'); im.thumbnail((W // 2 - 70, H - 22)); t.paste(im, (W // 2 + 64, 22))
    score = ('%.0f%% within 1 m, %d spots' % (s['within_1m'], s.get('issues', 0))) if 'within_1m' in s else s.get('status', '?')
    d.text((4, 4), '%s  |  %s' % (s['name'][:44], score), fill=(255, 220, 80))
    return t


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--per-page', type=int, default=24)
    a = ap.parse_args()
    sel = json.load(open(os.path.join(DATA, 'campus.json')))
    sel.sort(key=lambda s: s.get('within_1m', -1))
    os.makedirs(a.out, exist_ok=True)
    cols = 3
    for page in range(0, len(sel), a.per_page):
        chunk = sel[page:page + a.per_page]
        tiles = [tile(s) for s in chunk]
        W, H = tiles[0].size
        rows = (len(tiles) + cols - 1) // cols
        sheet = Image.new('RGB', (W * cols, H * rows), (0, 0, 0))
        for i, t in enumerate(tiles):
            sheet.paste(t, ((i % cols) * W, (i // cols) * H))
        p = os.path.join(a.out, 'sheet_%02d.jpg' % (page // a.per_page + 1))
        sheet.save(p, quality=82)
        print(p)


if __name__ == '__main__':
    main()
