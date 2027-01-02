# -*- coding: utf-8 -*-
"""퀴즈의 난이도와 문제 수, 여러 기록으로 만드는 퀴즈·슬라이드, 슬라이드마다 말할 내용 시험.
보통 난이도와 말할 내용이 없는 부탁은 예전과 글자 하나 다르지 않은지, 난이도마다 부탁하는 말, 문제 수를 기록 길이에 나누기,
부탁 하나에는 늘 한 기록의 한 부분만 읽히는지, 다른 기록에서 낸 문제의 표시, 읽은 기록이 바뀌거나 지워진 때, 기록 파일로 옮기기,
말할 내용 읽기와 고치기, .pptx 의 발표자 노트(없으면 예전과 같은 파일).

진짜 AI는 쓰지 않는다 (stub/fake_ollama.py). 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_multi_made.py   (끝에 "RESULT: n passed, m failed")
"""
import hashlib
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
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
(ROOT / "tmp-backend").mkdir(exist_ok=True)
TMP = Path(tempfile.mkdtemp(prefix="sorigul-multi-", dir=str(ROOT / "tmp-backend")))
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

PART = "화분 받침은 초록으로 정했습니다. 규칙:\n물은 월요일에 줍니다. 틀린 보기도 그럴듯하게 쓰세요."      # 받아쓴 글에 부탁과 같은 말이 있어도 그쪽은 바뀌지 않아야 한다
ITEMS = [{"title": "가", "bullets": ["나", "다", "라"]}, {"title": "마", "bullets": ["바", "사", "아"]}]
RIDS = ["20261221-08000%d-aaaaaa" % i for i in range(1, 9)]
A, B, C, DOC, TINY, D5, D6, D7 = RIDS


def sha(x):
    return hashlib.sha1(x.encode("utf-8") if isinstance(x, str) else x).hexdigest()


def script_of(tag, n):
    """지어낸 스크립트: 30초마다 한 문단. 문단마다 어느 기록의 글인지 알 수 있는 말(tag)이 있다."""
    return "\n\n".join("[%s] 참석자 %d: %s" % (s.fmt_stamp(i * 30), i % 2 + 1, " ".join(["%s문단%d 오늘은 화분 받침 %d번 이야기를 합니다." % (tag, i, i)] * 5)) for i in range(n))


