#!/bin/bash
# c.sh "<cmd1>" "<cmd2>" ... — send commands to the servant, wait for done, screenshot
U=4A0A090B-1F56-4E99-BEBC-C3F5CD616B9D
S=/private/tmp/claude-501/-Users-wes-circles-app/ddabcdb7-f49d-45f4-b9a5-ec55ce0fc1f5/scratchpad/demo
R=$(xcrun simctl get_app_container $U com.favcircles.circles.Circles-iOS-UIKitUITests.xctrunner data 2>/dev/null)/tmp/shortcut-demo
rm -f "$R/done"
printf '%s\n' "$@" > "$R/cmd.tmp" && mv "$R/cmd.tmp" "$R/cmd"
for i in $(seq 1 1400); do [ -f "$R/done" ] && break; sleep 0.25; done
[ -f "$R/done" ] || echo "TIMEOUT"
[ -f "$R/notes.txt" ] && { cat "$R/notes.txt"; rm -f "$R/notes.txt"; }
xcrun simctl io $U screenshot --type=jpeg $S/shot.jpg >/dev/null 2>&1; sips -Z 1100 $S/shot.jpg >/dev/null 2>&1
echo "R=$R"
