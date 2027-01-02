# -*- coding: utf-8 -*-
"""자료 낱말(1.4.1) 시험: 자료에서 낱말 고르기, 받아쓴 글에서 비슷하게 잘못 적힌 말 찾기·바꾸기·되돌리기.

- 낱개 시험: 자료 파일 읽기(.txt/.docx/.pptx/.xlsx/.hwpx), 낱말 고르기, 낱말 목록 다듬기, 비슷한 말 찾기, 바꾸기와 되돌리기
- API 시험: /api/terms/extract, /api/start 의 terms, 기록의 terms, /api/record/fix-*
여기 나오는 기획서와 회의 글은 모두 시험하려고 지어낸 것이다.
sorigul.py 는 임시 폴더에 복사해서 쓰므로 pkg/ 에 아무것도 남기지 않는다.
쓰는 법: venv/bin/python -I t/test_terms.py   (끝에 "RESULT: n passed, m failed")
"""
import io
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-terms-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"):
    os.environ.pop(k, None)   # 이 PC 안의 서버만 쓴다
os.environ["no_proxy"] = "*"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

AUDIO = (ROOT / "t" / "녹음_테스트.m4a").read_bytes()

# 지어낸 기획서
DOC = """달빛마켓 2분기 개편 기획서

1. 배경
달빛마켓은 동네 가게와 손님을 이어 주는 서비스입니다. 지난 분기 달빛마켓의 MAU는 늘었지만 재구매율은 떨어졌습니다.
이번 개편에서는 '바로픽업' 기능을 새로 만들고, 단골쿠폰을 다시 설계합니다.

2. 목표
- 바로픽업 주문 비중을 높인다
- 단골쿠폰으로 재구매율을 올린다
- MAU 를 지킨다

3. 일정과 담당
바로픽업 화면은 한지우 매니저가 맡고, 단골쿠폰 정책은 오세라 님이 정리합니다.
결제는 토스페이먼츠 연동을 그대로 쓰고, 검색은 Elasticsearch 로 옮깁니다.
CRM 문자는 박도현 님이 맡습니다. Google Analytics 로 재구매율을 봅니다.
단골쿠폰과 바로픽업은 달빛마켓 앱에 먼저 넣습니다. 토스페이먼츠 정산은 그대로입니다.
"""

# 지어낸 회의 글 (받아쓰기가 낱말을 비슷하게 틀린 꼴)
LINES = [
    "이번에 달빛 마켓 개편에서는 바로피겁 기능이 제일 중요합니다.",
    "단골구폰은 제구매율을 보고 다시 정하죠. 달빛마켙 앱에 먼저 넣고요.",
    "결제는 토스 페이먼츠 그대로고 mau는 한지후 매니저가 봅니다. 달빛마켓이 잘되면 좋겠어요.",
    "소리 글로벌 쪽은 다음에 이야기해요. 바로 픽업도요.",
]
TERMS = ["달빛마켓", "바로픽업", "단골쿠폰", "재구매율", "토스페이먼츠", "MAU", "한지우", "소리글"]


def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


