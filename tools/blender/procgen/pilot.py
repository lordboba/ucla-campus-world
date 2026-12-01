"""Pilot harness for the per-building form agents (Haiku vs a stronger model on the same buildings).

    python procgen/pilot.py bundle SLUG [SLUG ...]     # write data/procgen/pilot/tasks/<slug>.md (+ before renders)
    python procgen/pilot.py sheet MODEL_A MODEL_B OUT  # photo | before | A | B for every bundled building

An agent gets one task file. It writes ONLY data/procgen/pilot/<model>/<slug>.json (the form,
procgen/FORM.md) and builds with the command in the task, into data/procgen/pilot/<model>/<slug>/.
"""

import argparse
import importlib.util
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
REPO = os.path.dirname(os.path.dirname(TOOLS))
DATA = os.path.join(REPO, 'data', 'procgen')
PILOT = os.path.join(DATA, 'pilot')
_s = importlib.util.spec_from_file_location('site_data', os.path.join(TOOLS, 'ucla_arch', 'site_data.py'))
site_data = importlib.util.module_from_spec(_s); _s.loader.exec_module(site_data)

TASK = """# Pilot task: {name} (`{slug}`)

Make the generated model of **{name}** look like the real building, by filling in ONE form file.
Read `{repo}/tools/blender/procgen/FORM.md` first: it lists every field and the rules.

## What you have
- Photos of the real building (look at every one with the Read tool):
{photos}
- The current model, rendered from the same camera as each posed photo (photo | render | blend):
{before}
- Current generator choice: style `{style}`.

## The building (from the lidar; you can't change the footprint)
Walls (compass direction each wall FACES, length; use these facings for `walls` and kit `wall`):
{walls}
Parts (lidar massing; eave = wall-top height above ground, m):
{parts}

## Do this
1. Look at the photos. Work out: wall material and colour, bands/stripes, storey count per wall,
   window type and size, entrances, anything distinctive (glass towers, canopies, stairs, arcades).
   Use the posed photos' file names (`sv_<facing>` = Street View looking at that wall) to tell
   which wall you are seeing. Ignore photos that show only trees/sky/road.
2. Write your form to `{form}` (create the folder).
3. Build and compare (about 10 s):
   ```
   cd {repo} && PROCGEN=data/procgen/params/{slug}.json PROCGEN_SLUG=pilot_{{MODEL}}_{slug} PROCGEN_OVERRIDES={form} tools/blender/arch build tools/blender/procgen/auto_spec.py --compare data/procgen/photos/{slug}/poses.json --views corner:NE,corner:SW --res 1024x768 --out {outdir}/round<N>
   ```
   Then Read the `cmp_*.png` images it prints (photo | your render | blend) and the corner views.
4. Fix what is clearly wrong and rebuild. At most 3 rounds in total.

## Rules
- Write only `{form}`. Do not edit any other file (generator, kit, styles, other buildings).
- Headless builds only (the command above). Never use a live Blender.
- Don't guess walls you have no photo of: leave them at the default and say so in `notes`.
- If the generator can't express something you see, don't fake it with other parts.

## Final message (short)
- Your form, one line on each choice and which photo it came from.
- Rounds used, and whether the last comparison is better than the first.
- Generator issues: things the form/kit couldn't express.
"""


def walls_text(b):
    rows = []
    for e in site_data.edges(b, 4.0):
        rows.append('  - faces %-2s  edge #%-3d length %5.1f m' % (e['facing'], e['i'], e['length']))
    return '\n'.join(rows)


