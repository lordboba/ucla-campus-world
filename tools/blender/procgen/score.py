"""Score a generated building against the lidar and list its rough spots.

    python procgen/score.py SLUG [--spec tools/blender/procgen/auto_spec.py] [--model-npy FILE]

1. Runs the spec headless and samples the model's height on the lidar grid (score_run.py), unless
   --model-npy gives a grid already sampled (e.g. from the live Blender after touch-ups).
2. Compares with the lidar nDSM over the footprint plus a 3 m ring (tree cells are ignored):
   - mae / rmse of the height error, and the share of cells within 1 m ("within_1m", the headline);
   - missing mass: lidar sees building (> 2.5 m) where the model has none, and the reverse.
3. Rough spots: connected regions >= 6 m2 where |error| > 1.5 m, each with its area, mean error,
   centre and a suggested fix class, written to data/procgen/issues/<slug>.json with a heat map
   (<slug>_err.png: red = model too high, blue = too low, grey = ok, green = trees).
Appends the headline numbers to data/procgen/scores.jsonl, so each fix shows whether it helped.
"""

import argparse
import datetime
import importlib.util
import json
import os
import subprocess

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
DATA = os.path.join(REPO, 'data', 'procgen')
_spec = importlib.util.spec_from_file_location('site_data', os.path.join(HERE, '..', 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(site_data)
BLENDER = os.environ.get('BLENDER', '/Applications/Blender.app/Contents/MacOS/Blender')


def poly_mask(poly, g):
    xs = g['x0'] + (np.arange(g['nx']) + 0.5) * g['cell']; ys = g['y0'] + (np.arange(g['ny']) + 0.5) * g['cell']
    GX, GY = np.meshgrid(xs, ys)
    inside = np.zeros(GX.shape, bool)
    for i in range(len(poly)):
        (xa, ya), (xb, yb) = poly[i], poly[(i + 1) % len(poly)]
        if ya == yb:
            continue
        inside ^= ((ya > GY) != (yb > GY)) & (GX < xa + (GY - ya) * (xb - xa) / (yb - ya))
    return inside, GX, GY


def classify(err_mean, lidar_h, model_h):
    if model_h < 1.0 and lidar_h > 2.5:
        return 'missing_mass'          # footprint / part outline wrong, or a part the generator dropped
    if lidar_h < 1.0 and model_h > 2.5:
        return 'extra_mass'            # courtyard, passage or outline overshoot
    return 'height' if abs(err_mean) > 0 else 'ok'


def score(slug, spec, model_npy=None, label='', params_slug=None):
    ps = params_slug or slug
    M = json.load(open(os.path.join(DATA, 'massing', ps + '.json')))
    P = json.load(open(os.path.join(DATA, 'params', ps + '.json')))
    g = M['grid']
    if model_npy is None:
        model_npy = os.path.join(DATA, 'issues', slug + '_model.npy')
        os.makedirs(os.path.dirname(model_npy), exist_ok=True)
        env = dict(os.environ, PROCGEN=os.path.join(DATA, 'params', ps + '.json'), PROCGEN_SLUG=slug)
        r = subprocess.run([BLENDER, '-b', '--factory-startup', '--python-exit-code', '1', '-P',
                            os.path.join(HERE, 'score_run.py'), '--', spec, os.path.join(DATA, 'massing', ps + '.json'),
                            model_npy], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        if r.returncode != 0:
            raise SystemExit(r.stdout[-3000:])
    Hm = np.load(model_npy).astype(float)
    Hl = np.load(os.path.join(DATA, 'massing', ps + '_ndsm.npy')).astype(float)
    fp = P.get('footprint') or site_data.footprint(site_data.find_building(P['osm']))
    if P.get('frame') == 'osm':   # the lidar grid is in the lidar frame
        fp = [(x + P['shift'][0], y + P['shift'][1]) for x, y in fp]
    inside, GX, GY = poly_mask(fp, g)
    zone = ndimage.binary_dilation(inside, iterations=int(3 / g['cell']))
    # the ring must not judge the neighbours: drop cells inside any other OSM building (+1 m)
    others = np.zeros_like(inside)
    x1 = g['x0'] + g['nx'] * g['cell']; y1 = g['y0'] + g['ny'] * g['cell']
    sh = P.get('shift', [0, 0])
    for ob in site_data.zone()['buildings']:
        if ob['id'] == P['osm']:
            continue
        fpo = [(x + sh[0], y + sh[1]) for x, y in site_data.footprint(ob)]
        if max(q[0] for q in fpo) < g['x0'] or min(q[0] for q in fpo) > x1 or max(q[1] for q in fpo) < g['y0'] or min(q[1] for q in fpo) > y1:
            continue
        others |= poly_mask(fpo, g)[0]
    zone &= ~ndimage.binary_dilation(others, iterations=2) | inside
    known = np.isfinite(Hl)
    Hl0 = np.where(known, np.clip(Hl, 0, None), 0)
    m = zone & known
    err = np.where(m, Hm - Hl0, 0.0)
    e = err[m]
    res = dict(slug=slug, label=label, time=datetime.datetime.now().isoformat(timespec='seconds'),
               mae=round(float(np.abs(e).mean()), 3), rmse=round(float(np.sqrt((e ** 2).mean())), 3),
               within_1m=round(float((np.abs(e) < 1.0).mean()), 3),
               missing_m2=round(float((m & (Hl0 > 2.5) & (Hm < 1.0)).sum() * g['cell'] ** 2), 1),
               extra_m2=round(float((m & (Hl0 < 1.0) & (Hm > 2.5)).sum() * g['cell'] ** 2), 1))
    # rough spots
    bad = m & (np.abs(err) > 1.5)
    bad = ndimage.binary_opening(bad, iterations=1)
    lab, n = ndimage.label(bad)
    issues = []
    for k in range(1, n + 1):
        r = lab == k
        area = r.sum() * g['cell'] ** 2
        if area < 6:
            continue
        em = float(err[r].mean()); lh = float(Hl0[r].mean()); mh = float(Hm[r].mean())
        issues.append(dict(id='%s#%d' % (slug, len(issues) + 1), area_m2=round(area, 1), err_mean=round(em, 2),
                           lidar_h=round(lh, 2), model_h=round(mh, 2), cls=classify(em, lh, mh),
                           center=[round(float(GX[r].mean()), 1), round(float(GY[r].mean()), 1)],
                           bbox=[round(float(GX[r].min()), 1), round(float(GX[r].max()), 1),
                                 round(float(GY[r].min()), 1), round(float(GY[r].max()), 1)]))
    issues.sort(key=lambda i: -i['area_m2'] * abs(i['err_mean']))
    res['issues'] = len(issues)
    res['issue_m2'] = round(sum(i['area_m2'] for i in issues), 1)
    with open(os.path.join(DATA, 'issues', slug + '.json'), 'w') as f:
        json.dump(dict(score=res, issues=issues), f, indent=1)
    # heat map
    rgb = np.full(err.shape + (3,), 30, np.uint8)
    ok = m & (np.abs(err) <= 1.5)
    rgb[ok] = 140
    hi = m & (err > 1.5); lo = m & (err < -1.5)
    a = np.clip(np.abs(err) / 6, 0.3, 1)
    rgb[hi] = (np.stack([255 * a, 40 * a, 40 * a], -1)[hi]).astype(np.uint8)
    rgb[lo] = (np.stack([40 * a, 90 * a, 255 * a], -1)[lo]).astype(np.uint8)
    rgb[zone & ~known] = [40, 110, 40]
    rgb[inside ^ ndimage.binary_erosion(inside)] = [255, 255, 255]
    im = Image.fromarray(rgb[::-1]).resize((rgb.shape[1] * 2, rgb.shape[0] * 2), Image.NEAREST)
    d = ImageDraw.Draw(im)
    for i in issues[:12]:
        x = (i['center'][0] - g['x0']) / g['cell'] * 2; y = (g['ny'] - (i['center'][1] - g['y0']) / g['cell']) * 2
        d.text((x - 6, y - 6), i['id'].split('#')[1], fill='yellow')
    d.text((4, 4), '%s %s  within1m %.0f%%  mae %.2f  issues %d' % (slug, label, res['within_1m'] * 100, res['mae'], len(issues)), fill='white')
    im.save(os.path.join(DATA, 'issues', slug + '_err.png'))
    with open(os.path.join(DATA, 'scores.jsonl'), 'a') as f:
        f.write(json.dumps(res) + '\n')
    return res, issues


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('slug')
    ap.add_argument('--spec', default=os.path.join(HERE, 'auto_spec.py'))
    ap.add_argument('--model-npy', default=None)
    ap.add_argument('--params-slug', default=None, help='lidar/params slug when it differs from the model slug')
    ap.add_argument('--label', default='')
    a = ap.parse_args()
    res, issues = score(a.slug, a.spec, a.model_npy, a.label, a.params_slug)
    print('SCORE %-44s within1m %5.1f%%  mae %.2f  rmse %.2f  missing %6.1f m2  extra %6.1f m2  issues %d (%.0f m2)' % (
        a.slug + ' ' + a.label, res['within_1m'] * 100, res['mae'], res['rmse'], res['missing_m2'], res['extra_m2'],
        res['issues'], res['issue_m2']))
    for i in issues[:6]:
        print('   %-36s %-12s %6.1f m2  err %+5.1f  (lidar %.1f, model %.1f)  at %s' % (
            i['id'], i['cls'], i['area_m2'], i['err_mean'], i['lidar_h'], i['model_h'], i['center']))


if __name__ == '__main__':
    main()
