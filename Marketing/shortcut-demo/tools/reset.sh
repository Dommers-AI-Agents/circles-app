#!/bin/bash
U=4A0A090B-1F56-4E99-BEBC-C3F5CD616B9D
/private/tmp/claude-501/-Users-wes-circles-app/ddabcdb7-f49d-45f4-b9a5-ec55ce0fc1f5/scratchpad/demo/up.sh; /private/tmp/claude-501/-Users-wes-circles-app/ddabcdb7-f49d-45f4-b9a5-ec55ce0fc1f5/scratchpad/demo/c.sh "activate" "wait:2" >/dev/null
xcrun simctl openurl $U "https://api.favcircles.com/app/widget/workouts"; sleep 5; /private/tmp/claude-501/-Users-wes-circles-app/ddabcdb7-f49d-45f4-b9a5-ec55ce0fc1f5/scratchpad/demo/discard.sh 0.388 0.474
xcrun simctl openurl $U "https://api.favcircles.com/app/widget/sleepsounds"; sleep 5; /private/tmp/claude-501/-Users-wes-circles-app/ddabcdb7-f49d-45f4-b9a5-ec55ce0fc1f5/scratchpad/demo/c.sh "tap:Pause" "wait:1" "tapc:Ocean, " "wait:1.5" >/dev/null
