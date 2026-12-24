#!/usr/bin/env python3
"""앱에 담을 웹 파일을 mobile/www 에 만든다: 웹 소리글을 빌드하고, 앱에서만 쓰는 native.js 를 끼운다.
쓰는 법: python3 mobile/build-www.py"""
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
WWW = HERE / "www"
TAG = '<script src="native.js"></script>\n'


def main():
    subprocess.run([sys.executable, str(HERE.parent / "web" / "build.py"), str(WWW)], check=True)
    shutil.copyfile(HERE / "native.js", WWW / "native.js")
    page = WWW / "index.html"
    html = page.read_text(encoding="utf-8")
    if html.count("</body>") != 1:
        raise SystemExit("index.html 에서 </body> 를 한 번만 찾아야 해요")
    if TAG not in html:
        html = html.replace("</body>", TAG + "</body>")
    page.write_text(html, encoding="utf-8")
    print("mobile/www 준비 끝")


if __name__ == "__main__":
    main()
