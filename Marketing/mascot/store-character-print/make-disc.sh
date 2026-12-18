#!/bin/zsh
# A printed code disc for a store figure's base, in place of the paper "TAP OR SCAN" label
# (Wes, 2026-12-17). See qr-disc.scad.
#   ./make-disc.sh <WINDOW CODE> <name> ["STORE NAME"]
#   e.g. ./make-disc.sh W0J1YW leroyfox "LEROY|FOX"       (| starts a second line)
# Writes stl/<name>-disc-body.stl + stl/<name>-disc-ink.stl, preview-<name>-disc.png (the face) and,
# with a store name, preview-<name>-disc-under.png (the name engraved underneath, no extra colour).
# Fails if Apple's QR detector cannot read the disc as it sits in a black base.
# The code prints face UP (top two layers). FACE_DOWN=1 makes the plate-side version (smooth plates
# only: a textured plate's grain glints and stops the read; no name, the code is on that side).
# FACE_BODY / FACE_INK (hex) set the two colours the check and the preview use.
# The link is the Totem label's: printAssetService.totemUrl = <sticker link>/p?t=totem.
# Then, on the MacBook: ./bambu-disc.sh <name> "<Store>" <disc hex> <code hex>
set -e
export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH
USAGE='usage: make-disc.sh <WINDOW CODE> <name> ["STORE NAME"]'
CODE=${1:?$USAGE}; CODE=${CODE:u}
NAME=${2:?$USAGE}
TEXT=${3:u}
HERE=${0:A:h}
BACKEND=${HERE:h:h:h}/backend
SCAD=${OPENSCAD:-/Applications/OpenSCAD.app/Contents/MacOS/OpenSCAD}
URL="https://api.favcircles.com/s/$CODE/p?t=totem"
# Level L keeps the code at 29 squares; M needs 33, too small to print in this recess
QR=$(node -e "
const q=require('$BACKEND/node_modules/qrcode').create(process.argv[1],{errorCorrectionLevel:'L'});
const n=q.modules.size,d=q.modules.data,rows=[];
if(n!==29){console.error('code is '+n+' squares, not 29');process.exit(1);}
for(let y=0;y<n;y++){const r=[];for(let x=0;x<n;x++)r.push(d[y*n+x]?1:0);rows.push('['+r.join(',')+']');}
process.stdout.write('['+rows.join(',')+']');" "$URL")
SC=(-D "qr=$QR")
[[ -n $FACE_DOWN ]] && SC+=(-D "face_up=false")
[[ -n $FACE_BODY ]] && SC+=(-D "FACE_BODY=\"$FACE_BODY\"")
[[ -n $FACE_INK ]] && SC+=(-D "FACE_INK=\"$FACE_INK\"")
if [[ -n $TEXT && -z $FACE_DOWN ]]; then
  ROWS=("${(@s:|:)TEXT}")
  (( $#ROWS <= 3 )) || { echo "Three lines at most"; exit 1; }
  LONGEST=0; for l in $ROWS; do (( ${#l} > LONGEST )) && LONGEST=${#l}; done
  # Capitals in Avenir Next Bold run about 0.92 of their height wide; keep the longest line inside 30 mm
  SIZE=$(( 30.0 / (0.92 * LONGEST) )); (( SIZE > 5.2 )) && SIZE=5.2
  (( $#ROWS == 3 && SIZE > 4.2 )) && SIZE=4.2
  (( SIZE >= 2.6 )) || { echo "\"$TEXT\" is too long for one line: break it with |"; exit 1; }
  SC+=(-D "name_lines=[\"${(j:",":)ROWS}\"]" -D "name_size=$SIZE")
fi
for p in body ink; do
  $SCAD --backend Manifold "${SC[@]}" -D "part=\"$p\"" --export-format binstl -o "$HERE/stl/$NAME-disc-$p.stl" "$HERE/qr-disc.scad" 2>&1 | grep -E "ERROR|WARNING" || true
done
PNG="$HERE/preview-$NAME-disc.png"
$SCAD --backend Manifold --render "${SC[@]}" -D 'part="face"' --camera 0,0,0,0,0,0,150 --projection o --imgsize 1200,1200 --colorscheme Tomorrow -o "$PNG" "$HERE/qr-disc.scad" >/dev/null 2>&1
[[ -n $TEXT && -z $FACE_DOWN ]] && $SCAD --backend Manifold --render "${SC[@]}" -D 'part="under"' --camera 0,0,0,0,0,0,110 --projection o --imgsize 800,800 --colorscheme Tomorrow -o "$HERE/preview-$NAME-disc-under.png" "$HERE/qr-disc.scad" >/dev/null 2>&1
READ=$(swift - "$PNG" <<'SWIFT' 2>/dev/null
import CoreImage
let img = CIImage(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))!
let d = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!
print(d.features(in: img).compactMap { ($0 as? CIQRCodeFeature)?.messageString }.first ?? "NO READ")
SWIFT
)
[[ "$READ" == "$URL" ]] && echo "$NAME: disc scans: $READ" || { echo "$NAME: disc did NOT scan ($READ)"; exit 1; }
