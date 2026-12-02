"""Campus-wide batch: select buildings -> lidar massing -> params -> full + far models -> scores.

    python procgen/run_campus.py --laz DIR select              # list what would be built
    python procgen/run_campus.py --laz DIR massing             # lidar for every selected building
    python procgen/run_campus.py params                        # derive_params for every one
    python procgen/run_campus.py export [--jobs 8] [--only SLUG,...]
    python procgen/run_campus.py score  [--jobs 8]
    python procgen/run_campus.py all --laz DIR [--jobs 8]

Selection (first pass, agreed 2026-11-30): named buildings north of Westwood Village (game z < 830)
that are not houses, apartments, shops or hotels, plus UCLA housing (Hill residence halls, courts,
De Neve, Southwest Campus). Fraternities and sororities are left for the house pass. The
hand-built landmarks (Powell, Royce, Haines, Kaplan) and anything with a hand-made manifest are
skipped.

Writes data/procgen/campus.json (the selection with slugs and status) and, per building,
client/public/models/<slug>.glb (full) + <slug>_far.glb (light) and one manifest
client/src/world/landmarks/<slug>.json with farUrl / center / radius for the game's distance LOD.
"""

import argparse
import concurrent.futures as cf
import importlib.util
import json
import math
import os
import re
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
REPO = os.path.dirname(os.path.dirname(TOOLS))
DATA = os.path.join(REPO, 'data', 'procgen')
MANIFESTS = os.path.join(REPO, 'client', 'src', 'world', 'landmarks')
MODELS = os.path.join(REPO, 'client', 'public', 'models')
PY = sys.executable
_s = importlib.util.spec_from_file_location('site_data', os.path.join(TOOLS, 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_s); _s.loader.exec_module(site_data)

SKIP_IDS = {'way/422876626', 'way/422876632', 'way/422876570', 'way/422876575'}  # Powell, Royce, Haines, Kaplan
EXCLUDE_KINDS = {'house', 'apartments', 'retail', 'commercial', 'hotel', 'residential'}
UCLA_HOUSING = re.compile(r'Residential Building|Residential Suites|\bCourt\b|De Neve|Southwest Campus|Court of Sciences|UCLA Guest House')
GREEK = re.compile(r'\b(Alpha|Beta|Gamma|Delta|Epsilon|Zeta|Theta|Kappa|Lambda|Sigma|Phi|Chi|Psi|Omega|Pi|Xi|Nu|Triangle)\b')


def slugify(name):
    s = re.sub(r'[^a-z0-9]+', '_', name.lower()).strip('_')
    return s


def select():
    bs = site_data.zone()['buildings']
    hand = set()
    for f in os.listdir(MANIFESTS):
        if f.endswith('.json'):   # top level only: hand-built landmarks (generated ones are in gen/)
            m = json.load(open(os.path.join(MANIFESTS, f)))
            if not m.get('farUrl') and not m.get('generated'):
                hand.add(m.get('buildingId'))
    out = []
    for b in bs:
        n = b.get('name')
        if not n or b['id'] in SKIP_IDS or b['id'] in hand or b['centroid'][1] >= 830:
            continue
        if GREEK.search(n) and b['kind'] in ('house', 'residential', 'apartments'):
            continue
        if b['kind'] in EXCLUDE_KINDS and not UCLA_HOUSING.search(n):
            continue
        out.append(b)
    names = {}
    for b in out:
        names.setdefault(slugify(b['name']), []).append(b)
    sel = []
    for base, group in names.items():
        for b in group:
            slug = base if len(group) == 1 else '%s_%s' % (base, b['id'].split('/')[1])
            fp = site_data.footprint(b)
            cx, cz = b['centroid']
            r = max(math.hypot(x - cx, -y - cz) for x, y in fp)
            sel.append(dict(id=b['id'], name=b['name'], kind=b['kind'], slug=slug, center=[cx, cz], radius=round(r, 1)))
    sel.sort(key=lambda s: s['slug'])
    return sel


def load_sel():
    return json.load(open(os.path.join(DATA, 'campus.json')))


def save_sel(sel):
    with open(os.path.join(DATA, 'campus.json'), 'w') as f:
        json.dump(sel, f, indent=1)


def cmd_massing(sel, laz, only=None, cell=300.0):
    full = sel
    sel = [s for s in sel if not only or s['slug'] in only]
    sys.path.insert(0, HERE)
    import lidar_massing as LM
    import numpy as np
    cells = {}
    for s in sel:
        cells.setdefault((int(s['center'][0] // cell), int(s['center'][1] // cell)), []).append(s)
    os.makedirs(os.path.join(DATA, 'massing'), exist_ok=True)
    t0 = time.time()
    for k, (key, group) in enumerate(sorted(cells.items()), 1):
        bs = [site_data.find_building(s['id']) for s in group]
        fps = [p for b in bs for p in site_data.footprint(b)]
        X, Y, Z, C, MR = LM.load_points(laz, (min(p[0] for p in fps), max(p[0] for p in fps), min(p[1] for p in fps), max(p[1] for p in fps)))
        for s, b in zip(group, bs):
            try:
                res, img, h = LM.analyse(b, X, Y, Z, C, MR)
            except Exception as e:  # noqa: BLE001
                s['status'] = 'massing failed: %s' % e
                continue
            with open(os.path.join(DATA, 'massing', s['slug'] + '.json'), 'w') as f:
                json.dump(res, f, indent=1)
            img.resize((img.width * 2, img.height * 2)).save(os.path.join(DATA, 'massing', s['slug'] + '_ndsm.png'))
            np.save(os.path.join(DATA, 'massing', s['slug'] + '_ndsm.npy'), h.astype(np.float32))
            s['lidar_h'] = res['height']['p99']
            s['status'] = 'massing'
        print('cell %d/%d: %d buildings, %d points, %.0fs' % (k, len(cells), len(group), len(X), time.time() - t0), flush=True)
    save_sel(full)


def cmd_params(sel, only=None):
    full = sel
    sel = [s for s in sel if not only or s['slug'] in only]
    sys.path.insert(0, HERE)
    import derive_params as D
    os.makedirs(os.path.join(DATA, 'params'), exist_ok=True)
    for s in sel:
        if not os.path.exists(os.path.join(DATA, 'massing', s['slug'] + '.json')):
            continue
        try:
            P = D.derive(s['slug'], os.path.join(DATA, 'massing'))
        except Exception as e:  # noqa: BLE001
            s['status'] = 'params failed: %s' % e
            continue
        with open(os.path.join(DATA, 'params', s['slug'] + '.json'), 'w') as f:
            json.dump(P, f, indent=1)
        s['parts'] = len(P['parts'])
        s['status'] = 'params'
    save_sel(full)
    print('params: %d ok' % sum(1 for s in sel if s.get('status') == 'params'))


def _arch(slug, lod, extra):
    env = dict(os.environ, PROCGEN=os.path.join(DATA, 'params', slug + '.json'), PROCGEN_LOD=lod,
               PROCGEN_SLUG=slug if lod == 'near' else slug + '_far')
    args = [os.path.join(TOOLS, 'arch'), 'build', os.path.join(HERE, 'auto_spec.py'), '--export',
            '--out', os.path.join(TOOLS, '.out', 'campus', slug + ('' if lod == 'near' else '_far'))] + extra
    p = subprocess.run(args, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, cwd=REPO)
    m = re.search(r'ARCH_RESULT (\{.*\})', p.stdout)
    if p.returncode != 0 or not m:
        return None, p.stdout[-1500:]
    return json.loads(m.group(1)), None


def export_one(s):
    t0 = time.time()
    near, err = _arch(s['slug'], 'near', ['--ao-size', '1024', '--ao-samples', '32', '--views', 'aerial:SW', '--res', '640x400'])
    if near is None:
        return s['slug'], dict(status='export failed (near)', error=err)
    far, err = _arch(s['slug'], 'far', ['--no-ao'])
    if far is None:
        return s['slug'], dict(status='export failed (far)', error=err)
    # one manifest: full model + far model + centre/radius for the distance LOD
    fm = os.path.join(MANIFESTS, s['slug'] + '_far.json')
    if os.path.exists(fm):
        os.remove(fm)
    m = json.load(open(os.path.join(MANIFESTS, s['slug'] + '.json')))
    # generated models live apart from the hand-built ones (gen/ folders, git-ignored: 150 MB and
    # rebuilt by this script in a few minutes)
    os.makedirs(os.path.join(MODELS, 'gen'), exist_ok=True)
    os.makedirs(os.path.join(MANIFESTS, 'gen'), exist_ok=True)
    for name in (s['slug'] + '.glb', s['slug'] + '_far.glb'):
        os.replace(os.path.join(MODELS, name), os.path.join(MODELS, 'gen', name))
    m.update(url='models/gen/%s.glb' % s['slug'], farUrl='models/gen/%s_far.glb' % s['slug'], center=s['center'],
             radius=s['radius'], generated=True)
    m['stats'] = dict(near_tris=near['triangles'], near_mb=near.get('glb_mb'), far_tris=far['triangles'], far_mb=far.get('glb_mb'))
    # the model's collision (blocks / ownCollision) is sampled from the drawn model by collision.py, run in Blender
    # after the export (see its docstring); a re-export keeps the previous manifest's until then
    gm = os.path.join(MANIFESTS, 'gen', s['slug'] + '.json')
    if os.path.exists(gm):
        old = json.load(open(gm))
        for k in ('blocks', 'ownCollision'):
            if k in old:
                m[k] = old[k]
    os.remove(os.path.join(MANIFESTS, s['slug'] + '.json'))
    with open(gm, 'w') as f:
        json.dump(m, f, separators=(',', ':'))
        f.write('\n')
    return s['slug'], dict(status='exported', near_tris=near['triangles'], near_mb=near.get('glb_mb'),
                           far_tris=far['triangles'], far_mb=far.get('glb_mb'), export_s=round(time.time() - t0, 1),
                           warnings=len([w for w in near.get('warnings', []) if w.startswith('WARNING')]))


# Generated models that would take a custom model's place: a code-built landmark (client/src/landmarks/supersede.ts
# GLB_RULES steps aside for ANY model matching its building id or slug) - Pauley Pavilion, and Murphy Hall, whose slug
# matches the sculpture garden's /murphy/ rule and would hide it.
KEEP_CUSTOM = {'edwin_w_pauley_pavilion', 'murphy_hall'}


def hand_built_ids():
    """Building ids of the hand-built models (top-level manifests): a generated model never replaces one."""
    ids = set()
    for f in os.listdir(MANIFESTS):
        if f.endswith('.json'):
            ids.add(json.load(open(os.path.join(MANIFESTS, f))).get('buildingId'))
    return ids


def cmd_export(sel, jobs, only=None):
    hand = hand_built_ids()
    skipped = [s['slug'] for s in sel if s.get('id') in hand or s['slug'] in KEEP_CUSTOM]
    if skipped:
        print('export: %d buildings keep their custom model (hand-built or code-built), not exported' % len(skipped))
    todo = [s for s in sel if os.path.exists(os.path.join(DATA, 'params', s['slug'] + '.json'))
            and (not only or s['slug'] in only) and s['slug'] not in skipped]
    by = {s['slug']: s for s in sel}
    t0 = time.time()
    with cf.ThreadPoolExecutor(jobs) as ex:
        for k, (slug, r) in enumerate(ex.map(export_one, todo), 1):
            by[slug].update(r)
            print('[%d/%d %.0fs] %-50s %s' % (k, len(todo), time.time() - t0, slug, r['status'] if 'error' not in r else r['status'] + ': ' + r['error'][-300:].replace('\n', ' | ')), flush=True)
            if k % 10 == 0:
                save_sel(sel)
    save_sel(sel)


def score_one(slug):
    p = subprocess.run([PY, os.path.join(HERE, 'score.py'), slug, '--label', 'campus-v2'], stdout=subprocess.PIPE,
                       stderr=subprocess.STDOUT, text=True)
    m = re.search(r'within1m\s+([\d.]+)%\s+mae ([\d.]+).*issues (\d+)', p.stdout)
    if not m:
        return slug, dict(score_error=p.stdout[-400:])
    return slug, dict(within_1m=float(m.group(1)), mae=float(m.group(2)), issues=int(m.group(3)))


def cmd_score(sel, jobs):
    todo = [s['slug'] for s in sel if s.get('status') == 'exported']
    by = {s['slug']: s for s in sel}
    with cf.ThreadPoolExecutor(jobs) as ex:
        for slug, r in ex.map(score_one, todo):
            by[slug].update(r)
    save_sel(sel)
    ok = [s for s in sel if 'within_1m' in s]
    if ok:
        ok.sort(key=lambda s: s['within_1m'])
        print('scored %d: median within1m %.1f%%, worst: %s' % (
            len(ok), ok[len(ok) // 2]['within_1m'], ', '.join('%s %.0f%%' % (s['slug'], s['within_1m']) for s in ok[:8])))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', choices=['select', 'massing', 'params', 'export', 'score', 'all'])
    ap.add_argument('--laz')
    ap.add_argument('--jobs', type=int, default=8)
    ap.add_argument('--only', default=None)
    a = ap.parse_args()
    only = set(a.only.split(',')) if a.only else None
    if a.cmd in ('select', 'all'):
        sel = select()
        old = {s['slug']: s for s in load_sel()} if os.path.exists(os.path.join(DATA, 'campus.json')) else {}
        for s in sel:
            s.update({k: v for k, v in old.get(s['slug'], {}).items() if k not in s})
        save_sel(sel)
        print('%d buildings selected' % len(sel))
        if a.cmd == 'select':
            for s in sel:
                print('  %-48s %-11s %s' % (s['slug'], s['kind'], s['name']))
            return
    sel = load_sel()
    if a.cmd in ('massing', 'all'):
        cmd_massing(sel, a.laz, only)
        sel = load_sel()
    if a.cmd in ('params', 'all'):
        cmd_params(sel, only)
        sel = load_sel()
    if a.cmd in ('export', 'all'):
        cmd_export(sel, a.jobs, only)
        sel = load_sel()
    if a.cmd in ('score', 'all'):
        cmd_score(sel, a.jobs)


if __name__ == '__main__':
    main()