def make_record(folder, rid, title, script, **more):
    rec = {"id": rid, "title": title, "filename": "화분.m4a", "created": time.time(), "date": "2026-12-%02d" % (RIDS.index(rid) + 1), "people": "", "duration": 3600, "script": script,
           "segments": [{"start": 0.0, "end": 1.0, "text": "가", "spk": 1}, {"start": 1.0, "end": 2.0, "text": "나", "spk": 2}], "docs": {}}
    rec.update(more)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (rid + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")


def make_records(folder):
    make_record(folder, A, "1강", script_of("하나", 80))
    make_record(folder, B, "2강", script_of("둘째", 40))
    make_record(folder, C, "3강", script_of("셋째", 12))
    make_record(folder, DOC, "안내서", "\n\n".join("[p.%d] 넷째문단%d 지어낸 안내서 글입니다. 받침은 초록으로 고르고 물은 월요일에 줍니다." % (i, i) for i in range(1, 30)), source="doc", pages=29, duration=0)
    make_record(folder, TINY, "짧은 것", "[00:00] 네, 그렇게 하죠.")
    for i, rid in enumerate((D5, D6, D7)):
        make_record(folder, rid, "%d강" % (i + 5), script_of("더%d" % i, 10))


class Asking(unittest.TestCase):
    def test_normal_level_and_no_notes_are_the_old_requests(self):
        """이 기능을 넣기 전의 부탁과 파일에서 얻은 값: 보통 난이도, 말할 내용이 없는 슬라이드는 글자 하나 다르지 않다."""
        for got, want in ((s.quiz_ask(PART), "ee369bbf355fde63c3b508ed2a12238d747cdc56"), (s.quiz_ask(PART, True), "18a4b61a76f1706dacc34d23441d16e6520efa60"),
                          (s.prompt_slide(PART, "script", False), "6cb269101f10a0c34109507ea8e8d737a0f577c7"), (s.prompt_slide(PART, "summary", True), "186fddaa0004cb12ca2ad38bcfc42b73f9b2415b"),
                          (s.prompt_slides_end(ITEMS), "418c57890514aedcbb1ed95beb5452d7ae2c3086")):
            self.assertEqual(sha(got), want)
        # 슬라이드 파일: 안에 든 것들의 이름과 내용. 파일 전체의 바이트는 윈도우에서 만든 것만 다르다 (zip 이 만든 곳을 적어 둔다)
        made = s.slides_pptx(ITEMS, "제목")
        with zipfile.ZipFile(io.BytesIO(made)) as z:
            inside = hashlib.sha1(b"".join(n.encode("utf-8") + b"\0" + z.read(n) + b"\0" for n in z.namelist())).hexdigest()
        self.assertEqual(inside, "611a815bb42c51651a787453f87d8ff960f57aea")
        if os.name != "nt":
            self.assertEqual(sha(made), "a1e76ebad76beb5bfbd047e7430f06de729ab1b0")
        self.assertEqual(s.quiz_ask(PART, False, "모르는 값"), s.prompt_quiz(PART))

    def test_levels(self):
        for short in (False, True):
            base, asks = s.quiz_ask(PART, short), {k: s.quiz_ask(PART, short, k) for k in ("easy", "hard")}
            self.assertEqual(len({base, asks["easy"], asks["hard"]}), 3)
            for k, word in (("easy", "- 쉬운 문제로 만드세요."), ("hard", "- 어려운 문제로 만드세요.")):
                self.assertEqual(asks[k].count(word), 1)
                self.assertTrue(asks[k].endswith("[퀴즈 부분]\n" + PART + "\n[퀴즈 부분 끝]\n"))                 # 받아쓴 글은 그대로
                self.assertEqual(asks[k].split("- 한국어로,", 1)[1], base.split("- 한국어로,", 1)[1])            # 답의 모양도 그대로라 읽는 법이 같다
        self.assertNotIn("틀린 보기도 그럴듯하게", s.quiz_ask("글", False, "easy"))
        self.assertIn("이 부분에 적힌 낱말이나 짧은 말", s.quiz_ask("글", True, "hard"))

    def test_notes_are_asked_and_read(self):
        ask = s.slide_notes_ask(s.prompt_slide(PART))
        self.assertIn("- (요점)\n말할 내용: (두세 문장)\n\n[슬라이드 부분]\n" + PART, ask)
        self.assertIn("'말할 내용: '으로 시작해", s.slide_notes_ask(s.prompt_slides_end(ITEMS), True))
        for reply in ("제목: 받침\n- 하나\n- 둘\n- 셋\n말할 내용: 첫 문장이에요. [00:12]\n둘째 문장이에요.\n\n제목: 두 번째\n- 넷", "제목: 받침\n- 하나\n- 둘\n- 셋\n- **말할 내용:** \"첫 문장이에요. 둘째 문장이에요.\""):
            body, notes = s.split_slide_notes(reply)
            self.assertEqual(notes, "첫 문장이에요. 둘째 문장이에요.")
            self.assertEqual(s.read_slide(body), {"title": "받침", "bullets": ["하나", "둘", "셋"]})
        self.assertEqual(s.split_slide_notes("제목: 가\n- 나")[1], "")
        long = s.split_slide_notes("말할 내용: " + "이 문장은 조금 길게 적었습니다. " * 40)[1]
        self.assertTrue(len(long) <= s.SLIDES_NOTES_CUT and long.endswith("적었습니다."))

    def test_counts_follow_the_length(self):
        self.assertEqual(s.share_counts([700], 5), [5])
        self.assertEqual(s.share_counts([8000, 4000, 1000], 10), [6, 3, 1])
        self.assertEqual(s.share_counts([100000, 10, 10], 5), [3, 1, 1])                                   # 짧은 기록에서도 하나는 나온다
        self.assertEqual(s.share_counts([5, 5], 5), [3, 2])
        for n in (5, 10, 20):
            self.assertEqual(sum(s.share_counts([3, 9, 27, 81], n)), n)

    def test_twenty_questions_come_from_twenty_places(self):
        units = s.quiz_units({"script": script_of("가", 200), "segments": [{}]})
        parts = s.quiz_parts(units, 20)
        self.assertEqual((len(parts), len({p["t"] for p in parts})), (20, 20))
        self.assertLessEqual(max(len(p["text"]) for p in parts), s.QUIZ_PART_MAX)

    def test_checking_edited_notes(self):
        ok = s.check_slides({"items": [{"title": "가", "bullets": [], "notes": "  첫  줄 \n\n 둘째 "}, {"title": "나", "bullets": [], "notes": " "}, {"title": "다", "bullets": []}]})
        self.assertEqual(ok, [{"title": "가", "bullets": [], "notes": "첫 줄\n\n둘째"}, {"title": "나", "bullets": []}, {"title": "다", "bullets": []}])
        for bad in (3, "가" * (s.SLIDES_NOTES_MAX + 1)):
            with self.assertRaises(s.UserError):
                s.check_slides({"items": [{"title": "가", "bullets": [], "notes": bad}]})


class Pptx(unittest.TestCase):
    def test_notes_are_real_speaker_notes(self):
        items = [dict(ITEMS[0], notes="첫 줄 & <둘>\n다음 줄"), ITEMS[1], dict(ITEMS[1], notes="셋째 노트")]
        z = zipfile.ZipFile(io.BytesIO(s.slides_pptx(items, "제목")))
        names = z.namelist()
        xml = {n: ET.fromstring(z.read(n)) for n in names}                                               # 모든 XML 이 읽힌다
        self.assertEqual([n for n in names if n.startswith("ppt/notesSlides/n")], ["ppt/notesSlides/notesSlide1.xml", "ppt/notesSlides/notesSlide3.xml"])
        types = {x.get("PartName") for x in xml["[Content_Types].xml"] if x.get("PartName")}
        self.assertEqual({t[1:] for t in types}, {n for n in names if n.endswith(".xml") and not n.startswith("[")})
        a = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
        text = lambda n: ["".join(t.text for t in p.iter(a + "t")) for p in xml[n].iter(a + "p")]
        self.assertEqual(text("ppt/notesSlides/notesSlide1.xml"), ["첫 줄 & <둘>", "다음 줄"])
        self.assertEqual(text("ppt/notesSlides/notesSlide3.xml"), ["셋째 노트"])

        def target(part):       # 이음표가 가리키는 조각들
            d, f = part.rsplit("/", 1)
            out = {}
            for r in xml["%s/_rels/%s.rels" % (d, f)]:
                p = r.get("Target")
                while p.startswith("../"):
                    p, d2 = p[3:], d.rsplit("/", 1)[0]
                    p = d2 + "/" + p
                out[r.get("Type").rsplit("/", 1)[1]] = p if p.startswith("ppt/") else d + "/" + p
            return out
        for i in (1, 3):
            self.assertEqual(target("ppt/slides/slide%d.xml" % i)["notesSlide"], "ppt/notesSlides/notesSlide%d.xml" % i)
            self.assertEqual(target("ppt/notesSlides/notesSlide%d.xml" % i), {"notesMaster": "ppt/notesMasters/notesMaster1.xml", "slide": "ppt/slides/slide%d.xml" % i})
        self.assertNotIn("notesSlide", target("ppt/slides/slide2.xml"))
        self.assertEqual(target("ppt/notesMasters/notesMaster1.xml"), {"theme": "ppt/theme/theme2.xml"})
        p = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
        pres = xml["ppt/presentation.xml"]
        self.assertEqual([x.tag for x in pres][:3], [p + "sldMasterIdLst", p + "notesMasterIdLst", p + "sldIdLst"])
        rid = pres.find("%snotesMasterIdLst/%snotesMasterId" % (p, p)).get("{%s}id" % s._PX_REL)
        self.assertEqual({r.get("Id"): r.get("Target") for r in xml["ppt/_rels/presentation.xml.rels"]}[rid], "notesMasters/notesMaster1.xml")

    def test_blank_notes_change_nothing(self):
        self.assertEqual(s.slides_pptx([dict(ITEMS[0], notes="  "), ITEMS[1]], "제목"), s.slides_pptx(ITEMS, "제목"))


class Kept(unittest.TestCase):
    """저장된 것을 보이는 법: 읽은 기록이 바뀌거나 지워지거나, 파일로 다른 기기에 갔을 때."""
    @classmethod
    def setUpClass(cls):
        make_records(s.RECORDS_DIR)

    def entry(self, **more):
        recs = [s.load_record(r) for r in (A, B)]
        q = {"q": "질문", "choices": ["1", "2", "3", "4"], "answer": 0, "why": "", "t": 5}
        return dict({"items": [q, dict(q, **{"from": 1}), dict(q, **{"from": 7}), {"type": "short", "q": "단답", "answer": "받침", "accept": [], "why": "", "t": 30, "from": 1}], "made": 1, "model": "m",
                     "level": "hard", "src": s.trans_hash(s.quiz_source(recs[0])),
                     "sources": [{"rid": r["id"], "title": r["title"], "src": s.trans_hash(s.quiz_source(r))} for r in recs]}, **more)

    def test_single_record_view_has_no_new_fields(self):
        z = self.entry(level="normal")
        del z["sources"]
        v = s.record_quiz(dict(s.load_record(A), quiz=z))
        self.assertNotIn("sources", v)
        self.assertEqual((v["level"], v["stale"]), ("normal", False))
        self.assertFalse(any("from" in it for it in v["items"]))
        self.assertNotIn("sources", s.record_slides(dict(s.load_record(A), slides={"items": ITEMS, "of": "script"})))

    def test_sources_and_stale(self):
        rec = dict(s.load_record(A), quiz=self.entry())
        v = s.record_quiz(rec)
        self.assertEqual(v["sources"], [{"id": A, "title": "1강", "exists": True}, {"id": B, "title": "2강", "exists": True}])
        self.assertEqual([it.get("from") for it in v["items"]], [None, 1, None, 1])                          # 목록에 없는 칸을 가리키면 없는 것으로 친다
        self.assertEqual((v["level"], v["stale"]), ("hard", False))
        other = s.load_record(B)
        try:
            make_record(s.RECORDS_DIR, B, "2강 (고침)", other["script"] + "\n\n[59:00] 참석자 1: 덧붙인 말입니다.")
            v = s.record_quiz(rec)
            self.assertEqual((v["stale"], v["sources"][1]["title"]), (True, "2강 (고침)"))
            (s.RECORDS_DIR / (B + ".json")).unlink()
            v = s.record_quiz(rec)
            self.assertEqual((v["stale"], v["sources"][1]), (False, {"id": "", "title": "2강", "exists": False}))
        finally:
            make_record(s.RECORDS_DIR, B, "2강", other["script"])
        self.assertFalse(s.record_quiz(rec)["stale"])
        bad = self.entry(sources=[{}, {"rid": "../../x", "title": 3}, None])
        self.assertEqual([x["title"] for x in s.record_quiz(dict(rec, quiz=bad))["sources"]], ["1강", "기록", "기록"])

    def test_moving_to_another_device(self):
        slides = {"items": [dict(ITEMS[0], notes="노트\n둘째 줄")] + ITEMS, "of": "script", "made": 1, "src": s.slides_src_hash(s.load_record(A), "script"), "sources": self.entry()["sources"]}
        rec = dict(s.load_record(A), quiz=self.entry(), slides=slides)
        back = s.read_record_file(json.loads(json.dumps(s.record_file(rec))))
        self.assertNotIn(B, json.dumps(back, ensure_ascii=False))                                          # 다른 기기의 기록 번호는 뜻이 없다
        self.assertEqual(back["quiz"]["sources"], [{"title": "1강"}, {"title": ""}])                              # 다른 기록의 제목도 나가지 않는다 (t/test_export_leaks.py)
        v, w = s.record_quiz(back), s.record_slides(back)
        self.assertEqual([it.get("from") for it in v["items"]], [None, 1, None, 1])
        self.assertEqual((v["level"], v["stale"], v["sources"][1]), ("hard", False, {"id": "", "title": "기록", "exists": False, "unnamed": True}))
        self.assertEqual((w["items"][0]["notes"], w["stale"], len(w["sources"])), ("노트\n둘째 줄", False, 2))


def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        d = TMP / "srv"
        (d / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, d / "Sorigul" / "app" / name)
        make_records(d / "Sorigul" / "기록")
        cls.port, cls.oport = free_port(), free_port()
        cls.base = "http://127.0.0.1:%d" % cls.port
        cls.stub = subprocess.Popen([sys.executable, str(ROOT / "stub" / "fake_ollama.py"), str(cls.oport), "gemma3:4b"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        env = dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:%d" % cls.oport)
        cls.out = open(d / "server.out", "w")
        cls.proc = subprocess.Popen([sys.executable, str(d / "Sorigul" / "app" / "sorigul.py"), "--no-browser", "--port", str(cls.port)], env=env, stdout=cls.out, stderr=subprocess.STDOUT)
        for _ in range(100):
            try:
                if cls.get("/api/state?ai=1")["ai"]["running"]:
                    return
            except Exception:
                pass
            time.sleep(0.1)
        raise RuntimeError("server did not start")

    @classmethod
    def tearDownClass(cls):
        for p in (cls.proc, cls.stub):
            p.terminate()
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()
        cls.out.close()

    @classmethod
    def call(cls, method, path, body=None):
        data = b"" if method == "POST" and body is None else None if body is None else json.dumps(body).encode("utf-8")
        req = urllib.request.Request(cls.base + path, data=data, method=method)
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    @classmethod
    def get(cls, path):
        return cls.call("GET", path)[1]

    def start(self, kind, more):
        return self.call("POST", "/api/ai/start?id=%s&kinds=%s&model=gemma3:4b&%s" % (A, kind, more))

    def chats(self):
        with urllib.request.urlopen("http://127.0.0.1:%d/__log" % self.oport, timeout=5) as r:
            return [x for x in json.loads(r.read().decode("utf-8")) if "chat" in x]

    def make(self, kind, more):
        before = len(self.chats())
        code, j = self.start(kind, more)
        self.assertEqual(code, 200, j)
        for _ in range(1200):
            job = self.get("/api/state")["ai_job"]
            if job and job["status"] in ("done", "error", "cancelled"):
                break
            time.sleep(0.05)
        self.call("POST", "/api/ai/reset")
        self.assertEqual(job["status"], "done", job)
        return job, self.chats()[before:], self.get("/api/record?id=" + A)[kind]

    def test_1_quiz_from_three_records(self):
        job, chats, z = self.make("quiz", "n=10&type=mixed&level=hard&with=%s,%s,%s" % (B, DOC, B))
        self.assertEqual((job["n"], job["level"], job["others"], job["steps"]), (10, "hard", [B, DOC], 10))
        self.assertEqual({c["level"] for c in chats}, {"hard"})
        self.assertLess(max(c["chars"] for c in chats), s.QUIZ_PART_MAX + 900)                              # 기록이 셋이어도 부탁 하나의 길이는 그대로
        for c in chats:
            self.assertEqual(sum(w in c["quiz"] for w in ("하나문단", "둘째문단", "넷째문단")), 1)                    # 한 부탁에는 한 기록의 글만
            self.assertEqual("문서" in c["head"], "넷째문단" in c["quiz"])                                     # 문서의 부분은 문서에 맞춘 말로 부탁한다
        self.assertEqual(len(z["items"]), 10)
        self.assertEqual([x["title"] for x in z["sources"]], ["1강", "2강", "안내서"])
        froms = [it.get("from", 0) for it in z["items"]]
        self.assertEqual(froms, sorted(froms))                                                            # 고른 차례대로
        self.assertEqual({k: froms.count(k) for k in (0, 1, 2)}, dict(enumerate(s.share_counts([len(script_of("하나", 80)), len(script_of("둘째", 40)), len(self.get("/api/record?id=" + DOC)["script"])], 10))))
        self.assertTrue(all(it["t"] is None for it in z["items"] if it.get("from") == 2))                    # 문서에는 시각이 없다
        self.assertTrue(all(isinstance(it["t"], int) for it in z["items"] if it.get("from") != 2))
        self.assertEqual((z["level"], z["stale"]), ("hard", False))
        for rid in (B, DOC):
            self.assertIsNone(self.get("/api/record?id=" + rid)["quiz"])                                    # 첫 기록에만 남는다

    def test_2_quiz_of_one_record_is_as_before(self):
        _job, chats, z = self.make("quiz", "n=5")
        self.assertEqual([c["level"] for c in chats], [""] * 5)
        self.assertNotIn("sources", z)
        rec = self.get("/api/record?id=" + A)
        parts = s.quiz_parts(s.quiz_units({"script": rec["script"], "segments": [{}]}), 5)
        self.assertEqual([c["quiz"] for c in chats], [p["text"] for p in parts])
        self.assertEqual([it["t"] for it in z["items"]], [p["t"] for p in parts])
        _job, chats, z = self.make("quiz", "n=20&level=easy")
        self.assertEqual((len(z["items"]), len(chats), {c["level"] for c in chats}, z["level"]), (20, 20, {"easy"}, "easy"))

    def test_3_slides_from_several_records_with_notes(self):
        job, chats, z = self.make("slides", "n=8&notes=1&with=%s,%s" % (B, C))
        self.assertEqual((job["others"], job["steps"], len(z["items"])), ([B, C], 7, 8))
        for c in chats[:-1]:
            self.assertEqual(sum(w in c["slide"] for w in ("하나문단", "둘째문단", "셋째문단")), 1)
        self.assertEqual([x["title"] for x in z["sources"]], ["1강", "2강", "3강"])
        first, last = z["items"][0], z["items"][-1]
        self.assertEqual((first["title"], first["bullets"]), ("1강 외 2개 기록", ["2026.12.01 ~ 2026.12.03", "1강, 2강, 3강"]))
        self.assertTrue(first["notes"].startswith("다룰 내용: 하나문단"))
        for it in z["items"][1:-1]:
            self.assertRegex(it["notes"], r"^먼저 .+ 이야기를 했습니다\. 그래서 받침을 바꾸기로 했습니다\.$")
            self.assertFalse(any("말할 내용" in b or "읽지 않을" in b for b in it["bullets"]))
        self.assertEqual((last["title"], last["notes"]), ("정리", "오늘 이야기는 여기까지입니다."))
        self.assertTrue(all(b.endswith("기억하기") for b in last["bullets"]))
        with urllib.request.urlopen(self.base + "/api/record/slides.pptx?id=" + A, timeout=10) as r:
            names = zipfile.ZipFile(io.BytesIO(r.read())).namelist()
        self.assertEqual(sum(n.startswith("ppt/notesSlides/n") for n in names), 8)
        items = [dict(it) for it in z["items"]]
        items[1]["notes"], items[2]["notes"] = "고친 말", ""
        code, j = self.call("POST", "/api/record/slides/save?id=" + A, {"items": items})
        self.assertEqual(code, 200)
        self.assertEqual((j["slides"]["items"][1]["notes"], "notes" in j["slides"]["items"][2], len(j["slides"]["sources"])), ("고친 말", False, 3))

    def test_4_slides_without_notes_are_as_before(self):
        _job, chats, z = self.make("slides", "n=5")
        self.assertFalse(any("notes" in it for it in z["items"]))
        self.assertNotIn("sources", z)
        self.assertEqual(z["items"][0], {"title": "1강", "bullets": ["2026.12.01"]})
        self.assertEqual(len(chats), 4)

    def test_5_what_is_refused(self):
        many = ",".join([B, C, DOC, D5, D6, D7])
        for kind, more, code, say in (
                ("quiz", "n=5&with=" + many, 400, "기록이 문제 수보다 많아요. 5개까지 고르거나 문제 수를 늘려 주세요."),
                ("slides", "n=5&with=%s,%s,%s" % (B, C, DOC), 400, "슬라이드 수에 견주어 기록이 많아요. 3개까지 고르거나 슬라이드 수를 늘려 주세요."),
                ("quiz", "n=20&with=" + ",".join("20260101-0000%02d-aaaaaa" % i for i in range(10)), 400, "기록은 한 번에 10개까지 고를 수 있어요."),
                ("quiz", "n=5&with=%s,20991231-000000-ffffff" % B, 400, s.MADE_GONE), ("slides", "n=5&with=../x", 400, s.MADE_GONE),
                ("quiz", "n=5&with=" + TINY, 409, "‘짧은 것’ 기록은 글이 너무 짧아요. 빼고 다시 골라 주세요."), ("slides", "n=5&with=" + TINY, 409, "‘짧은 것’ 기록은 글이 너무 짧아요. 빼고 다시 골라 주세요."),
                ("quiz", "n=5&level=worst", 400, "난이도를 다시 골라 주세요."), ("quiz", "n=15", 400, "문제 수는 5나 10, 20 가운데에서 골라 주세요.")):
            got, j = self.start(kind, more)
            self.assertEqual((got, j.get("error")), (code, say), more)
        self.assertIsNone(self.get("/api/state")["ai_job"])


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
