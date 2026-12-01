#!/bin/bash
# Export bike props as instancing GLBs: arch --export (AO bake + GLB + manifest), then move the GLB to
# client/public/models/props/bike/<name>.glb, delete the landmark manifest (props are not landmarks),
# and Draco-compress. Usage (repo root): tools/blender/buildings/_bike_export.sh rack_u shelter ...
# ARCH (default tools/blender/arch) may name a wrapper that limits concurrent Blender builds.
set -e
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
ARCH=${ARCH:-$ROOT/tools/blender/arch}
mkdir -p "$ROOT/client/public/models/props/bike"
for n in "$@"; do
  (cd "$ROOT/tools/blender" && ARCH_DENOISE=${ARCH_DENOISE:-0} "$ARCH" build buildings/bike_$n.py --engine cycles --export --ao-size ${AO_SIZE:-512} --ao-samples 64) | grep -E "ARCH_RESULT|Error|Traceback" | cut -c1-160
  rm -f "$ROOT/client/src/world/landmarks/bike_$n.json"
  mv "$ROOT/client/public/models/bike_$n.glb" "$ROOT/client/public/models/props/bike/$n.glb"
  (cd "$ROOT" && node tools/blender/draco_glb.cjs "client/public/models/props/bike/$n.glb")
done
