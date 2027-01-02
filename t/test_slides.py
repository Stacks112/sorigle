# -*- coding: utf-8 -*-
"""슬라이드 초안 시험: 글을 고르게 나누기, 요약을 쓸지 고르기, 프롬프트, 답 읽기(모양이 틀리면 버리기, 긴 줄 자르기),
정리 슬라이드(AI가 안 되면 제목으로), 고친 초안 확인, 기록에 남기기(만든 글이 바뀌면 stale), .pptx 파일의 모양,
그리고 서버의 /api/ai/start?kinds=slides, /api/record/slides/save, /api/record/slides/clear, /api/record/slides.pptx, 그만하기 흐름.

진짜 AI는 쓰지 않는다 (stub/fake_ollama.py). 받아쓰기도 하지 않고 기록 파일을 직접 만든다.
시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_slides.py   (끝에 "RESULT: n passed, m failed")
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import xml.etree.ElementTree as ET
import zipfile
import io
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
(ROOT / "tmp-backend").mkdir(exist_ok=True)
TMP = Path(tempfile.mkdtemp(prefix="sorigul-slides-", dir=str(ROOT / "tmp-backend")))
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


def script_of(n, words=40, broken=(), lead=""):
    """지어낸 스크립트: 30초마다 한 문단. broken 에 든 문단은 가짜 AI가 모양이 틀린 답을 낸다."""
    out = []
    for i in range(n):
        first = "망가진 부분 " if i in broken else lead
        body = " ".join(["%s문단%d 오늘은 화분 받침 %d번 이야기를 합니다." % (first, i, i)] * (words // 8 or 1))
        out.append("[%s] 참석자 %d: %s" % (s.fmt_stamp(i * 30), i % 2 + 1, body))
    return "\n\n".join(out)


def make_record(folder, rid, script, slides=None, summary=None, doc=False, title="지어낸 화분 회의"):
    segs = [{"start": 0.0, "end": 1.0, "text": "가", "spk": 1}, {"start": 1.0, "end": 2.0, "text": "나", "spk": 2}]
    rec = {"id": rid, "title": title, "filename": "화분.m4a", "created": time.time(), "date": "2026-12-21",
           "people": "", "duration": 3600, "script": script, "segments": [] if doc else segs, "docs": {}}
    if doc:
        rec.update(source="doc", pages=40, duration=0)
    if summary is not None:
        rec["docs"]["summary"] = summary
    if slides is not None:
        rec["slides"] = slides
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (rid + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")
    return rec


GOOD = "제목: 받침 색 고르기\n- 초록 받침으로 정했어요\n- 갈색은 흙과 비슷해 뺐어요\n- 큰 화분은 다음 주에 봐요"


class Parts(unittest.TestCase):
    def test_units_drop_marks(self):
        units = s.slides_units("[00:05] 참석자 1: 가나다 [01:02] 라마.\n\n[p.3] 문서 쪽 글 **굵게**\n\n## 소제목\n- 요점 줄 [00:12]")
        self.assertEqual(units, ["참석자 1: 가나다 라마.", "문서 쪽 글 굵게", "소제목", "요점 줄"])

    def test_long_paragraph_is_cut(self):
        units = s.slides_units("[00:05] " + "가나다라마바사 아자차카타파하. " * 100)
        self.assertGreater(len(units), 2)
        for u in units:
            self.assertLessEqual(len(u), s.SLIDES_UNIT_MAX)

    def test_parts_cover_everything_in_order(self):
        units = s.slides_units(script_of(12, words=8))
        for k in (3, 6, 10):
            parts = s.slides_parts(units, k)
            self.assertEqual(len(parts), k)
            joined = "\n".join(parts)
            self.assertEqual(joined, "\n".join(units))                     # 짧은 글은 빠짐없이, 차례대로
        self.assertEqual(len(s.slides_parts(units[:2], 6)), 2)            # 문단이 모자라면 부분도 그만큼
        self.assertEqual(s.slides_parts([], 3), [])

    def test_long_parts_are_trimmed_but_span_their_range(self):
        units = s.slides_units(script_of(300))
        parts = s.slides_parts(units, 3)
        self.assertEqual(len(parts), 3)
        for p in parts:
            self.assertLessEqual(len(p), s.SLIDES_PART_MAX)
            self.assertGreater(len(p), s.SLIDES_PART_MAX // 2)
        self.assertIn("문단0 ", parts[0])                                   # 처음부터
        self.assertIn("문단299 ", parts[-1])                                # 끝까지
        firsts = [int(p.split("문단", 1)[1].split(" ", 1)[0]) for p in parts]
        self.assertEqual(firsts, sorted(firsts))

    def test_prompt(self):
        p = s.prompt_slide("화분 받침 이야기")
        self.assertIn("[슬라이드 부분]\n화분 받침 이야기\n[슬라이드 부분 끝]", p)
        self.assertIn("녹음을 받아쓴 글", p)
        for w in ("제목:", "3줄에서 5줄", "30자", "60자"):
            self.assertIn(w, p)
        self.assertIn("문서의 본문", s.prompt_slide("가", "script", True))
        self.assertIn("녹음을 정리한 요약", s.prompt_slide("가", "summary", False))
        e = s.prompt_slides_end([{"title": "가", "bullets": ["나", "다"]}])
        self.assertIn("[슬라이드 목록]\n## 가\n- 나\n- 다\n[슬라이드 목록 끝]", e)


class Source(unittest.TestCase):
    def test_summary_used_only_when_fresh_and_long(self):
        script = script_of(40)
        long_sum = "\n".join("- 요약 줄 %d: 받침 이야기를 정리했어요. 초록으로 정하고 물 주기도 정했어요." % i for i in range(60))
        rec = {"script": script, "docs": {"summary": {"text": long_sum, "src": s.trans_hash(script)}}}
        self.assertEqual(s.slides_source(rec, 8), ("summary", long_sum.strip()))
        rec["docs"]["summary"]["src"] = "old"                              # 스크립트가 바뀐 뒤의 요약
        self.assertEqual(s.slides_source(rec, 8)[0], "script")
        rec["docs"]["summary"].pop("src")                                  # 출처를 모르는 예전 요약
        self.assertEqual(s.slides_source(rec, 8)[0], "script")
        rec["docs"]["summary"] = {"text": "- 짧은 요약", "src": s.trans_hash(script)}
        self.assertEqual(s.slides_source(rec, 5)[0], "script")             # 나눌 만큼 길지 않다
        self.assertEqual(s.slides_source({"script": script}, 5), ("script", script))


class Read(unittest.TestCase):
    def test_good(self):
        self.assertEqual(s.read_slide(GOOD), {"title": "받침 색 고르기",
                                              "bullets": ["초록 받침으로 정했어요", "갈색은 흙과 비슷해 뺐어요", "큰 화분은 다음 주에 봐요"]})

    def test_chatter_marks_and_long_lines(self):
        reply = ("네, 만들었어요.\n**제목:** \"받침 색\" [00:12]\n1. **초록** 받침 [p.3]\n2) 갈색은 뺐어요\n* 셋째\n• 넷째\n- 다섯째\n- 여섯째\n"
                 "제목: 두 번째 슬라이드\n- 안 읽어요")
        it = s.read_slide(reply)
        self.assertEqual(it["title"], "받침 색")
        self.assertEqual(it["bullets"], ["초록 받침", "갈색은 뺐어요", "셋째", "넷째", "다섯째"])
        long = "제목: " + "아주 긴 제목 " * 10 + "\n- " + "길고 긴 요점 " * 20 + "\n- 둘\n- 셋"
        it = s.read_slide(long)
        self.assertLessEqual(len(it["title"]), s.SLIDES_TITLE_CUT)
        self.assertTrue(it["title"].endswith("…"))
        self.assertLessEqual(len(it["bullets"][0]), s.SLIDES_BULLET_CUT)
        self.assertTrue(it["bullets"][0].endswith("…"))
        self.assertTrue(("길고 긴 요점 " * 20).startswith(it["bullets"][0][:-1] + " "))   # 낱말 경계에서 잘랐다

    def test_plain_lines_when_no_marks(self):
        it = s.read_slide("제목: 받침\n초록 받침\n갈색은 뺐어요\n다음 주에 봐요")
        self.assertEqual(it["bullets"], ["초록 받침", "갈색은 뺐어요", "다음 주에 봐요"])

    def test_bad_shapes_are_dropped(self):
        for b in ("", "- 하나\n- 둘\n- 셋", GOOD.replace("제목: 받침 색 고르기", "제목: "),
                  "제목: 가\n- 하나\n- 둘", "제목: 가\n- 하나\n- 하나\n- 하나"):
            self.assertIsNone(s.read_slide(b), b)

    def test_end_and_fallback(self):
        self.assertEqual(s.read_slides_end("정리입니다.\n- 가\n- 나\n- 다"), ["가", "나", "다"])
        self.assertIsNone(s.read_slides_end("잘 모르겠어요."))
        items = [{"title": "제목%d" % i, "bullets": []} for i in range(10)]
        self.assertEqual(s.slides_end_fallback(items), ["제목0", "제목2", "제목4", "제목7", "제목9"])
        self.assertEqual(s.slides_end_fallback(items[:3]), ["제목0", "제목1", "제목2"])
        same = [{"title": "같은 제목", "bullets": ["요점%d" % i]} for i in range(4)]
        self.assertEqual(s.slides_end_fallback(same), ["같은 제목", "요점0", "요점1"])

    def test_title_item(self):
        self.assertEqual(s.slides_title_item({"title": " 화분  회의 ", "date": "2026-12-21"}), {"title": "화분 회의", "bullets": ["2026.12.21"]})
        self.assertEqual(s.slides_title_item({"title": "", "date": "12월 셋째 주", "source": "doc"})["title"], "문서")


class Check(unittest.TestCase):
    def test_good_is_cleaned(self):
        self.assertEqual(s.check_slides({"items": [{"title": " 가  나 ", "bullets": [" 하나 ", "", "둘"]}, {"title": "다", "bullets": []}]}),
                         [{"title": "가 나", "bullets": ["하나", "둘"]}, {"title": "다", "bullets": []}])

    def test_errors(self):
        one = lambda **kw: {"items": [dict({"title": "가", "bullets": ["나"]}, **kw)]}
        cases = [
            ({}, s.SLIDES_BAD), ({"items": "x"}, s.SLIDES_BAD), ({"items": []}, "1장에서 20장까지"),
            ({"items": [{"title": "가", "bullets": []}] * 21}, "1장에서 20장까지"),
            (one(title=""), "1번 슬라이드의 제목을 적어 주세요."), (one(title="가" * 81), "80자까지"),
            (one(bullets=["가"] * 9), "8줄까지"), (one(bullets=["가" * 201]), "200자까지"),
            (one(bullets=[1]), s.SLIDES_BAD), (one(bullets="가"), s.SLIDES_BAD), ({"items": ["가"]}, s.SLIDES_BAD),
        ]
        for data, want in cases:
            with self.assertRaises(s.UserError) as c:
                s.check_slides(data)
            self.assertIn(want, str(c.exception), data)
        self.assertEqual(len(s.check_slides(one(title="가" * 80, bullets=["나" * 200] * 8))[0]["bullets"]), 8)


class Stored(unittest.TestCase):
    def test_view_and_stale(self):
        script = script_of(10)
        z = {"items": [{"title": "가", "bullets": ["나", 3]}, {"title": 5}, {"title": "다", "bullets": []}],
             "made": 5, "model": "m", "of": "script", "src": s.trans_hash(script)}
        rec = {"script": script, "slides": z}
        v = s.record_slides(rec)
        self.assertEqual(v["items"], [{"title": "가", "bullets": ["나"]}, {"title": "다", "bullets": []}])
        self.assertEqual((v["made"], v["model"], v["of"], v["edited"], v["stale"]), (5, "m", "script", False, False))
        rec["script"] = script + "\n\n[10:00] 참석자 1: 덧붙인 말."
        self.assertTrue(s.record_slides(rec)["stale"])
        self.assertIsNone(s.record_slides({"script": script}))
        self.assertIsNone(s.record_slides({"script": script, "slides": {"items": []}}))
        self.assertIsNone(s.record_slides({"script": script, "slides": "x"}))

    def test_summary_source_stale(self):
        script = script_of(10)
        summ = {"text": "- 요약", "src": s.trans_hash(script)}
        rec = {"script": script, "docs": {"summary": summ},
               "slides": {"items": [{"title": "가", "bullets": []}], "of": "summary", "src": s.trans_hash("- 요약")}}
        self.assertFalse(s.record_slides(rec)["stale"])
        summ["text"] = "- 고친 요약"
        self.assertTrue(s.record_slides(rec)["stale"])
        summ["text"] = "- 요약"
        rec["script"] = script + " 더"                                     # 요약 자체가 낡았다
        self.assertTrue(s.record_slides(rec)["stale"])


ITEMS = [{"title": "지어낸 화분 회의 & <정리> \"따옴\"", "bullets": ["2026.12.21"]},
         {"title": "받침 색 고르기", "bullets": ["초록 받침으로 정했어요", "갈색은 흙 & 비슷해 뺐어요", "큰 화분은 <다음 주>에"]},
         {"title": "물 주기", "bullets": ["월·목 오전", "겨울엔 줄이기", "담당은 돌아가며\x01"]},
         {"title": "정리", "bullets": []}]


def check_pptx(case, data, items):
    """.pptx 바이트의 모양: zip 이 열리고, 필요한 부분이 다 있고, 슬라이드마다 XML 이 읽히고 제목·요점이 들어 있다."""
    z = zipfile.ZipFile(io.BytesIO(data))
    case.assertIsNone(z.testzip())
    names = set(z.namelist())
    for need in ("[Content_Types].xml", "_rels/.rels", "ppt/presentation.xml", "ppt/_rels/presentation.xml.rels",
                 "ppt/slideMasters/slideMaster1.xml", "ppt/slideMasters/_rels/slideMaster1.xml.rels",
                 "ppt/slideLayouts/slideLayout1.xml", "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
                 "ppt/theme/theme1.xml", "docProps/core.xml", "docProps/app.xml"):
        case.assertIn(need, names)
    for name in names:
        if name.endswith(".xml") or name.endswith(".rels"):
            ET.fromstring(z.read(name))                                   # 모든 XML 이 읽힌다
    ns = {"p": "http://schemas.openxmlformats.org/presentationml/2006/main",
          "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
          "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships"}
    pres = ET.fromstring(z.read("ppt/presentation.xml"))
    size = pres.find("p:sldSz", ns)
    case.assertEqual((size.get("cx"), size.get("cy")), ("12192000", "6858000"))   # 16:9
    ids = pres.findall("p:sldIdLst/p:sldId", ns)
    case.assertEqual(len(ids), len(items))
    rels = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("ppt/_rels/presentation.xml.rels"))}
    ctypes = z.read("[Content_Types].xml").decode("utf-8")
    for i, (sid, it) in enumerate(zip(ids, items), 1):
        target = rels[sid.get("{%s}id" % ns["r"])]
        case.assertEqual(target, "slides/slide%d.xml" % i)
        case.assertIn("/ppt/slides/slide%d.xml" % i, ctypes)
        root = ET.fromstring(z.read("ppt/" + target))
        shapes = root.findall(".//p:sp", ns)
        texts = ["".join(t.text or "" for t in sp.iter("{%s}t" % ns["a"])) for sp in shapes]
        case.assertEqual(texts[0], it["title"].replace("\x01", ""))
        paras = ["".join(t.text or "" for t in p.iter("{%s}t" % ns["a"])) for p in shapes[1].iter("{%s}p" % ns["a"])]
        case.assertEqual([x for x in paras if x], [b.replace("\x01", "") for b in it["bullets"]])
        case.assertEqual(texts[-1], str(i))                                # 슬라이드 번호
    return z


class Pptx(unittest.TestCase):
    def test_bytes(self):
        data = s.slides_pptx(ITEMS, "지어낸 화분 회의")
        self.assertEqual(data[:2], b"PK")
        z = check_pptx(self, data, ITEMS)
        self.assertIn("지어낸 화분 회의", z.read("docProps/core.xml").decode("utf-8"))
        self.assertEqual(data, s.slides_pptx(ITEMS, "지어낸 화분 회의"))   # 늘 같은 바이트



def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


RID = "20261221-110000-aaaaaa"        # 긴 스크립트 (시각 있음)
RID_SHORT = "20261221-110001-bbbbbb"  # 너무 짧은 스크립트
RID_BROKEN = "20261221-110002-cccccc"  # 거의 모든 부분에서 모양이 틀린 답
RID_SOME = "20261221-110003-dddddd"   # 한 부분만 모양이 틀린 답, 시각 없는 기록
OLD = {"items": [{"q": "예전 질문", "choices": ["a", "b", "c", "d"], "answer": 0, "why": "", "t": None}] * 3,
       "made": 1, "model": "gemma3:4b", "src": "x"}


class Server:
    def __init__(self, slow=False):
        self.dir = TMP / ("srv-%d" % int.from_bytes(os.urandom(6), "big"))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        recs = self.dir / "Sorigul" / "기록"
        make_records(recs)
        self.port = free_port()
        self.base = "http://127.0.0.1:%d" % self.port
        self.oport = free_port()
        args = [sys.executable, str(ROOT / "stub" / "fake_ollama.py"), str(self.oport), "gemma3:4b"] + (["--slow"] if slow else [])
        self.stub = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        env = dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:%d" % self.oport)
        self.out = open(self.dir / "server.out", "w")
        self.proc = subprocess.Popen([sys.executable, str(self.dir / "Sorigul" / "app" / "sorigul.py"), "--no-browser",
                                      "--port", str(self.port)], env=env, stdout=self.out, stderr=subprocess.STDOUT)
        for _ in range(80):
            try:
                self.get("/api/ping")
                break
            except Exception:
                time.sleep(0.1)
        else:
            raise RuntimeError("server did not start")
        for _ in range(80):
            if self.get("/api/state?ai=1")["ai"]["running"]:
                return
            time.sleep(0.1)
        raise RuntimeError("fake ollama not seen")

    def stop(self):
        for p in (self.proc, self.stub):
            p.terminate()
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()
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

    def raw(self, path):
        try:
            with urllib.request.urlopen(self.base + path, timeout=20) as r:
                return r.status, dict(r.headers), r.read()
        except urllib.error.HTTPError as e:
            return e.code, dict(e.headers), e.read()

    def post(self, path, body=None):
        return self.call("POST", path, body)

    def chats(self):
        with urllib.request.urlopen("http://127.0.0.1:%d/__log" % self.oport, timeout=5) as r:
            return [x for x in json.loads(r.read().decode("utf-8")) if "chat" in x]

    def wait_ai(self, timeout=120):
        seen = []
        end = time.time() + timeout
        while time.time() < end:
            job = self.get("/api/state")["ai_job"]
            seen.append(job)
            if job and job["status"] in ("done", "error", "cancelled"):
                self.post("/api/ai/reset")
                return job, seen
            time.sleep(0.05)
        raise AssertionError("ai job did not end")



RID = "20261221-120000-aaaaaa"         # 긴 스크립트 (시각 있음)
RID_SHORT = "20261221-120001-bbbbbb"   # 너무 짧은 스크립트
RID_BROKEN = "20261221-120002-cccccc"  # 거의 모든 부분에서 모양이 틀린 답, 예전 초안이 있다
RID_SOME = "20261221-120003-dddddd"    # 한 부분만 모양이 틀린 답, 정리 슬라이드도 AI가 못 쓴다
RID_SUM = "20261221-120004-eeeeee"     # 새 요약이 있는 기록
RID_DOC = "20261221-120005-ffffff"     # 문서 기록
OLD = {"items": [{"title": "예전 제목", "bullets": ["예전 요점"]}] * 3, "made": 1, "model": "gemma3:4b", "of": "script", "src": "x"}
SUM_TEXT = "\n".join("- 요약 줄 %d: 받침 이야기를 정리했어요. 초록 받침으로 정하고 물 주는 요일도 함께 정했어요. 다음 회의에서 다시 봐요." % i
                     for i in range(40))


def make_records(recs):
    make_record(recs, RID, script_of(200))
    make_record(recs, RID_SHORT, "[00:00] 참석자 1: 짧은 이야기를 했습니다. 네, 그렇게 하죠.")
    make_record(recs, RID_BROKEN, script_of(40, broken=set(range(40)) - {0, 1}), slides=OLD)
    make_record(recs, RID_SOME, script_of(30, words=16, broken={14}, lead="정리 실패 "))
    sc = script_of(60)
    make_record(recs, RID_SUM, sc, summary={"text": SUM_TEXT, "src": s.trans_hash(sc), "made": 1, "model": "gemma3:4b"})
    doc = "\n\n".join("[p.%d] 지어낸 안내서 %d쪽 글입니다. 화분 받침은 초록으로 고릅니다. 물은 월요일과 목요일에 줍니다." % (i, i) for i in range(1, 41))
    make_record(recs, RID_DOC, doc, doc=True, title="지어낸 안내서")


def start(rid, n=5, model="gemma3:4b"):
    return "/api/ai/start?id=%s&kinds=slides&n=%s%s" % (rid, n, "&model=" + model if model else "")


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = Server()

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()

    def test_1_make_eight(self):
        srv = self.srv
        before = len(srv.chats())
        code, j = srv.post(start(RID, 8))
        self.assertEqual(code, 200, j)
        code, j2 = srv.post(start(RID, 5))
        self.assertEqual((code, j2["error"]), (409, "AI가 이미 다른 글을 만드는 중이에요."))
        self.assertEqual(srv.post("/api/ai/start?id=%s&kinds=quiz&n=5&model=gemma3:4b" % RID)[0], 409)
        self.assertEqual(srv.post("/api/record/slides/clear?id=" + RID)[0], 409)
        job, seen = srv.wait_ai()
        self.assertEqual(job["status"], "done", job)
        self.assertEqual((job["kinds"], job["n"], job["done_kinds"]), (["slides"], 8, ["slides"]))
        steps = [x["steps"] for x in seen if x and x["status"] == "writing"]
        self.assertEqual(steps[-1], 7)                                        # 내용 6장 + 정리 1장
        chats = srv.chats()[before:]
        self.assertEqual(len(chats), 7)
        for c in chats:
            self.assertLessEqual(c["chars"], s.SLIDES_PART_MAX + 900)         # 작은 모델에 맞는 크기
        self.assertIn("녹음을 받아쓴 글", chats[0]["head"])
        z = srv.get("/api/record?id=" + RID)["slides"]
        self.assertEqual((z["model"], z["of"], z["stale"], z["edited"], len(z["items"])), ("gemma3:4b", "script", False, False, 8))
        self.assertEqual(z["items"][0], {"title": "지어낸 화분 회의", "bullets": ["2026.12.21"]})
        self.assertEqual(z["items"][-1]["title"], "정리")
        self.assertEqual(z["items"][-1]["bullets"], [x["title"] + " 기억하기" for x in z["items"][1:5]])
        firsts = []
        for x in z["items"][1:-1]:
            self.assertRegex(x["title"], r"^문단\d+ 오늘은 화분 이야기$")
            firsts.append(int(x["title"][2:].split(" ")[0]))
            self.assertEqual(len(x["bullets"]), 4)
            for b in [x["title"]] + x["bullets"]:
                self.assertNotRegex(b, r"\[|\*\*|^\d+[.)]")
                self.assertLessEqual(len(b), s.SLIDES_BULLET_CUT)
            self.assertTrue(x["bullets"][-1].endswith("…"))
        self.assertEqual(len(firsts), 6)
        self.assertEqual(firsts, sorted(firsts))                              # 녹음 차례대로
        self.assertLess(firsts[0], 10)
        self.assertGreater(firsts[-1], 160)                                   # 끝 부분까지

    def test_2_bad_requests(self):
        srv = self.srv
        for n in ("3", "", "x", "10", "100"):
            code, j = srv.post(start(RID, n))
            self.assertEqual(code, 400)
            self.assertEqual(j["error"], "슬라이드 수는 5, 8, 12 가운데에서 골라 주세요.")
        self.assertEqual(srv.post(start(RID, 5, "bad%20model!"))[0], 400)
        self.assertEqual(srv.post(start("20991231-000000-ffffff"))[0], 404)
        code, j = srv.post(start(RID_SHORT))
        self.assertEqual((code, j["error"]), (409, s.SLIDES_SHORT))
        self.assertIsNone(srv.get("/api/state")["ai_job"])

    def test_3_too_few_keeps_old_draft(self):
        srv = self.srv
        before = len(srv.chats())
        self.assertEqual(srv.post(start(RID_BROKEN, 8))[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual((job["status"], job["error"]), ("error", s.SLIDES_NONE))
        chats = srv.chats()[before:]
        self.assertGreater(len(chats), 6)                                     # 틀린 부분은 한 번 더 물었다
        self.assertLessEqual(len(chats), 12)
        z = srv.get("/api/record?id=" + RID_BROKEN)["slides"]
        self.assertEqual(z["items"][0]["title"], "예전 제목")
        self.assertTrue(z["stale"])

    def test_4_bad_part_skipped_and_end_fallback(self):
        srv = self.srv
        before = len(srv.chats())
        self.assertEqual(srv.post(start(RID_SOME, 12))[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual(job["status"], "done", job)
        chats = srv.chats()[before:]
        self.assertEqual(len(chats), 10 + 1 + 1)                             # 부분 10, 틀린 부분 한 번 더, 정리 1
        z = srv.get("/api/record?id=" + RID_SOME)["slides"]
        self.assertEqual(len(z["items"]), 1 + 9 + 1)                          # 두 번 다 틀린 부분은 건너뛰었다
        end = z["items"][-1]
        self.assertEqual(end["title"], "정리")
        self.assertEqual(end["bullets"], s.slides_end_fallback(z["items"][1:-1]))   # AI가 못 써서 제목으로 만들었다
        self.assertEqual(len(end["bullets"]), 5)

    def test_5_summary_and_doc_sources(self):
        srv = self.srv
        before = len(srv.chats())
        self.assertEqual(srv.post(start(RID_SUM, 5))[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual(job["status"], "done", job)
        chats = srv.chats()[before:]
        self.assertIn("녹음을 정리한 요약", chats[0]["head"])
        z = srv.get("/api/record?id=" + RID_SUM)["slides"]
        self.assertEqual((z["of"], z["stale"]), ("summary", False))
        self.assertEqual(z["items"][1]["title"], "요약 줄 0 이야기")
        rec = srv.get("/api/record?id=" + RID_SUM)
        code, _ = srv.post("/api/record/save?id=" + RID_SUM, {"docs": {"summary": rec["docs"]["summary"]["text"] + "\n- 덧붙인 요약"}})
        self.assertEqual(code, 200)
        self.assertTrue(srv.get("/api/record?id=" + RID_SUM)["slides"]["stale"])
        before = len(srv.chats())
        self.assertEqual(srv.post(start(RID_DOC, 5))[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual(job["status"], "done", job)
        chats = srv.chats()[before:]
        self.assertIn("문서의 본문", chats[0]["head"])
        z = srv.get("/api/record?id=" + RID_DOC)["slides"]
        self.assertEqual(z["items"][0]["title"], "지어낸 안내서")
        self.assertFalse(any("[p." in b for x in z["items"] for b in [x["title"]] + x["bullets"]))

    def test_6_save_pptx_clear(self):
        srv = self.srv
        z = srv.get("/api/record?id=" + RID)["slides"]
        items = z["items"]
        items[1] = {"title": "고친 제목 & <꺾쇠>", "bullets": ["고친 요점 하나", "  ", "고친 요점 둘"]}
        code, j = srv.post("/api/record/slides/save?id=" + RID, {"items": items})
        self.assertEqual(code, 200, j)
        self.assertEqual(j["slides"]["items"][1], {"title": "고친 제목 & <꺾쇠>", "bullets": ["고친 요점 하나", "고친 요점 둘"]})
        self.assertTrue(j["slides"]["edited"])
        z2 = srv.get("/api/record?id=" + RID)["slides"]
        self.assertEqual((z2["items"], z2["made"], z2["model"], z2["stale"]), (j["slides"]["items"], z["made"], "gemma3:4b", False))
        code, j = srv.post("/api/record/slides/save?id=" + RID, {"items": [{"title": "", "bullets": []}]})
        self.assertEqual((code, j["error"]), (400, "1번 슬라이드의 제목을 적어 주세요."))
        self.assertEqual(srv.post("/api/record/slides/save?id=" + RID, b"nope")[0], 400)
        self.assertEqual(srv.post("/api/record/slides/save?id=20991231-000000-ffffff", {"items": items})[0], 404)
        code, j = srv.post("/api/record/slides/save?id=" + RID_SHORT, {"items": items})
        self.assertEqual((code, j["error"]), (409, "고칠 슬라이드 초안이 없어요. 먼저 만들어 주세요."))
        code, h, data = srv.raw("/api/record/slides.pptx?id=" + RID)
        self.assertEqual(code, 200)
        self.assertEqual(h["Content-Type"], s.PPTX_CT)
        self.assertIn("attachment", h["Content-Disposition"])
        self.assertIn(urllib.parse.quote("지어낸 화분 회의_슬라이드.pptx"), h["Content-Disposition"])
        check_pptx(self, data, z2["items"])
        code, _, data = srv.raw("/api/record/slides.pptx?id=" + RID_SHORT)
        self.assertEqual((code, json.loads(data)["error"]), (404, "슬라이드 초안이 없어요. 먼저 만들어 주세요."))
        self.assertEqual(srv.raw("/api/record/slides.pptx?id=20991231-000000-ffffff")[0], 404)
        code, j = srv.post("/api/record/slides/clear?id=" + RID)
        self.assertEqual((code, j), (200, {"ok": True, "slides": None}))
        self.assertIsNone(srv.get("/api/record?id=" + RID)["slides"])
        self.assertEqual(srv.post("/api/record/slides/clear?id=" + RID)[0], 200)
        self.assertEqual(srv.post("/api/record/slides/clear?id=20991231-000000-ffffff")[0], 404)


class Cancel(unittest.TestCase):
    def test_cancel_keeps_old_draft(self):
        srv = Server(slow=True)
        try:
            self.assertEqual(srv.post(start(RID_BROKEN, 12))[0], 200)
            for _ in range(200):
                j = srv.get("/api/state")["ai_job"]
                if j and j["status"] == "writing" and j["step"] >= 1:
                    break
                time.sleep(0.05)
            self.assertEqual(srv.post("/api/record/slides/save?id=" + RID_BROKEN, {"items": OLD["items"]})[0], 409)   # 만드는 동안은 못 고친다
            self.assertEqual(srv.post("/api/ai/cancel")[0], 200)
            job, _ = srv.wait_ai(30)
            self.assertEqual(job["status"], "cancelled")
            self.assertEqual(srv.get("/api/record?id=" + RID_BROKEN)["slides"]["items"][0]["title"], "예전 제목")
        finally:
            srv.stop()


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