def make_zip(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, text in files.items():
            z.writestr(name, text)
    return buf.getvalue()


def docx(paras):
    body = "".join("<w:p><w:r><w:t xml:space=\"preserve\">%s</w:t></w:r></w:p>" % p for p in paras)
    return make_zip({"[Content_Types].xml": "<Types/>",
                     "word/document.xml": "<w:document><w:body>%s</w:body></w:document>" % body})


# ---------------------------------------------------------------- 낱개 시험
class ReadDoc(unittest.TestCase):
    def test_plain_text_in_three_encodings(self):
        for data in (DOC.encode("utf-8"), b"\xef\xbb\xbf" + DOC.encode("utf-8"), DOC.encode("cp949"), DOC.encode("utf-16")):
            self.assertIn("달빛마켓 2분기 개편 기획서", s.doc_text("기획서.txt", data))
        self.assertIn("바로픽업", s.doc_text("", DOC.encode("utf-8")))      # 붙여 넣은 글 (이름 없음)

    def test_word_file_keeps_paragraphs_and_entities(self):
        text = s.doc_text("기획서.docx", docx(["달빛마켓 개편", "R&amp;D 팀과 &lt;바로픽업&gt;"]))
        self.assertEqual(text.strip().split("\n"), ["달빛마켓 개편", "R&D 팀과 <바로픽업>"])

    def test_slides_in_number_order_sheet_and_hwpx(self):
        slide = "<p:sld><a:p><a:r><a:t>%s</a:t></a:r></a:p></p:sld>"
        pptx = make_zip({"ppt/slides/slide10.xml": slide % "열째 장", "ppt/slides/slide2.xml": slide % "둘째 장",
                         "ppt/slides/slide1.xml": slide % "첫 장", "ppt/notesSlides/notesSlide1.xml": slide % "발표 메모"})
        t = s.doc_text("발표.pptx", pptx)
        self.assertLess(t.index("첫 장"), t.index("둘째 장"))
        self.assertLess(t.index("둘째 장"), t.index("열째 장"))
        self.assertIn("발표 메모", t)
        xlsx = make_zip({"xl/sharedStrings.xml": "<sst><si><t>단골쿠폰</t></si><si><r><t>재구매</t></r><r><t>율</t></r></si></sst>"})
        self.assertEqual(s.doc_text("표.xlsx", xlsx).split(), ["단골쿠폰", "재구매율"])
        hwpx = make_zip({"Contents/section0.xml": "<hs:sec><hp:p><hp:run><hp:t>바로픽업 안내</hp:t></hp:run></hp:p></hs:sec>"})
        self.assertEqual(s.doc_text("안내.hwpx", hwpx).strip(), "바로픽업 안내")

    def test_unreadable_kinds_say_what_to_do(self):
        cases = [("a.pdf", b"%PDF-1.7 ...", "PDF"), ("a.hwp", b"\xd0\xcf\x11\xe0" + b"\0" * 20, ".hwpx"),
                 ("a.doc", b"\xd0\xcf\x11\xe0" + b"\0" * 20, ".docx"), ("a.zip", make_zip({"x.txt": "가"}), "읽지 못했어요"),
                 ("a.docx", b"not a zip at all", "읽지 못했어요"), ("a.docx", make_zip({"x.txt": "가"}), "읽지 못했어요"),
                 ("a.txt", b"\x00\x01\x02\x03binary\x00\x00", "읽지 못했어요"), ("a.txt", b"", "비어")]
        for name, data, want in cases:
            with self.assertRaises(s.UserError) as cm:
                s.doc_text(name, data)
            self.assertIn(want, str(cm.exception), name)

    def test_long_text_is_cut(self):
        self.assertEqual(len(s.doc_text("a.txt", ("가나다 " * 200000).encode("utf-8"))), s.DOC_MAX_CHARS)


class Extract(unittest.TestCase):
    def test_picks_names_and_leaves_ordinary_words(self):
        words = s.extract_terms(DOC)
        for w in ("달빛마켓", "바로픽업", "단골쿠폰", "재구매율", "토스페이먼츠", "MAU", "Elasticsearch", "Google Analytics", "CRM",
                  "한지우", "오세라", "박도현"):                                    # 사람 이름은 뒤의 님·직함으로 알아본다
            self.assertIn(w, words)
        for w in ("이번", "기능", "그대로", "먼저", "Google", "Analytics", "달빛마켓은", "달빛마켓의", "바로픽업은", "단골쿠폰을"):
            self.assertNotIn(w, words)
        self.assertEqual(len(words), len(set(w.casefold() for w in words)))
        self.assertTrue(all(s.WORD_MIN_LEN <= len(w) <= s.WORD_MAX_LEN for w in words))
        self.assertLess(words.index("달빛마켓"), 4)          # 많이 나온 이름이 앞에

    def test_limit_and_empty(self):
        many = "\n".join("새이름%s 새이름%s 새이름%s 이야기" % (c, c, c) for c in "가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허고노도로모보소오조초코토포호")
        self.assertEqual(len(s.extract_terms(many)), s.MAX_TERMS)
        self.assertEqual(len(s.extract_terms(many, limit=5)), 5)
        self.assertEqual(s.extract_terms(""), [])
        self.assertEqual(s.extract_terms("그리고 그래서 이번에 다음에 우리는 합니다."), [])
        self.assertEqual(s.extract_terms("고객님께 안내합니다. 담당 매니저가 선생님과 개발 팀장에게 알립니다."), [])

    def test_result_passes_clean_terms(self):
        words = s.extract_terms(DOC)
        self.assertEqual(s.clean_terms(words), words)


class Clean(unittest.TestCase):
    def test_trims_and_merges_duplicates(self):
        self.assertEqual(s.clean_terms([" 달빛마켓 ", "달빛마켓", "", "Google   Analytics", "google analytics", "MAU"]),
                         ["달빛마켓", "Google Analytics", "MAU"])

    def test_refuses_bad_items(self):
        for bad in ("x", ["가"], ["가" * 25], [3], ["낱\x07말"], ["w%d" % i + "낱말" for i in range(31)]):
            with self.assertRaises(s.UserError):
                s.clean_terms(bad)
        self.assertEqual(len(s.clean_terms(["w%d낱말" % i for i in range(31)], 80)), 31)

    def test_hotwords_put_terms_first_without_repeats(self):
        self.assertEqual(s.merge_hotwords(["달빛마켓", "MAU"], ["소리글", "mau", "받아쓰기"]), "달빛마켓 MAU 소리글 받아쓰기")
        self.assertEqual(s.merge_hotwords([], []), "")


class Suggest(unittest.TestCase):
    def pairs(self, lines=LINES, words=TERMS, **kw):
        return {(x["from"], x["to"]) for x in s.suggest_fixes(lines, words, **kw)}

    def test_finds_near_misses(self):
        got = self.pairs()
        for want in (("달빛 마켓", "달빛마켓"), ("달빛마켙", "달빛마켓"), ("바로피겁", "바로픽업"), ("바로 픽업", "바로픽업"),
                     ("단골구폰", "단골쿠폰"), ("제구매율", "재구매율"), ("토스 페이먼츠", "토스페이먼츠"),
                     ("한지후", "한지우"), ("mau", "MAU")):
            self.assertIn(want, got)

    def test_leaves_right_words_and_other_words_alone(self):
        got = self.pairs()
        self.assertFalse([p for p in got if p[0].startswith("소리")], got)       # 소리 글로벌 ≠ 소리글
        self.assertFalse([p for p in got if p[0] == p[1]])
        self.assertNotIn("달빛마켓", {p[0] for p in got})                         # 맞게 적힌 말 (+ 조사)
        self.assertEqual(self.pairs(["달빛마켓이 바로픽업을 시작합니다. MAU 는 그대로."]), set())
        self.assertEqual(self.pairs(["전혀 다른 이야기를 합니다. 날씨가 좋네요."]), set())
        self.assertEqual(self.pairs(LINES, ["가게", "MA"]), set())                # 너무 짧은 낱말은 찾지 않는다

    def test_counts_samples_and_order(self):
        found = s.suggest_fixes(LINES + ["달빛 마켓 이야기, 달빛 마켓은 다음 주에."], TERMS)
        first = found[0]
        self.assertEqual((first["from"], first["to"], first["count"]), ("달빛 마켓", "달빛마켓", 3))
        self.assertIn("달빛 마켓", first["sample"])
        self.assertTrue(all(a["count"] >= b["count"] for a, b in zip(found, found[1:])))
        self.assertLessEqual(len(s.suggest_fixes(LINES, TERMS, limit=2)), 2)

    def test_known_words_are_not_offered_as_mistakes(self):
        # 단어장에 '한지후' 라는 사람이 따로 있으면 '한지우' 로 바꾸자고 하지 않는다
        self.assertNotIn(("한지후", "한지우"), self.pairs(skip=["한지후"]))

    def test_does_not_take_long(self):
        import random
        rnd = random.Random(7)
        syl = [chr(c) for c in range(0xAC00, 0xD7A4, 37)]
        lines = [" ".join("".join(rnd.choice(syl) for _ in range(rnd.randint(2, 5))) for _ in range(12)) for _ in range(800)]
        words = ["".join(rnd.choice(syl) for _ in range(4)) for _ in range(30)]
        t0 = time.time()
        s.suggest_fixes(lines, words)
        self.assertLess(time.time() - t0, 20)


class Apply(unittest.TestCase):
    def setUp(self):
        self.rid = time.strftime("%Y%m%d-%H%M%S-") + os.urandom(3).hex()
        segs = [{"start": i * 5.0, "end": i * 5.0 + 4, "text": t} for i, t in enumerate(LINES)]
        self.script = s.to_text(segs, True)
        s.save_record({"id": self.rid, "title": "t", "filename": "a.m4a", "created": time.time(), "duration": 20,
                       "segments": segs, "script": self.script, "docs": {}, "terms": TERMS})

    def test_apply_changes_script_and_segments_then_undo(self):
        rec0 = s.load_record(self.rid)
        self.assertEqual(s.record_view(rec0)["terms"], TERMS)
        self.assertFalse(s.record_view(rec0)["can_undo_fix"])
        fixes = s.clean_fixes([{"from": "달빛 마켓", "to": "달빛마켓"}, {"from": "달빛마켙", "to": "달빛마켓"},
                               {"from": "mau", "to": "MAU"}, {"from": "바로피겁", "to": "바로픽업"}])
        rec, n = s.apply_fixes(self.rid, fixes)
        self.assertEqual(n, 4)
        for old in ("달빛 마켓", "달빛마켙", "mau는", "바로피겁"):
            self.assertNotIn(old, rec["script"])
            self.assertFalse([x for x in rec["segments"] if old in x["text"]])
        self.assertIn("달빛마켓 개편", rec["script"])
        self.assertIn("MAU는 한지후", rec["script"])
        self.assertIn("소리 글로벌", rec["script"])
        self.assertEqual(rec["script"].count("["), self.script.count("["))       # 시간 표시는 그대로
        view = s.record_view(rec)
        self.assertTrue(view["can_undo_fix"])
        self.assertEqual(len(view["times"]), len(LINES))
        back = s.undo_fixes(self.rid)
        self.assertEqual(back["script"], self.script)
        self.assertEqual([x["text"] for x in back["segments"]], LINES)
        self.assertFalse(s.record_view(back)["can_undo_fix"])
        with self.assertRaises(s.UserError):
            s.undo_fixes(self.rid)

    def test_only_whole_words_from_the_left(self):
        s.update_record(self.rid, lambda r: r.update(script="[00:00] 새달빛 마켓과 달빛 마켓은 다르다. smau 와 mau."))
        rec, n = s.apply_fixes(self.rid, s.clean_fixes([{"from": "달빛 마켓", "to": "달빛마켓"}, {"from": "mau", "to": "MAU"}]))
        self.assertEqual(rec["script"], "[00:00] 새달빛 마켓과 달빛마켓은 다르다. smau 와 MAU.")
        self.assertEqual(n, 2)

    def test_nothing_to_change_is_an_error_and_keeps_the_record(self):
        with self.assertRaises(s.UserError):
            s.apply_fixes(self.rid, s.clean_fixes([{"from": "없는말", "to": "있는말"}]))
        rec = s.load_record(self.rid)
        self.assertEqual(rec["script"], self.script)
        self.assertNotIn("fix_undo", rec)

    def test_clean_fixes_refuses_odd_input(self):
        for bad in ([], "x", [{"from": "가", "to": "가"}], [{"from": "", "to": "가"}], [{"from": "가", "to": 3}],
                    [{"from": "[00:01]", "to": "가"}], [{"from": "참석자 1:", "to": "가"}], [{"from": "가" * 41, "to": "가"}],
                    [{"from": "가%d" % i, "to": "나"} for i in range(s.MAX_FIXES + 1)]):
            with self.assertRaises(s.UserError):
                s.clean_fixes(bad)

    def test_speaker_names_are_not_searched(self):
        def change(r):
            for i, x in enumerate(r["segments"]):
                x["spk"] = 1 + i % 2
            r["spk_names"] = {"1": "한지후"}
            r["script"] = s.to_text(r["segments"], True, names=r["spk_names"])
        rec = s.update_record(self.rid, change)
        lines = s.script_body_lines(rec)
        self.assertIn("한지후: ", rec["script"])
        self.assertFalse([x for x in lines if x.startswith(("한지후: ", "참석자 2: "))], lines)
        self.assertEqual(len(lines), 4)


# ---------------------------------------------------------------- API 시험
class Server:
    def __init__(self):
        self.dir = TMP / ("srv-%d" % int.from_bytes(os.urandom(6), "big"))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        self.port = free_port()
        self.base = "http://127.0.0.1:%d" % self.port
        env = dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:%d" % free_port())
        self.out = open(self.dir / "server.out", "w")
        self.proc = subprocess.Popen([sys.executable, str(self.dir / "Sorigul" / "app" / "sorigul.py"), "--no-browser",
                                      "--port", str(self.port)], env=env, stdout=self.out, stderr=subprocess.STDOUT)
        for _ in range(80):
            try:
                self.get("/api/ping")
                return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError("server did not start")

    def stop(self):
        self.proc.terminate()
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        self.out.close()

    def call(self, method, path, body=None):
        data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode("utf-8")
        if method == "POST" and data is None:
            data = b""
        req = urllib.request.Request(self.base + path, data=data, method=method)
        if body is not None and not isinstance(body, bytes):
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def get(self, path):
        return self.call("GET", path)[1]

    def post(self, path, body=None):
        return self.call("POST", path, body)

    def transcribe(self, extra=""):
        code, j = self.post("/api/start?name=" + urllib.parse.quote("회의.m4a") + "&lang=ko&auto=none" + extra, AUDIO)
        if code != 200:
            return code, j
        end = time.time() + 60
        while time.time() < end:
            job = self.get("/api/state")["job"]
            if job and job["status"] in ("done", "error", "cancelled"):
                break
            time.sleep(0.1)
        self.post("/api/reset")
        return 200, job


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = Server()

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()

    def test_1_extract(self):
        srv = self.srv
        self.assertEqual(srv.get("/api/ping")["version"], "1.7.0")
        code, j = srv.post("/api/terms/extract", DOC.encode("utf-8"))                       # 붙여 넣은 글
        self.assertEqual((code, j["max"]), (200, s.MAX_TERMS))
        self.assertIn("달빛마켓", j["words"])
        self.assertEqual(j["chars"], len(DOC))
        code, j2 = srv.post("/api/terms/extract?name=" + urllib.parse.quote("기획서.docx"), docx(DOC.split("\n")))
        self.assertEqual((code, j2["words"]), (200, j["words"]))
        code, j = srv.post("/api/terms/extract?name=a.pdf", b"%PDF-1.4 x")
        self.assertEqual(code, 400)
        self.assertIn("PDF", j["error"])
        code, j = srv.post("/api/terms/extract", b"")
        self.assertEqual((code, j["error"]), (400, "자료가 비어 있어요."))
        # 자료는 어디에도 남기지 않는다
        left = [p.name for p in (srv.dir / "Sorigul").rglob("*") if p.is_file() and p.name not in ("sorigul.py", "index.html", "server.out")
                and "__pycache__" not in p.parts and p.name != "log.txt"]
        self.assertFalse([n for n in left if "기획" in n or n.endswith((".docx", ".txt"))], left)

    def test_2_start_with_terms_and_fix_flow(self):
        srv = self.srv
        srv.post("/api/vocab", {"words": ["소리글", "MAU"]})
        terms = urllib.parse.quote("\n".join(["달빛마켓", "MAU", "Google Analytics"]))
        code, job = srv.transcribe("&quality=fast&vocab=1&terms=" + terms)
        self.assertEqual((code, job["status"], job["terms"]), (200, "done", 3))
        self.assertEqual(job["hotwords"], "달빛마켓 MAU Google Analytics 소리글")              # 자료 낱말이 앞, 겹친 말은 한 번
        rid = job["record_id"]
        rec = srv.get("/api/record?id=" + rid)
        self.assertEqual((rec["terms"], rec["can_undo_fix"]), (["달빛마켓", "MAU", "Google Analytics"], False))
        code, job2 = srv.transcribe("&quality=fast&vocab=0&terms=" + terms)
        self.assertEqual(job2["hotwords"], "달빛마켓 MAU Google Analytics")
        code, job3 = srv.transcribe("&quality=fast&vocab=0")
        self.assertEqual((job3["terms"], job3["hotwords"]), (0, ""))
        self.assertEqual(srv.get("/api/record?id=" + job3["record_id"])["terms"], [])
        # 잘못된 낱말은 시작하지 않는다
        code, j = srv.transcribe("&quality=fast&terms=" + urllib.parse.quote("가"))
        self.assertEqual(code, 400)
        self.assertIn("2자에서 24자", j["error"])
        code, j = srv.transcribe("&quality=fast&terms=" + urllib.parse.quote("\n".join("낱말%d" % i for i in range(31))))
        self.assertEqual((code, j["error"]), (400, "자료 낱말은 30개까지 쓸 수 있어요."))

        # 기록의 낱말 고치기
        code, j = srv.post("/api/record/save?id=" + rid, {"terms": TERMS, "script": "\n\n".join("[00:0%d] %s" % (i, t) for i, t in enumerate(LINES))})
        self.assertEqual(code, 200)
        self.assertEqual(srv.get("/api/record?id=" + rid)["terms"], TERMS)
        code, j = srv.post("/api/record/save?id=" + rid, {"terms": ["가"]})
        self.assertEqual(code, 400)

        # 비슷한 말 찾기: 기록의 낱말 + 단어장으로
        code, j = srv.post("/api/record/fix-suggest", {"id": rid})
        self.assertEqual(code, 200)
        got = {(x["from"], x["to"]) for x in j["suggestions"]}
        self.assertTrue({("달빛 마켓", "달빛마켓"), ("단골구폰", "단골쿠폰"), ("mau", "MAU")} <= got, got)
        self.assertEqual(j["words"][:len(TERMS)], TERMS)
        code, j = srv.post("/api/record/fix-suggest", {"id": rid, "words": ["한지우"]})
        self.assertEqual([(x["from"], x["to"], x["count"]) for x in j["suggestions"]], [("한지후", "한지우", 1)])
        code, j = srv.post("/api/record/fix-suggest", {"id": rid, "words": []})
        self.assertEqual((code, j["suggestions"]), (200, []))
        self.assertEqual(srv.post("/api/record/fix-suggest", {"id": "20200101-000000-aaaaaa"})[0], 404)
        self.assertEqual(srv.post("/api/record/fix-suggest", {"id": rid, "words": ["가"]})[0], 400)

        # 고른 것만 바꾸고, 되돌린다
        before = srv.get("/api/record?id=" + rid)["script"]
        code, j = srv.post("/api/record/fix-apply", {"id": rid, "fixes": [{"from": "한지후", "to": "한지우"}, {"from": "달빛 마켓", "to": "달빛마켓"}]})
        self.assertEqual((code, j["changed"], j["can_undo_fix"]), (200, 2, True))
        self.assertIn("한지우 매니저", j["script"])
        self.assertIn("단골구폰", j["script"])                                              # 고르지 않은 것은 그대로
        self.assertEqual(srv.post("/api/record/fix-apply", {"id": rid, "fixes": []})[0], 400)
        code, j = srv.post("/api/record/fix-apply", {"id": rid, "fixes": [{"from": "없는말", "to": "있는말"}]})
        self.assertEqual(code, 400)
        self.assertIn("찾지 못했어요", j["error"])
        code, j = srv.post("/api/record/fix-undo", {"id": rid})
        self.assertEqual((code, j["script"], j["can_undo_fix"]), (200, before, False))
        self.assertEqual(srv.post("/api/record/fix-undo", {"id": rid})[0], 400)
        self.assertEqual(srv.post("/api/record/fix-apply", {"id": "20200101-000000-aaaaaa", "fixes": [{"from": "가", "to": "나"}]})[0], 404)

        # 바꾼 뒤에 글을 손으로 고치면 되돌리기는 사라진다 (손으로 고친 글을 덮어쓰지 않게)
        code, j = srv.post("/api/record/fix-apply", {"id": rid, "fixes": [{"from": "단골구폰", "to": "단골쿠폰"}]})
        self.assertTrue(j["can_undo_fix"])
        srv.post("/api/record/save?id=" + rid, {"script": j["script"]})                      # 같은 글 저장: 그대로 둔다
        self.assertTrue(srv.get("/api/record?id=" + rid)["can_undo_fix"])
        srv.post("/api/record/save?id=" + rid, {"script": j["script"] + "\n\n덧붙인 말"})
        self.assertFalse(srv.get("/api/record?id=" + rid)["can_undo_fix"])


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    result = unittest.TextTestRunner(verbosity=1, stream=sys.stdout).run(suite)
    bad = len(result.failures) + len(result.errors)
    print("RESULT: %d passed, %d failed" % (result.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
