#!/bin/sh
# Fills the template (icon + QR come from the founding sell sheet) and renders
# the two-sided US Letter PDF plus a proof image.
set -e
cd "$(dirname "$0")"
python3 - <<'PY'
import re
tpl=open('business-sell-sheet-template.html').read()
built=open('../FavCircles-Founding-Store-Sell-Sheet.html').read()
icon=re.search(r'data:image/png;base64,([A-Za-z0-9+/=]+)',built).group(1)
qr=re.search(r'<path d="([^"]+)"',built).group(1)
open('FavCircles-Business-Sell-Sheet.html','w').write('<!DOCTYPE html>\n<html lang="en">\n'+tpl.replace('__ICON_B64__',icon).replace('__QR_PATH__',qr))
PY
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CHROME" --headless=new --disable-gpu --no-pdf-header-footer \
  --print-to-pdf="FavCircles-Business-Sell-Sheet.pdf" "file://$PWD/FavCircles-Business-Sell-Sheet.html" 2>/dev/null
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --window-size=880,2260 \
  --screenshot="proof.png" "file://$PWD/FavCircles-Business-Sell-Sheet.html" 2>/dev/null
echo "Built the PDF and proof"
