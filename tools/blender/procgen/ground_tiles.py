"""Cut the campus-wide ground rasters into map tiles, so the game downloads the ground around the player first.

    python3 tools/blender/procgen/ground_tiles.py [sdf] [floors]     (no names: all of them)

Run it after ground_classes.py (whenever ucla.groundsdf.webp or ucla.floors.webp change):
client/tests/world/ground-tiles.test.ts fails while the tiles are older than their source.

Input: client/public/world/ucla.ground.json and the rasters it names.
Output: client/public/world/tiles/<raster>/<col>_<row>.webp, a low-resolution preview where the game shows one,
and the `tiles` entry of ucla.ground.json (registered there like `classes` and `planting`).

The aerial ground image (ucla.ground.webp) is not tiled: where the surface classes exist the ground shader draws
their colours, never the image, and the game does not download it.

Every raster covers the same rectangle (x0, z0, w, h of ucla.ground.json); it is cut on one GRID x GRID grid of
that rectangle, at pixel boundaries round(i * W / GRID), so tile (c, r) of every raster covers the same ground.
All tiles are exact lossless WebP, like their sources.
  - sdf (class edges + stair cut-outs): the preview is the same distance field at 1/PREVIEW, lossy and without
    its alpha channel (decoded as 255: no stair cut-outs, those come only with the real tile);
  - floors (paving material index): no preview (the game starts the texture at 0, which the ground shader draws as
    plain concrete / asphalt); all-zero tiles are not written; `values` lists the materials in each tile.
"""

import hashlib
import json
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
WORLD = os.path.join(REPO, 'client', 'public', 'world')
GRID = 8
PREVIEW = 6             # previews are 1/PREVIEW of the raster's size ...
PREVIEW_QUALITY = 80    # ... and lossy (about 110 KB): they only stand in until the real tile arrives


def sha1(path):
    h = hashlib.sha1()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def edges(n):
    return [int(round(i * n / GRID)) for i in range(GRID + 1)]


def cut(name, src, mode, preview, skip_empty, drop_preview_alpha=False, values=False):
    path = os.path.join(WORLD, src)
    im = Image.open(path)
    im.load()
    if im.mode != mode:
        im = im.convert(mode)
    W, H = im.size
    cols, rows = edges(W), edges(H)
    out_dir = os.path.join(WORLD, 'tiles', name)
    os.makedirs(out_dir, exist_ok=True)
    for f in os.listdir(out_dir):
        if f.endswith('.webp'):
            os.remove(os.path.join(out_dir, f))
    arr = np.asarray(im)
    kb, empty, present = [], [], []
    for r in range(GRID):
        row_kb, row_vals = [], []
        for c in range(GRID):
            box = (cols[c], rows[r], cols[c + 1], rows[r + 1])
            if values:
                v = np.unique(arr[box[1]:box[3], box[0]:box[2], 0])
                row_vals.append([int(x) for x in v if x])
            if skip_empty and not arr[box[1]:box[3], box[0]:box[2]].any():
                empty.append([c, r])
                row_kb.append(0)
                continue
            tile = im.crop(box)
            dst = os.path.join(out_dir, '%d_%d.webp' % (c, r))
            tile.save(dst, lossless=True, exact=True, method=6)
            row_kb.append(round(os.path.getsize(dst) / 1024, 1))
        kb.append(row_kb)
        present.append(row_vals)
    entry = dict(src=src, sha1=sha1(path), px=[W, H], cols=cols, rows=rows, dir='tiles/%s' % name, kb=kb, empty=empty)
    if values:
        entry['values'] = present
    if preview:
        pw, ph = max(1, round(W / PREVIEW)), max(1, round(H / PREVIEW))
        p = im.resize((pw, ph), Image.BOX)
        if drop_preview_alpha:
            p = p.convert('RGB')
        pdst = os.path.join(out_dir, 'preview.webp')
        p.save(pdst, quality=PREVIEW_QUALITY, method=6)
        entry['preview'] = dict(file='tiles/%s/preview.webp' % name, px=[pw, ph], kb=round(os.path.getsize(pdst) / 1024, 1))
    total = sum(sum(r) for r in kb)
    print('%-7s %5dx%-5d -> %d tiles (%d empty), %.0f KB (source %.0f KB)%s' % (
        name, W, H, GRID * GRID - len(empty), len(empty), total, os.path.getsize(path) / 1024,
        ', preview %.0f KB' % entry['preview']['kb'] if preview else ''))
    return entry


def main(only=None):
    gpath = os.path.join(WORLD, 'ucla.ground.json')
    gj = json.load(open(gpath))
    fj = json.load(open(os.path.join(WORLD, 'ucla.floors.json')))
    jobs = dict(
        sdf=lambda: cut('sdf', gj['classes']['sdf'], 'RGBA', preview=True, skip_empty=False, drop_preview_alpha=True),
        # `values`: the paving materials (R) in each tile, so the game fetches a material where it is first needed
        floors=lambda: cut('floors', fj['file'], 'RGB', preview=False, skip_empty=True, values=True),
    )
    old = (gj.get('tiles') or {}).get('rasters', {}) if only else {}
    rasters = {k: (job() if not only or k in only else old[k]) for k, job in jobs.items()}
    gj['tiles'] = dict(grid=[GRID, GRID], rasters=rasters, made='tools/blender/procgen/ground_tiles.py',
                       note='tile (c, r) of every raster covers x0 + c*w/grid .. and z0 + r*h/grid .. of this rectangle')
    json.dump(gj, open(gpath, 'w'), indent=1)


if __name__ == '__main__':
    # optional raster names (sdf, floors): re-cut only those, keep the others' entries
    main(sys.argv[1:] or None)
