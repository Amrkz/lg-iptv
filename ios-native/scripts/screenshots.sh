#!/bin/bash
# usage: shoot.sh <sim-udid> <outdir>
set -u
UDID=$1; OUT=$2; mkdir -p "$OUT"
APP=/tmp/kayan-dd/Build/Products/Debug-iphonesimulator/Kayan.app
BID=com.amrkz.kayaniptv
xcrun simctl boot "$UDID" 2>/dev/null; xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl status_bar "$UDID" override --time 9:41 --dataNetwork wifi --wifiBars 3 --cellularBars 4 --batteryState charged --batteryLevel 100
xcrun simctl install "$UDID" "$APP"
COMMON=(-AppleLanguages "(ar)" -AppleLocale ar_SA -KayanLang ar -KayanDemo 1 -KayanDemoCity riyadh -KayanDemoDate 2027-02-20T16:40:00+03:00)
shot() { # name wait args...
  local name=$1 wait=$2; shift 2
  xcrun simctl terminate "$UDID" $BID 2>/dev/null
  xcrun simctl launch "$UDID" $BID "${COMMON[@]}" "$@" >/dev/null
  sleep "$wait"
  xcrun simctl io "$UDID" screenshot --type=png "$OUT/$name.png" >/dev/null 2>&1 && echo "saved $OUT/$name.png"
}
shot 0-warmup 3 -KayanDemoProfile adult
shot 1-ramadan-guide 6 -KayanDemoProfile adult -KayanDemoTab 4
shot 2-home 6 -KayanDemoProfile adult -KayanDemoTab 0
shot 3-kids-mode 6 -KayanDemoProfile kids -KayanDemoTab 0
shot 4-player 14 -KayanDemoProfile adult -KayanDemoTab 0 -KayanDemoPlay 1 -KayanDemoPlayKind live
shot 5-kids-movies 6 -KayanDemoProfile kids -KayanDemoTab 2
xcrun simctl terminate "$UDID" $BID 2>/dev/null
