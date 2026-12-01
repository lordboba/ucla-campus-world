"""Preview only (not exported): every anderson_* spec merged at absolute game heights over the terrain."""
import os, glob
import sitekit
from ucla_arch import *
from ucla_arch import building as bm
import modernkit as mk
D = '/home/user/ucla-campus-world/tools/blender/buildings'
parts = []
for f in sorted(glob.glob(os.path.join(D, 'anderson_*.py'))):
    g = {'__name__': 'spec', '__file__': f}
    exec(compile(open(f).read(), f, 'exec'), g)
    b = bm.current()
    parts.append((b, mk._base(b)))
P = Building('anderson_complex_preview', footprint=[(-60, 255), (125, 255), (125, 395), (-60, 395)], height=30)
for b, base in parts:
    for acc_src, acc_dst in ((b.B, P.B), (b.G, P.G)):
        for fi, face in enumerate(acc_src.F):
            pts = [(acc_src.V[k][0], acc_src.V[k][1], acc_src.V[k][2] + base) for k in face]
            acc_dst.face(pts, acc_src.M[fi], acc_src.AO[fi], acc_src.UV.get(fi))
# terrain
st = 3.0
xs = [-70 + st * i for i in range(66)]; ys = [250 + st * j for j in range(49)]
H = {(i, j): sitekit.terrain_h(x, y) for i, x in enumerate(xs) for j, y in enumerate(ys)}
for i in range(len(xs) - 1):
    for j in range(len(ys) - 1):
        q = [(xs[i], ys[j], H[i, j]), (xs[i + 1], ys[j], H[i + 1, j]), (xs[i + 1], ys[j + 1], H[i + 1, j + 1]), (xs[i], ys[j + 1], H[i, j + 1])]
        P.G.oface(q, 'concrete', (0, 0, 1))
