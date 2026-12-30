# -*- coding: utf-8 -*-
"""배포용 zip 만들기: dist/Sorigul-<VERSION>.zip

zip 안의 맨 위 폴더는 Sorigul/ 이고, 정해진 파일만 넣는다
(runtime/, 기록/, 받아쓴 글/, __pycache__ 는 넣지 않는다).
쓰는 법: venv/bin/python t/build_zip.py [--out 다른/경로.zip]
"""
import hashlib
import re
import sys
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PKG = ROOT / "pkg" / "Sorigul"
FILES = [
    "소리글 시작.bat",
    "Cohere 엔진 설치.bat",
    "읽어주세요.txt",
    "app/sorigul.py",
    "app/index.html",
    "app/setup.ps1",
    "app/setup-cohere.ps1",
    "app/requirements.txt",
    "app/requirements-cohere.txt",
    "app/icon.ico",
]
UTF8_FLAG = 0x800  # 파일 이름이 UTF-8 이라는 표시 (윈도우 탐색기에서 한글 이름이 깨지지 않게)
# zipfile 은 쓸 때 flag_bits 를 새로 정하고, 영문이 아닌 이름에는 이 표시를 스스로 붙인다.


def version():
    text = (PKG / "app" / "sorigul.py").read_text(encoding="utf-8")
    m = re.search(r'^VERSION = "([0-9.]+)"', text, flags=re.M)
    if not m:
        raise SystemExit("VERSION not found in sorigul.py")
    return m.group(1)


def build(out):
    missing = [f for f in FILES if not (PKG / f).is_file()]
    if missing:
        raise SystemExit("missing files: %s" % ", ".join(missing))
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".tmp")
    with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for d in ("Sorigul/", "Sorigul/app/"):
            info = zipfile.ZipInfo(d, date_time=time.localtime()[:6])
            info.flag_bits |= UTF8_FLAG
            info.external_attr = (0o40755 << 16) | 0x10
            z.writestr(info, b"")
        for rel in FILES:
            src = PKG / rel
            info = zipfile.ZipInfo("Sorigul/" + rel, date_time=time.localtime(src.stat().st_mtime)[:6])
            info.compress_type = zipfile.ZIP_DEFLATED
            info.flag_bits |= UTF8_FLAG
            info.external_attr = 0o100644 << 16
            z.writestr(info, src.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    tmp.replace(out)
    return out


def main(argv):
    out = ROOT / "dist" / ("Sorigul-%s.zip" % version())
    if "--out" in argv:
        out = Path(argv[argv.index("--out") + 1]).resolve()
    build(out)
    data = out.read_bytes()
    with zipfile.ZipFile(out) as z:
        bad = z.testzip()
        names = z.namelist()
        # 영문만 있는 이름은 표시가 필요 없고, 한글 이름에는 꼭 있어야 한다
        flags_ok = all(i.flag_bits & UTF8_FLAG for i in z.infolist() if not i.filename.isascii())
        # 윈도우에서 여는 안내문과 실행 파일은 줄 끝이 CRLF 여야 한다 (LF 만 있으면 옛 메모장에서 한 줄로 붙고, bat 는 잘못 읽힌다)
        loose = [n for n in names if n.endswith((".bat", "읽어주세요.txt")) and b"\n" in z.read(n).replace(b"\r\n", b"")]
    print("zip:", out)
    print("files:", len(names))
    for n in names:
        print("  ", n)
    print("size:", len(data), "bytes")
    print("sha256:", hashlib.sha256(data).hexdigest())
    print("utf-8 name flag on non-ASCII names:", "ok" if flags_ok else "MISSING")
    print("testzip:", "OK" if bad is None else "BAD " + bad)
    print("windows line ends:", "ok" if not loose else "LF ONLY in " + ", ".join(loose))
    return 0 if bad is None and flags_ok and not loose else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
