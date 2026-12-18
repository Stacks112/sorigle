# -*- coding: utf-8 -*-
"""웹판 만들기 시험.  python3 web/test/build.test.py"""
import importlib.util
import sys
import tempfile
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("build", WEB / "build.py")
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)

ok = bad = 0
def check(cond, name):
    global ok, bad
    if cond:
        ok += 1
    else:
        bad += 1
        print("FAIL:", name)

with tempfile.TemporaryDirectory() as d:
    out = Path(d) / "site"
    v = build.build(out)
    html = (out / "index.html").read_text(encoding="utf-8")
    for name in ["index.html", "app/sorigul.py", "sorigul_web.py", "lib.js", "worker.js", "speakers.js", "spk-worker.js",
                 "ai-worker.js", "backend.js", "icon.ico", "test/sample-en.wav", "test/sample-long.flac", ".nojekyll"]:
        check((out / name).exists(), name + " 있음")
    check(html.index('src="lib.js?v=%s"' % v) < html.index('src="backend.js?v=%s"' % v) < html.index('var enc = encodeURIComponent;'),
          "뒷부분을 화면보다 먼저 실음")
    check('"/api/record/audio' not in html, "녹음 소리는 브라우저 저장소에서")
    check("SORIGUL_WEB.audioUrl(" in html, "audioUrl 로 바꿈")
    check("‘받아쓴 글’ 폴더" not in html, "받아쓴 글 폴더 글귀 없음")
    check('id: "btn-folder"' not in html, "저장 폴더 열기 메뉴 없음")
    check('<option value="auto">' not in html, "자동 언어 없음")
    check('href="/icon.ico"' not in html, "아이콘 주소")
    check("#btn-open-folder, #gone { display: none !important; }" in html, "설치판 전용 단추 감춤")
    check((out / "app" / "sorigul.py").read_bytes() == (WEB.parent / "pkg/Sorigul/app/sorigul.py").read_bytes(), "뒷부분은 설치판 그대로")
    for name in ["index.html", "backend.js", "sorigul_web.py", "ai-worker.js", "spk-worker.js", "speakers.js"]:
        text = (out / name).read_text(encoding="utf-8")
        check("다글로" not in text and "daglo" not in text.lower(), name + ": 남의 이름 없음")
    worker = (out / "worker.js").read_text(encoding="utf-8")
    check("const level = job.level === false ? null : (x) => L.evenLoudness(x, sr);" in worker, "작은 소리 키우기는 엔진과 상관없이 켜 둠")
    backend = (out / "backend.js").read_text(encoding="utf-8")
    check('L.levelPlan("cohere", gpu, { tryGpu: SEARCH.get("cgpu") !== "0" })' in backend, "Cohere 는 그래픽 가속을 먼저 쓰고 cgpu=0 으로 끌 수 있음")
    check("(transcribedOnce && !cohere)" in worker, "Cohere 는 도중에 실패해도 CPU 로 바꿔 이어 감")
    check("setQuality(window.SORIGUL_WEB.pickQuality(o));" in html and "setQuality(qualityOf(o.quality));" not in html, "새 받아쓰기 창의 기본 엔진은 웹이 고름")
    check("qset: window.SORIGUL_WEB.qualitySet," in html, "고른 엔진을 기억할 때 표시를 남김")
    check('quality: window.SORIGUL_WEB.pickQuality(o), auto:' in html, "바로 녹음한 것도 같은 기본 엔진으로")
    check("시험용" not in html.split('id="quality"')[1].split("</div>")[0] and html.index('value="cohere"') < html.index('value="accurate"'), "Cohere 가 첫 선택지이고 시험용 글귀가 없음")
    check("pickQuality: function (opts) { return L.pickQuality(opts, gpu); }" in backend, "기본 엔진은 그래픽 가속을 보고 정함")

print("RESULT: %d passed, %d failed" % (ok, bad))
sys.exit(1 if bad else 0)
