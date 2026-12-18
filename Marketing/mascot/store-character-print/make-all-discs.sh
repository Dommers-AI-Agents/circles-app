#!/bin/zsh
# Every store figure's code disc, from discs.txt (see make-disc.sh).
set -e
HERE=${0:A:h}
grep -v '^#' "$HERE/discs.txt" | while IFS='|' read -r NAME CODE L1 L2 TITLE BODY INK; do
  [[ -n $NAME ]] || continue
  FACE_BODY=$BODY FACE_INK=$INK "$HERE/make-disc.sh" "$CODE" "$NAME" "$L1${L2:+|$L2}"
done
