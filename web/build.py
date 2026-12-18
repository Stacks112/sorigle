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
    ('<link rel="icon" href="/icon.ico">', '<link rel="icon" href="icon.ico">', 1),
    # 브라우저 안의 뒷부분을 화면보다 먼저 싣는다
    ('<script>\n(function () {\n  "use strict";\n  var $ = function (id) { return document.getElementById(id); };',
     '<script src="lib.js?v=@V@"></script>\n<script src="backend.js?v=@V@"></script>\n'
     '<script>\n(function () {\n  "use strict";\n  var $ = function (id) { return document.getElementById(id); };', 1),
    # 브라우저에 이미 받아 둔 AI 모델을 다시 올릴 때도 같은 막대가 나오므로 '내려받는 중'이라고 못 박지 않는다
    ('        s = "AI 모델을 내려받는 중… (처음 한 번만)";',
     '        s = "AI 모델을 준비하는 중… (처음 한 번은 내려받느라 몇 분 걸려요)";', 1),
    # 녹음 소리는 브라우저 저장소에서 꺼낸다
    ('audio.src = "/api/record/audio?id=" + enc(rec.id);',
     '(function (id) { window.SORIGUL_WEB.audioUrl(id).then(function (u) { if (u && rec && rec.id === id) audio.src = u; }); })(rec.id);', 1),
    # 웹에는 '받아쓴 글' 폴더가 없다
    ('(job.result_file ? " · ‘받아쓴 글’ 폴더에도 저장했어요" : "")', '""', 1),
    (',\n      { sep: true },\n      { text: "저장 폴더 열기", icon: "folder", id: "btn-folder", run: openResults }', '', 1),
    ('<p class="optnote" style="margin-bottom:10px">받아쓴 글은 ‘받아쓴 글’ 폴더에도 글 파일로 저장돼요.</p>',
     '<p class="optnote" style="margin-bottom:10px">받아쓴 글과 녹음은 이 브라우저 안에 저장돼요. 브라우저의 사이트 데이터를 지우면 함께 지워지니, '
     '남겨 둘 글은 기록 화면의 ‘내보내기’로 내려받아 두세요.</p>', 1),
    # 웹의 받아쓰기 모델은 낱말 힌트를 받지 못한다. 낱말은 받아쓴 뒤 바로잡기와 AI 글에 쓴다
    ('" · 자료 낱말 " + job.terms + "개를 썼어요"', '" · 자료 낱말 " + job.terms + "개로 받아쓴 글을 바로잡을 수 있어요"', 1),
    ('"단어장에 적어 둔 말 " + n + "개를 더 잘 알아듣게 해요."',
     '"웹판에서는 단어장의 말 " + n + "개를 받아쓴 뒤 ‘낱말 바로잡기’에서 써요."', 1),
    # 웹의 받아쓰기 모델은 언어를 스스로 알아내지 못한다
    ('<option value="zh">중국어</option><option value="auto">자동으로 알아내기</option>', '<option value="zh">중국어</option>', 1),
    # 자주 나온 낱말에 문단 앞의 말한 사람 이름이 끼지 않게 (설치판도 다음 판에서 고칠 것)
    ('topWords(rec && rec.script || "", 10)',
     'topWords((rec && rec.script || "").split("\\n").map(function (ln) { var ns = (rec.speaker_names || []); '
     'for (var i = 0; i < ns.length; i++) { var m = ln.indexOf(ns[i].name + ": "); '
     'if (m >= 0 && m < 12) return ln.slice(0, m) + ln.slice(m + ns[i].name.length + 2); } return ln; }).join("\\n"), 10)', 1),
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
    ('setQuality(qualityOf(o.quality));', 'setQuality(window.SORIGUL_WEB.pickQuality(o));', 1),
    ('return { lang: $("lang").value, quality: quality(),', 'return { lang: $("lang").value, quality: quality(), qset: window.SORIGUL_WEB.qualitySet,', 1),
    ('lang: "ko", quality: o.quality === "fast" ? "fast" : "accurate", auto:', 'lang: "ko", quality: window.SORIGUL_WEB.pickQuality(o), auto:', 1),
    ('if (q === "cohere") h.textContent += " 시험용이라 단어장은 쓰지 않아요.";',
     'if (q === "cohere") h.textContent += " 단어장은 받아쓴 뒤 ‘낱말 바로잡기’에서 써요.";', 1),
    ('"시험용이에요. 단어장은 쓰지 않아요. 결과가 마음에 들지 않으면 ‘정확하게’로 다시 받아써 보세요."',
     '"단어장은 받아쓴 뒤 ‘낱말 바로잡기’에서 써요. 문장 시각은 어림값이에요. 결과가 마음에 들지 않으면 ‘정확하게’로 다시 받아써 보세요."', 1),
    ('return "Cohere(시험용)";', 'return "Cohere";', 1),
    ('" Cohere(시험용)는 받아쓰는 동안에는 낱말을 쓰지 못해요.', '" Cohere는 받아쓰는 동안에는 낱말을 쓰지 못해요.', 1),
    # 말투: PC 가 아니라 브라우저
    ('창을 닫아도 계속해요.', '끝날 때까지 이 창을 닫지 말아 주세요.', 1),
    ('이 PC 안의 AI를 확인하는 중…', 'AI를 확인하는 중…', 1),
    ('이 PC 안에만 저장돼요', '이 브라우저 안에만 저장돼요', 2),
    ('자료는 이 PC 밖으로 나가지 않고', '자료는 이 브라우저 밖으로 나가지 않고', 1),
    ('이 PC는 그래픽 카드 없이 AI를 돌리고 있어서 시간이 걸려요.', '그래픽 가속 없이 AI를 돌리고 있어서 시간이 많이 걸려요.', 1),
    ('녹음 길이와 PC 성능에 따라 몇 분에서 수십 분까지 걸려요.', '녹음 길이와 기기 성능에 따라 몇 분에서 수십 분까지 걸려요.', 2),
]

# 설치판에만 있는 단추와 알림은 감춘다
EXTRA_CSS = "<style>#btn-open-folder, #gone { display: none !important; }</style>\n"

FILES = ["lib.js", "worker.js", "speakers.js", "spk-worker.js", "ai-worker.js", "backend.js", "sorigul_web.py"]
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
        html = html.replace(old, new.replace("@V@", v))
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
    for name in SAMPLES:
        shutil.copyfile(WEB / "test" / name, out / "test" / name)
    (out / ".nojekyll").write_text("", encoding="utf-8")
    return v


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    print("웹판을 만들었어요:", sys.argv[1], "v=" + build(sys.argv[1]))
