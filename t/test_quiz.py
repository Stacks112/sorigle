# -*- coding: utf-8 -*-
"""퀴즈 시험: 스크립트를 고르게 나누기, 프롬프트, 답 읽기(모양이 틀리면 버리기), 정답 자리 퍼뜨리기, 기록에 남기기
(스크립트가 바뀌면 stale), 그리고 서버의 /api/ai/start?kinds=quiz, /api/record/quiz/clear, 그만하기 흐름.

진짜 AI는 쓰지 않는다 (stub/fake_ollama.py). 받아쓰기도 하지 않고 기록 파일을 직접 만든다.
시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_quiz.py   (끝에 "RESULT: n passed, m failed")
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
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-quiz-"))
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


def script_of(n, words=40, broken=()):
    """지어낸 스크립트: 30초마다 한 문단. broken 에 든 문단은 가짜 AI가 모양이 틀린 답을 낸다."""
    out = []
    for i in range(n):
        lead = "망가진 부분 " if i in broken else ""
        body = " ".join(["%s문단%d 오늘은 화분 받침 %d번 이야기를 합니다." % (lead, i, i)] * (words // 8 or 1))
        out.append("[%s] 참석자 %d: %s" % (s.fmt_stamp(i * 30), i % 2 + 1, body))
    return "\n\n".join(out)


def make_record(folder, rid, script, timed=True, quiz=None):
    segs = [{"start": 0.0, "end": 1.0, "text": "가", "spk": 1}, {"start": 1.0, "end": 2.0, "text": "나", "spk": 2}]
    rec = {"id": rid, "title": "지어낸 화분 회의", "filename": "화분.m4a", "created": time.time(), "date": "2026-12-21",
           "people": "", "duration": 3600, "script": script, "segments": segs if timed else [], "docs": {}}
    if quiz is not None:
        rec["quiz"] = quiz
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (rid + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")
    return rec


GOOD = "문제: 받침은 몇 번인가요?\n1) 1번\n2) 2번\n3) 3번\n4) 4번\n정답: 3\n해설: 3번 받침 이야기를 했어요."


class Parts(unittest.TestCase):
    def test_units_take_stamps_only_when_timed(self):
        rec = {"script": script_of(3), "segments": [{"start": 0, "end": 1, "text": "가"}]}
        units = s.quiz_units(rec)
        self.assertEqual([u[0] for u in units], [0, 30, 60])
        self.assertTrue(units[1][1].startswith("참석자 2: 문단1"))
        rec["segments"] = []
        self.assertEqual([u[0] for u in s.quiz_units(rec)], [None, None, None])

    def test_long_paragraph_is_cut_at_sentence_ends(self):
        rec = {"script": "[00:05] " + "가나다라마바사 아자차카타파하. " * 100, "segments": [{"start": 0, "end": 1, "text": "가"}]}
        units = s.quiz_units(rec)
        self.assertGreater(len(units), 2)
        for t, text in units:
            self.assertEqual(t, 5)
            self.assertLessEqual(len(text), s.QUIZ_UNIT_MAX)
            self.assertTrue(text.endswith("."), text[-10:])

    def test_parts_cover_start_to_end(self):
        rec = {"script": script_of(200), "segments": [{"start": 0, "end": 1, "text": "가"}]}
        units = s.quiz_units(rec)
        for n in (5, 10):
            parts = s.quiz_parts(units, n)
            self.assertEqual(len(parts), n)
            ts = [p["t"] for p in parts]
            self.assertEqual(ts, sorted(ts))
            self.assertEqual(len(set(ts)), n)
            self.assertLess(ts[0], 200 * 30 / n)                          # 처음 부분부터
            self.assertGreater(ts[-1], 200 * 30 * (n - 1) / n - 60)        # 끝 부분까지
            for p in parts:
                self.assertGreaterEqual(len(p["text"]), 1000)
                self.assertLessEqual(len(p["text"]), s.QUIZ_PART_MAX)

    def test_short_script_gives_smaller_distinct_parts(self):
        rec = {"script": script_of(6), "segments": []}
        parts = s.quiz_parts(s.quiz_units(rec), 10)
        self.assertLessEqual(len(parts), 6)
        self.assertEqual(len(set(p["text"] for p in parts)), len(parts))
        self.assertEqual(s.quiz_parts([], 5), [])

    def test_prompt_has_the_part_and_format(self):
        p = s.prompt_quiz("화분 받침 이야기")
        self.assertIn("[퀴즈 부분]\n화분 받침 이야기\n[퀴즈 부분 끝]", p)
        for w in ("문제:", "1)", "4)", "정답:", "해설:"):
            self.assertIn(w, p)


class Read(unittest.TestCase):
    def test_good(self):
        self.assertEqual(s.read_quiz(GOOD), {"q": "받침은 몇 번인가요?", "choices": ["1번", "2번", "3번", "4번"],
                                             "answer": 2, "why": "3번 받침 이야기를 했어요."})

    def test_chatter_markdown_and_stamps(self):
        reply = "네, 만들었어요.\n**문제:** 무엇을 사기로 했나요? [00:12]\n- 1) **화분**\n2. 받침\n3: 흙\n4) \"물뿌리개\"\n**정답:** (2)\n해설: 받침을 사기로 했어요."
        it = s.read_quiz(reply)
        self.assertEqual(it["q"], "무엇을 사기로 했나요?")
        self.assertEqual(it["choices"], ["화분", "받침", "흙", "물뿌리개"])
        self.assertEqual(it["answer"], 1)

    def test_bad_shapes_are_dropped(self):
        bad = [
            "",
            GOOD.replace("문제: 받침은 몇 번인가요?", "문제: "),                   # 빈 질문
            GOOD.replace("4) 4번\n", ""),                                          # 보기 셋
            GOOD.replace("4) 4번", "4) 1번"),                                      # 같은 보기
            GOOD.replace("정답: 3", "정답: 5"),                                    # 번호가 넘친다
            GOOD.replace("정답: 3", "정답: 0"),
            GOOD.replace("정답: 3\n", ""),                                         # 정답이 없다
            GOOD.replace("2) 2번", "1) 2번"),                                      # 같은 번호 두 번
            "1) 가\n2) 나\n3) 다\n4) 라\n정답: 1",                                 # 질문이 없다
        ]
        for b in bad:
            self.assertIsNone(s.read_quiz(b), b)

    def test_missing_explanation_is_allowed(self):
        it = s.read_quiz(GOOD.replace("\n해설: 3번 받침 이야기를 했어요.", ""))
        self.assertEqual(it["why"], "")


PART = "참석자 1: 받침은 초록 플라스틱 화분으로 정했고 값은 1,200원입니다. 금요일까지 사기로 했습니다."
SHORT = "문제: 받침은 언제까지 사나요?\n정답: 금요일\n다른 표현: 금요일까지, 이번 주 금요일\n해설: 금요일까지 사기로 했어요."


class ReadShort(unittest.TestCase):
    def test_good(self):
        self.assertEqual(s.read_quiz_short(SHORT, PART), {
            "type": "short", "q": "받침은 언제까지 사나요?", "answer": "금요일", "accept": ["금요일까지", "이번 주 금요일"],
            "why": "금요일까지 사기로 했어요."})

    def test_chatter_markdown_and_stamps(self):
        it = s.read_quiz_short("네, 만들었어요.\n**문제:** 받침은 어떤 것인가요? [00:12]\n- **정답:** \"초록 플라스틱화분\" [00:12].\n다른 표현: 없음", PART)
        self.assertEqual((it["answer"], it["accept"], it["why"]), ("초록 플라스틱화분", [], ""))
        it = s.read_quiz_short("문제: 값은 얼마인가요?\n정답: 1200원\n다른 표현: 1,200원, 1200 원, 천이백 원, , 없음", PART)
        self.assertEqual((it["answer"], it["accept"]), ("1200원", ["천이백 원"]))         # 정답과 같은 표현은 뺀다

    def test_bad_ones_are_dropped(self):
        bad = ["", SHORT.replace("받침은 언제까지 사나요?", ""), SHORT.replace("정답: 금요일\n", "정답: \n"), SHORT.replace("정답: 금요일\n", ""),
               SHORT.replace("정답: 금요일\n", "정답: ...\n"),
               SHORT.replace("정답: 금요일\n", "정답: 목요일\n"),                                   # 부분에 없는 말
               SHORT.replace("정답: 금요일\n", "정답: " + PART[7:50] + "\n"),                       # 너무 길다
               SHORT.replace("정답: 금요일\n", "정답: 값은 1,200원입니다. 금요일까지 사기로 했습니다\n"),
               SHORT.replace("언제까지", "금요일까지"),                                              # 문제에 정답이 있다
               SHORT.replace("정답: 금요일\n", "1) 금요일\n2) 목요일\n정답: 금요일\n"),              # 보기가 있다
               "정답: 금요일\n해설: 문제가 없다", "문제: " + "가" * 301 + "\n정답: 금요일"]
        for b in bad:
            self.assertIsNone(s.read_quiz_short(b, PART), b)

    def test_prompt(self):
        p = s.prompt_quiz_short("화분 받침 이야기")
        self.assertIn("[퀴즈 부분]\n화분 받침 이야기\n[퀴즈 부분 끝]", p)
        for w in ("문제:", "정답:", "다른 표현:", "해설:", "단답형"):
            self.assertIn(w, p)
        job = type("J", (), {"doc": True})()          # 문서 기록이어도 부분의 글은 그대로 읽힌다 (정답을 글에서 찾아야 하므로)
        self.assertIn("\n녹음 시각을 적었다\n", s.ai_prompt(job, s.prompt_quiz_short("녹음 시각을 적었다"))[1])


class Spread(unittest.TestCase):
    def test_short_ones_do_not_take_a_place(self):
        short = {"type": "short", "q": "짧은 질문", "answer": "초록", "accept": [], "why": ""}
        out = s.quiz_spread([self.item(0), short, self.item(1), dict(short)])
        self.assertEqual([x["answer"] for x in out], [0, "초록", 1])

    def item(self, k, ans=0):
        return {"q": "질문%d" % k, "choices": ["A%d" % k, "B", "C", "D"], "answer": ans, "why": ""}

    def test_always_first_is_rotated(self):
        out = s.quiz_spread([self.item(k) for k in range(6)])
        self.assertEqual([x["answer"] for x in out], [0, 1, 2, 3, 0, 1])
        for k, x in enumerate(out):
            self.assertEqual(x["choices"][x["answer"]], "A%d" % k)
            self.assertEqual(sorted(x["choices"]), sorted(["A%d" % k, "B", "C", "D"]))

    def test_mixed_answers_are_left_alone(self):
        items = [self.item(0), self.item(1, 2), self.item(2)]
        out = s.quiz_spread([dict(x, choices=list(x["choices"])) for x in items])
        self.assertEqual([x["answer"] for x in out], [0, 2, 0])
        self.assertEqual(out[0]["choices"], items[0]["choices"])

    def test_same_question_kept_once(self):
        out = s.quiz_spread([self.item(1, 1), self.item(1, 2), self.item(2, 3)])
        self.assertEqual([x["q"] for x in out], ["질문1", "질문2"])


class Stored(unittest.TestCase):
    def test_view_and_stale(self):
        script = script_of(10)
        quiz = {"items": [{"q": "질문", "choices": ["a", "b", "c", "d"], "answer": 1, "why": "왜", "t": 30},
                          {"q": "틀린 것", "choices": ["a"], "answer": 0},
                          {"q": "시각 없음", "choices": ["a", "b", "c", "d"], "answer": 3, "t": "x"}],
                "made": 5, "model": "m", "src": s.trans_hash(script)}
        rec = {"script": script, "quiz": quiz}
        v = s.record_quiz(rec)
        self.assertEqual(len(v["items"]), 2)
        self.assertEqual(v["items"][0], {"q": "질문", "choices": ["a", "b", "c", "d"], "answer": 1, "why": "왜", "t": 30})
        self.assertIsNone(v["items"][1]["t"])
        self.assertEqual(v["items"][1]["why"], "")
        self.assertEqual((v["made"], v["model"], v["stale"]), (5, "m", False))
        rec["script"] = script + "\n\n[10:00] 참석자 1: 덧붙인 말."
        self.assertTrue(s.record_quiz(rec)["stale"])
        self.assertIsNone(s.record_quiz({"script": script}))
        self.assertIsNone(s.record_quiz({"script": script, "quiz": {"items": []}}))
        self.assertIsNone(s.record_quiz({"script": script, "quiz": "x"}))


    def test_short_items(self):
        items = [{"type": "short", "q": "언제?", "answer": "금요일", "accept": ["이번 금요일", 3, " "], "why": "왜", "t": 30},
                 {"q": "예전 객관식", "choices": ["a", "b", "c", "d"], "answer": 1},
                 {"type": "short", "q": "정답 없음", "answer": " . "}, {"type": "short", "q": " ", "answer": "가"}, {"type": "short", "q": "수", "answer": 3}]
        v = s.record_quiz({"script": "가", "quiz": {"items": items, "src": s.trans_hash("가")}})
        self.assertEqual(v["items"][0], {"type": "short", "q": "언제?", "answer": "금요일", "accept": ["이번 금요일"], "why": "왜", "t": 30})
        self.assertEqual(len(v["items"]), 2)
        self.assertNotIn("type", v["items"][1])
        rec = s.read_record_file({"app": s.APP_ID, "kind": "record", "format": 1, "version": "x",
                                  "record": {"title": "가", "segments": [], "script": "가", "quiz": {"items": items, "made": 1, "src": "x"}}})
        self.assertEqual(rec["quiz"]["items"][0], v["items"][0])
        self.assertEqual(rec["quiz"]["items"][1]["answer"], 1)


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
        make_record(recs, RID, script_of(200))
        make_record(recs, RID_SHORT, "[00:00] 참석자 1: 짧은 이야기를 했습니다. 네, 그렇게 하죠.")
        make_record(recs, RID_BROKEN, script_of(40, broken=set(range(40)) - {0, 1}), quiz=OLD)
        make_record(recs, RID_SOME, script_of(40, broken={20}), timed=False)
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


def start(rid, n=5, model="gemma3:4b"):
    return "/api/ai/start?id=%s&kinds=quiz&n=%s%s" % (rid, n, "&model=" + model if model else "")


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = Server()

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()

    def test_1_make_ten(self):
        srv = self.srv
        before = len(srv.chats())
        code, j = srv.post(start(RID, 10))
        self.assertEqual(code, 200, j)
        code, j2 = srv.post(start(RID, 5))
        self.assertEqual((code, j2["error"]), (409, "AI가 이미 다른 글을 만드는 중이에요."))
        self.assertEqual(srv.post("/api/ai/start?id=%s&kinds=translate&of=script&to=en&model=gemma3:4b" % RID)[0], 409)
        self.assertEqual(srv.post("/api/ask", {"id": RID, "q": "화분은요?"})[0], 409)
        self.assertEqual(srv.post("/api/record/quiz/clear?id=" + RID)[0], 409)
        job, seen = srv.wait_ai()
        self.assertEqual(job["status"], "done", job)
        self.assertEqual((job["kinds"], job["n"], job["done_kinds"]), (["quiz"], 10, ["quiz"]))
        steps = [x["steps"] for x in seen if x and x["status"] == "writing"]
        self.assertEqual(steps[-1], 10)
        chats = srv.chats()[before:]
        self.assertEqual(len(chats), 10)                                      # 부분마다 한 번
        for c in chats:
            self.assertLessEqual(c["chars"], s.QUIZ_PART_MAX + 900)           # 작은 모델에 맞는 크기
        z = srv.get("/api/record?id=" + RID)["quiz"]
        self.assertEqual((z["model"], z["stale"], len(z["items"])), ("gemma3:4b", False, 10))
        self.assertGreater(z["made"], 0)
        self.assertEqual([x["answer"] for x in z["items"]], [0, 1, 2, 3, 0, 1, 2, 3, 0, 1])   # 늘 1번이던 정답을 퍼뜨렸다
        ts = [x["t"] for x in z["items"]]
        self.assertEqual(ts, sorted(ts))
        self.assertLess(ts[0], 600)
        self.assertGreater(ts[-1], 5000)                                       # 녹음 끝 부분까지
        for x in z["items"]:
            self.assertEqual(len(x["choices"]), 4)
            self.assertTrue(x["why"])
            self.assertIn("이 부분은", x["why"])

    def test_2_bad_requests(self):
        srv = self.srv
        for n in ("3", "", "x", "100"):
            code, j = srv.post(start(RID, n))
            self.assertEqual(code, 400)
            self.assertIn("5나 10", j["error"])
        self.assertEqual(srv.post(start(RID, 5, "bad%20model!"))[0], 400)
        self.assertEqual(srv.post(start("20991231-000000-ffffff"))[0], 404)
        code, j = srv.post(start(RID_SHORT))
        self.assertEqual((code, j["error"]), (409, s.QUIZ_SHORT))
        self.assertIsNone(srv.get("/api/state")["ai_job"])

    def test_3_too_few_keeps_old_quiz(self):
        srv = self.srv
        before = len(srv.chats())
        self.assertEqual(srv.post(start(RID_BROKEN, 5))[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual((job["status"], job["error"]), ("error", s.QUIZ_NONE))
        chats = srv.chats()[before:]
        self.assertGreater(len(chats), 5)                                     # 틀린 부분은 한 번 더 물었다
        self.assertLessEqual(len(chats), 10)
        z = srv.get("/api/record?id=" + RID_BROKEN)["quiz"]
        self.assertEqual(z["items"][0]["q"], "예전 질문")
        self.assertTrue(z["stale"])

    def test_4_one_bad_part_is_skipped_and_no_times(self):
        srv = self.srv
        before = len(srv.chats())
        self.assertEqual(srv.post(start(RID_SOME, 10))[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual(job["status"], "done", job)
        z = srv.get("/api/record?id=" + RID_SOME)["quiz"]
        extra = len(srv.chats()[before:]) - job["steps"]       # 모양이 틀린 부분은 한 번 더 물었다
        self.assertEqual(extra, 1)
        self.assertEqual(len(z["items"]), job["steps"] - extra)          # 두 번 다 틀린 그 부분은 건너뛰었다
        self.assertTrue(all(x["t"] is None for x in z["items"]))              # 시각이 없는 기록

    def test_4b_short_and_mixed(self):
        srv = self.srv
        code, j = srv.post(start(RID_SOME, 5) + "&type=essay")
        self.assertEqual((code, j["error"]), (400, "문제 유형을 다시 골라 주세요."))
        before = len(srv.chats())
        self.assertEqual(srv.post(start(RID_SOME, 10) + "&type=short")[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual((job["status"], job["type"]), ("done", "short"), job)
        z = srv.get("/api/record?id=" + RID_SOME)["quiz"]
        extra = len(srv.chats()[before:]) - job["steps"]
        self.assertEqual(extra, 1)                                            # 글에 없는 정답은 한 번 더 묻고 건너뛴다
        self.assertEqual(len(z["items"]), job["steps"] - 1)
        script = srv.get("/api/record?id=" + RID_SOME)["script"]
        for x in z["items"]:
            self.assertEqual((x["type"], x["accept"]), ("short", ["첫 " + x["answer"]]))
            self.assertIn(x["answer"], script)
        self.assertEqual(srv.post(start(RID, 5) + "&type=mixed")[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual((job["status"], job["type"]), ("done", "mixed"), job)
        z = srv.get("/api/record?id=" + RID)["quiz"]
        self.assertEqual([x.get("type", "choice") for x in z["items"]], ["choice", "short"] * 2 + ["choice"])
        self.assertEqual([x["answer"] for x in z["items"] if "choices" in x], [0, 1, 2])
        self.assertTrue(all(isinstance(x["t"], (int, float)) for x in z["items"]))

    def test_5_clear(self):
        srv = self.srv
        code, j = srv.post("/api/record/quiz/clear?id=" + RID)
        self.assertEqual((code, j), (200, {"ok": True, "quiz": None}))
        self.assertIsNone(srv.get("/api/record?id=" + RID)["quiz"])
        self.assertEqual(srv.post("/api/record/quiz/clear?id=" + RID)[0], 200)   # 없는 것을 지워도 괜찮다
        self.assertEqual(srv.post("/api/record/quiz/clear?id=20991231-000000-ffffff")[0], 404)


class Cancel(unittest.TestCase):
    def test_cancel_keeps_old_quiz(self):
        srv = Server(slow=True)
        try:
            self.assertEqual(srv.post(start(RID_BROKEN, 10))[0], 200)
            for _ in range(200):
                j = srv.get("/api/state")["ai_job"]
                if j and j["status"] == "writing" and j["step"] >= 1:
                    break
                time.sleep(0.05)
            self.assertEqual(srv.post("/api/ai/cancel")[0], 200)
            job, _ = srv.wait_ai(30)
            self.assertEqual(job["status"], "cancelled")
            self.assertEqual(srv.get("/api/record?id=" + RID_BROKEN)["quiz"]["items"][0]["q"], "예전 질문")
        finally:
            srv.stop()


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
