#!/bin/bash
# Renders every slide in slides.json to out/NN.jpg (1080×1350) with headless
# Chrome via a local server (fetch() needs http, not file://). A throwaway
# Chrome profile keeps headless from hanging on the everyday profile.
set -e
cd "$(dirname "$0")"
mkdir -p out
PORT=8766
python3 -m http.server $PORT >/dev/null 2>&1 & SERVER=$!
PROFILE=$(mktemp -d)
trap 'kill $SERVER; rm -rf "$PROFILE"' EXIT
sleep 1
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
COUNT=$(python3 -c "import json; print(len(json.load(open('slides.json'))['slides']))")
for ((i = 0; i < COUNT; i++)); do
  NN=$(printf "%02d" $((i + 1)))
  rm -f "out/$NN.png"
  "$CHROME" --headless=new --user-data-dir="$PROFILE" --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --window-size=1080,1350 --virtual-time-budget=6000 --screenshot="$PWD/out/$NN.png" \
    "http://localhost:$PORT/slide.html?n=$i" >/dev/null 2>&1 & CPID=$!
  for _ in $(seq 60); do [ -s "out/$NN.png" ] && break; sleep 0.5; done
  sleep 0.5; kill $CPID 2>/dev/null || true; wait $CPID 2>/dev/null || true
  sips -s format jpeg -s formatOptions 90 "out/$NN.png" --out "out/$NN.jpg" >/dev/null && rm "out/$NN.png"
done
ls out | wc -l | xargs echo "rendered:"
