#!/bin/bash
# Native Kayan for iPhone (SwiftUI + AVKit). Usage: bash ios-native/build.sh [sim|archive|shots|all]
# Never uploads anything. The archive goes to ~/Developer/kayan-native-archive/.
set -euo pipefail
cd "$(dirname "$0")"
STEP=${1:-all}
VER=$(grep -m1 "MARKETING_VERSION" KayanNative.xcodeproj/project.pbxproj | sed 's/[^0-9.]//g')
BUILD=$(grep -m1 "CURRENT_PROJECT_VERSION" KayanNative.xcodeproj/project.pbxproj | sed 's/[^0-9]//g')
if [[ $STEP == sim || $STEP == all || $STEP == shots ]]; then
  xcodebuild -project KayanNative.xcodeproj -scheme Kayan -configuration Debug \
    -destination 'platform=iOS Simulator,name=iPhone 16 Pro Max' -derivedDataPath /tmp/kayan-dd build | tail -1
fi
if [[ $STEP == shots || $STEP == all ]]; then
  bash scripts/screenshots.sh "$(xcrun simctl list devices available | grep 'iPhone 16 Pro Max (' | head -1 | sed -E 's/.*\(([0-9A-F-]{36})\).*/\1/')" ../store/ios-native-screenshots/6.9
fi
if [[ $STEP == archive || $STEP == all ]]; then
  mkdir -p ~/Developer/kayan-native-archive
  xcodebuild -project KayanNative.xcodeproj -scheme Kayan -configuration Release -destination 'generic/platform=iOS' \
    -archivePath ~/Developer/kayan-native-archive/Kayan-$VER-$BUILD.xcarchive -derivedDataPath /tmp/kayan-dd-release \
    -allowProvisioningUpdates archive | tail -1
fi
