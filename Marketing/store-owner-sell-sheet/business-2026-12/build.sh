#!/bin/sh
# Fills the template (icon + QR come from the founding sell sheet) and renders
# the two-sided US Letter PDF, the one-page "everything included" PDF, and a proof image.
set -e
cd "$(dirname "$0")"
python3 - <<'PY'
import re
tpl=open('business-sell-sheet-template.html').read()
built=open('../FavCircles-Founding-Store-Sell-Sheet.html').read()
icon=re.search(r'data:image/png;base64,([A-Za-z0-9+/=]+)',built).group(1)
qr=re.search(r'<path d="([^"]+)"',built).group(1)
fill=lambda t: '<!DOCTYPE html>\n<html lang="en">\n'+t.replace('__ICON_B64__',icon).replace('__QR_PATH__',qr)
open('FavCircles-Business-Sell-Sheet.html','w').write(fill(tpl))
# The one-pager: only the "everything included" side
a=tpl.index('<!-- ================= SIDE 1'); b=tpl.index('<!-- ================= SIDE 2')
open('FavCircles-Business-Whats-Included.html','w').write(fill(tpl[:a]+tpl[b:]))
PY
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
for name in FavCircles-Business-Sell-Sheet FavCircles-Business-Whats-Included; do
  "$CHROME" --headless=new --disable-gpu --no-pdf-header-footer \
    --print-to-pdf="$name.pdf" "file://$PWD/$name.html" 2>/dev/null
done
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --window-size=880,1130 \
  --screenshot="proof.png" "file://$PWD/FavCircles-Business-Sell-Sheet.html" 2>/dev/null
echo "Built the PDFs and proof"
