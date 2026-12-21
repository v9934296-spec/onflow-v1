#!/usr/bin/env bash
# Run on a clean, disposable macOS CI runner with a standalone Release .app.
set -euo pipefail
app="${1:?Pass the simulator .app path}"
output="${2:?Pass a directory for screenshots}"
mkdir -p "$output"
bundle=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")
test "$bundle" = com.onflow.lite
xcrun swiftc scripts/check-sign-in.swift -o "$RUNNER_TEMP/check-sign-in"
device=$(xcrun simctl list devices available --json | python3 -c '
import json, sys
devices = json.load(sys.stdin)["devices"]
ios = sorted((k for k in devices if ".iOS-" in k), key=lambda k: tuple(map(int, k.split("iOS-")[1].split("-"))), reverse=True)
phones = [d for runtime in ios for d in devices[runtime] if d["name"].startswith("iPhone")]
if not phones:
    sys.exit("No iPhone Simulator is installed on this runner.")
phone = next((p for p in phones if "SE (3rd generation)" in p["name"]), phones[0])
print("Testing " + phone["name"], file=sys.stderr)
print(phone["udid"])
')
xcrun simctl bootstatus "$device" -b
xcrun simctl install "$device" "$app"
check_launch() {
  local shot="$output/$1.png"
  xcrun simctl launch "$device" "$bundle"
  for attempt in {1..15}; do
    sleep 3
    if xcrun simctl io "$device" screenshot "$shot" && "$RUNNER_TEMP/check-sign-in" "$shot"; then
      return 0
    fi
  done
  echo "::error::Could not confirm Apple sign-in on the $1 launch"
  return 1
}
check_launch fresh
xcrun simctl terminate "$device" "$bundle"
xcrun simctl ui "$device" content_size extra-extra-extra-large
check_launch larger-text
