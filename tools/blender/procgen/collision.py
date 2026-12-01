"""Collision for generated (lidar) buildings, as manifest `blocks` matching what the model draws.

Without this a generated model is drawn from its lidar parts while the game collides with (and lets people stand on)
the plain OSM extrusion: OSM outline, OSM height. Where the two differ people float above the drawn roof, sink into it,
or walk through walls. With `blocks` + `ownCollision: true` in the manifest the scene skips the OSM prism of the building
(client/src/world/exteriorScene.ts) and collides with these instead.

Per massing part (params/<slug>.json parts + overrides/<slug>.json add_parts / part overrides, exactly as auto_spec.py
builds them):
  * walls: one block with the part's exact outline, from far below the ground to the drawn roof plane of the part
    (low percentile of the model's top surface inside it: a flat roof behind its parapet, a pitched roof's eave);
  * roof:  where the drawn roof rises 1 m or more above that: one tier at every roof surface the model has (a height
    many cells share: setbacks, tower tops) plus even steps up slopes (pitched / joined roofs), at most 16, each as
    axis-aligned rectangles on a 1 m raster (single-cell speckle removed), from rays cast straight down onto the
    model's own triangles.
Walk-through passages of the building (world/passages.json) stay open below their clearance, as with the OSM forms.
Mass outside every part (eave overhangs, kit entrances / canopies) gets no collision.

Frame: params polygons are OSM-frame (x east, y north) = game (x, -z); heights are metres above the building's base,
the base the model is seated on (Terrain.baseOf) = the model's y = 0.

Hand-built models (--footprint): no massing parts, so the walls are their building's OSM outline (courtyard holes and
passages kept) and the roof heights come from the drawn model the same way; written to landmarks/collision/<slug>.json
(client/src/world/landmarks.ts merges it), never into the exporter's manifest. Walk-in models (stadiums, parking decks)
and bridges keep their own authored collision.

Run in Blender (it decodes the Draco GLBs):
    blender -b --factory-startup --python collision.py -- <data/procgen dir> <client/public dir> <gen manifest> [...]
    blender -b --factory-startup --python collision.py -- --footprint <client/public dir> <hand-built manifest> [...]
"""
import json
import os
import sys

import numpy as np

CELL = 1.0           # roof raster (m)
BELOW = -60.0        # ground-floor solids reach far below the base (hillsides), like world/solids.ts
MAX_TIERS = 6        # even steps up a slope (pitched roofs)
MAX_LEVELS = 16      # roof tiers per outline, real roof surfaces first
MIN_RISE = 1.0       # less above the roof plane is parapet / coping / roof clutter: no tier


def effective_parts(params, overrides):
    """The parts auto_spec.py builds: params + add_parts, per-part overrides merged, None = removed."""
    out = []
    for p in params['parts'] + overrides.get('add_parts', []):
        ov = overrides.get('parts', {}).get(p['name'], {})
        if ov is None:
            continue
        p = dict(p, **ov)
        if len(p['poly']) >= 3:
            out.append(p)
    return out


def _inside(px, pz, ring):
    """Even-odd point-in-polygon for arrays of points."""
    c = np.zeros(px.shape, bool)
    for i in range(len(ring)):
        x1, z1 = ring[i]
        x2, z2 = ring[i - 1]
        cross = (z1 > pz) != (z2 > pz)
        with np.errstate(divide='ignore', invalid='ignore'):
            xi = (x2 - x1) * (pz - z1) / (z2 - z1) + x1
        c ^= cross & (px < xi)
    return c


def _rects(mask, x0, z0, cell=CELL):
    """Cover a boolean raster with axis-aligned rectangles: row runs, merged down while identical."""
    out, open_ = [], {}
    for j in range(mask.shape[0] + 1):
        runs = set()
        if j < mask.shape[0]:
            row = np.concatenate([[False], mask[j], [False]])
            d = np.flatnonzero(row[1:] != row[:-1])
            runs = set(zip(d[0::2], d[1::2]))
        nxt = {r: open_.pop(r, j) for r in runs}
        for (i0, i1), j0 in open_.items():
            out.append((x0 + i0 * cell, x0 + i1 * cell, z0 + j0 * cell, z0 + j * cell))
        open_ = nxt
    return out


