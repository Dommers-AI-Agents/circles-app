#!/bin/bash
R=$(xcrun simctl get_app_container 4A0A090B-1F56-4E99-BEBC-C3F5CD616B9D com.favcircles.circles.Circles-iOS-UIKitUITests.xctrunner data 2>/dev/null)/tmp/shortcut-demo
rm -f "$R/ready" "$R/cmd" "$R/done"
cd /Users/wes/circles-app/ios
TEST_RUNNER_SHORTCUT_DEMO=1 xcodebuild test-without-building -xctestrun /Users/wes/Library/Developer/Xcode/DerivedData/circles-cli-tests/Build/Products/Circles-iOS_Circles-iOS_iphonesimulator27.2-arm64.xctestrun -parallel-testing-enabled NO -destination "id=4A0A090B-1F56-4E99-BEBC-C3F5CD616B9D" -only-testing:Circles-iOSUITests/ShortcutDemoUITests > /private/tmp/claude-501/-Users-wes-circles-app/ddabcdb7-f49d-45f4-b9a5-ec55ce0fc1f5/scratchpad/demo/test.log 2>&1
