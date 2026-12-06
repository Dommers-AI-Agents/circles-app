#!/bin/zsh
# The Bambu Studio project for a coin made by make-coin.sh (run this where Bambu Studio runs with a
# screen session: on the MacBook; headless it hangs on the mini).
#   ./bambu-coin.sh <CODE>                  one coin
#   ./bambu-coin.sh <CODE> <CODE> ...       up to 9 coins on one plate (one pause, same colour swaps);
#                                           prints where each code sits so each gets its own sticker
# (bambu/ is gitignored: a coin's code is its invite.) Writes bambu/<CODE>/Coin <CODE>.3mf: filament 1 = the coin (gold), filament 2 = the code + compass (black),
# and a PAUSE before the 1.96 mm layer: press the 25 mm NFC sticker into the pocket, Resume.
set -e
export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH   # openscad over a plain ssh
(( $# )) || { echo "usage: bambu-coin.sh <CODE> [<CODE> ...]"; exit 1; }
(( $# <= 9 )) || { echo "9 coins a plate at most (P1S)"; exit 1; }
CODES=(${(U)@})
HERE=${0:A:h}
for C in $CODES; do [[ -f "$HERE/bambu/$C/coin-body.stl" ]] || { echo "Run make-coin.sh $C first"; exit 1; }; done
if (( $# == 1 )); then
  CODE=$CODES[1]
  OUT="$HERE/bambu/$CODE"
  FILE="Coin $CODE.3mf"
else
  # One plate: lay the coins out in a grid (50 mm apart) and merge each part, same offsets for both
  OUT="$HERE/bambu/plate-${(j:-:)CODES}"
  FILE="Coins ${(j:, :)CODES}.3mf"
  mkdir -p "$OUT"
  COLS=$(( $# <= 4 ? 2 : 3 )); (( $# == 2 )) && COLS=2
  ROWS=$(( ($# + COLS - 1) / COLS ))
  MAP="$OUT/where-each-coin-is.txt"
  : > "$MAP"
  for p in body ink; do
    S="$OUT/merge-$p.scad"; : > "$S"
    i=0
    for C in $CODES; do
      X=$(( (i % COLS) * 50 )); Y=$(( (ROWS - 1 - i / COLS) * 50 ))
      echo "translate([$X,$Y,0]) import(\"$HERE/bambu/$C/coin-$p.stl\");" >> "$S"
      i=$((i+1))
    done
    openscad --backend Manifold --export-format binstl -o "$OUT/coin-$p.stl" "$S" >/dev/null 2>&1
    rm -f "$S"
  done
  # Where each code sits, looking at the printer from the front (back row first)
  echo "Looking at the printer from the front (the coins print face down):" >> "$MAP"
  for (( r=0; r<ROWS; r++ )); do
    LINE=""
    for (( c=0; c<COLS; c++ )); do
      k=$(( r*COLS + c + 1 )); (( k <= $# )) && LINE+=$(printf "%-12s" $CODES[$k])
    done
    (( r == 0 )) && LABEL="back " || { (( r == ROWS-1 )) && LABEL="front" || LABEL="     "; }
    echo "  $LABEL  $LINE" >> "$MAP"
  done
fi
P="$HERE/presets"
BAMBU=/Applications/BambuStudio.app/Contents/MacOS/BambuStudio
PAUSE_Z=1.96
$BAMBU --load-settings "$P/machine-P1S-0.4.json;$P/process-0.16-fine-3walls.json" \
  --load-filaments "$P/filament-coin.json;$P/filament-ink.json" --load-filament-ids "1,2" \
  --assemble --outputdir "$OUT" --export-3mf "$FILE" "$OUT/coin-body.stl" "$OUT/coin-ink.stl" >/dev/null 2>&1
# The pause for the NFC sticker (Bambu reads Metadata/custom_gcode_per_layer.xml; type 1 = pause)
TMP=$(mktemp -d)
mkdir -p "$TMP/Metadata"
cat > "$TMP/Metadata/custom_gcode_per_layer.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<custom_gcodes_per_layer>
<plate>
<plate_info id="1"/>
<layer top_z="$PAUSE_Z" type="1" extruder="1" color="" extra="Put the NFC stickers in the pockets" gcode="M400 U1"/>
<mode value="MultiAsSingle"/>
</plate>
</custom_gcodes_per_layer>
XML
(cd "$TMP" && zip -q "$OUT/$FILE" Metadata/custom_gcode_per_layer.xml)
rm -rf "$TMP"
echo "Bambu project: $OUT/$FILE"
[[ -n $MAP ]] && cat "$MAP"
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
