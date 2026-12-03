#!/bin/bash
# take.sh <name> <cmd...> — film one take: start recording, run the commands
# through the servant, stop. Writes raw/<name>.mp4 (30 fps) and
# raw/<name>.marks (seconds from the start of the video for each mark:).
U=4A0A090B-1F56-4E99-BEBC-C3F5CD616B9D
D=$(cd "$(dirname "$0")/.." && pwd)
N=$1; shift
R=$(xcrun simctl get_app_container $U com.favcircles.circles.Circles-iOS-UIKitUITests.xctrunner data)/tmp/shortcut-demo
rm -f "$R/marks.txt" /tmp/fish-$N.mov
xcrun simctl io $U recordVideo --codec=h264 --force /tmp/fish-$N.mov > /tmp/fish-rec.log 2>&1 &
for i in $(seq 1 40); do grep -q "Recording started" /tmp/fish-rec.log && break; sleep 0.1; done
T0=$(python3 -c 'import time; print(time.time())')
sleep 1.5
"$D/tools/c.sh" "$@"
sleep 1.5
pkill -INT -f "simctl io $U recordVideo"; sleep 2.5
ffmpeg -v error -y -i /tmp/fish-$N.mov -vf fps=30 -c:v libx264 -preset veryfast -crf 14 -pix_fmt yuv420p -an "$D/raw/$N.mp4"
[ -f "$R/marks.txt" ] && python3 -c "
import sys; t0=float(sys.argv[1])
for l in open(sys.argv[2]): e,n=l.split(); print(f'{float(e)-t0:7.2f} {n}')" "$T0" "$R/marks.txt" | tee "$D/raw/$N.marks"
echo "$N $(ffprobe -v quiet -show_entries format=duration -of csv=p=0 "$D/raw/$N.mp4")s"
