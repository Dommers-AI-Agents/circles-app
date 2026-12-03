#!/bin/bash
R=$(xcrun simctl get_app_container 4A0A090B-1F56-4E99-BEBC-C3F5CD616B9D com.favcircles.circles.Circles-iOS-UIKitUITests.xctrunner data 2>/dev/null)/tmp/shortcut-demo
rm -f "$R/ready" "$R/cmd" "$R/done"
cd /Users/wes/circles-app/ios
TEST_RUNNER_SHORTCUT_DEMO=1 xcodebuild test-without-building -xctestrun /Users/wes/Library/Developer/Xcode/DerivedData/circles-cli-tests/Build/Products/Circles-iOS_Circles-iOS_iphonesimulator27.2-arm64.xctestrun -parallel-testing-enabled NO -destination "id=4A0A090B-1F56-4E99-BEBC-C3F5CD616B9D" -only-testing:Circles-iOSUITests/ShortcutDemoUITests > /tmp/fishing-servant.log 2>&1
