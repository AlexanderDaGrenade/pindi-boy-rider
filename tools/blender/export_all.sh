#!/bin/sh
# Re-export every game model from the .blend sources.
#   tools/blender/export_all.sh /path/to/sprites/blend
# The .blend files live in the project library (sprites/blend/), not in git.
set -e
SRC="${1:?usage: export_all.sh BLEND_DIR}"
BLENDER="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
OUT="$(cd "$(dirname "$0")/../.." && pwd)/public/assets/models"
SCRIPT="$(cd "$(dirname "$0")" && pwd)/export_gltf.py"
mkdir -p "$OUT"

# name  kind  tris  [extra args]
run() {
  name=$1; kind=$2; tris=$3; shift 3
  echo "== $name"
  "$BLENDER" -b --disable-autoexec "$SRC/$name.blend" --python "$SCRIPT" -- \
    --kind "$kind" --out "$OUT/$name.glb" --tris "$tris" "$@" 2>&1 | grep -E "\[export\] wrote|Error|Traceback"
}

# Player
run cockpit        cockpit 8000
# Traffic
run car_mehran     car     7000
run rickshaw       rickshaw 7000
run truck          truck   9000
run wagon          car     7000
run donkey_cart    car     6000 --parts donkey
run doodh_wala     bike    4000
run one_wheel_boy  bike    4000
run wrong_way_bike bike    4000
run police_bike    bike    5000
run bakra          static  2500 --parts leg-1-1,leg-11,leg1-1,leg11,ghead --part-tris 300
# Naka
run thulla         static  2500
run barricade      static  800
run boom_gate      static  1500 --mesh-part "arm=arm,cw,refl*,chain,sign,signback@pivot"
run cone           static  400
run banner_naka    static  1500
run banner_ahead   static  1500
# Pickups
run coin           static  600
run fuel           static  1200
run poyon_oil      static  1000
run helmet         static  1500
# Hazards
run pothole        static  2000
run speed_breaker  static  2500
run open_gutter    static  1500
run puddle         static  1500
# Roadside
run chai_dhaba     static  5000
run gol_gappay     car     3500
run electric_pole  static  3000
run billboard      static  1200
