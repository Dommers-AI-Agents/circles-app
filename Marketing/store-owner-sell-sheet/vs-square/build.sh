#!/bin/sh
# Renders FavCircles-vs-Square.html to a two-page US Letter PDF and a page-1 thumbnail.
set -e
cd "$(dirname "$0")"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CHROME" --headless=new --disable-gpu --no-pdf-header-footer \
  --print-to-pdf=FavCircles-vs-Square.pdf "file://$PWD/FavCircles-vs-Square.html" 2>/dev/null
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --window-size=880,2280 \
  --screenshot=proof.png "file://$PWD/FavCircles-vs-Square.html" 2>/dev/null
echo "Built FavCircles-vs-Square.pdf and proof.png"
