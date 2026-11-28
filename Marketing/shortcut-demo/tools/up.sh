#!/bin/bash
# up.sh — (re)start the servant if it is not running, wait until ready
if ! pgrep -f "xcodebuild test-without-building.*ShortcutDemoUITests" >/dev/null; then
  tmux kill-session -t demo-serve 2>/dev/null; tmux new -d -s demo-serve "/private/tmp/claude-501/-Users-wes-circles-app/ddabcdb7-f49d-45f4-b9a5-ec55ce0fc1f5/scratchpad/demo/serve.sh"; sleep 6
  for i in $(seq 1 60); do R=$(xcrun simctl get_app_container 4A0A090B-1F56-4E99-BEBC-C3F5CD616B9D com.favcircles.circles.Circles-iOS-UIKitUITests.xctrunner data 2>/dev/null)/tmp/shortcut-demo; [ -f "$R/ready" ] && break; sleep 2; done
  echo "servant up"
fi
