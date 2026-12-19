#!/bin/bash
# shoot-icon.sh — film the Home Screen part as two short recordings (each
# SpringBoard touch makes XCUITest wait ~60 s for idle; long recordings drop frames):
#   raw/icon_press.mp4  press and hold the FavCircles icon, the menu opens
#   raw/icon_go.mp4     tap "Add a Place", the app opens on Add Place, then the commands given
U=4A0A090B-1F56-4E99-BEBC-C3F5CD616B9D
D=$(cd "$(dirname "$0")/.." && pwd)
C=/Users/wes/circles-app/Marketing/fishing-holes/tools/c.sh
rec(){ rm -f "$1"; xcrun simctl io $U recordVideo --codec=h264 --force "$1" > /tmp/fp-rec.log 2>&1 & }
stop(){ pkill -INT -f "simctl io $U recordVideo"; sleep 2.5; }
conv(){ ffmpeg -v error -y -i "$1" -vf fps=30 -c:v libx264 -preset veryfast -crf 14 -pix_fmt yuv420p -an "$2"; echo "$2 $(ffprobe -v quiet -show_entries format=duration -of csv=p=0 "$2")"; }
xcrun simctl status_bar $U override --time "9:41" --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
$C "home" "wait:2" >/dev/null
rec /tmp/fp_press.mov; sleep 3
$C "sb-press:FavCircles,1.8" >/dev/null &
P=$!; sleep 10; stop; wait $P
$C "sb-tap:Add a Place, Save somewhere you love" "$@" >/dev/null &
P=$!; sleep 50; rec /tmp/fp_go.mov; wait $P; sleep 1.5; stop
conv /tmp/fp_press.mov "$D/raw/icon_press.mp4"; conv /tmp/fp_go.mov "$D/raw/icon_go.mp4"