def bundle(slugs):
    styles = json.load(open(os.path.join(DATA, 'styles.json')))
    os.makedirs(os.path.join(PILOT, 'tasks'), exist_ok=True)
    for slug in slugs:
        P = json.load(open(os.path.join(DATA, 'params', slug + '.json')))
        b = site_data.find_building(P['osm'])
        d = os.path.join(DATA, 'photos', slug)
        poses = json.load(open(os.path.join(d, 'poses.json')))
        extra = sorted(f for f in os.listdir(d) if f.startswith('user_'))
        photos = ['  - `%s` (%s%s)' % (os.path.join(d, p['file']), 'Street View' if p.get('source') == 'streetview' else 'Mapillary',
                                         ', posed: compare renders use it') for p in poses]
        photos += ['  - `%s` (photo from the user, no pose: reference only)' % os.path.join(d, f) for f in extra]
        # before renders from the photo poses
        out = os.path.join(PILOT, 'before', slug)
        env = dict(os.environ, PROCGEN=os.path.join(DATA, 'params', slug + '.json'), PROCGEN_SLUG='before_' + slug)
        r = subprocess.run([os.path.join(TOOLS, 'arch'), 'build', os.path.join(HERE, 'auto_spec.py'), '--compare',
                            os.path.join(d, 'poses.json'), '--views', 'corner:NE,corner:SW', '--res', '1024x768', '--out', out],
                           env=env, cwd=REPO, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        before = ['  - `%s`' % os.path.join(out, f) for f in sorted(os.listdir(out)) if f.endswith('.png')] if os.path.isdir(out) else ['  (render failed)']
        parts = ['  - %-8s %-6s %-5s eave %5.1f m' % (p['name'], p['kind'], p['roof'], float(p['eave'])) for p in P['parts']]
        task = TASK.format(name=P['name'], slug=slug, repo=REPO, photos='\n'.join(photos), before='\n'.join(before),
                           style=styles.get(slug, 'guessed by the generator'), walls=walls_text(b), parts='\n'.join(parts),
                           form=os.path.join(PILOT, '{MODEL}', slug + '.json'), outdir=os.path.join(PILOT, '{MODEL}', slug))
        with open(os.path.join(PILOT, 'tasks', slug + '.md'), 'w') as f:
            f.write(task)
        print('task', slug, len(poses), 'posed photos', len(extra), 'extra', 'render ok' if r.returncode == 0 else 'render FAILED')


def sheet(a, b, out):
    from PIL import Image, ImageDraw
    rows = []
    for t in sorted(os.listdir(os.path.join(PILOT, 'tasks'))):
        slug = t[:-3]
        cols = []
        bdir = os.path.join(PILOT, 'before', slug)
        cmps = sorted(f for f in os.listdir(bdir) if f.startswith('cmp_')) if os.path.isdir(bdir) else []
        if not cmps:
            continue
        c0 = cmps[0]
        im = Image.open(os.path.join(bdir, c0)); w3 = im.width // 3
        cols.append(('photo', im.crop((0, 0, w3, im.height))))
        cols.append(('generator', im.crop((w3, 0, 2 * w3, im.height))))
        for m in (a, b):
            md = os.path.join(PILOT, m, slug)
            rounds = sorted(x for x in os.listdir(md) if x.startswith('round')) if os.path.isdir(md) else []
            if rounds and os.path.exists(os.path.join(md, rounds[-1], c0)):
                im2 = Image.open(os.path.join(md, rounds[-1], c0))
                cols.append(('%s (%s)' % (m, rounds[-1]), im2.crop((w3, 0, 2 * w3, im2.height))))
            else:
                cols.append(('%s: none' % m, Image.new('RGB', (w3, im.height), 'grey')))
        rows.append((slug, cols))
    W = 420
    H = int(W * 0.75)
    sh = Image.new('RGB', (W * 4, (H + 20) * len(rows)), 'white')
    d = ImageDraw.Draw(sh)
    for r, (slug, cols) in enumerate(rows):
        for c, (lab, im) in enumerate(cols):
            im = im.resize((W, H))
            sh.paste(im, (c * W, r * (H + 20) + 20))
            d.text((c * W + 4, r * (H + 20) + 4), '%s | %s' % (slug, lab), fill='black')
    sh.save(out, quality=82)
    print(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', choices=['bundle', 'sheet'])
    ap.add_argument('args', nargs='+')
    a = ap.parse_args()
    if a.cmd == 'bundle':
        bundle(a.args)
    else:
        sheet(*a.args)


if __name__ == '__main__':
    main()
