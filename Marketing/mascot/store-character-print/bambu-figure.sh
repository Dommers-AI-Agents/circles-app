#!/bin/zsh
# The Bambu Studio project for a store figure whose colours change by height (run on the MacBook,
# where Bambu Studio has a screen session):
#   ./bambu-figure.sh <name> "<Title>" <base filament> <figure filament> [top filament]
#   e.g. ./bambu-figure.sh valente "Valentes Italian Deli" green white red
# Filaments are the presets in ../favvy-print/presets (filament-pla-basic-<x>.json, or
# filament-pla-<x>.json for the matte ones). Uses stl/<name>-base.stl, -figure.stl and, with a third
# filament, -top.stl. Writes bambu/Store character - <Title>.3mf, sliced for the Textured PEI plate
# (Wes's plate), no supports. Prints time, grams per filament and filament loads.
set -e
HERE=${0:A:h}
P="${HERE:h}/favvy-print/presets"
BAMBU=/Applications/BambuStudio.app/Contents/MacOS/BambuStudio
NAME=${1:?name}; TITLE=${2:?title}; shift 2
(( $# == 2 || $# == 3 )) || { echo "Two or three filaments"; exit 1; }
PIECES=(base figure top); STLS=(); FILS=(); IDS=()
for i in {1..$#}; do
  F="$P/filament-pla-basic-${@[i]}.json"; [[ -f $F ]] || F="$P/filament-pla-${@[i]}.json"
  [[ -f $F ]] || { echo "No preset for ${@[i]}"; exit 1; }
  S="$HERE/stl/$NAME-${PIECES[i]}.stl"; [[ -f $S ]] || { echo "Missing $S"; exit 1; }
  FILS+=("$F"); STLS+=("$S"); IDS+=($i)
done
O=$(mktemp -d); mkdir -p "$O/x"
$BAMBU --curr-bed-type "Textured PEI Plate" --load-settings "$P/machine-P1S-0.4.json;$P/process-0.16-fine-3walls.json" \
  --load-filaments "${(j:;:)FILS}" --load-filament-ids "${(j:,:)IDS}" --assemble --slice 1 \
  --outputdir "$O" --export-3mf figure.3mf "${STLS[@]}" > "$O/log.txt" 2>&1 < /dev/null \
  || { echo "$NAME: slicing failed"; tail -5 "$O/log.txt"; exit 1; }
(cd "$O/x" && unzip -q ../figure.3mf && python3 - <<'PY'
import json
p = "Metadata/project_settings.config"; j = json.load(open(p))
d = j["different_settings_to_system"]
if "wall_loops" not in d[0]: d[0] = "wall_loops" if not d[0] else d[0] + ";wall_loops"   # Studio keeps the 3 walls on open
json.dump(j, open(p, "w"), indent=4)
PY
)
F="$HERE/bambu/Store character - $TITLE.3mf"
rm -f "$F"; (cd "$O/x" && zip -q -r "$F" . -x ".*")
S=$(grep -o 'prediction" value="[0-9]*"' "$O/x/Metadata/slice_info.config" | grep -o '[0-9]*')
echo "$TITLE: $((S / 3600)) h $((S % 3600 / 60)) min, grams $(grep -o 'used_g="[0-9.]*"' "$O/x/Metadata/slice_info.config" | grep -o '[0-9.]*' | paste -sd' ' -), $(grep -c '^M620 S' "$O/x/Metadata/plate_1.gcode") filament loads, colours $(grep -m1 '^; filament_colour' "$O/x/Metadata/plate_1.gcode" | cut -d= -f2)"
rm -rf "$O"
