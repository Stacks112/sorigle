#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""소리글 웹판 만들기.

웹판은 설치판의 화면(pkg/Sorigul/app/index.html)과 뒷부분(sorigul.py)을 그대로 씁니다.
이 스크립트는 화면에서 웹과 맞지 않는 몇 곳만 바꿔 끼워 한 폴더에 모읍니다. 그 폴더를 그대로 gh-pages 에 올립니다.

    python3 web/build.py <나올 폴더>

바꿔 끼울 자리를 설치판 화면에서 찾지 못하면 멈춥니다 (화면을 고친 뒤에는 아래 PATCHES 도 같이 봐 주세요).
"""
import re
import shutil
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent
ROOT = WEB.parent
APP = ROOT / "pkg" / "Sorigul" / "app"

# (찾을 글, 바꿀 글, 나와야 하는 횟수)
PATCHES = [
    # 주소가 "/" 로 시작하면 깃헙 페이지의 다른 곳을 가리킨다
    ('<link rel="icon" href="/icon.ico">', '<link rel="icon" href="icon.ico">\n@HEAD@', 1),
    # 홈 화면에서 앱처럼 열면 노치와 홈 막대까지 화면이 된다. 가려지지 않게 비우는 것은 아래 EXTRA_CSS
    ('<meta name="viewport" content="width=device-width, initial-scale=1">',
     '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">', 1),
    # 브라우저 안의 뒷부분을 화면보다 먼저 싣는다
    ('<script>\n(function () {\n  "use strict";\n  var $ = function (id) { return document.getElementById(id); };',
     '<script src="lib.js?v=@V@"></script>\n<script src="backend.js?v=@V@"></script>\n<script src="install.js?v=@V@"></script>\n'
     '<script>\n(function () {\n  "use strict";\n  var $ = function (id) { return document.getElementById(id); };', 1),
    # 브라우저에 이미 받아 둔 AI 모델을 다시 올릴 때도 같은 막대가 나오므로 '내려받는 중'이라고 못 박지 않는다
    ('      p.s = "AI 모델을 내려받는 중… (처음 한 번만)";',
     '      p.s = "AI 모델을 준비하는 중… (처음 한 번은 내려받느라 몇 분 걸려요)";', 1),
    # 녹음 소리는 브라우저 저장소에서 꺼낸다
    ('audio.src = "/api/record/audio?id=" + enc(rec.id);',
     '(function (id) { window.SORIGUL_WEB.audioUrl(id).then(function (u) { if (u && rec && rec.id === id) audio.src = u; }); })(rec.id);', 1),
    # 웹에는 '받아쓴 글' 폴더가 없다
    ('(job.result_file ? " · ‘받아쓴 글’ 폴더에도 저장했어요" : "")', '""', 1),
    (',\n        { text: "저장 폴더 열기", icon: "folder", id: "btn-folder", run: openResults }', '', 1),
    # (설치판에서는 ⓘ 설명이지만, 웹에서는 글이 지워질 수 있다는 알림이라 늘 보이게 둔다)
    ('<div class="lb"><h3>저장 위치</h3><span class="tip optnote" data-tip="저장 위치">받아쓴 글은 ‘받아쓴 글’ 폴더에도 글 파일로 저장돼요.</span></div>',
     '<h3>저장 위치</h3>\n        <p class="optnote" style="margin-bottom:10px">받아쓴 글과 녹음은 이 브라우저 안에 저장돼요. 브라우저의 사이트 데이터를 지우면 함께 지워지니, '
     '남겨 둘 글은 기록 화면의 ‘내보내기’로 내려받아 두세요.</p>', 1),
    # 설정의 '화면·정보'에 홈 화면에 추가하는 법 (단추는 install.js 가 보이고 감춘다)
    ('      <div class="set-sec" id="set-about">\n', '@INSTALL@      <div class="set-sec" id="set-about">\n', 1),
    # 웹의 받아쓰기 모델은 낱말 힌트를 받지 못한다. 낱말은 받아쓴 뒤 바로잡기와 AI 글에 쓴다
    ('" · 자료 낱말 " + job.terms + "개를 썼어요"', '" · 자료 낱말 " + job.terms + "개로 받아쓴 글을 바로잡을 수 있어요"', 1),
    ('"단어장에 적어 둔 말 " + n + "개를 더 잘 알아듣게 해요."',
     '"웹판에서는 단어장의 말 " + n + "개를 받아쓴 뒤 ‘낱말 바로잡기’에서 써요."', 1),
    # AI 모델 크기를 모를 때
    ('(c.ready ? "" : " · 처음에 약 " + c.gb + "GB 내려받기")',
     '(c.ready ? "" : c.gb ? " · 처음에 약 " + c.gb + "GB 내려받기" : " · 처음에 한 번 내려받기")', 1),
    # 웹의 기본 엔진은 Cohere (그래픽 가속이 있을 때). 고른 값은 기억하되, 기본이 바뀌기 전에 저장된 값은 한 번 새 기본으로 바꾼다 (lib.js pickQuality)
    ('              <label class="on"><input type="radio" name="quality" value="accurate" checked><b>정확하게</b><span>권장 · 시간이 더 걸려요</span></label>\n'
     '              <label><input type="radio" name="quality" value="fast"><b>빠르게</b><span>급할 때 · 조금 덜 정확해요</span></label>\n'
     '              <label class="trial"><input type="radio" name="quality" value="cohere"><b>Cohere (시험용)</b><span>다른 공개 음성 인식 모델로 받아써 봐요 · 한 번 따로 설치해야 해요 · 단어장은 쓰지 않아요</span></label>',
     '              <label class="trial"><input type="radio" name="quality" value="cohere"><b>Cohere</b><span>회의 녹음에 권해요 · 그래픽 가속이 없는 기기에서는 오래 걸려요</span></label>\n'
     '              <label class="on"><input type="radio" name="quality" value="accurate" checked><b>정확하게</b><span>다른 엔진 · 문장 시각이 더 정확해요</span></label>\n'
     '              <label><input type="radio" name="quality" value="fast"><b>빠르게</b><span>급할 때 · 조금 덜 정확해요</span></label>', 1),
    ('setQuality(qualityOf(o.quality));', 'setQuality(window.SORIGUL_WEB.pickQuality(o, cloudStt()));', 1),
    ('return { lang: $("lang").value, quality: quality(),', 'return { lang: $("lang").value, quality: quality(), qset: window.SORIGUL_WEB.qualitySet,', 1),
    ('usual = "accurate";', 'usual = window.SORIGUL_WEB.pickQuality({});', 1),      # ‘기본과 다른 설정’을 셀 때의 기본 엔진
    ('lang: o.lang || "ko", quality: qualityOf(o.quality), auto:', 'lang: o.lang || "ko", quality: window.SORIGUL_WEB.pickQuality(o, cloudStt()), auto:', 1),
    ('if (q === "cohere") hint += " 시험용이라 단어장은 쓰지 않아요.";',
     'if (q === "cohere") hint += " 단어장은 받아쓴 뒤 ‘낱말 바로잡기’에서 써요.";', 1),
    ('"시험용이에요. 단어장은 쓰지 않아요. 결과가 마음에 들지 않으면 ‘정확하게’로 다시 받아써 보세요."',
     '"단어장은 받아쓴 뒤 ‘낱말 바로잡기’에서 써요. 문장 시각은 어림값이에요. 결과가 마음에 들지 않으면 ‘정확하게’로 다시 받아써 보세요."', 1),
    ('return "Cohere(시험용)";', 'return "Cohere";', 1),
    ('" Cohere(시험용)는 받아쓰는 동안에는 낱말을 쓰지 못해요.', '" Cohere는 받아쓰는 동안에는 낱말을 쓰지 못해요.', 1),
    # 말투: PC 가 아니라 브라우저
    ('창을 닫아도 계속해요.', '끝날 때까지 이 창을 닫지 말아 주세요.', 1),
    # 받아쓰는 동안: 소리글 안의 다른 화면은 봐도 되지만 탭은 열어 두어야 한다 (backend.js 의 안내 막대와 같은 말)
    ('받아쓰는 동안 다른 기록을 보거나 창을 내려 두어도 계속해요.', '받아쓰는 동안 다른 기록을 봐도 계속해요. 끝날 때까지 이 탭은 화면에 열어 두세요.', 1),
    ('이 PC 안의 AI를 확인하는 중…', 'AI를 확인하는 중…', 1),
    ('이 PC 안에만 저장돼요', '이 브라우저 안에만 저장돼요', 2),
    ('녹음은 PC 안의 AI로만 만드세요.', '녹음은 브라우저 안의 AI로만 만드세요.', 1),
    ('키는 이 PC에만 저장돼요.', '키는 이 브라우저에만 저장돼요.', 1),
    ('가져온 일정은 이 PC에만 있어요.', '가져온 일정은 이 브라우저에만 있어요.', 1),
    ('자료는 이 PC 밖으로 나가지 않고', '자료는 이 브라우저 밖으로 나가지 않고', 1),
    ('이 PC는 그래픽 카드 없이 AI를 돌리고 있어서 시간이 걸려요.', '그래픽 가속 없이 AI를 돌리고 있어서 시간이 많이 걸려요.', 1),
    ('녹음 길이와 PC 성능에 따라 몇 분에서 수십 분까지 걸려요.', '녹음 길이와 기기 성능에 따라 몇 분에서 수십 분까지 걸려요.', 2),
]

# 휴대폰 홈 화면에 앱처럼 추가하기 (web/README.md '홈 화면에 추가'). 서비스 워커는 두지 않는다
HEAD = """<link rel="manifest" href="manifest.webmanifest">
<meta name="theme-color" content="#ffffff">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="소리글">
<meta name="apple-mobile-web-app-status-bar-style" content="default">"""

INSTALL = """      <div class="set-sec" id="set-install">
        <div class="lb"><h3>휴대폰에서 앱처럼 쓰기</h3><span class="tip optnote" data-tip="휴대폰에서 앱처럼 쓰기">휴대폰에서는 받아쓰기가 PC보다 훨씬 오래 걸리고, 긴 녹음은 끝까지 받아쓰지 못할 수 있어요.</span></div>
        <div id="install-how">
          <p class="optnote">안드로이드 크롬: 메뉴(⋮) → ‘홈 화면에 추가’ 또는 ‘앱 설치’</p>
          <p class="optnote">아이폰 사파리: 공유 단추 → ‘홈 화면에 추가’</p>
          <button type="button" id="btn-install" class="hidden" style="margin-top:10px">앱으로 설치</button>
        </div>
        <p class="hidden" id="install-done" role="status">앱으로 설치되어 있어요</p>
      </div>