def _open(mask):
    """Morphological opening (3x3): drops single-cell speckle and 1-cell slivers (parapet lines, roof clutter)."""
    def shift_all(m, op):
        p = np.pad(m, 1, constant_values=(op is np.logical_or) is False)
        acc = p[1:-1, 1:-1].copy()
        for dj in (-1, 0, 1):
            for di in (-1, 0, 1):
                acc = op(acc, p[1 + dj:p.shape[0] - 1 + dj, 1 + di:p.shape[1] - 1 + di])
        return acc
    return shift_all(shift_all(mask, np.logical_and), np.logical_or)


def _clean(ring):
    out = []
    for p in ring:
        if not out or abs(p[0] - out[-1][0]) > 1e-3 or abs(p[1] - out[-1][1]) > 1e-3:
            out.append(p)
    if len(out) > 1 and abs(out[0][0] - out[-1][0]) < 1e-3 and abs(out[0][1] - out[-1][1]) < 1e-3:
        out.pop()
    return out


def _dilate(mask):
    p = np.pad(mask, 1)
    out = mask.copy()
    for dj in (-1, 0, 1):
        for di in (-1, 0, 1):
            out |= p[1 + dj:p.shape[0] - 1 + dj, 1 + di:p.shape[1] - 1 + di]
    return out


def _walls(ring, plane, voids, name, holes=()):
    """The part's wall block: its exact outline; where a walk-through passage of the building (world/passages.json
    strips, as world/passages/forms.ts cuts the OSM mass) crosses it, a 0.5 m raster that is open below the passage's
    clearance, so passages stay walkable exactly as with the OSM forms."""
    xs, zs = [p[0] for p in ring], [p[1] for p in ring]
    hits = [(r, c) for r, c in voids
            if min(q[0] for q in r) < max(xs) and max(q[0] for q in r) > min(xs) and min(q[1] for q in r) < max(zs) and max(q[1] for q in r) > min(zs)]
    whole = [dict(ring=ring, base=BELOW, top=round(plane, 2), kind='lidar-part', name=name, **({'holes': holes} if holes else {}))]
    if not hits:
        return whole
    f = 0.5
    x0, z0 = np.floor(min(xs)), np.floor(min(zs))
    nx, nz = int(np.ceil((max(xs) - x0) / f)) or 1, int(np.ceil((max(zs) - z0) / f)) or 1
    px, pz = np.meshgrid(x0 + (np.arange(nx) + 0.5) * f, z0 + (np.arange(nz) + 0.5) * f)
    inside = _inside(px, pz, ring)
    for h in holes:
        inside &= ~_inside(px, pz, h)
    clear = np.full(px.shape, np.inf)
    for r, c in hits:
        clear = np.where(_dilate(_inside(px, pz, r)), np.minimum(clear, c), clear)
    under = inside & np.isfinite(clear)
    if not under.any():
        return whole
    out = [dict(ring=[[a, c], [b, c], [b, d], [a, d]], base=BELOW, top=round(plane, 2), kind='lidar-part', name=name)
           for (a, b, c, d) in _rects(inside & ~under, x0, z0, f)]
    for c in sorted(set(clear[under].tolist())):
        if plane - c > 0.3:
            out += [dict(ring=[[a, cc], [b, cc], [b, d], [a, d]], base=round(c, 2), top=round(plane, 2), kind='lidar-over-passage', name=name)
                    for (a, b, cc, d) in _rects(under & (clear == c), x0, z0, f)]
    return out


def part_blocks(part, top_at, voids=()):
    """A massing part (params polygon, OSM frame). top_at(px, pz) -> model top height (y above base), NaN where nothing
    is drawn. voids: [(ring, clearance)] walk-through passages of the building (kept open below their clearance)."""
    ring = _clean([[round(x, 2), round(-y, 2)] for x, y in part['poly']])
    return outline_blocks(ring, [], float(part['eave']), part['name'], top_at, voids)


