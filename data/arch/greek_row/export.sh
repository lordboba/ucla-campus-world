#!/bin/sh
# Export Greek-row houses: AO bake (1024 px: small houses), GLB + manifest, Draco, verify.
#   data/arch/greek_row/export.sh beta_theta_pi [sigma_nu ...]     (from the repo root)
set -e
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
for s in "$@"; do
  (cd "$ROOT/tools/blender" && ARCH_DENOISE=0 ./arch build "buildings/$s.py" --engine cycles --export --ao-size 1024 2>&1 | grep -E "housekit|ao baked|exported|ARCH_RESULT" | cut -c1-300)
  node "$ROOT/tools/blender/draco_glb.cjs" "$ROOT/client/public/models/$s.glb"
  python3 "$ROOT/data/arch/greek_row/verify_glb.py" "$ROOT/client/public/models/$s.glb"
done
