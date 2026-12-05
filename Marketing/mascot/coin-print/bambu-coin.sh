#!/bin/zsh
# The Bambu Studio project for a coin made by make-coin.sh (run this where Bambu Studio runs with a
# screen session: on the MacBook; headless it hangs on the mini).
#   ./bambu-coin.sh <CODE> "<Name>"
# (bambu/ is gitignored: a coin's code is its invite.) Writes bambu/<CODE>/Coin <Name>.3mf: filament 1 = white body, filament 2 = navy code + back,
# and a PAUSE before the 1.96 mm layer: press the 25 mm NFC sticker into the pocket, Resume.
set -e
CODE=${1:?usage: bambu-coin.sh <CODE> "<Name>"}
NAME=${2:?usage: bambu-coin.sh <CODE> "<Name>"}
CODE=${CODE:u}
HERE=${0:A:h}
OUT="$HERE/bambu/$CODE"
P="$HERE/presets"
BAMBU=/Applications/BambuStudio.app/Contents/MacOS/BambuStudio
PAUSE_Z=1.96
FILE="Coin $NAME.3mf"
[[ -f "$OUT/coin-body.stl" ]] || { echo "Run make-coin.sh first"; exit 1; }
$BAMBU --load-settings "$P/machine-P1S-0.4.json;$P/process-0.16-fine-3walls.json" \
  --load-filaments "$P/filament-body-white.json;$P/filament-ink-navy.json" --load-filament-ids "1,2" \
  --assemble --outputdir "$OUT" --export-3mf "$FILE" "$OUT/coin-body.stl" "$OUT/coin-ink.stl" >/dev/null 2>&1
# The pause for the NFC sticker (Bambu reads Metadata/custom_gcode_per_layer.xml; type 1 = pause)
TMP=$(mktemp -d)
mkdir -p "$TMP/Metadata"
cat > "$TMP/Metadata/custom_gcode_per_layer.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<custom_gcodes_per_layer>
<plate>
<plate_info id="1"/>
<layer top_z="$PAUSE_Z" type="1" extruder="1" color="" extra="Put the NFC sticker in the pocket" gcode="M400 U1"/>
<mode value="MultiAsSingle"/>
</plate>
</custom_gcodes_per_layer>
XML
(cd "$TMP" && zip -q "$OUT/$FILE" Metadata/custom_gcode_per_layer.xml)
rm -rf "$TMP"
echo "Bambu project: $OUT/$FILE"
if [[ -n $CHECK ]]; then
  # Slice a copy to check the pause, the swaps, time and grams
  $BAMBU --slice 0 --outputdir "$OUT" --export-3mf "sliced.3mf" "$OUT/$FILE" >/dev/null 2>&1 || true
  if [[ -f "$OUT/sliced.3mf" ]]; then
    G=$(mktemp -d); (cd "$G" && unzip -q -o "$OUT/sliced.3mf" 'Metadata/plate_1.gcode' 'Metadata/slice_info.config')
    echo "pause lines: $(grep -c 'M400 U1' "$G/Metadata/plate_1.gcode")"
    grep -n 'M400 U1' "$G/Metadata/plate_1.gcode" | head -3
    echo "filament loads (M620 S): $(grep -c '^M620 S' "$G/Metadata/plate_1.gcode")"
    grep -o 'prediction" value="[0-9]*"\|used_g="[0-9.]*"' "$G/Metadata/slice_info.config"
    cp "$G/Metadata/plate_1.gcode" "$OUT/check.gcode"; rm -rf "$G" "$OUT/sliced.3mf"
  fi
fi
