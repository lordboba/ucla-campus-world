"""Shared material library. Every building uses the same names (exported as `ucla_<name>`), so the
campus reads as one ensemble and the game could swap in shared textures by material name.

Faces reference materials by their short name ('brick', 'stone', ...). A building can add its own
with `define()`, e.g. a darker brick or a coloured tile:

    define('brick_dark', texture=lambda: my_numpy_set(), tile=(2.0, 1.0), rough=0.9, nstrength=1.6)
    define('copper', color=(0.25, 0.45, 0.38), metal=0.6, rough=0.4)
"""

import os

import numpy as np

from . import textures

CACHE_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), '.cache', 'textures',
                         textures.TEX_VERSION)

# name -> spec. `texture` is a key of textures.TEXTURE_SETS or a callable returning the same dict.
# `tile` is the world-space size in metres one texture repeat covers (automatic planar UVs).
SPECS = {
    'brick':    dict(texture='brick', tile=(2.0, 1.0), rough=0.9, nstrength=1.6),
    'banded':   dict(texture='banded', tile=(2.0, 1.1), rough=0.88, nstrength=1.4, rustication=(0.55, 0.15, 0.55)),
    'tower':    dict(texture='tower', tile=(2.0, 1.2), rough=0.88, nstrength=1.4, rustication=(0.6, 0.4, 0.6)),
    'stone':    dict(texture='stone', tile=(2.0, 2.0), rough=0.82),
    'roof':     dict(texture='roof', tile=(2.0, 2.0), rough=0.75),
    'glass':    dict(texture='glass', tile=(0.38, 0.45), rough=0.15),
    'ornament': dict(texture='ornament', tile=(2.0, 2.1), rough=0.8),
    'paving':   dict(texture='paving', tile=(3.0, 3.0), rough=0.9),
    'hedge':    dict(texture='hedge', tile=(2.0, 2.0), rough=0.95),
    'door':     dict(texture='door', tile=(1.0, 1.0), rough=0.6),
    'flatroof': dict(texture='flatroof', tile=(2.0, 2.0), rough=0.95),
    'dark':     dict(color=(0.055, 0.05, 0.045), rough=0.95),
    'metal':    dict(color=(0.09, 0.09, 0.085), metal=0.4, rough=0.45),
    'lamp':     dict(color=(0.95, 0.9, 0.78), emit=((1.0, 0.92, 0.75), 1.2), rough=0.3),
}


def define(name, **spec):
    """Add or override a material spec (call before the build)."""
    SPECS[name] = spec


def tile(name):
    return SPECS.get(name, {}).get('tile', (2.0, 2.0))


def rustication(name):
    """(period, stone start, stone end) of the projecting stone courses built over this material."""
    return SPECS.get(name, {}).get('rustication')


# ----------------------------------------------------------------------------------------------
# Blender side
# ----------------------------------------------------------------------------------------------


def srgb_to_lin(c):
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)


def _image(name, arr, noncolor, cache_key):
    import bpy
    os.makedirs(CACHE_DIR, exist_ok=True)
    path = os.path.join(CACHE_DIR, name + '.png')
    img = bpy.data.images.get(name)
    if img is not None:
        return img
    if cache_key and os.path.exists(path):
        img = bpy.data.images.load(path)
        img.name = name
    else:
        h, w, _ = arr.shape
        img = bpy.data.images.new(name, w, h, alpha=False)
        rgba = np.ones((h, w, 4), dtype=np.float32)
        rgba[..., :3] = np.clip(arr, 0, 1)
        img.pixels.foreach_set(rgba.ravel())
        img.filepath_raw = path
        img.file_format = 'PNG'
        img.save()
    if noncolor:
        img.colorspace_settings.name = 'Non-Color'
    return img


def _texture_images(name, spec):
    """Images for a material, from the on-disk cache when possible."""
    tex = spec.get('texture')
    if tex is None:
        return None, None
    cached = isinstance(tex, str)  # callables are building-specific: regenerate each run
    cpath = os.path.join(CACHE_DIR, 'ucla_%s.png' % name)
    npath = os.path.join(CACHE_DIR, 'ucla_%s_n.png' % name)
    if cached and os.path.exists(cpath):
        col = _image('ucla_' + name, None, False, True)
        nrm = _image('ucla_%s_n' % name, None, True, True) if os.path.exists(npath) else None
        return col, nrm
    data = textures.TEXTURE_SETS[tex]() if cached else tex()
    col = _image('ucla_' + name, data['color'], False, False)
    nrm = _image('ucla_%s_n' % name, data['normal'], True, False) if data.get('normal') is not None else None
    return col, nrm


def make(name):
    """Create (or fetch) the Blender material for a short name."""
    import bpy
    full = 'ucla_' + name
    m = bpy.data.materials.get(full)
    if m is not None:
        return m
    if name not in SPECS:
        raise KeyError('unknown material %r; known: %s (add one with materials.define)' % (name, ', '.join(sorted(SPECS))))
    spec = SPECS[name]
    m = bpy.data.materials.new(full)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    img, nrm = _texture_images(name, spec)
    if img is not None:
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = img; t.location = (-500, 250)
        nt.links.new(t.outputs['Color'], bsdf.inputs['Base Color'])
    elif spec.get('color') is not None:
        bsdf.inputs['Base Color'].default_value = (*srgb_to_lin(spec['color']), 1.0)
    if nrm is not None:
        tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = nrm; tn.location = (-700, -200)
        nm = nt.nodes.new('ShaderNodeNormalMap'); nm.location = (-300, -200)
        nm.inputs['Strength'].default_value = spec.get('nstrength', 1.0)
        nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    bsdf.inputs['Roughness'].default_value = spec.get('rough', 0.85)
    bsdf.inputs['Metallic'].default_value = spec.get('metal', 0.0)
    if spec.get('emit') is not None:
        col, strength = spec['emit']
        bsdf.inputs['Emission Color'].default_value = (*srgb_to_lin(col), 1.0)
        bsdf.inputs['Emission Strength'].default_value = strength
    return m
