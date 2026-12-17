#!/bin/zsh
# A printed code disc for a store figure's base, in place of the paper "TAP OR SCAN" label
# (Wes, 2026-12-17). See qr-disc.scad.
#   ./make-disc.sh <WINDOW CODE> <name>      e.g. ./make-disc.sh W0J1YW leroyfox
# Writes stl/<name>-disc-body.stl + stl/<name>-disc-ink.stl and preview-<name>-disc.png, and fails
# if Apple's QR detector cannot read the disc as it sits in a black base (light disc, dark code).
# FACE_UP=1 puts the code in the top two layers (files <name>-disc-up-*): the face never touches
# the plate, so it does not copy the Textured PEI grain whose glints stopped the first disc reading.
# FACE_BODY / FACE_INK (hex) set the two colours the check and the preview use.
# The link is the Totem label's: printAssetService.totemUrl = <sticker link>/p?t=totem.
set -e
export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH
CODE=${1:?usage: make-disc.sh <WINDOW CODE> <name>}; CODE=${CODE:u}
NAME=${2:?usage: make-disc.sh <WINDOW CODE> <name>}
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
TAG=disc
[[ -n $FACE_UP ]] && { SC+=(-D "face_up=true"); TAG=disc-up; }
[[ -n $FACE_BODY ]] && SC+=(-D "FACE_BODY=\"$FACE_BODY\"")
[[ -n $FACE_INK ]] && SC+=(-D "FACE_INK=\"$FACE_INK\"")
for p in body ink; do
  $SCAD --backend Manifold "${SC[@]}" -D "part=\"$p\"" --export-format binstl -o "$HERE/stl/$NAME-$TAG-$p.stl" "$HERE/qr-disc.scad" 2>&1 | grep -E "ECHO|ERROR|WARNING" || true
done
PNG="$HERE/preview-$NAME-$TAG.png"
$SCAD --backend Manifold --render "${SC[@]}" -D 'part="face"' --camera 0,0,0,0,0,0,150 --projection o --imgsize 1200,1200 --colorscheme Tomorrow -o "$PNG" "$HERE/qr-disc.scad" >/dev/null 2>&1
READ=$(swift - "$PNG" <<'SWIFT' 2>/dev/null
import CoreImage
let img = CIImage(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))!
let d = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!
print(d.features(in: img).compactMap { ($0 as? CIQRCodeFeature)?.messageString }.first ?? "NO READ")
SWIFT
)
[[ "$READ" == "$URL" ]] && echo "Disc scans: $READ" || { echo "Disc did NOT scan ($READ)"; exit 1; }
echo "Link (same as the NFC sticker's): $URL"
