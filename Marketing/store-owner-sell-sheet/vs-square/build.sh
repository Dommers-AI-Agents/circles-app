#!/bin/sh
# Renders both pages to US Letter PDFs plus proof/thumbnail images:
#   FavCircles-vs-Square.html          -> internal battle card (2 pages)
#   FavCircles-Switch-from-Square.html -> customer-facing one-pager
set -e
cd "$(dirname "$0")"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
for name in FavCircles-vs-Square FavCircles-Switch-from-Square; do
  "$CHROME" --headless=new --disable-gpu --no-pdf-header-footer \
    --print-to-pdf="$name.pdf" "file://$PWD/$name.html" 2>/dev/null
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --window-size=880,1120 \
    --screenshot="$name-proof.png" "file://$PWD/$name.html" 2>/dev/null
  sips -Z 640 "$name-proof.png" --out "$name-thumb.png" >/dev/null
done
echo "Built the PDFs, proofs and thumbnails"
