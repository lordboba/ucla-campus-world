"""Checks exported Greek-row GLBs: Draco-compressed (KHR_draco_mesh_compression) and a non-blank
baked AO image (the occlusionTexture). Usage: python3 data/arch/greek_row/verify_glb.py client/public/models/<slug>.glb ..."""
import io, json, struct, sys
from PIL import Image
import numpy as np

ok_all = True
for p in sys.argv[1:]:
    buf = open(p, 'rb').read()
    off, js, bin_ = 12, None, None
    while off < len(buf):
        ln, ty = struct.unpack_from('<II', buf, off)
        chunk = buf[off + 8: off + 8 + ln]
        if ty == 0x4E4F534A: js = json.loads(chunk)
        elif ty == 0x004E4942: bin_ = chunk
        off += 8 + ln
    draco = 'KHR_draco_mesh_compression' in js.get('extensionsUsed', [])
    occ = sorted({m["occlusionTexture"]["index"] for m in js.get("materials", []) if "occlusionTexture" in m})
    seen = set()
    stats = []
    for ti in occ:
        img = js['images'][js['textures'][ti].get('source', js['textures'][ti].get('extensions', {}).get('EXT_texture_webp', {}).get('source'))]
        if img['bufferView'] in seen: continue
        seen.add(img['bufferView'])
        bv = js['bufferViews'][img['bufferView']]
        data = bin_[bv.get('byteOffset', 0): bv.get('byteOffset', 0) + bv['byteLength']]
        a = np.asarray(Image.open(io.BytesIO(data)).convert('L'), dtype=float) / 255
        stats.append(dict(px=a.shape[0], mean=round(float(a.mean()), 3), std=round(float(a.std()), 3), min=round(float(a.min()), 3)))
    ao_ok = bool(stats) and all(s['std'] > 0.02 and s['min'] < 0.8 for s in stats)
    ok = draco and ao_ok
    ok_all &= ok
    print('%s draco=%s ao=%s %s' % (p, draco, 'ok' if ao_ok else 'BLANK/MISSING', stats))
sys.exit(0 if ok_all else 1)
