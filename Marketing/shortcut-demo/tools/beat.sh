#!/bin/bash
# beat.sh <name> <cmd...> — film one shortcut beat as two short recordings:
#   <name>_press.mov  the long-press and the menu opening
#   <name>_go.mov     the tap on the menu row and everything after (cmds; the first must be the sb-tap)
U=4A0A090B-1F56-4E99-BEBC-C3F5CD616B9D
S=/private/tmp/claude-501/-Users-wes-circles-app/ddabcdb7-f49d-45f4-b9a5-ec55ce0fc1f5/scratchpad/demo
N=$1; shift
rec(){ rm -f $1; xcrun simctl io $U recordVideo --codec=h264 --force $1 > $S/rec.log 2>&1 & }
stop(){ pkill -INT -f "simctl io $U recordVideo"; sleep 2.5; }
xcrun simctl status_bar $U override --time "9:41" --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
rec $S/${N}_press.mov; sleep 3
$S/c.sh "sb-press:FavCircles,1.4" >/dev/null &
P=$!
sleep 9; stop; wait $P
$S/c.sh "$@" >/dev/null &
P=$!
sleep 53; rec $S/${N}_go.mov; wait $P; sleep 1; stop
for f in press go; do ffmpeg -v error -y -i $S/${N}_$f.mov -vf fps=30 -c:v libx264 -preset veryfast -crf 14 -pix_fmt yuv420p -an $S/${N}_$f.mp4; echo "${N}_$f $(ffprobe -v quiet -show_entries format=duration -of csv=p=0 $S/${N}_$f.mp4)"; done
