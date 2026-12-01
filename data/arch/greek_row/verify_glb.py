"""Automated asset check for every exported Greek-row house (run after each export):

  - the GLB lists KHR_draco_mesh_compression
  - its baked AO image (occlusionTexture) is present and not blank / constant
  - triangle count <= 6000 (from the manifest stats) and GLB size <= 0.8 MB
  - the manifest's solids and ramps are finite and well formed
  - the manifest's buildingId exists in client/public/world/ucla.json
  - letters appear only on houses identified in data/arch/greek_row/inventory.json (spec letters
    must equal the inventory's letters; unidentified houses must have none)

Usage (repo root): python3 data/arch/greek_row/verify_glb.py <slug> [...]   (or "all")
"""
import io, json, math, os, re, struct, sys
from PIL import Image
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
MAX_TRIS, MAX_MB = 6000, 0.8
inv = json.load(open(os.path.join(ROOT, 'data/arch/greek_row/inventory.json')))
INV = {h['slug']: h for h in inv['houses']}
IDS = {b['id'] for b in json.load(open(os.path.join(ROOT, 'client/public/world/ucla.json')))['buildings']}


def glb_parts(path):
    buf = open(path, 'rb').read()
    off, js, bin_ = 12, None, None
    while off < len(buf):
        ln, ty = struct.unpack_from('<II', buf, off)
        chunk = buf[off + 8: off + 8 + ln]
        if ty == 0x4E4F534A:
            js = json.loads(chunk)
        elif ty == 0x004E4942:
            bin_ = chunk
        off += 8 + ln
    return js, bin_, len(buf)


def check(slug):
    errs, info = [], {}
    glb = os.path.join(ROOT, 'client/public/models/%s.glb' % slug)
    man = os.path.join(ROOT, 'client/src/world/landmarks/%s.json' % slug)
    spec = os.path.join(ROOT, 'tools/blender/buildings/%s.py' % slug)
    if not os.path.exists(glb) or not os.path.exists(man):
        return ['not exported'], info
    js, bin_, size = glb_parts(glb)
    info['mb'] = round(size / 1e6, 3)
    if 'KHR_draco_mesh_compression' not in js.get('extensionsUsed', []):
        errs.append('no KHR_draco_mesh_compression')
    seen, stats = set(), []
    for m in js.get('materials', []):
        if 'occlusionTexture' not in m:
            continue
        t = js['textures'][m['occlusionTexture']['index']]
        src = t.get('source', t.get('extensions', {}).get('EXT_texture_webp', {}).get('source'))
        bv_i = js['images'][src]['bufferView']
        if bv_i in seen:
            continue
        seen.add(bv_i)
        bv = js['bufferViews'][bv_i]
        data = bin_[bv.get('byteOffset', 0): bv.get('byteOffset', 0) + bv['byteLength']]
        a = np.asarray(Image.open(io.BytesIO(data)).convert('L'), dtype=float) / 255
        stats.append((a.shape[0], float(a.std()), float(a.min())))
    if not stats:
        errs.append('no AO image')
    elif not all(s[1] > 0.02 and s[2] < 0.8 for s in stats):
        errs.append('AO image blank/constant %s' % stats)
    info['ao'] = [(s[0], round(s[1], 3)) for s in stats]
    if size / 1e6 > MAX_MB:
        errs.append('GLB %.2f MB > %.1f MB' % (size / 1e6, MAX_MB))
    m = json.load(open(man))
    tris = m.get('stats', {}).get('triangles')
    info['tris'] = tris
    if tris is None or tris > MAX_TRIS:
        errs.append('triangles %s > %d' % (tris, MAX_TRIS))
    for s in m['solids']:
        if len(s) != 5 or not all(math.isfinite(v) for v in s) or not (s[0] < s[1] and s[2] < s[3]):
            errs.append('bad solid %s' % s)
    for r in m['ramps']:
        vals = [r[k] for k in ('x0', 'x1', 'z0', 'z1', 'a0', 'a1', 'h0', 'h1')]
        if not all(math.isfinite(v) for v in vals) or not (r['x0'] <= r['x1'] and r['z0'] <= r['z1']) or r['axis'] not in ('x', 'z'):
            errs.append('bad ramp %s' % r)
    if m.get('buildingId') not in IDS:
        errs.append('buildingId %s not in ucla.json' % m.get('buildingId'))
    h = INV.get(slug)
    src = open(spec).read() if os.path.exists(spec) else ''
    mm = re.search(r"letters=('([^']*)'|None)", src)
    spec_letters = mm.group(2) if mm and mm.group(2) else None
    if h is None:
        errs.append('not in inventory')
    elif (h.get('letters') or None) != spec_letters and not (h.get('letters') is None and spec_letters is None):
        errs.append('spec letters %r != inventory %r' % (spec_letters, h.get('letters')))
    if h and h['chapter'] is None and spec_letters:
        errs.append('letters on an unidentified house')
    if h and h.get('buildingId') != m.get('buildingId'):
        errs.append('buildingId %s != inventory %s' % (m.get('buildingId'), h.get('buildingId')))
    return errs, info


slugs = sys.argv[1:]
if slugs == ['all']:
    slugs = [s for s in INV if os.path.exists(os.path.join(ROOT, 'client/public/models/%s.glb' % s))]
bad = 0
for s in slugs:
    errs, info = check(s)
    bad += bool(errs)
    print('%-22s %s  %s' % (s, 'OK ' if not errs else 'FAIL', info if not errs else '; '.join(errs)))
sys.exit(1 if bad else 0)
