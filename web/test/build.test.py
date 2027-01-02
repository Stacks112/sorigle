# -*- coding: utf-8 -*-
"""웹판 만들기 시험.  python3 web/test/build.test.py"""
import importlib.util
import json
import re
import struct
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

APP_HTML = WEB.parent / "pkg/Sorigul/app/index.html"
HEAD_TAGS = ['<link rel="manifest" href="manifest.webmanifest">', '<meta name="theme-color" content="#ffffff">',
             '<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">', '<meta name="apple-mobile-web-app-capable" content="yes">',
             '<meta name="mobile-web-app-capable" content="yes">', '<meta name="apple-mobile-web-app-title" content="소리글">',
             '<meta name="apple-mobile-web-app-status-bar-style" content="default">']

def png(path):
    """PNG 머리에서 (너비, 높이, 색 종류). 색 종류 2 는 투명 없음, 6 은 투명 있음."""
    head = path.read_bytes()[:26]
    if head[:8] != b"\x89PNG\r\n\x1a\n" or head[12:16] != b"IHDR":
        return None
    return struct.unpack(">II", head[16:24]) + (head[25],)

app_before = APP_HTML.read_bytes()
with tempfile.TemporaryDirectory() as d:
    out = Path(d) / "site"
    v = build.build(out)
    html = (out / "index.html").read_text(encoding="utf-8")
    for name in ["index.html", "app/sorigul.py", "sorigul_web.py", "lib.js", "worker.js", "speakers.js", "spk-worker.js",
                 "ai-worker.js", "backend.js", "icon.ico", "test/sample-en.wav", "test/sample-long.flac", ".nojekyll"]:
        check((out / name).exists(), name + " 있음")
    check(html.index('src="lib.js?v=%s"' % v) < html.index('src="backend.js?v=%s"' % v) < html.index('function enc(t) { return encodeURIComponent('),
          "뒷부분을 화면보다 먼저 실음")
    check('"/api/record/audio' not in html, "녹음 소리는 브라우저 저장소에서")
    check("SORIGUL_WEB.audioUrl(" in html, "audioUrl 로 바꿈")
    check("‘받아쓴 글’ 폴더" not in html, "받아쓴 글 폴더 글귀 없음")
    check('id: "btn-folder"' not in html, "저장 폴더 열기 메뉴 없음")
    check(html.count('<option value="auto">자동으로 알아내기</option>') == 1 and html.count('["auto", "자동으로 알아내기"]') == 1, "자동으로 알아내기는 웹에도 있음 (Cohere 로 받아쓴다: sorigul_web.py 의 WHISPER_AUTO)")
    check("S.WHISPER_AUTO = False" in (out / "sorigul_web.py").read_text(encoding="utf-8"), "웹의 Whisper 는 말하는 언어를 스스로 알아내지 못한다고 알림")
    check("#ro-level-field, #again-level-field { display: none !important; }" in html and html.count('id="again-level-field"') == 1, "다시 받아쓰기 창의 작은 소리 키우기도 웹에서 감춤")
    check(html.count('id="dlg-again"') == html.count('id="dlg-forms"') == 1 and html.count('class="link js-forms"') == 3 and html.count('id: "opt-forms", run: openForms') == 1, "다시 받아쓰기와 틀 관리는 설치판과 같은 창")
    check('href="/icon.ico"' not in html, "아이콘 주소")
    check("#btn-open-folder, #gone { display: none !important; }" in html, "설치판 전용 단추 감춤")
    check("#level-field, #unfinished, #set-done-sec { display: none !important; }" in html and all(html.count('id="%s"' % k) == 1 for k in ("level-field", "unfinished", "set-done-sec")),
          "작은 소리 키우기 선택지, 끝내지 못한 받아쓰기 카드, 끝나면 알림 설정은 웹에서 감춤 (웹은 제 방식이 있음)")
    check(html.count('id="kept-rec"') == html.count('id="rec-kept"') == 1 and "#kept-rec" not in html and "#rec-kept" not in html and '"&live=1"' in html, "받아쓰지 못한 녹음: 설치판과 같은 화면이 웹에서도 보임")
    check(html.count('id="left-rec"') == html.count('id="rec-left"') == 1 and "#left-rec" not in html and "#rec-left" not in html and '"/api/rec/part?id="' in html and '"sorigul-web-takes"' in (out / "backend.js").read_text(encoding="utf-8"),
          "녹음하는 동안 맡아 두기: 설치판과 같은 화면이 웹에서도 보이고, 웹은 브라우저 저장소에 둠")
    check('"sorigul-web-audio2"' in (out / "backend.js").read_text(encoding="utf-8") and 'W.stored(name)' in html, "녹음은 새 데이터베이스에, ‘저장됨’은 저장소에 들어간 뒤에")
    check("if (window.SORIGUL_WEB) return;" in html[html.index("function doneTick("):][:120], "끝났다는 알림은 웹에서 두 번 가지 않음")
    check(html.count('id="unfinished-docs"') == html.count('id="doc-offer"') == 1 and "#unfinished-docs" not in html and "이 기기 안의 AI로 만들어요." in html,
          "끝내지 못한 글을 이어서 만들지 묻는 곳은 웹에서도 보임")
    check((out / "app" / "sorigul.py").read_bytes() == (WEB.parent / "pkg/Sorigul/app/sorigul.py").read_bytes(), "뒷부분은 설치판 그대로")
    for name in ["index.html", "backend.js", "sorigul_web.py", "ai-worker.js", "spk-worker.js", "speakers.js",
                 "install.js", "manifest.webmanifest"]:
        text = (out / name).read_text(encoding="utf-8")
        check("다글로" not in text and "daglo" not in text.lower(), name + ": 남의 이름 없음")
    worker = (out / "worker.js").read_text(encoding="utf-8")
    check("const level = job.level === false ? null : (x) => L.evenLoudness(x, sr);" in worker, "작은 소리 키우기는 엔진과 상관없이 켜 둠")
    backend = (out / "backend.js").read_text(encoding="utf-8")
    check('L.levelPlan("cohere", gpu, { tryGpu: SEARCH.get("cgpu") !== "0" })' in backend, "Cohere 는 그래픽 가속을 먼저 쓰고 cgpu=0 으로 끌 수 있음")
    check("(transcribedOnce && !cohere)" in worker, "Cohere 는 도중에 실패해도 CPU 로 바꿔 이어 감")
    check("setQuality(window.SORIGUL_WEB.pickQuality(o, cloudStt()));" in html and "setQuality(qualityOf(o.quality));" not in html, "새 받아쓰기 창의 기본 엔진은 웹이 고름")
    check("qset: window.SORIGUL_WEB.qualitySet," in html, "고른 엔진을 기억할 때 표시를 남김")
    check('quality: window.SORIGUL_WEB.pickQuality(o, cloudStt()), auto:' in html, "바로 녹음한 것도 같은 기본 엔진으로")
    check("시험용" not in html.split('id="quality"')[1].split("</div>")[0] and html.index('value="cohere"') < html.index('value="accurate"'), "Cohere 가 첫 선택지이고 시험용 글귀가 없음")
    check('<input id="file" type="file" multiple ' in html and html.count("function startNext()") == 1 and html.count('id="queue"') == 1,
          "여러 파일 차례로 받아쓰기: 설치판과 같은 코드가 그대로 실림")
    fn = lambda page: page[page.index("function scriptWords("):page.index("function renderKeywords(")]
    check(fn(html) == fn(app_before.decode("utf-8")) and html.count("scriptWords(rec, 10)") == 1 and "topWords((rec" not in html,
          "자주 나온 낱말에서 사람 이름을 빼는 일은 설치판과 같은 코드")
    check("pickQuality: function (opts, cloud) { return L.pickQuality(opts, gpu, cloud); }" in backend, "기본 엔진은 그래픽 가속을 보고 정함")

    check("가져온 일정은 이 브라우저에만 있어요." in html and "가져온 일정은 이 PC에만" not in html and 'id="btn-events-import"' in html,
          "일정 파일: 이 브라우저에만 있다고 알림")

    check('<p class="optnote" style="margin-bottom:10px">받아쓴 글과 녹음은 이 브라우저 안에 저장돼요. 브라우저의 사이트 데이터를 지우면 함께 지워지니' in html
          and 'data-tip="저장 위치"' not in html, "브라우저 자료를 지우면 글도 지워진다는 알림은 ⓘ 뒤로 숨기지 않고 보임")
    check("body:has(#view-rec:not(.hidden) #player:not(.hidden)) #web-work" in html and html.count('id="player"') == 1, "안내 막대가 기록 화면의 재생 단추를 덮지 않게 비켜 놓음")

    # 묻기 판과 묶은 메뉴·창
    check(html.count('id="ask-panel"') == html.count('id="nav-ask"') == html.count('id="ask-fab"') == html.count('id="make-panel"') == html.count('id="nav-make"') == 1
          and html.count('class="tile"') == 8, "묻기 판과 새 작업 판이 그대로 실림")
    note = html.split('id="run-stay">')[1].split("</span>")[0]
    check("이 탭은 화면에 열어 두세요" in note and "창을 내려 두어도" not in html, "받아쓰는 화면: 웹에서는 탭을 열어 두어야 한다고 적음")
    check('usual = window.SORIGUL_WEB.pickQuality({});' in html and 'usual = "accurate";' not in html, "‘기본과 다른 설정’은 웹의 기본 엔진과 견줌")
    etc = html[html.index('{ text: "자막·기타"'):html.index('{ text: "공유", icon: "users"')]
    check('id: "btn-srt"' in etc and "openResults" not in etc, "내보내기의 자막·기타에는 자막만 (저장 폴더가 없으므로)")
    about = html[html.index('id="setgrp-about"'):]
    check(about.index('id="set-install"') < about.index('id="set-about"') and html.count('id="set-install"') == 1, "휴대폰에서 앱처럼 쓰기는 설정의 화면·정보에")
    check("body:has(> #web-work) .askp:not(.mini) .askp-foot" in html and "body:has(> .app.asking) #web-work" in html, "안내 막대가 묻기 판의 묻는 칸을 가리지 않음")

    css = html[html.rindex("<style>"):html.rindex("</style>")]
    check("body:has(> .app.on-rec) #web-work" in css and css.index(".app.on-rec) #web-work") < css.index(".app.asking) #web-work") and "#ask-fab { right: calc(24px + env(safe-area-inset-right" in css
          and "button.ask-fab { position: fixed; right: 24px; bottom: 54px;" in html, "안내 막대가 기록 화면의 둥근 묻기 단추와 겹치지 않게 좁히고, 그 단추도 노치를 비켜 놓음")

    # 클라우드 AI
    check(v == "20270101i" and all("?v=" + v in (out / n).read_text(encoding="utf-8") for n in ("worker.js", "spk-worker.js")), "빌드 번호가 모든 파일에서 같음")
    check(html.count('id="set-cloud"') == 1 and "키는 이 브라우저에만 저장돼요." in html and "녹음은 브라우저 안의 AI로만 만드세요." in html and 'id="set-cloud-tasks"' in html and "키는 이 PC에만" not in html, "클라우드 AI: 설정과 알림의 말투")
    check('href="https://aistudio.google.com/apikey" target="_blank" rel="noopener"' in html and 'type="password" id="cloud-key"' in html, "클라우드 AI: 키 만들기 주소와 가려진 입력 칸")
    check("generativelanguage" not in html and backend.count("cloud_base") == 1 and "generativelanguage.googleapis.com" in (out / "lib.js").read_text(encoding="utf-8"), "클라우드 AI: 보내는 곳은 lib.js 한 곳에서 정함")
    check(html.count('id="quality-cloud"') == 1 and '<label class="trial hidden" id="quality-cloud"><input type="radio" name="quality" value="cloud" disabled>' in html
          and html.index('value="fast"') < html.index('value="cloud" disabled'), "클라우드 AI로 받아쓰기: 처음에는 감춰 두고 고를 수 없게, 맨 뒤에")
    check(html.count("녹음의 소리가 구글 서버로 나가요") >= 4 and "받아쓰기는 늘 이 기기 안에서 해요" not in html and all(k + ": " + k in backend for k in ("cloudOpen", "cloudUpload", "cloudClose")), "클라우드 AI로 받아쓰기: 소리가 나간다고 알리고, 소리는 backend.js 가 올림")
    check("Content-Security-Policy" not in html, "보안 정책 머리말은 없음 (넣게 되면 connect-src 에 구글 주소를 더할 것)")

    # 홈 화면에 추가
    m = json.loads((out / "manifest.webmanifest").read_text(encoding="utf-8"))
    check(m["name"] == m["short_name"] == "소리글" and m["lang"] == "ko" and m["display"] == "standalone", "앱 정보: 이름과 여는 방식")
    check(m["description"] == "녹음을 글로 받아쓰고 요약·회의록·할 일을 만드는 프로그램", "앱 정보: 설명")
    check(m["start_url"] == "./" and m["scope"] == "./", "앱 정보: 주소는 상대 주소 (/sorigle/ 아래에서도)")
    light = re.search(r'\[data-theme="light"\] \{[^}]*?--bg: (#[0-9a-f]{6})', html).group(1)
    check(m["background_color"] == "#ffffff" and m["theme_color"] == light, "앱 정보: 색은 밝은 화면의 바탕색")
    check(sorted((i["sizes"], i["purpose"]) for i in m["icons"]) == [("192x192", "any"), ("512x512", "any"), ("512x512", "maskable")], "앱 정보: 아이콘 세 가지")
    for i in m["icons"]:
        path = out / i["src"]
        check(i["type"] == "image/png" and not i["src"].startswith("/") and path.exists() and png(path) is not None
              and "%dx%d" % png(path)[:2] == i["sizes"], i["src"] + " 크기")
    check(png(out / "icons/apple-touch-icon.png") == (180, 180, 2), "아이폰 아이콘 180, 투명 없음")
    check(png(out / "icons/icon-maskable-512.png") == (512, 512, 2), "잘라 쓰는 아이콘은 투명 없음")
    head = html[:html.index("</head>")]
    for tag in HEAD_TAGS:
        check(html.count(tag) == 1 and tag in head, "머리에 한 번: " + tag)
    for key in ['rel="manifest"', 'name="theme-color"', 'rel="apple-touch-icon"', 'name="viewport"']:
        check(html.count(key) == 1, "하나뿐: " + key)
    check("viewport-fit=cover" in head and "#web-work { bottom: calc(16px + env(safe-area-inset-bottom, 0px))" in head, "노치와 홈 막대만큼 비움")
    check('src="install.js?v=%s"' % v in html and (out / "install.js").exists(), "install.js 를 실음")
    check(html.count('id="set-install"') == 1 and html.count('id="btn-install"') == 1, "설정에 홈 화면에 추가하는 법")
    check("@HEAD@" not in html and "@INSTALL@" not in html and "@V@" not in html, "바꿔 끼울 표시가 남지 않음")
    check(APP_HTML.read_bytes() == app_before, "설치판 화면은 그대로")
    app_html = app_before.decode("utf-8")
    for key in HEAD_TAGS + ["manifest.webmanifest", "apple-mobile-web-app", "theme-color", "viewport-fit", "set-install", "install.js"]:
        check(key not in app_html, "설치판에는 없음: " + key)
    for path in out.rglob("*"):
        if path.suffix in (".html", ".js", ".mjs", ".py", ".webmanifest"):
            text = path.read_text(encoding="utf-8")
            check("serviceWorker" not in text and "service-worker" not in text, "서비스 워커 없음: " + path.name)

print("RESULT: %d passed, %d failed" % (ok, bad))
sys.exit(1 if bad else 0)