"""

# 설치판에만 있는 단추와 알림은 감춘다.
# #level-field, #ro-level-field(녹음 설정), #again-level-field(다시 받아쓰기): 웹판은 작은 소리 키우기를 늘 켜 둔다 (worker.js). #unfinished: 끊긴 일은 backend.js 가 알아서 다시 시작한다.
# #set-done-sec: 웹판의 '끝나면 알림 받기'는 일하는 동안의 안내 막대에 있다 (backend.js).
# 노치와 홈 막대에 단추가 가려지지 않게 그만큼 비운다 (PC 에서는 모두 0 이라 달라지지 않는다. #web-work 는 backend.js 의 안내 막대).
# 묻기 판이 열려 있으면 안내 막대가 묻는 칸이나 접힌 이름 줄을 가리지 않게 비켜 놓는다.
# 기록 화면에서는 두 칸에 걸친 재생 막대를 덮지 않게 그 위로 올리고(둥근 묻기 단추도 함께), 오른쪽 아래의 둥근 묻기 단추(#ask-fab)와 겹치지 않게 좁힌다.
# 휴대폰(640px 까지)에서는 설치판의 화면이 아래쪽 탭 막대까지 셈해서 스스로 비우므로, 여기서는 안내 막대만 탭 막대 위로 올린다
EXTRA_CSS = """<style>
#btn-open-folder, #gone { display: none !important; }
#level-field, #unfinished, #set-done-sec { display: none !important; }
#ro-level-field, #again-level-field { display: none !important; }
@media not all and (max-width: 640px) {
.app { padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px); }
.modal { padding: calc(24px + env(safe-area-inset-top, 0px)) calc(24px + env(safe-area-inset-right, 0px)) calc(24px + env(safe-area-inset-bottom, 0px)) calc(24px + env(safe-area-inset-left, 0px)); }
.dialog { max-height: calc(100vh - 48px); max-height: calc(100dvh - 48px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)); }
.toast { bottom: calc(44px + env(safe-area-inset-bottom, 0px)); }
#web-work { bottom: calc(16px + env(safe-area-inset-bottom, 0px)) !important; }
body:has(#view-rec:not(.hidden) #player:not(.hidden)) #web-work { bottom: calc(124px + env(safe-area-inset-bottom, 0px)) !important; }
body:has(> #web-work):has(#view-rec:not(.hidden) #player:not(.hidden)) .toast { bottom: calc(188px + env(safe-area-inset-bottom, 0px)); }
#ask-fab { right: calc(24px + env(safe-area-inset-right, 0px)); bottom: calc(54px + env(safe-area-inset-bottom, 0px)); }
#player:not(.hidden) ~ #ask-fab { bottom: calc(128px + env(safe-area-inset-bottom, 0px)); }
body:has(> .app.on-rec) #web-work { max-width: min(100vw - 172px, 560px) !important; }
body:has(> .app.asking) #web-work { left: calc(50% - 200px) !important; max-width: min(100vw - 448px, 560px) !important; }
}
@media (max-width: 640px) {
#web-work { bottom: calc(8px + var(--tab-h)) !important; width: max-content; }
body:has(> #web-work) .toast { bottom: calc(76px + var(--tab-h)); }
body:has(#view-rec:not(.hidden):not([data-pane="docs"]) #player:not(.hidden)) #web-work { bottom: calc(100px + var(--tab-h)) !important; }
body:has(> #web-work):has(#view-rec:not(.hidden):not([data-pane="docs"]) #player:not(.hidden)) .toast { bottom: calc(168px + var(--tab-h)); }
body:has(> #web-work) .askp:not(.mini) .askp-foot { padding-bottom: 76px; }
body:has(> .app > .askp.mini:not(.hidden)) #web-work { bottom: calc(60px + var(--tab-h)) !important; }
body:has(> #web-work):has(> .app > .askp.mini:not(.hidden)) .toast { bottom: calc(128px + var(--tab-h)); }
body:has(> .app > .askp.mini:not(.hidden)):has(#view-rec:not(.hidden):not([data-pane="docs"]) #player:not(.hidden)) #web-work { bottom: calc(153px + var(--tab-h)) !important; }
}
</style>
"""

FILES = ["lib.js", "worker.js", "speakers.js", "spk-worker.js", "ai-worker.js", "backend.js", "install.js", "sorigul_web.py",
         "manifest.webmanifest"]
ICONS = ["icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png"]
SAMPLES = ["sample-en.wav", "sample-long.flac"]


def version():
    m = re.search(r'var V = "([0-9a-z]+)";', (WEB / "backend.js").read_text(encoding="utf-8"))
    if not m:
        raise SystemExit("backend.js 에서 V 를 찾지 못했어요")
    return m.group(1)


def build(out):
    out = Path(out)
    v = version()
    html = (APP / "index.html").read_text(encoding="utf-8")
    for old, new, count in PATCHES:
        found = html.count(old)
        if found != count:
            raise SystemExit("바꿔 끼울 자리가 %d번 나와야 하는데 %d번 나왔어요: %s" % (count, found, old[:60]))
        html = html.replace(old, new.replace("@V@", v).replace("@HEAD@", HEAD).replace("@INSTALL@", INSTALL))
    if "</head>" not in html:
        raise SystemExit("</head> 를 찾지 못했어요")
    html = html.replace("</head>", EXTRA_CSS + "</head>", 1)
    for name in ["worker.js", "spk-worker.js", "ai-worker.js"]:
        if name + "?v=" not in (WEB / "backend.js").read_text(encoding="utf-8"):
            raise SystemExit("backend.js 가 %s 를 ?v= 와 함께 부르지 않아요" % name)
    (out / "app").mkdir(parents=True, exist_ok=True)
    (out / "test").mkdir(parents=True, exist_ok=True)
    (out / "index.html").write_text(html, encoding="utf-8")
    shutil.copyfile(APP / "sorigul.py", out / "app" / "sorigul.py")
    if (APP / "icon.ico").exists():
        shutil.copyfile(APP / "icon.ico", out / "icon.ico")
    for name in FILES:
        shutil.copyfile(WEB / name, out / name)
    (out / "icons").mkdir(exist_ok=True)
    for name in ICONS:
        shutil.copyfile(WEB / "icons" / name, out / "icons" / name)
    for name in SAMPLES:
        shutil.copyfile(WEB / "test" / name, out / "test" / name)
    (out / ".nojekyll").write_text("", encoding="utf-8")
    return v


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    print("웹판을 만들었어요:", sys.argv[1], "v=" + build(sys.argv[1]))
