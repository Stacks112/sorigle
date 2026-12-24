#!/usr/bin/env bash
# Starts the built app on a running Android emulator and checks, through the
# WebView's debugging socket, that the page and its in-page backend come up.
# usage: bash mobile/smoke.sh path/to/app-debug.apk
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
adb install -r "$1"
adb shell monkey -p io.github.stacks112.sorigul -c android.intent.category.LAUNCHER 1
sock=""
for _ in $(seq 1 40); do
  sock="$(adb shell cat /proc/net/unix 2>/dev/null | grep -o 'webview_devtools_remote_[0-9]*' | head -1 || true)"
  [ -n "$sock" ] && break
  sleep 2
done
if [ -z "$sock" ]; then
  echo "::error title=smoke::the app did not open a WebView debugging socket"
  adb logcat -d -t 80 || true
  exit 1
fi
adb forward tcp:9222 "localabstract:$sock"
status=0
node "$here/smoke.mjs" || status=$?
adb exec-out screencap -p > smoke.png || true
exit "$status"
