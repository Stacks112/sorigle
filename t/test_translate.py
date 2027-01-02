# -*- coding: utf-8 -*-
"""번역본 시험: 줄 나누기(머리·끝을 그대로 두고 문장만 옮기기), 조각 묶기, 프롬프트, 번호 줄 읽기, 시각 표시 다듬기,
기록에 남기기(원문이 바뀌면 stale, 문서를 다시 만들면 지움), 그리고 서버의 /api/ai/start?kinds=translate,
/api/record/trans/clear 흐름.

진짜 AI는 쓰지 않는다 (stub/fake_ollama.py). 받아쓰기도 하지 않고 기록 파일을 직접 만든다.
시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_translate.py   (끝에 "RESULT: n passed, m failed")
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-trans-"))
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

SUMMARY = ("## 한눈에 보기\n- 새 화분 받침 견적을 금요일까지 다시 받기로 함 [00:12]\n- ★ 창고 정리 날짜를 정함 [00:22] [01:10]\n\n"
           "## 다음에 할 일\n1. 참석자 1: 화분 가게에 전화하기 [1:02:03]\n[00:40]\n---")
TASKS = "참석자 1 | ★ 화분 받침 견적 다시 받기 | 금요일 | [00:10]\n미정 | 창고 열쇠 찾기 | - | [00:20]"


def script_of(n, words=40):
    out = []
    for i in range(n):
        body = " ".join(["오늘은 화분 받침 %d번 이야기를 합니다." % i] * (words // 8 or 1))
        out.append("[%s] 참석자 %d: %s" % (s.fmt_stamp(i * 30), i % 2 + 1, body))
    return "\n\n".join(out)


def make_record(folder, rid, script, docs=None, trans=None):
    segs = [{"start": 0.0, "end": 1.0, "text": "가", "spk": 1}, {"start": 1.0, "end": 2.0, "text": "나", "spk": 2}]
    rec = {"id": rid, "title": "지어낸 화분 회의", "filename": "화분.m4a", "created": time.time(), "date": "2026-12-21",
           "people": "", "duration": 3600, "script": script, "segments": segs, "docs": docs or {}}
    if trans is not None:
        rec["trans"] = trans
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (rid + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")
    return rec


class Units(unittest.TestCase):
    def outs(self, items):
        return {i: "T%d" % i for i in range(len(items))}

    def test_doc_keeps_marks_stamps_and_names(self):
        lines, items = s.trans_units("summary", SUMMARY, ["참석자 1"])
        self.assertEqual(items, ["한눈에 보기", "새 화분 받침 견적을 금요일까지 다시 받기로 함", "창고 정리 날짜를 정함",
                                 "다음에 할 일", "화분 가게에 전화하기"])
        self.assertEqual(s.trans_fill(lines, items, self.outs(items)),
                         "## T0\n- T1 [00:12]\n- ★ T2 [00:22] [01:10]\n\n## T3\n1. 참석자 1: T4 [1:02:03]\n[00:40]\n---")

    def test_missing_lines_keep_the_original(self):
        lines, items = s.trans_units("summary", SUMMARY, ["참석자 1"])
        text = s.trans_fill(lines, items, {1: "ONE"})
        self.assertIn("## 한눈에 보기", text)
        self.assertIn("- ONE [00:12]", text)

    def test_task_rows_translate_only_what_and_due(self):
        lines, items = s.trans_units("tasks", TASKS, [])
        self.assertEqual(items, ["화분 받침 견적 다시 받기", "금요일", "창고 열쇠 찾기"])
        self.assertEqual(s.trans_fill(lines, items, self.outs(items)),
                         "참석자 1 | ★ T0 | T1 | [00:10]\n미정 | T2 | - | [00:20]")
        lines, items = s.trans_units("tasks", "| 김가람 | 우편함 비우기 | 없음 |", [])
        self.assertEqual(items, ["우편함 비우기"])
        self.assertEqual(s.trans_fill(lines, items, self.outs(items)), "| 김가람 | T0 | 없음 |")

    def test_script_lines_keep_stamp_and_speaker(self):
        sc = "[00:00] 참석자 1: 안녕하세요. 시작합니다.\n\n[00:05] 참석자 2: 네.\n\n시각 없는 줄"
        lines, items = s.trans_units("script", sc, ["참석자 1", "참석자 2"])
        self.assertEqual(items, ["안녕하세요. 시작합니다.", "네.", "시각 없는 줄"])
        self.assertEqual(s.trans_fill(lines, items, self.outs(items)), "[00:00] 참석자 1: T0\n\n[00:05] 참석자 2: T1\n\nT2")

    def test_script_does_not_take_list_marks(self):
        lines, items = s.trans_units("script", "[00:03] - 목록처럼 보이는 말", [])
        self.assertEqual(items, ["- 목록처럼 보이는 말"])

    def test_long_line_is_split_between_sentences(self):
        body = " ".join("문장 %d번은 화분 이야기입니다." % i for i in range(80))
        lines, items = s.trans_units("script", "[00:00] 참석자 1: " + body, ["참석자 1"])
        self.assertGreater(len(items), 1)
        self.assertTrue(all(len(x) <= s.TRANS_ITEM_MAX for x in items))
        self.assertEqual(" ".join(items), body)
        self.assertEqual(s.trans_fill(lines, items, {}), "[00:00] 참석자 1: " + body)

    def test_pieces_stay_small(self):
        lines, items = s.trans_units("script", script_of(60), ["참석자 1", "참석자 2"])
        pieces = s.trans_pieces(items)
        self.assertGreater(len(pieces), 2)
        self.assertEqual(sorted(k for p in pieces for k in p), list(range(len(items))))
        for p in pieces:
            self.assertLessEqual(sum(len(items[k]) + 1 for k in p), s.TRANS_PIECE)
        self.assertTrue(1200 <= s.TRANS_PIECE <= 1800)
        self.assertEqual(s.trans_pieces([]), [])


class PromptAndRead(unittest.TestCase):
    def test_prompt(self):
        p = s.prompt_trans("minutes", "ja", ["가 문장", "나 문장"])
        self.assertIn("일본어(日本語)", p)
        self.assertIn("회의록", p)
        self.assertIn("[옮길 줄]\n1) 가 문장\n2) 나 문장\n[옮길 줄 끝]", p)
        self.assertIn("시각 표시", p)
        for to in s.TRANS_LANGS:
            self.assertIn(s.TRANS_LANG_HINT[to], s.prompt_trans("script", to, ["가"]))
        self.assertLessEqual(s.trans_tokens(["가" * 1500]), s.TRANS_TOKENS_MAX)
        self.assertGreaterEqual(s.trans_tokens(["가"]), s.TRANS_TOKENS_MIN)

    def test_read_numbered_lines(self):
        got = s.read_trans("Here you go:\n1) one\n2. two\n**3)** three\n1) again\n9) too far\n4)", 4)
        self.assertEqual(got, {1: "one", 2: "two", 3: "three"})
        self.assertEqual(s.read_trans("just one line", 1), {1: "just one line"})
        self.assertEqual(s.read_trans("two\nlines", 1), {})
        self.assertEqual(s.read_trans("<think>1) no</think>\n1) yes", 1), {1: "yes"})

    def test_fix_stamps(self):
        self.assertEqual(s.trans_fix("가 [00:10] 나", "x [00:10] y [9:59:59]"), "x [00:10] y")
        self.assertEqual(s.trans_fix("가 [00:10] 나", "\"x  y\""), "x y [00:10]")
        self.assertEqual(s.trans_fix("가", "line\nbreak"), "line break")


class Store(unittest.TestCase):
    def setUp(self):
        s.RECORDS_DIR = TMP / ("recs-%d" % int.from_bytes(os.urandom(6), "big"))

    def test_view_and_stale(self):
        rid = "20261221-090000-aaaaaa"
        sc = script_of(3)
        make_record(s.RECORDS_DIR, rid, sc, docs={"summary": {"text": SUMMARY}}, trans={
            "summary": {"lang": "en", "text": "## T", "made": 5, "model": "m", "src": s.trans_hash(SUMMARY)},
            "script": {"lang": "ja", "text": "x", "made": 6, "model": "m", "src": s.trans_hash(sc)},
            "minutes": {"lang": "fr", "text": "bad language"}, "tasks": "bad"})
        v = s.record_view(s.load_record(rid))["trans"]
        self.assertEqual(sorted(v), ["script", "summary"])
        self.assertEqual(v["summary"], {"lang": "en", "text": "## T", "made": 5, "model": "m", "stale": False})
        self.assertFalse(v["script"]["stale"])
        s.update_record(rid, lambda r: r.__setitem__("script", sc + "\n\n[01:40] 참석자 1: 덧붙인 말"))
        v = s.record_view(s.load_record(rid))["trans"]
        self.assertTrue(v["script"]["stale"])          # 고친 스크립트: 번역본은 남지만 원문이 바뀌었다고 알린다
        self.assertFalse(v["summary"]["stale"])
        s.update_record(rid, lambda r: s.set_doc(r, "summary", {"text": "## 새 요약", "made": 1, "model": "m"}))
        v = s.record_view(s.load_record(rid))["trans"]
        self.assertNotIn("summary", v)                 # 다시 만든 문서의 번역본은 지운다
        self.assertIn("script", v)
        s.clear_trans(rid, "script")
        self.assertEqual(s.record_view(s.load_record(rid))["trans"], {})

    def test_old_record_has_none(self):
        rid = "20261221-090001-bbbbbb"
        make_record(s.RECORDS_DIR, rid, script_of(2))
        self.assertEqual(s.record_view(s.load_record(rid))["trans"], {})


def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


RID = "20261221-100000-cccccc"       # 긴 스크립트, 요약·할 일 있음
RID_EMPTY = "20261221-100001-dddddd"  # 문서가 없는 기록


class Server:
    def __init__(self):
        self.dir = TMP / ("srv-%d" % int.from_bytes(os.urandom(6), "big"))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        recs = self.dir / "Sorigul" / "기록"
        make_record(recs, RID, script_of(40) + "\n\n[30:00] 참석자 1: 빠뜨릴 줄 하나",
                    docs={"summary": {"text": SUMMARY, "made": 1, "model": "gemma3:4b"}, "tasks": {"text": TASKS}})
        make_record(recs, RID_EMPTY, "[00:00] 참석자 1: 짧은 이야기를 했습니다. 네, 그렇게 하죠.")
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


def start(rid, of, to, model="gemma3:4b"):
    return "/api/ai/start?id=%s&kinds=translate&of=%s&to=%s%s" % (rid, of, to, "&model=" + model if model else "")


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = Server()

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()

    def test_1_script_in_pieces(self):
        srv = self.srv
        before = len(srv.chats())
        code, j = srv.post(start(RID, "script", "en"))
        self.assertEqual(code, 200, j)
        code, j2 = srv.post(start(RID, "summary", "ja"))
        self.assertEqual((code, j2["error"]), (409, "AI가 이미 다른 글을 만드는 중이에요."))
        self.assertEqual(srv.post("/api/ai/start?id=%s&kinds=summary&model=gemma3:4b" % RID)[0], 409)
        self.assertEqual(srv.post("/api/ask", {"id": RID, "q": "화분은요?"})[0], 409)
        self.assertEqual(srv.post("/api/record/trans/clear?id=%s&of=script" % RID)[0], 409)
        job, seen = srv.wait_ai()
        self.assertEqual(job["status"], "done", job)
        self.assertEqual((job["kinds"], job["of"], job["to"]), (["translate"], "script", "en"))
        steps = [x["steps"] for x in seen if x and x["status"] == "writing"]
        self.assertTrue(steps and steps[-1] > 1, steps)                       # 조각마다 한 걸음
        self.assertTrue(any(x and x["status"] == "writing" and x["step"] >= 1 for x in seen))
        chats = srv.chats()[before:]
        self.assertEqual(len(chats), steps[-1])
        for c in chats:
            self.assertLessEqual(c["chars"], s.TRANS_PIECE + 900)              # 작은 모델에 맞는 크기
        rec = srv.get("/api/record?id=" + RID)
        t = rec["trans"]["script"]
        self.assertEqual((t["lang"], t["model"], t["stale"]), ("en", "gemma3:4b", False))
        self.assertGreater(t["made"], 0)
        src_lines = [x for x in rec["script"].split("\n")]
        out_lines = t["text"].split("\n")
        self.assertEqual(len(src_lines), len(out_lines))                      # 줄이 그대로 맞는다
        for a, b in zip(src_lines, out_lines):
            if not a:
                self.assertEqual(b, "")
                continue
            head = a.split(": ", 1)[0] + ": "
            self.assertTrue(b.startswith(head), (a, b))                         # 시각과 말한 사람은 그대로
            if "빠뜨릴 줄" in a:
                self.assertEqual(a, b)                                         # AI가 빠뜨린 줄은 원문 그대로
            else:
                self.assertIn("[EN] ", b)
        self.assertNotIn("9:59:59", t["text"])                                # AI가 덧붙인 시각은 뗐다
        self.assertNotIn("Here is the translation", t["text"])

    def test_2_summary_and_stale_and_remake(self):
        srv = self.srv
        self.assertEqual(srv.post(start(RID, "summary", "zh", model=""))[0], 200)   # 모델을 빼면 고른 모델
        job, _ = srv.wait_ai()
        self.assertEqual(job["status"], "done", job)
        t = srv.get("/api/record?id=" + RID)["trans"]["summary"]
        self.assertEqual(t["lang"], "zh")
        self.assertTrue(t["text"].startswith("## [ZH] 한눈에 보기\n- [ZH] "), t["text"])
        self.assertIn("- ★ [ZH] 창고 정리 날짜를 정함 [00:22] [01:10]", t["text"])
        self.assertIn("1. 참석자 1: [ZH] 화분 가게에 전화하기 [1:02:03]", t["text"])
        # 스크립트를 고치면 스크립트 번역본은 stale, 요약 번역본은 그대로
        rec = srv.get("/api/record?id=" + RID)
        self.assertEqual(srv.post("/api/record/save?id=" + RID, {"script": rec["script"] + "\n\n[31:00] 참석자 2: 고친 말"})[0], 200)
        tr = srv.get("/api/record?id=" + RID)["trans"]
        self.assertTrue(tr["script"]["stale"])
        self.assertFalse(tr["summary"]["stale"])
        # 요약을 다시 만들면 요약 번역본은 지운다
        self.assertEqual(srv.post("/api/ai/start?id=%s&kinds=summary&model=gemma3:4b" % RID)[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual(job["status"], "done", job)
        tr = srv.get("/api/record?id=" + RID)["trans"]
        self.assertNotIn("summary", tr)
        self.assertIn("script", tr)

    def test_3_tasks_korean(self):
        srv = self.srv
        self.assertEqual(srv.post(start(RID, "tasks", "ko"))[0], 200)
        job, _ = srv.wait_ai()
        t = srv.get("/api/record?id=" + RID)["trans"]["tasks"]
        self.assertEqual(t["text"], "참석자 1 | ★ [KO] 화분 받침 견적 다시 받기 | [KO] 금요일 | [00:10]\n미정 | [KO] 창고 열쇠 찾기 | - | [00:20]")

    def test_4_cancel_leaves_old_copy(self):
        srv = self.srv
        old = srv.get("/api/record?id=" + RID)["trans"]["script"]
        self.assertEqual(srv.post(start(RID, "script", "ja"))[0], 200)
        for _ in range(100):
            st = srv.get("/api/state")["ai_job"]
            if st and st["status"] == "writing" and st["step"] >= 1:
                break
            time.sleep(0.05)
        self.assertEqual(srv.post("/api/ai/cancel")[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual(job["status"], "cancelled")
        self.assertEqual(srv.get("/api/record?id=" + RID)["trans"]["script"], old)   # 반쯤 옮긴 글은 남기지 않는다

    def test_5_bad_requests(self):
        srv = self.srv
        self.assertEqual(srv.post(start(RID, "memo", "en")), (400, {"error": "무엇을 번역할지 알 수 없어요."}))
        self.assertEqual(srv.post(start(RID, "summary", "fr")), (400, {"error": "번역할 언어가 올바르지 않아요."}))
        self.assertEqual(srv.post(start(RID, "summary", "")), (400, {"error": "번역할 언어가 올바르지 않아요."}))
        self.assertEqual(srv.post(start("20991231-000000-ffffff", "summary", "en"))[0], 404)
        self.assertEqual(srv.post(start(RID, "summary", "en", model="bad%20model!"))[0], 400)
        self.assertEqual(srv.post(start(RID_EMPTY, "minutes", "en")),
                         (409, {"error": "번역할 회의록이 아직 없어요. 먼저 회의록을 만들어 주세요."}))
        self.assertEqual(srv.post("/api/record/trans/clear?id=%s&of=x" % RID)[0], 400)
        self.assertEqual(srv.post("/api/record/trans/clear?id=20991231-000000-ffffff&of=script")[0], 404)

    def test_6_clear(self):
        srv = self.srv
        code, j = srv.post("/api/record/trans/clear?id=%s&of=script" % RID)
        self.assertEqual(code, 200, j)
        self.assertNotIn("script", j["trans"])
        self.assertNotIn("script", srv.get("/api/record?id=" + RID)["trans"])
        self.assertEqual(srv.post("/api/record/trans/clear?id=%s&of=script" % RID)[0], 200)   # 없는 것을 지워도 괜찮다


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
