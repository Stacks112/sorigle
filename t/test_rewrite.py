# -*- coding: utf-8 -*-
"""보낼 글 시험: 요약·회의록을 메신저용 짧은 글과 메일 글로 바꾸기. 읽힐 글 고르기, 답 다듬기, 기록에 남기기(바탕 글이 바뀌면
stale), 그리고 서버의 /api/ai/start?kinds=rewrite, /api/record/rewrite/clear, 그만하기 흐름.

진짜 AI는 쓰지 않는다 (stub/fake_ollama.py). 기록 파일을 직접 만든다. 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_rewrite.py   (끝에 "RESULT: n passed, m failed")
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-rewrite-"))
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


SUMMARY = "## 한눈에 보기\n견적과 일정을 이야기했다. [00:00]\n\n## 결정된 것\n- 금요일까지 견적서 발송 [00:03]\n\n## 다음에 할 일\n- 김민지: 견적서 보내기 [00:06]"
RID = "20261222-100000-aaaaaa"         # 요약과 회의록이 있는 기록
RID_NONE = "20261222-100001-bbbbbb"    # 만든 글이 없는 기록
RID_BROKEN = "20261222-100002-cccccc"  # 가짜 AI가 쓸 내용이 없는 답을 내는 기록
OLD = {"messenger": {"text": "예전 글", "of": "summary", "made": 1, "model": "gemma3:4b", "src": "x"}}


def fill(folder):
    folder.mkdir(parents=True, exist_ok=True)
    for rid, docs, more in ((RID, {"summary": {"text": SUMMARY}, "minutes": {"text": "# 회의록\n- 참석자: 김민지"}}, {}), (RID_NONE, {}, {}),
                            (RID_BROKEN, {"summary": {"text": "망가진 부분입니다."}}, {"rewrites": OLD})):
        rec = {"id": rid, "title": "지어낸 견적 회의", "filename": "가.m4a", "created": time.time(), "date": "2026-12-22", "people": "김민지",
               "duration": 60, "script": "[00:00] 절대 읽히면 안 되는 받아쓴 글입니다.", "segments": [{"start": 0, "end": 1, "text": "가"}], "docs": docs}
        (folder / (rid + ".json")).write_text(json.dumps(dict(rec, **more), ensure_ascii=False), encoding="utf-8")


class Source(unittest.TestCase):
    def test_marks_go_and_short_text_stays(self):
        self.assertEqual(s.rewrite_source("## 결정\n- 발송 [00:03]\n- 문서 [p.3] 확인\n"), "## 결정\n- 발송\n- 문서 확인")

    def test_long_text_keeps_decisions_and_tasks(self):
        body = "".join("- 긴 이야기 %d번을 나눴다.\n" % i for i in range(400))
        out = s.rewrite_source("## 한눈에 보기\n짧은 소개\n\n## 주요 내용\n" + body + "\n## 결정된 것\n- 금요일 발송\n\n## 다음에 할 일\n- 김민지: 견적서")
        self.assertLessEqual(len(out), s.REWRITE_SRC_MAX)
        self.assertGreater(len(out), s.REWRITE_SRC_MAX - 200)
        at = [out.index(x) for x in ("짧은 소개", "긴 이야기 0번", "금요일 발송", "김민지: 견적서")]
        self.assertEqual(at, sorted(at))                                       # 차례는 그대로
        self.assertLessEqual(len(s.rewrite_source("가" * 9000)), s.REWRITE_SRC_MAX)

    def test_prompt(self):
        rec = {"title": "견적 회의", "date": "2026-12-22", "people": "김민지"}
        p = s.prompt_rewrite(rec, "정한 것", "minutes", "messenger")
        self.assertIn("[만든 글]\n정한 것\n[만든 글 끝]", p)
        for w in ("회의록입니다", "5줄 안쪽", "참석자: 김민지"):
            self.assertIn(w, p)
        self.assertIn("'제목: '", s.prompt_rewrite(rec, "정한 것", "summary", "mail"))
        self.assertEqual(s.ai_prompt(s.RewriteJob(RID, "summary", "mail", "m"), p), (s.REWRITE_SYSTEM, p))


class Clean(unittest.TestCase):
    def test_messenger(self):
        self.assertEqual(s.clean_rewrite("네, 정리했습니다:\n## 결정\n* **발송** [00:03]\n\n---\n1. 하나\n2. 둘\n3. 셋\n4. 넷", "messenger"), "결정\n- 발송\n1. 하나\n2. 둘\n3. 셋")
        self.assertEqual(s.clean_rewrite("| 담당 | 할 일 |\n|---|---|\n| 김민지 | 견적서 |", "messenger"), "- 담당 / 할 일\n- 김민지 / 견적서")
        self.assertEqual(s.clean_rewrite("결정: 금요일 발송", "messenger"), "결정: 금요일 발송")
        self.assertEqual(s.clean_rewrite("---\n\n", "messenger"), "")

    def test_mail(self):
        self.assertEqual(s.clean_rewrite("메일입니다.\n**메일 제목 :** 견적 회의\n본문: 안녕하세요.\n\n\n\n감사합니다.", "mail"), "제목: 견적 회의\n\n안녕하세요.\n\n감사합니다.")
        self.assertEqual(s.clean_rewrite("안녕하세요.\n감사합니다.", "mail", "견적  회의"), "제목: 견적 회의\n\n안녕하세요.\n감사합니다.")     # 제목을 빠뜨리면 기록 제목으로
        self.assertEqual(s.clean_rewrite("제목: 제목만 있음", "mail"), "")


class Stored(unittest.TestCase):
    def test_view_and_stale(self):
        good = {"text": "글", "of": "summary", "made": 5, "model": "m", "src": s.trans_hash(SUMMARY)}
        rec = {"docs": {"summary": {"text": SUMMARY}}, "rewrites": {"messenger": good, "mail": {"text": " ", "of": "summary"}, "fax": good}}
        self.assertEqual(s.record_rewrites(rec), {"messenger": {"text": "글", "of": "summary", "made": 5, "model": "m", "stale": False}})
        rec["docs"]["summary"]["text"] += " 덧붙임"
        self.assertTrue(s.record_rewrites(rec)["messenger"]["stale"])
        for bad in (None, "x", {"mail": 3}, {"mail": {"text": "가", "of": "tasks"}}):
            self.assertEqual(s.record_rewrites({"rewrites": bad}), {})
        s.set_rewrite(rec, "messenger", None)
        s.set_rewrite(rec, "mail", None)
        s.set_rewrite(rec, "fax", None)
        self.assertNotIn("rewrites", rec)


def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


class Server:
    def __init__(self, slow=False):
        self.dir = TMP / ("srv-%d" % int.from_bytes(os.urandom(6), "big"))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        recs = self.dir / "Sorigul" / "기록"
        fill(recs)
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


def start(rid, of="summary", to="messenger", model="gemma3:4b"):
    return "/api/ai/start?id=%s&kinds=rewrite&of=%s&to=%s&model=%s" % (rid, of, to, model)


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = Server()

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()

    def test_1_messenger_then_mail(self):
        srv = self.srv
        self.assertEqual(srv.get("/api/record?id=" + RID)["rewrites"], {})
        before = len(srv.chats())
        self.assertEqual(srv.post(start(RID))[0], 200)
        self.assertEqual(srv.post(start(RID, to="mail")), (409, {"error": "AI가 이미 다른 글을 만드는 중이에요."}))
        self.assertEqual(srv.post("/api/ask/all", {"q": "견적"})[0], 409)
        self.assertEqual(srv.post("/api/record/rewrite/clear?id=%s&to=messenger" % RID)[0], 409)
        job, seen = srv.wait_ai()
        self.assertEqual((job["status"], job["kinds"], job["of"], job["to"], job["done_kinds"]), ("done", ["rewrite"], "summary", "messenger", ["rewrite"]))
        self.assertTrue(any(x and x["status"] == "writing" and x["kind"] == "rewrite" and x["text"] for x in seen))
        chats = srv.chats()[before:]
        self.assertEqual(len(chats), 1)
        self.assertEqual((chats[0]["sys_head"], chats[0]["options"]["num_predict"]), (s.REWRITE_SYSTEM[:12], 300))
        self.assertTrue(chats[0]["head"].startswith("아래 [만든 글]은 요약입니다."))
        x = srv.get("/api/record?id=" + RID)["rewrites"]["messenger"]
        self.assertEqual(x["text"], "결정: 견적서는 금요일까지 다시 보내요.\n- 김민지: 견적서 다시 보내기 (금요일)\n- 박준호: 회의실 예약\n- 다음 회의는 월요일이에요.\n- 예산은 그대로예요.")
        self.assertEqual((x["of"], x["model"], x["stale"]), ("summary", "gemma3:4b", False))
        self.assertEqual(srv.post(start(RID, "minutes", "mail"))[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual(job["status"], "done", job)
        r = srv.get("/api/record?id=" + RID)["rewrites"]
        self.assertEqual((sorted(r), r["mail"]["of"]), (["mail", "messenger"], "minutes"))
        self.assertTrue(r["mail"]["text"].startswith("제목: 견적 회의 결과\n\n안녕하세요.\n\n정해진 것\n- 금요일까지"), r["mail"]["text"])
        self.assertNotRegex(r["mail"]["text"], r"\*\*|##|\[00:")

    def test_2_bad_requests(self):
        srv = self.srv
        for of, to in (("tasks", "mail"), ("script", "mail"), ("", "mail"), ("summary", "fax"), ("summary", "")):
            self.assertEqual(srv.post(start(RID, of, to))[0], 400)
        self.assertEqual(srv.post(start(RID, model="bad%20model!"))[0], 400)
        self.assertEqual(srv.post(start("20991231-000000-ffffff"))[0], 404)
        self.assertEqual(srv.post(start(RID_NONE)), (409, {"error": s.REWRITE_MISSING["summary"]}))
        self.assertEqual(srv.post(start(RID_NONE, "minutes")), (409, {"error": s.REWRITE_MISSING["minutes"]}))
        self.assertIsNone(srv.get("/api/state")["ai_job"])

    def test_3_nothing_usable_keeps_the_old_one(self):
        srv = self.srv
        before = len(srv.chats())
        self.assertEqual(srv.post(start(RID_BROKEN))[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual((job["status"], job["error"]), ("error", s.REWRITE_NONE))
        self.assertEqual(len(srv.chats()[before:]), 2)                                  # 한 번 더 물었다
        x = srv.get("/api/record?id=" + RID_BROKEN)["rewrites"]["messenger"]
        self.assertEqual((x["text"], x["stale"]), ("예전 글", True))

    def test_4_stale_and_export(self):
        srv = self.srv
        self.assertEqual(srv.post("/api/record/save?id=" + RID, {"docs": {"summary": SUMMARY + "\n- 덧붙임"}})[0], 200)
        old = srv.get("/api/record?id=" + RID)["rewrites"]
        self.assertEqual([old["messenger"]["stale"], old["mail"]["stale"]], [True, False])
        code, j = srv.post("/api/record/import", srv.get("/api/record/export?id=" + RID))
        self.assertEqual(code, 200, j)
        self.assertEqual(srv.get("/api/record?id=" + j["id"])["rewrites"], old)

    def test_5_clear(self):
        srv = self.srv
        code, j = srv.post("/api/record/rewrite/clear?id=%s&to=messenger" % RID)
        self.assertEqual((code, list(j["rewrites"])), (200, ["mail"]))
        self.assertEqual(srv.post("/api/record/rewrite/clear?id=%s&to=mail" % RID), (200, {"ok": True, "rewrites": {}}))
        self.assertEqual(srv.post("/api/record/rewrite/clear?id=%s&to=mail" % RID)[0], 200)
        self.assertEqual(srv.post("/api/record/rewrite/clear?id=%s&to=fax" % RID)[0], 400)
        self.assertEqual(srv.post("/api/record/rewrite/clear?id=20991231-000000-ffffff&to=mail")[0], 404)


class Cancel(unittest.TestCase):
    def test_cancel_keeps_the_old_one(self):
        srv = Server(slow=True)
        try:
            srv.post("/api/record/save?id=" + RID_BROKEN, {"docs": {"summary": SUMMARY}})
            self.assertEqual(srv.post(start(RID_BROKEN))[0], 200)
            for _ in range(200):
                j = srv.get("/api/state")["ai_job"]
                if j and j["text"]:
                    break
                time.sleep(0.05)
            self.assertEqual(srv.post("/api/ai/cancel")[0], 200)
            job, _ = srv.wait_ai(30)
            self.assertEqual(job["status"], "cancelled")
            self.assertEqual(srv.get("/api/record?id=" + RID_BROKEN)["rewrites"]["messenger"]["text"], "예전 글")
        finally:
            srv.stop()


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
