"""Haiku swarm over every building with a usable photo: one worker per building, own form file.

    python procgen/swarm.py todo                # data/procgen/swarm/todo.json (photographed, not pilot)
    python procgen/swarm.py bundle [--jobs 8]   # task files + before renders for every todo building
    python procgen/swarm.py collect             # validate + build every returned form, sheet, results
    python procgen/swarm.py promote             # adopt forms (swarm + opus pilot) into overrides/

Workers write ONLY data/procgen/pilot/swarm/<slug>.json (procgen/FORM.md) and build into
data/procgen/pilot/swarm/<slug>/round<N>.
"""

import argparse
import concurrent.futures as cf
import json
import os
import re
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
REPO = os.path.dirname(os.path.dirname(TOOLS))
DATA = os.path.join(REPO, 'data', 'procgen')
PILOT = os.path.join(DATA, 'pilot')
sys.path.insert(0, HERE)
import pilot  # noqa: E402

PILOT10 = ['ackerman_union', 'boelter_hall', 'collins_executive_education_center', 'ashe_student_health_center',
           'engineering_iv', 'terasaki_life_sciences_building', 'math_sciences', 'campbell_hall', 'rieber_hall',
           'covel_commons_sunset_village']


def todo():
    D = os.path.join(DATA, 'photos')
    have = [s for s in sorted(os.listdir(D)) if os.path.isfile(os.path.join(D, s, 'poses.json'))
            and json.load(open(os.path.join(D, s, 'poses.json')))]
    t = [s for s in have if s not in PILOT10 and os.path.exists(os.path.join(DATA, 'params', s + '.json'))]
    os.makedirs(os.path.join(DATA, 'swarm'), exist_ok=True)
    json.dump(t, open(os.path.join(DATA, 'swarm', 'todo.json'), 'w'), indent=1)
    print('%d buildings with photos, %d to swarm (pilot 10 keep their Opus forms)' % (len(have), len(t)))


def bundle(jobs):
    t = json.load(open(os.path.join(DATA, 'swarm', 'todo.json')))
    os.makedirs(os.path.join(PILOT, 'swarm'), exist_ok=True)
    with cf.ThreadPoolExecutor(jobs) as ex:
        list(ex.map(lambda s: pilot.bundle([s]), t))
    for s in t:
        txt = open(os.path.join(PILOT, 'tasks', s + '.md')).read().replace('{MODEL}', 'swarm')
        open(os.path.join(PILOT, 'swarm', 'task_%s.md' % s), 'w').write(txt)
    print('bundled', len(t))


def build(slug, form, out):
    env = dict(os.environ, PROCGEN=os.path.join(DATA, 'params', slug + '.json'), PROCGEN_SLUG='final_' + slug,
               PROCGEN_OVERRIDES=form)
    r = subprocess.run([os.path.join(TOOLS, 'arch'), 'build', os.path.join(HERE, 'auto_spec.py'), '--compare',
                        os.path.join(DATA, 'photos', slug, 'poses.json'), '--res', '1024x768', '--out', out],
                       env=env, cwd=REPO, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return r.returncode == 0 and 'ARCH_RESULT' in r.stdout, r.stdout[-600:]


def collect():
    t = json.load(open(os.path.join(DATA, 'swarm', 'todo.json')))
    rows = []

    def one(s):
        form = os.path.join(PILOT, 'swarm', s + '.json')
        if not os.path.exists(form):
            return dict(slug=s, status='BLOCKED', why='no form returned')
        try:
            F = json.load(open(form))
        except Exception as e:  # noqa: BLE001
            return dict(slug=s, status='ISSUES', why='invalid JSON: %s' % e)
        ok, log = build(s, form, os.path.join(PILOT, 'swarm_final', s))
        return dict(slug=s, status='PASS' if ok else 'ISSUES', why='' if ok else 'build failed: ' + log[-200:].replace('\n', ' '),
                    style=F.get('style'), kit=len(F.get('kit', [])), walls=len(F.get('walls', {})))
    with cf.ThreadPoolExecutor(8) as ex:
        rows = list(ex.map(one, t))
    json.dump(rows, open(os.path.join(DATA, 'swarm', 'results.json'), 'w'), indent=1)
    from collections import Counter
    print(Counter(r['status'] for r in rows))
    for r in rows:
        if r['status'] != 'PASS':
            print(r['slug'], r['status'], r['why'][:160])


def promote():
    os.makedirs(os.path.join(DATA, 'overrides'), exist_ok=True)
    n = 0
    rows = json.load(open(os.path.join(DATA, 'swarm', 'results.json')))
    srcs = [(r['slug'], os.path.join(PILOT, 'swarm', r['slug'] + '.json')) for r in rows if r['status'] == 'PASS']
    srcs += [(s, os.path.join(PILOT, 'opus', s + '.json')) for s in PILOT10]
    for slug, src in srcs:
        if not os.path.exists(src):
            continue
        dst = os.path.join(DATA, 'overrides', slug + '.json')
        F = json.load(open(src))
        if os.path.exists(dst):          # keep hand touch-ups (add_parts) already there
            old = json.load(open(dst))
            for k in ('add_parts', '_log'):
                if k in old and k not in F:
                    F[k] = old[k]
        F['_source'] = 'swarm (haiku)' if '/swarm/' in src else 'pilot (opus)'
        json.dump(F, open(dst, 'w'), indent=1)
        n += 1
    print('promoted', n, 'forms to overrides/')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', choices=['todo', 'bundle', 'collect', 'promote'])
    ap.add_argument('--jobs', type=int, default=8)
    a = ap.parse_args()
    {'todo': todo, 'bundle': lambda: bundle(a.jobs), 'collect': collect, 'promote': promote}[a.cmd]()


if __name__ == '__main__':
    main()
