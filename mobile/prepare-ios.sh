#!/usr/bin/env bash
# 아이폰 프로젝트(cap add ios 로 만든 ios/)에 마이크를 쓰는 까닭을 적고 (없으면 녹음할 때 앱이 꺼진다), 화면이 꺼지지 않게 한다.
# 쓰는 법: 맥의 mobile 폴더에서  bash prepare-ios.sh
set -euo pipefail
cd "$(dirname "$0")"
PLIST=ios/App/App/Info.plist
if ! /usr/libexec/PlistBuddy -c "Print :NSMicrophoneUsageDescription" "$PLIST" >/dev/null 2>&1; then
  /usr/libexec/PlistBuddy -c "Add :NSMicrophoneUsageDescription string 회의를 녹음해 글로 받아쓰는 데 마이크를 씁니다." "$PLIST"
fi
# 받아쓰는 동안 화면이 꺼지면 일이 멈춘다. 앱이 보이는 동안에는 화면을 켜 둔다.
python3 - ios/App/App/AppDelegate.swift <<'PY'
import sys
path = sys.argv[1]
text = open(path, encoding="utf-8").read()
line = "UIApplication.shared.isIdleTimerDisabled = true"
mark = "// Override point for customization after application launch."
if line not in text:
    if text.count(mark) != 1:
        raise SystemExit("AppDelegate.swift 에서 끼울 자리를 찾지 못했어요")
    text = text.replace(mark, mark + "\n        " + line)
    open(path, "w", encoding="utf-8").write(text)
PY
echo "ios 준비 끝"
