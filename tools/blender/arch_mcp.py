# /// script
# requires-python = ">=3.10"
# dependencies = ["mcp>=1.2,<2"]
# ///
"""MCP server for the ucla_arch kit: typed tools over tools/blender/arch.

Builds run in a fresh headless Blender per call (never the shared live instance), so several agents
can build at once. Registered in the repo's .mcp.json as `ucla-arch`:

    uv run --script tools/blender/arch_mcp.py
"""

import json
import os
import subprocess
import sys

from mcp.server.fastmcp import FastMCP

HERE = os.path.dirname(os.path.abspath(__file__))
ARCH = os.path.join(HERE, 'arch')
mcp = FastMCP('ucla-arch')


def _arch(*args, timeout=900):
    p = subprocess.run([sys.executable, ARCH, *args], capture_output=True, text=True, timeout=timeout, cwd=HERE)
    return p.returncode, (p.stdout + p.stderr).strip()


@mcp.tool()
def arch_footprint(building: str) -> str:
    """OSM footprint of a campus building (name or OSM id): wall edges in Blender XY, counter-clockwise,
    each with facing, length and a ready-to-use Frame(p0, p1); bbox, OSM height, entrances, a Street View
    link and neighbouring buildings. Start every new building spec here."""
    return _arch('footprint', building)[1]


@mcp.tool()
def arch_geo(lat: float, lon: float) -> str:
    """Convert a latitude/longitude (e.g. a Street View camera) to Blender XY and game xz."""
    return _arch('geo', str(lat), str(lon))[1]


@mcp.tool()
def arch_catalog() -> str:
    """The kit's element catalogue and workflow (registers, openings, roofs, towers, site pieces)."""
    return _arch('catalog')[1]


@mcp.tool()
def arch_build(spec: str, views: str = 'aerial', compare: str = '', only: str = '', export: bool = False,
               engine: str = 'eevee', sun_az: float | None = None, res: str = '1280x720', no_ao: bool = False) -> str:
    """Build a spec file (tools/blender/buildings/<slug>.py) headless and return a JSON result with the
    triangle count, warnings (openings leaving their band, OSM edges with no facade) and the paths of
    the PNGs it rendered; look at them with your image reader.

    views: comma list of aerial[:NW|NE|SE|SW|bearing], street:N|E|S|W, facade:N|E|S|W (orthographic,
    for heights), corner:NW|NE|SE|SW.  compare: path to refs/poses.json (each entry: file, lat, lon,
    heading, pitch, fov) for [photo | render | blend] images from the photo's exact pose; only: comma
    list of ref files to limit it to.  export: bake AO, write client/public/models/<slug>.glb and the
    game's landmark manifest (~30 s more)."""
    args = ['build', spec, '--views', views, '--engine', engine, '--res', res]
    if compare:
        args += ['--compare', compare]
    if only:
        args += ['--only', only]
    if export:
        args.append('--export')
    if no_ao:
        args.append('--no-ao')
    if sun_az is not None:
        args += ['--sun-az', str(sun_az)]
    code, out = _arch(*args)
    for line in out.splitlines():
        if line.startswith('ARCH_RESULT '):
            return json.dumps(json.loads(line[len('ARCH_RESULT '):]), indent=1)
    return 'build failed (exit %d):\n%s' % (code, out[-6000:])


if __name__ == '__main__':
    mcp.run()
