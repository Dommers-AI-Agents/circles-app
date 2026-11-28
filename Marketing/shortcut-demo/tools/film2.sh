#!/bin/bash
S=/private/tmp/claude-501/-Users-wes-circles-app/ddabcdb7-f49d-45f4-b9a5-ec55ce0fc1f5/scratchpad/demo; U=4A0A090B-1F56-4E99-BEBC-C3F5CD616B9D
$S/up.sh; $S/c.sh "launch" "wait:9" >/dev/null
xcrun simctl openurl $U "https://api.favcircles.com/app/widget/sleepsounds"; sleep 5
$S/c.sh "tap:Play" "wait:2" "home" "wait:2.5" >/dev/null
$S/beat.sh C "sb-tap:Widgets, Open the Widgets tab" "wait:3" "drag:0.5,0.80,0.5,0.42" "wait:1.5" "drag:0.5,0.80,0.5,0.42" "wait:2.5"
$S/c.sh "tap:Home" "wait:1" "tap:Home" "wait:1.2" "tap:Activity" "wait:6" >/dev/null
xcrun simctl status_bar $U override --time "9:41" --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
xcrun simctl io $U screenshot $S/home_frame.png >/dev/null 2>&1
rm -f $S/D_home.mov; xcrun simctl io $U recordVideo --codec=h264 --force $S/D_home.mov > $S/rec.log 2>&1 &
sleep 3
$S/c.sh "wait:2" "drag:0.5,0.86,0.5,0.60" "wait:2" "drag:0.5,0.86,0.5,0.55" "wait:3" >/dev/null
pkill -INT -f "simctl io $U recordVideo"; sleep 2.5
ffmpeg -v error -y -i $S/D_home.mov -vf fps=30 -c:v libx264 -preset veryfast -crf 14 -pix_fmt yuv420p -an $S/D_home.mp4
$S/c.sh "tap:Home" "wait:1" "tap:Home" "wait:1" >/dev/null
echo FILMED
