#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""웹판의 홈 화면 아이콘 만들기.  python3 web/tools/make_icons.py   (Pillow 필요)

설치판 아이콘(pkg/Sorigul/app/icon.ico)은 가장 큰 것이 256픽셀이라 512로 늘리면 흐려집니다.
그래서 같은 그림(잎 초록 둥근 네모, 소리 막대 셋, 글 줄 셋)을 256 칸 좌표 그대로 크게 다시 그립니다.
다시 그린 것이 icon.ico 와 어긋나면 멈춥니다. 그림을 바꾸려면 아래 좌표와 icon.ico 를 같이 고치세요.
web/build.py 는 여기서 만든 PNG 를 복사만 하므로 Pillow 가 없어도 됩니다.
"""
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageStat

WEB = Path(__file__).resolve().parent.parent
ICO = WEB.parent / "pkg" / "Sorigul" / "app" / "icon.ico"
OUT = WEB / "icons"

GREEN = (47, 111, 94, 255)
WHITE = (255, 255, 255, 255)
RADIUS = 64
# 256 칸 좌표 (왼쪽, 위, 오른쪽, 아래). 끝은 모두 둥글다
BARS = [(44, 97, 63, 159), (76, 65, 95, 191), (108, 87, 127, 169),
        (145, 81.5, 217.5, 100), (145, 118.5, 217.5, 137), (145, 155.5, 196, 174.5)]


def draw(size, bleed=False, scale=1.0):
    """bleed: 둥근 네모 대신 가득 찬 초록. scale: 막대 그림만 가운데로 줄이기."""
    big = size * 4
    k = big / 256
    im = Image.new("RGBA", (big, big), GREEN if bleed else GREEN[:3] + (0,))
    d = ImageDraw.Draw(im)
    if not bleed:
        d.rounded_rectangle((0, 0, big - 1, big - 1), RADIUS * k, fill=GREEN)
    for box in BARS:
        x0, y0, x1, y1 = [(128 + (v - 128) * scale) * k for v in box]
        d.rounded_rectangle((x0, y0, x1 - 1, y1 - 1), min(x1 - x0, y1 - y0) / 2, fill=WHITE)
    return im.resize((size, size), Image.LANCZOS)


def on_white(im, size):
    """투명한 곳이 없는 흰 바탕 가운데에 얹기 (아이폰은 투명한 곳을 검게 칠한다)."""
    out = Image.new("RGBA", (size, size), WHITE)
    at = (size - im.width) // 2
    out.alpha_composite(im, (at, at))
    return out.convert("RGB")


def difference():
    """icon.ico 와 평균 얼마나 다른지 (0~255)."""
    old = on_white(Image.open(ICO).convert("RGBA"), 256)
    return sum(ImageStat.Stat(ImageChops.difference(old, on_white(draw(256), 256))).mean) / 3


def main():
    diff = difference()
    if diff > 2:
        raise SystemExit("다시 그린 그림이 icon.ico 와 달라요 (평균 차이 %.2f)" % diff)
    OUT.mkdir(exist_ok=True)
    icons = {
        "icon-192.png": draw(192),
        "icon-512.png": draw(512),
        # 안드로이드가 동그라미 등으로 잘라도 막대가 남도록 가득 채우고 그림을 줄인다 (안전한 곳: 가운데 지름 80%)
        "icon-maskable-512.png": draw(512, bleed=True, scale=0.8).convert("RGB"),
        # 가장자리를 비워 두어 아이폰이 모서리를 깎아도 흰 조각이 남지 않게
        "apple-touch-icon.png": on_white(draw(152), 180),
    }
    for name, im in icons.items():
        im.save(OUT / name, optimize=True)
        print(name, im.size, im.mode, (OUT / name).stat().st_size, "bytes")
    print("icon.ico 와의 평균 차이 %.2f" % diff)


if __name__ == "__main__":
    main()
