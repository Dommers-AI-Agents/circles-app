#!/bin/zsh
# A FavCircles friend coin for one person (Wes, 2026-12-05).
#   1. Admin dashboard → People → the person → Friend coin → Make a coin (gives the code)
#   2. ./make-coin.sh <CODE> "<Name on the back>"
#   3. Print bambu/<CODE>/Coin <Name>.3mf (P1S, plate face down: smooth/textured PEI both work).
#      It PAUSES at 1.96 mm: press a 25 mm NFC sticker flat into the pocket, Resume.
#   4. Write the same link to the sticker (NFC Tools, or any NFC writer app) before or after.
# The link (QR + NFC): https://api.favcircles.com/q/<CODE>. Switching the coin off in the
# dashboard stops it connecting anyone (a scan then just sends a request).
set -e
CODE=${1:?usage: make-coin.sh <CODE> "<Name>"}
NAME=${2:?usage: make-coin.sh <CODE> "<Name>"}
CODE=${CODE:u}
HERE=${0:A:h}
BACKEND=${HERE:h:h:h}/backend
URL="https://api.favcircles.com/q/$CODE"
OUT="$HERE/bambu/$CODE"
mkdir -p "$OUT"
QR=$(node -e "
const q=require('$BACKEND/node_modules/qrcode').create(process.argv[1],{errorCorrectionLevel:'M'});
const n=q.modules.size,d=q.modules.data,rows=[];
for(let y=0;y<n;y++){const r=[];for(let x=0;x<n;x++)r.push(d[y*n+x]?1:0);rows.push('['+r.join(',')+']');}
process.stdout.write('['+rows.join(',')+']');" "$URL")
NAME_ESC=${NAME//\"/}
for p in body ink; do
  openscad --backend Manifold -D "qr=$QR" -D "name=\"$NAME_ESC\"" -D "part=\"$p\"" --export-format binstl -o "$OUT/coin-$p.stl" "$HERE/coin.scad" >/dev/null 2>&1
done
openscad --backend Manifold --render -D "qr=$QR" -D "name=\"$NAME_ESC\"" -D 'part="face"' --camera 0,0,0,0,0,0,140 --projection o --imgsize 1200,1200 --colorscheme Tomorrow -o "$OUT/face.png" "$HERE/coin.scad" >/dev/null 2>&1
openscad --backend Manifold --render -D "qr=$QR" -D "name=\"$NAME_ESC\"" -D 'part="preview"' --camera 0,0,0,0,0,0,140 --projection o --imgsize 1200,1200 --colorscheme Tomorrow -o "$OUT/back.png" "$HERE/coin.scad" >/dev/null 2>&1
echo "$URL" > "$OUT/link.txt"
echo "STLs + previews: $OUT"
echo "Link for the NFC sticker: $URL"
echo "Bambu project: ./bambu-coin.sh $CODE \"$NAME\" (runs Bambu Studio; on the MacBook)"