def outline_blocks(ring, holes, fallback_top, name, top_at, voids=()):
    """Collision of one outline (game x, z; holes = courtyards): walls up to the drawn roof plane + roof tiers."""
    if len(ring) < 3:
        return []
    xs, zs = [p[0] for p in ring], [p[1] for p in ring]
    x0, z0 = np.floor(min(xs)), np.floor(min(zs))
    nx, nz = int(np.ceil(max(xs) - x0)) or 1, int(np.ceil(max(zs) - z0)) or 1
    px, pz = np.meshgrid(x0 + (np.arange(nx) + 0.5) * CELL, z0 + (np.arange(nz) + 0.5) * CELL)
    inside = _inside(px, pz, ring)
    for h in holes:
        inside &= ~_inside(px, pz, h)
    H = np.where(inside, top_at(px, pz), np.nan)
    valid = inside & np.isfinite(H) & (H > 0.5)
    if valid.sum() < max(2, 0.3 * inside.sum()):
        plane = fallback_top                   # too small / nothing drawn to sample: the part's eave
    else:
        plane = float(np.percentile(H[valid], 10))
    blocks = _walls(ring, plane, voids, name, holes)
    if not valid.any():
        return blocks
    rise = float(H[valid].max()) - plane
    if rise < MIN_RISE:
        return blocks
    for lvl, from_h in _tiers(H[valid], plane, rise):
        for (a, b, c, d) in _rects(_open(valid & (H >= from_h)), x0, z0):
            # tiers sit on the part's own block (they never reach down into a passage under it)
            blocks.append(dict(ring=[[a, c], [b, c], [b, d], [a, d]], base=round(plane - 1.0, 2), top=round(lvl, 2), kind='lidar-roof', name=name))
    return blocks


def _tiers(h, plane, rise):
    """[(tier top, lowest drawn height it covers)]: every roof surface the model has (a height shared by many cells:
    a flat roof, a setback, a tower top), plus even steps up the slopes in between (pitched roofs), at most MAX_LEVELS."""
    lo = plane + MIN_RISE - 0.25
    above = h[h >= lo]
    out = {}
    if above.size:
        bins = np.floor((above - lo) / 0.5).astype(int)
        counts = np.bincount(bins)
        need = max(6, 0.01 * h.size)
        for i in np.argsort(-counts)[:MAX_LEVELS]:
            if counts[i] < need:
                break
            sel = above[bins == i]
            out[round(float(sel.min()), 2)] = float(sel.min()) - 0.05
    step = max(MIN_RISE, rise / MAX_TIERS)
    k = 1
    while k * step <= rise + 1e-6 and len(out) < MAX_LEVELS:
        lvl = plane + k * step
        if all(abs(lvl - v) > step / 2 for v in out):
            out[round(lvl, 2)] = lvl - step / 2
        k += 1
    return sorted(out.items())


def blocks_for(parts, top_at, voids=()):
    out = []
    for part in parts:
        out += part_blocks(part, top_at, voids)
    return out


# ------------------------------------------------------------------------------------------- Blender side
def model_top_sampler(glb_path):
    """Import a GLB into the (empty) scene; return top_at(px, pz) by casting rays straight down onto it."""
    import bpy
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.import_scene.gltf(filepath=glb_path)
    dg = bpy.context.evaluated_depsgraph_get()
    verts, polys = [], []
    for ob in bpy.context.scene.objects:
        if ob.type != 'MESH':
            continue
        me = ob.evaluated_get(dg).to_mesh()
        me.calc_loop_triangles()
        off = len(verts)
        verts += [ob.matrix_world @ v.co for v in me.vertices]
        polys += [tuple(off + i for i in t.vertices) for t in me.loop_triangles]
    bvh = BVHTree.FromPolygons(verts, polys)
    down = Vector((0, 0, -1))

    def top_at(px, pz):
        out = np.full(px.shape, np.nan)
        for idx in np.ndindex(px.shape):
            # game (x, z) -> Blender (x, -z); Blender z up = game y
            hit = bvh.ray_cast(Vector((float(px[idx]), -float(pz[idx]), 1000.0)), down, 2000.0)
            if hit[0] is not None:
                out[idx] = hit[0].z
        return out
    return top_at


