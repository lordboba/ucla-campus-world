"""Contact sheets of candidate photos for a person (or agent) to mark which ones show the building.

    python procgen/review_sheets.py OUT_DIR [--per-sheet 30]

Each tile is labelled 'B<n>.<k>' (building number, photo number) with the building name; the
index goes to OUT_DIR/review_index.json. Record the verdicts in data/procgen/photos/review.json as
{"<slug>": {"keep": ["<photo id>", ...], "style": "<style>", "notes": "..."}}.
"""

import argparse
import json
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
PHOTOS = os.path.join(REPO, 'data', 'procgen', 'photos')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--per-sheet', type=int, default=30)
    a = ap.parse_args()
    sel = json.load(open(os.path.join(REPO, 'data', 'procgen', 'campus.json')))
    items = []
    n = 0
    for s in sel:
        pj = os.path.join(PHOTOS, s['slug'], 'poses.json')
        poses = json.load(open(pj)) if os.path.exists(pj) else []
        if not poses:
            continue
        n += 1
        for k, p in enumerate(poses, 1):
            items.append(dict(tag='B%d.%d' % (n, k), slug=s['slug'], name=s['name'], photo=os.path.splitext(p['file'])[0],
                              path=os.path.join(PHOTOS, s['slug'], p['file'])))
    os.makedirs(a.out, exist_ok=True)
    T = 300
    cols = 6
    for i in range(0, len(items), a.per_sheet):
        chunk = items[i:i + a.per_sheet]
        rows = (len(chunk) + cols - 1) // cols
        sheet = Image.new('RGB', (cols * T, rows * (T + 18)), 'white')
        d = ImageDraw.Draw(sheet)
        for j, it in enumerate(chunk):
            im = Image.open(it['path']).convert('RGB')
            im.thumbnail((T, T))
            x, y = (j % cols) * T, (j // cols) * (T + 18)
            sheet.paste(im, (x + (T - im.width) // 2, y + 18))
            d.text((x + 3, y + 3), '%s %s' % (it['tag'], it['name'][:34]), fill='black')
        sheet.save(os.path.join(a.out, 'review_%02d.jpg' % (i // a.per_sheet + 1)), quality=80)
    with open(os.path.join(a.out, 'review_index.json'), 'w') as f:
        json.dump(items, f, indent=1)
    print('%d photos of %d buildings on %d sheets' % (len(items), n, (len(items) + a.per_sheet - 1) // a.per_sheet))


if __name__ == '__main__':
    main()
