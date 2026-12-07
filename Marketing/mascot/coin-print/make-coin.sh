#!/bin/zsh
# A FavCircles friend coin (Wes, 2026-12-05). Every coin is the same compass coin; only the QR and
# the NFC sticker differ. No name.
#   1. Admin dashboard → People → the person → Friend coin → Make a coin (gives the code)
#   2. ./make-coin.sh <CODE> [<LETTER>]  (STLs + face/back previews; checks the face scans)
#      A LETTER (Wes, 2026-12-07: Brittany's coin has a B) is knocked into the middle of the code;
#      the code then uses the highest error correction (H) so it still scans, and checks it does
#      even blurred and shrunk.
#   3. ./bambu-coin.sh <CODE>         (on the MacBook: the Bambu Studio project)
#   4. Print face down. It PAUSES before the 1.96 mm layer: press a 25 mm NFC sticker into the
#      pocket (written with the same link first, and tested), Resume.
# The link (QR + NFC): https://api.favcircles.com/q/<CODE>. Switching the coin off in the
# dashboard stops it connecting anyone (a scan then just sends a request). bambu/ is gitignored.
set -e
CODE=${1:?usage: make-coin.sh <CODE>}
CODE=${CODE:u}
INITIAL=${2:u}
[[ -z $INITIAL || ${#INITIAL} -eq 1 ]] || { echo "One letter"; exit 1; }
# With a letter: Q (25% damage-tolerant) keeps the squares at 0.84 mm; H made
# 0.745 mm squares that melted into blobs and did not scan (Brittany's first print, 2026-12-07).
# ECL=M CLEAR=7 keeps the full 0.95 mm squares with a smaller letter.
ECL=${ECL:-$([[ -n $INITIAL ]] && echo Q || echo M)}
CLEAR=${CLEAR:-$([[ $ECL == M ]] && echo 7 || echo 9)}
HERE=${0:A:h}
OUT="$HERE/bambu/$CODE${SUFFIX:+-$SUFFIX}"
BACKEND=${HERE:h:h:h}/backend
URL="https://api.favcircles.com/q/$CODE"
mkdir -p "$OUT"
QR=$(node -e "
const q=require('$BACKEND/node_modules/qrcode').create(process.argv[1],{errorCorrectionLevel:process.argv[2]});
const n=q.modules.size,d=q.modules.data,rows=[];
for(let y=0;y<n;y++){const r=[];for(let x=0;x<n;x++)r.push(d[y*n+x]?1:0);rows.push('['+r.join(',')+']');}
process.stdout.write('['+rows.join(',')+']');" "$URL" "$ECL")
SC=(-D "qr=$QR" -D "initial=\"$INITIAL\"" -D "clear=$CLEAR")
for p in body ink; do
  openscad --backend Manifold "${SC[@]}" -D "part=\"$p\"" --export-format binstl -o "$OUT/coin-$p.stl" "$HERE/coin.scad" >/dev/null 2>&1
done
openscad --backend Manifold --render "${SC[@]}" -D 'part="face"' --camera 0,0,0,0,0,0,140 --projection o --imgsize 1200,1200 --colorscheme Tomorrow -o "$OUT/face.png" "$HERE/coin.scad" >/dev/null 2>&1
openscad --backend Manifold --render "${SC[@]}" -D 'part="show"' --camera 0,0,2,25,0,15,125 --imgsize 1200,1200 --colorscheme Tomorrow -o "$OUT/back.png" "$HERE/coin.scad" >/dev/null 2>&1
echo "$URL" > "$OUT/link.txt"
# The face must scan (macOS: Apple's QR detector reads the render)
if command -v swift >/dev/null; then
  READ=$(swift - "$OUT/face.png" <<'SWIFT' 2>/dev/null
import CoreImage
let img = CIImage(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))!
let d = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!
print(d.features(in: img).compactMap { ($0 as? CIQRCodeFeature)?.messageString }.first ?? "NO READ")
SWIFT
)
  [[ "$READ" == "$URL" ]] && echo "Face scans: $READ" || { echo "Face did NOT scan ($READ)"; exit 1; }
fi
echo "Files: $OUT"
echo "Link for the NFC sticker: $URL"