def passage_voids(public_dir, building_id):
    """[(strip ring, clearance)] of the walk-through passages through a building (world/passages.json)."""
    pp = os.path.join(public_dir, 'world', 'passages.json')
    if not os.path.exists(pp):
        return []
    return [(s['ring'], float(p.get('clearance') or 3.2)) for p in json.load(open(pp))['passages']
            if building_id in p.get('buildingIds', []) for s in p.get('strips', [])]


def main(data_dir, public_dir, manifests):
    for mp in manifests:
        m = json.load(open(mp))
        slug = m['slug']
        pp = os.path.join(data_dir, 'params', slug + '.json')
        if not os.path.exists(pp):
            print('COLLISION %-44s no params: skipped' % slug)
            continue
        op = os.path.join(data_dir, 'overrides', slug + '.json')
        parts = effective_parts(json.load(open(pp)), json.load(open(op)) if os.path.exists(op) else {})
        blocks = blocks_for(parts, model_top_sampler(os.path.join(public_dir, m['url'])), passage_voids(public_dir, m['buildingId']))
        if blocks:
            m['blocks'], m['ownCollision'] = blocks, True
        else:
            m.pop('blocks', None), m.pop('ownCollision', None)
        with open(mp, 'w') as f:
            json.dump(m, f, separators=(',', ':'))
            f.write('\n')
        print('COLLISION %-44s %4d blocks from %d parts' % (slug, len(blocks), len(parts)), flush=True)


STRUCTURAL_RAMPS = 8    # client/src/world/landmarks.ts: walk-in models (stadiums, parking decks) keep their own collision


def main_footprint(public_dir, manifests):
    """Hand-built models: their building's OSM outline (courtyard holes, passages kept) up to the model's drawn roof,
    written to landmarks/collision/<slug>.json (the manifest itself is the exporter's and is not touched)."""
    zone = json.load(open(os.path.join(public_dir, 'world', 'ucla.json')))
    by_id = {b['id']: b for b in zone['buildings']}
    out_dir = os.path.join(os.path.dirname(os.path.abspath(manifests[0])), 'collision')
    os.makedirs(out_dir, exist_ok=True)
    for mp in manifests:
        m = json.load(open(mp))
        slug, bid, out = m.get('slug'), m.get('buildingId'), os.path.join(out_dir, os.path.basename(mp))
        skip = None
        if m.get('zone') != 'ucla' or bid not in by_id:
            skip = 'not a UCLA building'
        elif len(m.get('ramps') or []) >= STRUCTURAL_RAMPS:
            skip = 'walk-in model (own collision)'
        elif m.get('clearances'):
            skip = 'bridge clearances (own collision)'
        if skip:
            if os.path.exists(out):
                os.remove(out)
            print('COLLISION %-44s skipped: %s' % (slug, skip))
            continue
        b = by_id[bid]
        blocks = outline_blocks(_clean([list(p) for p in b['footprint']]), [_clean([list(p) for p in h]) for h in (b.get('holes') or [])],
                                max(float(b.get('height') or 3), 3), slug, model_top_sampler(os.path.join(public_dir, m['url'])),
                                passage_voids(public_dir, bid))
        with open(out, 'w') as f:
            json.dump(dict(buildingId=bid, source='tools/blender/procgen/collision.py --footprint', blocks=blocks), f, separators=(',', ':'))
            f.write('\n')
        print('COLLISION %-44s %4d blocks (footprint)' % (slug, len(blocks)), flush=True)


if __name__ == '__main__':
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
    if argv and argv[0] == '--footprint':
        main_footprint(argv[1], argv[2:])
    else:
        main(argv[0], argv[1], argv[2:])
