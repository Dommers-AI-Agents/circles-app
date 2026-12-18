#!/bin/zsh
# The Bambu Studio projects for the code discs make-all-discs.sh built (run on the MacBook, where
# Bambu Studio has a screen session). One file per store in discs.txt, or only the names given:
#   ./bambu-discs.sh                 every store
#   ./bambu-discs.sh leroyfox yume   just these
# Writes bambu/Code disc - <Store>.3mf: filament 1 = the disc, filament 2 = the code, sliced face up
# for the Textured PEI plate (Wes's plate), no supports. Prints time, grams and filament loads.
set -e
HERE=${0:A:h}
P="${HERE:h}/coin-print/presets"
BAMBU=/Applications/BambuStudio.app/Contents/MacOS/BambuStudio
WORK=$(mktemp -d)
grep -v '^#' "$HERE/discs.txt" | while IFS='|' read -r NAME CODE L1 L2 TITLE BODY INK; do
  [[ -n $NAME ]] || continue
  (( $# == 0 )) || (( ${@[(Ie)$NAME]} )) || continue
  [[ -f "$HERE/stl/$NAME-disc-body.stl" ]] || { echo "Run make-all-discs.sh first ($NAME)"; exit 1; }
  O="$WORK/$NAME"; mkdir -p "$O/x"
  sed "s/#[0-9A-Fa-f]\{6\}/${BODY:u}/" "$P/filament-coin.json" > "$O/disc.json"
  sed "s/#[0-9A-Fa-f]\{6\}/${INK:u}/" "$P/filament-ink.json" > "$O/code.json"
  $BAMBU --curr-bed-type "Textured PEI Plate" --load-settings "$P/machine-P1S-0.4.json;$P/process-0.16-fine-3walls.json" \
    --load-filaments "$O/disc.json;$O/code.json" --load-filament-ids "1,2" --assemble --slice 1 \
    --outputdir "$O" --export-3mf disc.3mf "$HERE/stl/$NAME-disc-body.stl" "$HERE/stl/$NAME-disc-ink.stl" > "$O/log.txt" 2>&1 < /dev/null \
    || { echo "$NAME: slicing failed"; tail -5 "$O/log.txt"; exit 1; }
  (cd "$O/x" && unzip -q ../disc.3mf && python3 - <<'PY'
import json
p = "Metadata/project_settings.config"; j = json.load(open(p))
d = j["different_settings_to_system"]
if "wall_loops" not in d[0]: d[0] = "wall_loops" if not d[0] else d[0] + ";wall_loops"   # Studio keeps the 3 walls on open
json.dump(j, open(p, "w"), indent=4)
PY
  )
  F="$HERE/bambu/Code disc - $TITLE.3mf"
  rm -f "$F"; (cd "$O/x" && zip -q -r "$F" . -x ".*")
  S=$(grep -o 'prediction" value="[0-9]*"' "$O/x/Metadata/slice_info.config" | grep -o '[0-9]*')
  G=$(grep -o 'used_g="[0-9.]*"' "$O/x/Metadata/slice_info.config" | grep -o '[0-9.]*' | paste -sd+ - | bc)
  echo "$TITLE: $((S / 60)) min, $G g, $(grep -c '^M620 S' "$O/x/Metadata/plate_1.gcode") filament loads, colours $(grep -m1 '^; filament_colour' "$O/x/Metadata/plate_1.gcode" | cut -d= -f2)"
done
rm -rf "$WORK"
