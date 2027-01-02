# -*- coding: utf-8 -*-
"""요약 틀 시험: 회의 / 강의·세미나 / 면담·인터뷰 / 통화·상담 / 내 틀.
틀 값 확인, 틀마다 부탁하는 말과 엮는 방식, 틀이 달라도 메모와 정리를 다시 쓰는 것(그리고 다른 틀의 요약을 돌려주지 않는 것),
'내 틀' 소제목 확인과 저장, 회의 틀은 예전과 같은지.

진짜 AI는 쓰지 않는다 (stub/fake_ollama.py). 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_forms.py   (끝에 "RESULT: n passed, m failed")
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-forms-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"):
    os.environ.pop(k, None)
os.environ["no_proxy"] = "*"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

AUDIO = (ROOT / "t" / "녹음_테스트.m4a").read_bytes()
LECTURE = ["한눈에 보기", "핵심 내용", "설명과 예시", "나온 용어", "기억하거나 찾아볼 것"]


def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


def long_script(paras=90):
    """지어낸 강의 글. 4000자를 넘겨서 '조각으로 나눠 읽기'로 간다. 시각은 녹음 길이 안쪽(앞 몇 초)에 둔다."""
    out = []
    for i in range(paras):
        out.append("[00:%02d] 참석자 1: 오늘은 식물의 광합성을 %d번째로 살펴보겠습니다. 엽록체가 빛을 받아 당을 만든다는 점을 "
                   "꼭 기억해 두세요. 다음 시간까지 잎 관찰 기록을 해 오면 좋겠습니다." % (i % 4, i + 1))
    return "\n\n".join(out)


def heads_of(text):
    return [l[3:] for l in text.splitlines() if l.startswith("## ")]


class Heads(unittest.TestCase):
    def test_list_and_text_are_cleaned(self):
        self.assertEqual(s.clean_heads([" # 오늘 배운 것 ", "", "- 숙제", "  "]), ["오늘 배운 것", "숙제"])
        self.assertEqual(s.clean_heads("가\r\n\r\n나\r다"), ["가", "나", "다"])
        self.assertEqual(s.clean_heads([]), [])

    def test_limits(self):
        with self.assertRaises(s.UserError):
            s.clean_heads(["줄%d" % i for i in range(9)])
        self.assertEqual(len(s.clean_heads(["줄%d" % i for i in range(8)])), 8)
        with self.assertRaises(s.UserError):
            s.clean_heads(["가" * 41])
        self.assertEqual(s.clean_heads(["가" * 40]), ["가" * 40])
        for bad in (["같은 것", "같은것"], ["탭\t있음"], "문자열 아닌 것 없음".split() + [5], 5, {"a": 1}, None):
            with self.assertRaises(s.UserError):
                s.clean_heads(bad)

    def test_settings_keep_only_good_stored_heads(self):
        self.assertEqual(s.get_settings()["summary_heads"], [])


class Prompts(unittest.TestCase):
    REC = {"title": "생물 수업", "segments": []}
    SRC = "[00:01] 광합성은 빛으로 당을 만드는 일입니다.\n\n[00:05] 엽록체에서 일어납니다."

    def test_meeting_is_the_default_and_unchanged(self):
        a = s.prompt_doc("summary", self.REC, self.SRC, "받아쓴 글")
        self.assertEqual(a, s.prompt_doc("summary", self.REC, self.SRC, "받아쓴 글", form="meeting"))
        self.assertIn("## 결정된 것", a)
        self.assertIn("## 다음에 할 일", a)
        self.assertIsNone(s.form_spec("meeting"))

    def test_each_form_lists_its_headings_and_shares_the_head(self):
        meet = s.prompt_doc("summary", self.REC, self.SRC, "받아쓴 글")
        head = meet.split("위 [받아쓴 글]")[0]
        want = {"lecture": LECTURE, "interview": ["한눈에 보기", "질문과 답", "눈여겨볼 말", "더 알아볼 것"],
                "call": ["연락한 까닭", "서로 바란 것", "정한 것", "다음에 할 일"]}
        for form, heads in want.items():
            p = s.prompt_doc("summary", self.REC, self.SRC, "받아쓴 글", form=form)
            self.assertTrue(p.startswith(head), form)          # 글이 앞, 부탁이 뒤: 같은 앞부분
            ask = p.split("소제목은 아래에 적힌 것만", 1)[1]
            self.assertEqual(heads_of(ask), heads, form)
            self.assertIn("녹음에 없음", p)
        lec = s.prompt_doc("summary", self.REC, self.SRC, "받아쓴 글", form="lecture")
        self.assertNotIn("결정된 것", lec)
        self.assertIn("강의나 세미나", lec)
        custom = s.prompt_doc("summary", self.REC, self.SRC, "받아쓴 글", form="custom", heads=["배운 것", "질문"])
        self.assertEqual(heads_of(custom.split("소제목은 아래에 적힌 것만", 1)[1]), ["배운 것", "질문"])

    def test_form_does_not_touch_minutes_or_tasks(self):
        for kind in ("minutes", "tasks"):
            self.assertEqual(s.prompt_doc(kind, self.REC, self.SRC, "받아쓴 글"),
                             s.prompt_doc(kind, self.REC, self.SRC, "받아쓴 글", form="lecture"))


class Fit(unittest.TestCase):
    def test_headings_in_order_with_empty_ones_marked(self):
        reply = ("머리말은 버린다\n## 나온 용어\n- 엽록체: 광합성이 일어나는 곳 [00:05]\n\n## 핵심내용\n1. 빛으로 당을 만든다 [00:01]\n"
                 "2. 2024.12 자료를 봄\n\n## 엉뚱한 소제목\n- 버린다\n## 설명과 예시\n- (이해를 돕는 설명) [시각]\n- 없음")
        out = s.fit_form(reply, LECTURE, 1)
        self.assertEqual(heads_of(out), LECTURE)
        self.assertIn("## 핵심 내용\n- 빛으로 당을 만든다 [00:01]\n- 2024.12 자료를 봄", out)
        self.assertIn("## 나온 용어\n- 엽록체: 광합성이 일어나는 곳 [00:05]", out)
        self.assertIn("## 설명과 예시\n- 녹음에 없음", out)          # 옮겨 적은 보기 줄과 '없음'은 뺀다
        self.assertNotIn("버린다", out.split("## 한눈에 보기")[1].split("##")[0] + out.split("## 기억하거나")[1])
        self.assertNotIn("엉뚱한", out)

    def test_no_matching_heading_puts_items_under_the_main_one(self):
        out = s.fit_form("요약입니다\n- 첫째 [00:01]\n## 다른 것\n- 둘째", ["가", "나"], 1)
        self.assertEqual(out, "## 가\n- 녹음에 없음\n\n## 나\n- 요약입니다\n- 첫째 [00:01]\n- 둘째")
        out = s.fit_form("", ["가", "나"], 0, ["- 정리 줄 [00:02]"])
        self.assertEqual(out, "## 가\n- 정리 줄 [00:02]\n\n## 나\n- 녹음에 없음")

    def test_late_stamps_are_dropped(self):
        out = s.form_summary("custom", ["배운 것"], "## 배운 것\n- 광합성 [00:03]\n- 늦은 줄 [9:59:59]\n- 닫히지 않은 [00:04", 60)
        self.assertEqual(out, "## 배운 것\n- 광합성 [00:03]\n- 늦은 줄\n- 닫히지 않은 [00:04]")

    def test_digest_is_cut_to_the_budget(self):
        topics = [{"title": "주제 %d" % i, "points": [["", "꽤 긴 설명 문장 %d-%d 입니다 " % (i, j) * 3] for j in range(7)]}
                  for i in range(20)]
        text = s.digest_capped(topics)
        self.assertLessEqual(len(text), s.AI_FORM_SRC_CHARS)
        self.assertIn("## 주제 0", text)
        small = [{"title": "하나", "points": [["결정", "짧다 [00:01]"]]}]
        self.assertEqual(s.digest_capped(small), s.digest_text(small))


class FakeJob:
    """form_by_parts 가 쓰는 만큼만 흉내 낸 일감."""
    def __init__(self):
        import threading
        self.cancel = threading.Event()
        self.steps = []

    def set(self, **kw):
        self.steps.append(kw)


class ByParts(unittest.TestCase):
    TOPICS = [
        {"title": "광합성", "points": [["", "빛으로 당을 만든다 [00:10]"], ["", "엽록체: 광합성이 일어나는 곳 [00:40]"],
                                     ["결정", "다음 주에 실험을 하기로 함 [01:10]"]]},
        {"title": "호흡", "points": [["일정", "보고서는 금요일까지 [02:00]"], ["", "늦은 시각이 붙은 줄 [9:59:59]"]]},
    ]
    REC = {"title": "생물 수업", "duration": 300}

    def run_form(self, form, heads, answers):
        asked = []

        def chat(job, prompt, max_tokens, live=True):
            asked.append((prompt, max_tokens))
            for key, reply in answers:
                if key in prompt:
                    return reply
            return "0"
        old, s.ai_chat = s.ai_chat, chat
        try:
            job = FakeJob()
            return s.form_by_parts(job, self.REC, form, heads, self.TOPICS), asked, job
        finally:
            s.ai_chat = old

    def test_read_pick_keeps_only_listed_numbers(self):
        self.assertEqual(s.read_pick("3, 5, 5, 99, 0", 1, 6), [3, 5])
        self.assertEqual(s.read_pick("0", 1, 6), [])
        self.assertEqual(s.read_pick("없음", 1, 6), [])
        self.assertEqual(s.read_pick("1 2 3 4", 1, 6, 2), [1, 2])
        self.assertEqual(s.read_pick("2, 7", 5, 9), [7])              # 보여 주지 않은 덩어리의 번호는 받지 않는다

    def test_pieces_are_numbered_through_and_show_no_stamps(self):
        lines = [("", "줄 %d 입니다 [00:%02d]" % (i, i)) for i in range(1, 200)]
        pieces = s.form_pieces(lines)
        self.assertGreater(len(pieces), 1)
        self.assertEqual([i for p in pieces for i, _r in p], list(range(1, 200)))
        self.assertTrue(all(sum(len(r) + 1 for _i, r in p) <= s.AI_FORM_PIECE_CHARS for p in pieces))
        self.assertNotIn("[00:", pieces[0][0][1])

    def test_lecture_sorts_lines_under_headings(self):
        out, asked, job = self.run_form("lecture", None, [
            ("'나온 용어'에 넣을", "2, 44"), ("세 줄만 쓰세요", "- 빛으로 당을 만든다.\n- 다음 주에 실험한다.\n- 보고서는 금요일까지다.")])
        self.assertEqual(heads_of(out), LECTURE)
        sec = dict((b.split("\n", 1)[0], b.split("\n", 1)[1].strip()) for b in out.split("## ")[1:])
        self.assertEqual(sec["나온 용어"], "- 광합성: 엽록체: 광합성이 일어나는 곳 [00:40]")
        self.assertEqual(sec["기억하거나 찾아볼 것"], "- 호흡: 보고서는 금요일까지 [02:00]")      # '일정' 갈래는 묻지 않아도 들어간다
        self.assertEqual(sec["설명과 예시"], "- 녹음에 없음")
        self.assertEqual(sec["핵심 내용"].split("\n"), [                                     # 고르지 않은 줄은 차례대로, 늦은 시각은 뗀다
            "- 광합성: 빛으로 당을 만든다 [00:10]", "- 광합성: 다음 주에 실험을 하기로 함 [01:10]", "- 호흡: 늦은 시각이 붙은 줄"])
        self.assertEqual(sec["한눈에 보기"].count("\n") + 1, 3)
        self.assertIn("강의", [p for p, _m in asked if "세 줄만 쓰세요" in p][0])
        self.assertEqual(sorted(set(m for _p, m in asked)), sorted({s.AI_FORM_PICK_TOKENS, s.AI_LEAD_TOKENS}))
        self.assertEqual(len([1 for p, _m in asked if "넣을 줄을 고르세요" in p]), 3)             # 가운데 소제목과 '한눈에 보기'는 묻지 않는다
        self.assertEqual(job.steps[-1], {"step": 0, "steps": 0})

    def test_call_puts_decisions_under_agreed(self):
        out, _asked, _job = self.run_form("call", None, [("'연락한 까닭'에 넣을", "1")])
        sec = dict((b.split("\n", 1)[0], b.split("\n", 1)[1].strip()) for b in out.split("## ")[1:])
        self.assertEqual(sec["연락한 까닭"], "- 광합성: 빛으로 당을 만든다 [00:10]")
        self.assertEqual(sec["정한 것"], "- 광합성: 다음 주에 실험을 하기로 함 [01:10]")
        self.assertEqual(sec["다음에 할 일"], "- 호흡: 보고서는 금요일까지 [02:00]")
        self.assertNotIn("실험", sec["서로 바란 것"])                                           # 한 줄은 한 소제목에만

    def test_a_one_line_heading_takes_few_lines(self):
        out, asked, _job = self.run_form("call", None, [("'연락한 까닭'에 넣을", "1, 2, 4, 5")])
        sec = dict((b.split("\n", 1)[0], b.split("\n", 1)[1].strip()) for b in out.split("## ")[1:])
        self.assertEqual(sec["연락한 까닭"].count("\n") + 1, s.FORM_HEAD_MAX["연락한 까닭"])
        self.assertIn("3개까지", [p for p, _m in asked if "'연락한 까닭'에 넣을" in p][0])
        self.assertIn("%d개까지" % s.AI_FORM_PICKS, [p for p, _m in asked if "'정한 것'에 넣을" in p][0])

    def test_custom_keeps_only_picked_lines_or_everything_when_none(self):
        out, asked, _job = self.run_form("custom", ["배운 것", "빈 칸"], [("'배운 것'에 넣을", "1, 3")])
        self.assertEqual(out, "## 배운 것\n- 광합성: 빛으로 당을 만든다 [00:10]\n- 광합성: 다음 주에 실험을 하기로 함 [01:10]\n\n## 빈 칸\n- 녹음에 없음")
        self.assertEqual(len(asked), 2)
        out, _asked, _job = self.run_form("custom", ["배운 것", "빈 칸"], [])
        self.assertEqual(out.split("\n\n")[0].count("\n- "), 5)                                # 하나도 고르지 못하면 모두 첫 소제목에
        self.assertTrue(out.endswith("## 빈 칸\n- 녹음에 없음"))

    def test_cancel_stops_between_questions(self):
        def chat(job, prompt, max_tokens, live=True):
            job.cancel.set()
            return "0"
        old, s.ai_chat = s.ai_chat, chat
        try:
            with self.assertRaises(s.Cancelled):
                s.form_by_parts(FakeJob(), self.REC, "lecture", None, self.TOPICS)
        finally:
            s.ai_chat = old


class Server:
    def __init__(self):
        self.dir = TMP / ("srv-%d" % int.from_bytes(os.urandom(6), "big"))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        self.port = free_port()
        self.base = "http://127.0.0.1:%d" % self.port
        self.oport = free_port()
        self.stub = subprocess.Popen([sys.executable, str(ROOT / "stub" / "fake_ollama.py"), str(self.oport), "gemma3:4b"],
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        env = dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:%d" % self.oport)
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

    def post(self, path, body=None):
        return self.call("POST", path, body)

    def ai_log(self):
        with urllib.request.urlopen("http://127.0.0.1:%d/__log" % self.oport, timeout=5) as r:
            return [x for x in json.loads(r.read().decode("utf-8")) if "chat" in x]

    def transcribe(self):
        code, j = self.post("/api/start?name=" + urllib.parse.quote("수업.m4a") + "&lang=ko&auto=none", AUDIO)
        assert code == 200, j
        end = time.time() + 60
        while time.time() < end:
            job = self.get("/api/state")["job"]
            if job and job["status"] in ("done", "error", "cancelled"):
                break
            time.sleep(0.1)
        self.post("/api/reset")
        return job["record_id"]

    def run_ai(self, rid, kinds, form=None):
        before = len(self.ai_log())
        code, j = self.post("/api/ai/start?id=%s&kinds=%s&model=gemma3:4b%s" % (rid, kinds, "&form=" + form if form else ""))
        assert code == 200, j
        seen = []
        end = time.time() + 90
        while time.time() < end:
            job = self.get("/api/state")["ai_job"]
            seen.append(job)
            if job["status"] in ("done", "error", "cancelled"):
                break
            time.sleep(0.05)
        self.post("/api/ai/reset")
        return seen, self.ai_log()[before:]


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = Server()
        cls.rid = cls.srv.transcribe()

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()

    def summary(self):
        return self.srv.get("/api/record?id=" + self.rid)["docs"]["summary"]

    def test_1_heads_setting(self):
        srv = self.srv
        self.assertEqual(srv.get("/api/settings")["summary_heads"], [])
        code, j = srv.post("/api/settings", {"summary_heads": [" 오늘 배운 것", "", "# 헷갈린 점 "]})
        self.assertEqual((code, j["summary_heads"]), (200, ["오늘 배운 것", "헷갈린 점"]))
        self.assertEqual(srv.post("/api/settings", {"theme": "dark"})[1]["summary_heads"], ["오늘 배운 것", "헷갈린 점"])
        for bad, msg in (([str(i) for i in range(9)], "8개까지"), (["가" * 41], "40자까지"), ([1], "올바르지"),
                         ({"a": "b"}, "올바르지"), (["가", "가"], "두 번")):
            code, j = srv.post("/api/settings", {"summary_heads": bad})
            self.assertEqual(code, 400, bad)
            self.assertIn(msg, j["error"])
        self.assertEqual(srv.get("/api/settings")["summary_heads"], ["오늘 배운 것", "헷갈린 점"])   # 틀린 값은 저장하지 않는다
        self.assertEqual(srv.post("/api/settings", {"summary_heads": "하나\n둘"})[1]["summary_heads"], ["하나", "둘"])
        self.assertEqual(srv.post("/api/settings", {"summary_heads": []})[1]["summary_heads"], [])
        srv.post("/api/settings", {"theme": "light"})

    def test_2_form_is_checked(self):
        srv = self.srv
        code, j = srv.post("/api/ai/start?id=%s&kinds=summary&model=gemma3:4b&form=essay" % self.rid)
        self.assertEqual((code, j["error"]), (400, "요약 틀이 올바르지 않아요."))
        code, j = srv.post("/api/ai/start?id=%s&kinds=summary&model=gemma3:4b&form=custom" % self.rid)
        self.assertEqual(code, 400)
        self.assertIn("내 틀", j["error"])
        self.assertIsNone(srv.get("/api/state")["ai_job"])

    def test_3_short_talk_in_each_form(self):
        srv = self.srv
        seen, log = srv.run_ai(self.rid, "summary")
        self.assertEqual((seen[-1]["status"], seen[-1]["form"]), ("done", "meeting"))
        doc = self.summary()
        self.assertEqual(doc["form"], "meeting")
        self.assertNotIn("heads", doc)
        meeting = doc["text"]
        self.assertTrue(meeting.startswith("## 한눈에 보기\n"), meeting)
        self.assertIn("## 결정된 것", meeting)

        seen, log = srv.run_ai(self.rid, "summary", "lecture")
        self.assertEqual((seen[-1]["status"], seen[-1]["form"], len(log)), ("done", "lecture", 1))
        self.assertEqual(log[0]["options"]["num_predict"], 1800)
        doc = self.summary()
        self.assertEqual(doc["form"], "lecture")
        self.assertEqual(heads_of(doc["text"]), LECTURE)
        self.assertIn("## 기억하거나 찾아볼 것\n- 녹음에 없음", doc["text"])
        self.assertNotIn("9:59:59", doc["text"])            # 녹음보다 늦은 시각은 뗀다
        self.assertNotIn("덤", doc["text"])                  # 틀에 없는 소제목은 뺀다
        self.assertNotIn("틀에 맞춰 정리했습니다", doc["text"])

        for form, first in (("interview", "질문과 답"), ("call", "연락한 까닭")):
            seen, log = srv.run_ai(self.rid, "summary", form)
            self.assertEqual(seen[-1]["status"], "done")
            doc = self.summary()
            self.assertEqual(doc["form"], form)
            self.assertIn(first, heads_of(doc["text"]))

        # 다시 회의 틀로: 다른 틀의 요약이 아니라 예전과 같은 회의 요약
        seen, log = srv.run_ai(self.rid, "summary", "meeting")
        doc = self.summary()
        self.assertEqual((doc["form"], doc["text"]), ("meeting", meeting))

    def test_4_custom_heads(self):
        srv = self.srv
        srv.post("/api/settings", {"summary_heads": ["오늘 배운 것", "헷갈린 점", "다음 시간 준비"]})
        seen, log = srv.run_ai(self.rid, "summary", "custom")
        self.assertEqual(seen[-1]["status"], "done", seen[-1])
        doc = self.summary()
        self.assertEqual((doc["form"], doc["heads"]), ("custom", ["오늘 배운 것", "헷갈린 점", "다음 시간 준비"]))
        self.assertEqual(heads_of(doc["text"]), ["오늘 배운 것", "헷갈린 점", "다음 시간 준비"])
        self.assertTrue(doc["text"].endswith("## 다음 시간 준비\n- 녹음에 없음"), doc["text"])
        # 소제목을 바꿔도 이미 만든 요약은 그때의 소제목을 남겨 둔다. 손으로 고쳐도 틀은 남는다
        srv.post("/api/settings", {"summary_heads": ["다른 것"]})
        srv.post("/api/record/save?id=" + self.rid, {"docs": {"summary": doc["text"] + "\n- 손으로 더함"}})
        doc = self.summary()
        self.assertEqual((doc["form"], doc["heads"]), ("custom", ["오늘 배운 것", "헷갈린 점", "다음 시간 준비"]))
        self.assertTrue(doc["text"].endswith("손으로 더함"))
        srv.post("/api/settings", {"summary_heads": []})

    def test_5_minutes_ignore_the_form(self):
        srv = self.srv
        before = self.summary()
        srv.run_ai(self.rid, "minutes")
        a = srv.get("/api/record?id=" + self.rid)["docs"]["minutes"]
        srv.run_ai(self.rid, "minutes", "interview")
        b = srv.get("/api/record?id=" + self.rid)["docs"]["minutes"]
        self.assertEqual(a["text"], b["text"])
        self.assertNotIn("form", b)
        self.assertEqual(self.summary(), before)                  # 요약은 건드리지 않는다

    def test_6_long_talk_reuses_notes_and_digest(self):
        srv = self.srv
        rid = srv.transcribe()
        script = long_script()
        self.assertGreater(len(script), s.AI_DIRECT_MAX * 2)
        self.assertEqual(srv.post("/api/record/save?id=" + rid, {"script": script})[0], 200)
        seen, log = srv.run_ai(rid, "summary")
        self.assertEqual(seen[-1]["status"], "done", seen[-1])
        meeting = srv.get("/api/record?id=" + rid)["docs"]["summary"]
        self.assertEqual(meeting["form"], "meeting")
        self.assertIn("## 결정된 것", meeting["text"])
        self.assertTrue([x for x in log if x["options"]["num_predict"] == s.AI_FAST_NOTE_TOKENS])

        # 강의 틀: 메모와 정리는 다시 하지 않고, 정리해 둔 줄을 소제목마다 고르게 한다 (번호만 답하는 짧은 물음). 할 일도 찾지 않는다
        seen, log = srv.run_ai(rid, "summary", "lecture")
        self.assertEqual(seen[-1]["status"], "done", seen[-1])
        asked = [x["options"]["num_predict"] for x in log]
        self.assertEqual(set(asked), {s.AI_FORM_PICK_TOKENS, s.AI_LEAD_TOKENS})
        self.assertEqual(asked.count(s.AI_LEAD_TOKENS), 1)            # '한눈에 보기'는 한 번 따로 쓴다
        self.assertEqual(asked.count(s.AI_FORM_PICK_TOKENS) % 3, 0)    # 고르게 하는 소제목은 셋 (가운데 소제목과 '한눈에 보기'는 묻지 않는다)
        self.assertLess(max(x["chars"] for x in log), s.AI_FORM_PIECE_CHARS + 2500)
        doc = srv.get("/api/record?id=" + rid)["docs"]["summary"]
        self.assertEqual((doc["form"], heads_of(doc["text"])), ("lecture", LECTURE))
        self.assertNotIn("9:59:59", doc["text"])
        sec = dict((b.split("\n", 1)[0], b.split("\n", 1)[1]) for b in doc["text"].split("## ")[1:])
        self.assertIn("녹음에 없음", sec["기억하거나 찾아볼 것"] + sec["나온 용어"] + sec["설명과 예시"])
        self.assertNotIn("녹음에 없음", sec["핵심 내용"])               # 고르지 않은 줄은 모두 가운데 소제목에 차례대로
        self.assertTrue(sec["핵심 내용"].strip().startswith("- "))
        self.assertEqual(len(set(l for b in sec.values() for l in b.strip().split("\n") if "녹음에 없음" not in l and l not in sec["한눈에 보기"])),
                         sum(1 for h, b in sec.items() if h != "한눈에 보기" for l in b.strip().split("\n") if "녹음에 없음" not in l))   # 한 줄은 한 소제목에만

        # 다시 회의 틀: 강의 요약을 돌려주지 않고 회의 요약을 엮는다 (정리는 다시 쓰고 '한눈에 보기'만 새로)
        seen, log = srv.run_ai(rid, "summary", "meeting")
        doc = srv.get("/api/record?id=" + rid)["docs"]["summary"]
        self.assertEqual((doc["form"], doc["text"]), ("meeting", meeting["text"]))
        self.assertNotIn(1800, [x["options"]["num_predict"] for x in log])
        self.assertFalse([x for x in log if x["options"]["num_predict"] in (s.AI_FAST_NOTE_TOKENS, s.AI_PART_TOKENS)])

        # 꼼꼼하게: 메모는 새로 만들지만 틀은 그대로 지킨다
        srv.post("/api/settings", {"ai_speed": "full"})
        seen, log = srv.run_ai(rid, "summary", "call")
        srv.post("/api/settings", {"ai_speed": "fast"})
        self.assertEqual((seen[-1]["status"], seen[-1]["speed"]), ("done", "full"), seen[-1])
        self.assertTrue([x for x in log if x["options"]["num_predict"] == s.AI_NOTE_TOKENS])
        self.assertEqual([x["options"]["num_predict"] for x in log].count(1800), 0)
        self.assertTrue([x for x in log if x["options"]["num_predict"] == s.AI_FORM_PICK_TOKENS])
        doc = srv.get("/api/record?id=" + rid)["docs"]["summary"]
        self.assertEqual(heads_of(doc["text"]), ["연락한 까닭", "서로 바란 것", "정한 것", "다음에 할 일"])

        # 세 가지 한 번에: 요약만 틀을 따르고 회의록과 할 일은 그대로
        seen, log = srv.run_ai(rid, "summary,minutes,tasks", "interview")
        self.assertEqual(seen[-1]["status"], "done", seen[-1])
        docs = srv.get("/api/record?id=" + rid)["docs"]
        self.assertEqual(docs["summary"]["form"], "interview")
        self.assertTrue(docs["minutes"]["text"].startswith("# 회의록"))
        self.assertTrue(docs["tasks"]["text"])

    def test_7_auto_summary_uses_the_chosen_form(self):
        """받아쓰기 창에서 고른 틀: /api/start 의 form 으로 받아, 받아쓴 뒤 자동으로 만드는 요약에 쓴다."""
        srv = self.srv
        base = "/api/start?name=" + urllib.parse.quote("수업.m4a") + "&lang=ko"
        for q in ("&auto=summary&form=essay", "&auto=none&form=essay", "&auto=all&form=MEETING"):
            code, j = srv.post(base + q, AUDIO)
            self.assertEqual((code, j.get("error")), (400, "설정이 올바르지 않아요."), q)
        srv.post("/api/settings", {"summary_heads": []})
        code, j = srv.post(base + "&auto=summary&form=custom", AUDIO)      # 기록 화면처럼 소제목이 없으면 시작하지 않는다
        self.assertEqual(code, 400)
        self.assertIn("내 틀", j["error"])
        self.assertIsNone(srv.get("/api/state")["job"])

        def auto(q):
            code, j = srv.post(base + q, AUDIO)
            self.assertEqual(code, 200, j)
            end, job = time.time() + 60, None
            while time.time() < end:
                job = srv.get("/api/state")["job"]
                if job and job["status"] in ("done", "error", "cancelled"):
                    break
                time.sleep(0.1)
            self.assertEqual(job["status"], "done", job)
            srv.post("/api/reset")
            ai = None
            end = time.time() + 90
            while time.time() < end:
                ai = srv.get("/api/state")["ai_job"]
                if ai is None or ai["status"] in ("done", "error", "cancelled"):
                    break
                time.sleep(0.05)
            srv.post("/api/ai/reset")
            return job, ai, srv.get("/api/record?id=" + job["record_id"])["docs"]

        # 틀을 적지 않으면 예전과 똑같은 회의 요약 (손으로 회의 틀을 만든 것과 글자 하나까지 같다)
        job, ai, docs = auto("&auto=summary")
        self.assertEqual((job["form"], ai["status"], ai["form"], ai["kinds"]), ("meeting", "done", "meeting", ["summary"]))
        self.assertEqual(docs["summary"]["form"], "meeting")
        self.assertNotIn("heads", docs["summary"])
        srv.run_ai(job["record_id"], "summary", "meeting")
        by_hand = srv.get("/api/record?id=" + job["record_id"])["docs"]["summary"]["text"]
        self.assertEqual(docs["summary"]["text"], by_hand)
        job, ai, docs2 = auto("&auto=summary&form=meeting")
        self.assertEqual((job["form"], ai["form"], docs2["summary"]["text"]), ("meeting", "meeting", by_hand))

        # 강의 틀
        job, ai, docs = auto("&auto=summary&form=lecture")
        self.assertEqual((job["form"], ai["status"], ai["form"]), ("lecture", "done", "lecture"))
        self.assertEqual((docs["summary"]["form"], heads_of(docs["summary"]["text"])), ("lecture", LECTURE))
        self.assertFalse(docs["minutes"].get("text"))

        # 내 틀 + 세 가지: 요약만 저장해 둔 소제목으로, 회의록·할 일은 그대로
        srv.post("/api/settings", {"summary_heads": ["오늘 배운 것", "다음 시간 준비"]})
        job, ai, docs = auto("&auto=all&form=custom")
        self.assertEqual((job["form"], ai["status"], ai["form"]), ("custom", "done", "custom"))
        self.assertEqual((docs["summary"]["form"], docs["summary"]["heads"]), ("custom", ["오늘 배운 것", "다음 시간 준비"]))
        self.assertEqual(heads_of(docs["summary"]["text"]), ["오늘 배운 것", "다음 시간 준비"])
        self.assertTrue(docs["minutes"]["text"].startswith("# 회의록"))
        self.assertNotIn("form", docs["minutes"])
        self.assertTrue(docs["tasks"]["text"])

        # 자동으로 만들지 않으면 틀은 받아만 둔다 ('내 틀'에 소제목이 없어도 된다)
        srv.post("/api/settings", {"summary_heads": []})
        job, ai, docs = auto("&auto=none&form=custom")
        self.assertEqual((job["form"], ai, docs["summary"].get("text", "")), ("custom", None, ""))


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
