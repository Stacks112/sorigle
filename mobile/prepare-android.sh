#!/usr/bin/env bash
# 안드로이드 프로젝트(cap add android 로 만든 android/)에 소리글의 아이콘과 마이크 권한을 넣는다.
# 쓰는 법: mobile 폴더에서  bash prepare-android.sh
set -euo pipefail
cd "$(dirname "$0")"
MANIFEST=android/app/src/main/AndroidManifest.xml
RES=android/app/src/main/res
ICON=../web/icons/icon-512.png
MASK=../web/icons/icon-maskable-512.png

# 녹음에 쓰는 권한 (이미 있으면 다시 넣지 않는다)
for p in RECORD_AUDIO MODIFY_AUDIO_SETTINGS; do
  if ! grep -q "android.permission.$p" "$MANIFEST"; then
    sed -i "s#</manifest>#    <uses-permission android:name=\"android.permission.$p\" />\n</manifest>#" "$MANIFEST"
  fi
done

# 아이콘: 크기별로 줄여 넣는다 (ImageMagick 이 없으면 기본 아이콘을 그대로 둔다)
if command -v convert >/dev/null 2>&1; then
  for d in mdpi:48:108 hdpi:72:162 xhdpi:96:216 xxhdpi:144:324 xxxhdpi:192:432; do
    name=${d%%:*}; rest=${d#*:}; size=${rest%%:*}; fore=${rest#*:}
    dir="$RES/mipmap-$name"
    [ -d "$dir" ] || continue
    convert "$ICON" -resize "${size}x${size}" "$dir/ic_launcher.png"
    convert "$ICON" -resize "${size}x${size}" "$dir/ic_launcher_round.png"
    convert "$MASK" -resize "${fore}x${fore}" "$dir/ic_launcher_foreground.png"
  done
else
  echo "convert 가 없어 기본 아이콘을 그대로 둡니다."
fi
echo "android 준비 끝"
