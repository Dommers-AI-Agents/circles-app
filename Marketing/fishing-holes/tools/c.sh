#!/bin/bash
# c.sh "<cmd1>" "<cmd2>" ... — send commands to the servant, wait for done, screenshot to /tmp/fish-shot.jpg
R=$(xcrun simctl get_app_container 4A0A090B-1F56-4E99-BEBC-C3F5CD616B9D com.favcircles.circles.Circles-iOS-UIKitUITests.xctrunner data 2>/dev/null)/tmp/shortcut-demo
rm -f "$R/done"
printf '%s\n' "$@" > "$R/cmd.tmp" && mv "$R/cmd.tmp" "$R/cmd"
for i in $(seq 1 1400); do [ -f "$R/done" ] && break; sleep 0.25; done
[ -f "$R/done" ] || echo "TIMEOUT"
[ -f "$R/notes.txt" ] && { cat "$R/notes.txt"; rm -f "$R/notes.txt"; }
xcrun simctl io 4A0A090B-1F56-4E99-BEBC-C3F5CD616B9D screenshot --type=jpeg /tmp/fish-shot.jpg >/dev/null 2>&1; sips -Z 1000 /tmp/fish-shot.jpg >/dev/null 2>&1
