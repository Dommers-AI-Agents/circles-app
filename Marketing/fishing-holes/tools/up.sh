#!/bin/bash
if ! pgrep -f "xcodebuild test-without-building.*ShortcutDemoUITests" >/dev/null; then
  tmux kill-session -t fish-serve 2>/dev/null; tmux new -d -s fish-serve "/Users/wes/circles-app/Marketing/fishing-holes/tools/serve.sh"; sleep 6
  for i in $(seq 1 90); do R=$(xcrun simctl get_app_container 4A0A090B-1F56-4E99-BEBC-C3F5CD616B9D com.favcircles.circles.Circles-iOS-UIKitUITests.xctrunner data 2>/dev/null)/tmp/shortcut-demo; [ -f "$R/ready" ] && break; sleep 2; done
  echo "servant up"
fi
