#!/usr/bin/env bash
# 아이폰 프로젝트(cap add ios 로 만든 ios/)에 마이크를 쓰는 까닭을 적는다 (없으면 녹음할 때 앱이 꺼진다).
# 쓰는 법: 맥의 mobile 폴더에서  bash prepare-ios.sh
set -euo pipefail
cd "$(dirname "$0")"
PLIST=ios/App/App/Info.plist
if ! /usr/libexec/PlistBuddy -c "Print :NSMicrophoneUsageDescription" "$PLIST" >/dev/null 2>&1; then
  /usr/libexec/PlistBuddy -c "Add :NSMicrophoneUsageDescription string 회의를 녹음해 글로 받아쓰는 데 마이크를 씁니다." "$PLIST"
fi
echo "ios 준비 끝"
