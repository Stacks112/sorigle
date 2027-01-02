# -*- coding: utf-8 -*-
"""클라우드 AI(구글 Gemini, 본인 키) 시험: 모델 고르는 차례, 긴 글을 한 번에 읽히기, 기본은 기기 안의 AI, 무료 한도에 걸렸을 때 기다리기,
다음 모델로 넘어가기, 쉬게 둔 모델을 다시 켠 뒤에도 기억하기, 그리고 키가 어디에도 새지 않는지 (화면에 보내는 답, 내보내기, 일지, 주소).

진짜 구글이나 진짜 AI는 쓰지 않는다 (stub/fake_gemini.py, stub/fake_ollama.py). 시험에 쓰는 글과 키는 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_cloud.py   (끝에 "RESULT: n passed, m failed")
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-cloud-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY", "SORIGUL_CLOUD_URL", "SORIGUL_CLOUD_WAIT"):
    os.environ.pop(k, None)   # 이 PC 안의 서버만 쓴다
os.environ["no_proxy"] = "*"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

KEY = "test-key-0123456789"
RID, RID_LONG, RID_TITLE, RID_ASK, RID_DOC = ["20261226-10000%d-aaaaaa" % i for i in range(5)]
SUMMARY = "## 한눈에 보기\n- 시안을 화요일까지 다시 그린다. [00:00]"


def script(chars):
    """지어낸 회의 글: 20초마다 한 문단."""
    out, i, n = [], 0, 0
    while n < chars:
        line = "[%02d:%02d] 참석자 %d: 달빛보드 시안 %d번을 다시 그리고 예산은 김하늘 님이 확인하기로 했습니다." % (i // 3, i % 3 * 20, i % 2 + 1, i)
        out.append(line)
        n += len(line) + 2
        i += 1
    return "\n\n".join(out), i * 20


def fill(folder):
    folder.mkdir(parents=True, exist_ok=True)
    for rid, size, more in ((RID, 30000, {}), (RID_LONG, 152000, {}), (RID_TITLE, 600, {"title": "녹음 7", "filename": "녹음 7.m4a", "title_due": True}),
                            (RID_ASK, 600, {"docs": {"summary": {"text": SUMMARY, "lang": "ko"}}}), (RID_DOC, 600, {})):
        text, sec = script(size)
        rec = {"id": rid, "title": "지어낸 시안 회의", "filename": "가.m4a", "created": time.time(), "date": "2026-12-26", "people": "김하늘",
               "duration": sec, "script": text, "segments": [{"start": 0, "end": 1, "text": "가"}], "docs": {}}
        (folder / (rid + ".json")).write_text(json.dumps(dict(rec, **more), ensure_ascii=False), encoding="utf-8")


def free_port():
    with socket.socket() as x:
        x.bind(("127.0.0.1", 0))
        return x.getsockname()[1]


class Pick(unittest.TestCase):
    def test_order(self):
        def m(name, methods=("generateContent",)):
            return {"name": "models/" + name, "supportedGenerationMethods": list(methods)}
        names = ["gemini-3.8-pro", "gemini-2.5-flash", "gemini-3.8-flash-lite", "gemini-3.8-flash-001", "gemini-3.8-flash", "gemini-3.10-flash", "gemini-4-flash",
                 "gemini-flash-latest", "gemini-3.1-flash-lite", "gemma-3-27b-it", "nano-banana-pro"]
        skip = ["gemini-9-flash-" + w for w in ("image", "preview-tts", "live", "transcribe", "omni", "robotics", "preview", "native-audio", "exp-01", "banana")] + ["gemini-embedding-001"]
        got = s.cloud_rank([m(x) for x in names + skip] + [m("gemini-9-flash", ("countTokens",)), "이상한 것", {}])
        self.assertEqual(got, ["gemini-4-flash", "gemini-3.10-flash", "gemini-3.8-flash", "gemini-3.8-flash-001", "gemini-2.5-flash", "gemini-flash-latest",
                               "gemini-3.8-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-pro"])
        self.assertEqual((s.cloud_rank(None), s.cloud_rank([])), ([], []))
        self.assertEqual(s.cloud_order(got), ["gemini-4-flash", "gemini-3.10-flash", "gemini-3.8-flash-lite", "gemini-3.8-flash", "gemini-3.1-flash-lite",
                                              "gemini-3.8-flash-001", "gemini-2.5-flash", "gemini-flash-latest", "gemini-3.8-pro"])      # 붐빌 때를 대비해 가벼운 모델을 사이에 둔다
        self.assertEqual(s.cloud_order([]), [])
        self.assertEqual((s.cloud_first(0), s.cloud_first(20000), s.cloud_first(10 ** 7)), (45.0, 55.0, 150.0))

    def test_limits_need_a_number(self):
        self.assertEqual(s.cloud_limits([{"name": "models/a", "outputTokenLimit": 9}, {"name": "models/b"}, None]), {"a": 9})

    def test_base_is_fixed(self):
        for bad in ("", "https://evil.example", "http://127.0.0.1.evil.example:80", "http://evil@127.0.0.1:80", "ftp://127.0.0.1", "http://localhost.evil.example"):
            os.environ["SORIGUL_CLOUD_URL"] = bad
            self.assertEqual(s.cloud_base(), "https://generativelanguage.googleapis.com", bad)
        os.environ["SORIGUL_CLOUD_URL"] = "http://127.0.0.1:81/x?y"
        self.assertEqual(s.cloud_base(), "http://127.0.0.1:81")
        os.environ.pop("SORIGUL_CLOUD_URL")

    def test_line_reader(self):
        self.assertEqual(s.cloud_line('data: {"a": 1}\r\n'), {"a": 1})
        for x in ("", ": 숨쉬기", "event: x", "data: {깨짐", "data: [1]", "data: [DONE]"):
            self.assertIsNone(s.cloud_line(x), x)

    def test_why_and_delay(self):
        def e(msg, *details):
            return {"error": {"message": msg, "details": list(details)}}
        for status, data, want in ((400, e("API key not valid."), "key"), (400, e("odd", {"reason": "API_KEY_INVALID"}), "key"), (400, e("bad field"), "other"), (401, {}, "key"),
                                   (403, e("Your API key was reported"), "key"), (403, e("no access"), "next"), (404, {}, "next"), (429, e("x, limit: 0, model: y"), "zero"),
                                   (429, e("x, limit: 05"), "rate"), (429, e("x, limit: 0.5"), "rate"), (429, e("The free tier is not available for this model"), "zero"),
                                   (429, e("x, limit: 10"), "rate"), (429, {}, "rate"), (503, {}, "busy"), (418, {}, "other"),
                                   (429, e("x", {"violations": [{"quotaId": "RequestsPerDayPerProject-FreeTier"}]}), "day"),
                                   (429, e("Rate limit exceeded for model m (limit: 25 requests per day on Free Tier). Please retry in 17h30m45s."), "day"),
                                   (429, e("Rate limit exceeded for model m (limit: 10000 input tokens per minute on Free Tier). Please retry in 41s."), "rate"),
                                   (429, e("x, limit: 10", {"retryDelay": "63045s"}), "day"), (429, e("x, limit: 10", {"retryDelay": "300s"}), "rate")):
            self.assertEqual(s.cloud_why(status, data), want, (status, data))
        for x, want in (("7s", 7), ("23.5s", 23.5), ("300s", 65), ("0s", 1), ("", 20), (None, 20), ("abc", 20)):
            self.assertEqual(s.cloud_delay(e("m", {"retryDelay": x})), want, x)
        self.assertEqual(s.cloud_delay({}), 20)

    def test_device_prompts_stay(self):
        rec = {"title": "가", "people": ""}
        plain, wide = (s.prompt_doc("summary", rec, "글", "받아쓴 글", roomy=r) for r in (False, True))
        self.assertIn("8개까지)", plain)
        self.assertIn("12개까지. 소제목마다 항목은 짧은 녹음은 3~8개, 한 시간이 넘는 녹음은 8~14개", wide)
        self.assertIn("40개까지만", s.prompt_doc("tasks", rec, "글", "받아쓴 글", roomy=True))
        for kind in ("summary", "minutes", "tasks"):
            self.assertEqual(s.prompt_doc(kind, rec, "글", "받아쓴 글"), s.prompt_doc(kind, rec, "글", "받아쓴 글", roomy=False))
        self.assertEqual(s.prompt_doc("minutes", rec, "글", "받아쓴 글"), s.prompt_doc("minutes", rec, "글", "받아쓴 글", roomy=True))

    def test_key_is_masked_in_the_log(self):
        s.save_cloud_key(KEY)
        s.log("오류", KEY, "AIzaMadeUpKeyThatIsLongEnough_123")
        text = s.LOG_PATH.read_text(encoding="utf-8")
        self.assertIn("오류 (키) (키)", text)
        self.assertNotIn(KEY, text)
        self.assertNotIn("MadeUpKey", text)
        for bad in (None, 3, "짧", "두 줄\n짜리키짜리키", "x y z 0123456789", "a" * 301):
            self.assertRaises(s.UserError, s.save_cloud_key, bad)
        self.assertEqual(s.cloud_key(), KEY)
        s.save_cloud_key("")
        self.assertNotIn(KEY, s.SETTINGS_PATH.read_text(encoding="utf-8"))


class Rest(unittest.TestCase):
    """쉬게 둔 모델을 적어 두는 파일 (서버 없이)."""
    A, B = "gemini-3.10-flash", "gemini-3.8-flash"

    def setUp(self):
        s.save_cloud_key(KEY)
        self.assertFalse(s.CLOUD_REST_PATH.exists())
        self.addCleanup(s.save_cloud_key, "")

    def left(self):
        now = time.time()
        return {m: round((t - now) / 60) for m, t in s.cloud_rests().items()}

    def forget(self):
        """프로그램을 껐다 켠 것처럼: 기억만 잊고 파일은 그대로."""
        s._cloud.update(models=None, limits={}, plain=set(), rest={})

    def order(self):
        s._cloud["models"] = [self.A, self.B, "gemini-3.5-flash"]
        return s.cloud_candidates(None)

    def test_read_again_after_a_restart(self):
        self.assertEqual(self.order()[0], self.A)
        s.cloud_rest(self.A, s.CLOUD_REST, KEY)
        s.cloud_rest(self.B, s.CLOUD_GONE_REST, KEY)
        self.forget()
        self.assertEqual(self.left(), {self.A: 10, self.B: 24 * 60})
        self.assertEqual(self.order(), ["gemini-3.5-flash", self.A, self.B])        # 빨리 깨는 것부터
        raw = s.CLOUD_REST_PATH.read_text(encoding="utf-8")
        self.assertEqual(list(json.loads(raw)), ["rest"])
        self.assertNotIn(KEY, raw)
        self.assertNotIn("inf", raw.lower())

    def test_old_and_odd_entries_are_dropped(self):
        now = time.time()
        s.CLOUD_REST_PATH.write_text(json.dumps({"rest": {
            self.A: now - 1, self.B: now + 300, "gemini-3.5-flash": now + s.CLOUD_GONE_REST + 60, "gemini-1-flash": float("inf"), "gemini-2-flash": float("nan"),
            "gemini-3-flash": "내일", "gemini-4-flash": None, "gemini-5-flash": True, "../이상한 것": now + 300}}), encoding="utf-8")
        self.assertEqual(self.left(), {self.B: 5})
        s.cloud_rest(self.A, 60, KEY)
        self.assertEqual(sorted(json.loads(s.CLOUD_REST_PATH.read_text(encoding="utf-8"))["rest"]), [self.A, self.B])      # 다음에 적을 때 파일에서도 빠진다

    def test_a_broken_file_is_ignored(self):
        for bad in ("", "{", "[]", "null", '{"rest": 3}', '{"rest": [1]}', '{"rest": [[1, 2]]}', '{"다른 것": {}}', "\ud55c\x00"):
            s.CLOUD_REST_PATH.write_text(bad, encoding="utf-8")
            self.assertEqual((self.left(), self.order()[0]), ({}, self.A), bad)
        s.CLOUD_REST_PATH.write_bytes(b"\xff\xfe\x00")
        self.assertEqual(self.left(), {})
        s.cloud_rest(self.A, 60, KEY)
        self.assertEqual(self.left(), {self.A: 1})

    def test_another_key_starts_afresh(self):
        for key in ("test-key-9876543210", ""):
            s.save_cloud_key(KEY)
            s.cloud_rest(self.A, 60, KEY)
            s.save_cloud_key(key)
            self.assertEqual((s.CLOUD_REST_PATH.exists(), s.cloud_rests()), (False, {}), key)
            s.cloud_rest(self.A, 60, KEY)           # 그사이에 온, 앞의 키로 물은 답
            self.assertFalse(s.CLOUD_REST_PATH.exists(), key)

    def test_a_disk_that_refuses(self):
        real, s.write_json = s.write_json, lambda *_a: (_ for _ in ()).throw(OSError("자리가 없음"))
        try:
            s.cloud_rest(self.A, 60, KEY)
            s.cloud_rest(self.B, 120, KEY)
        finally:
            s.write_json = real
        self.assertEqual((s.CLOUD_REST_PATH.exists(), self.left()), (False, {self.A: 1, self.B: 2}))       # 켜 둔 동안만 기억한다
        s.cloud_rest("gemini-3.5-flash", 180, KEY)
        self.forget()
        self.assertEqual(self.left(), {self.A: 1, self.B: 2, "gemini-3.5-flash": 3})


class Server:
    """진짜 서버 하나 + 가짜 구글 + (ollama=True 면) 가짜 Ollama."""
    def __init__(self, ollama=True, wait="0.002"):
        self.dir = TMP / ("srv-%d" % int.from_bytes(os.urandom(6), "big"))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        self.records = self.dir / "Sorigul" / "기록"
        fill(self.records)
        self.port, self.oport, self.gport = free_port(), free_port(), free_port()
        self.base, self.google = "http://127.0.0.1:%d" % self.port, "http://127.0.0.1:%d" % self.gport
        self.sent = []          # 서버가 화면에 보낸 모든 답 (키가 없는지 본다)
        self.out = open(self.dir / "server.out", "w")
        quiet = dict(stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.procs = [subprocess.Popen([sys.executable, str(ROOT / "stub" / "fake_gemini.py"), str(self.gport)], **quiet)]
        if ollama:
            self.procs.append(subprocess.Popen([sys.executable, str(ROOT / "stub" / "fake_ollama.py"), str(self.oport), "gemma3:4b"], **quiet))
        self.env = dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:%d" % self.oport, SORIGUL_CLOUD_URL=self.google, SORIGUL_CLOUD_WAIT=wait, SORIGUL_CLOUD_FIRST="3", PATH="/nonexistent")
        self.procs.append(self.start())
        self.up(self.google + "/_log", self.base + "/api/ping", *(["http://127.0.0.1:%d/api/version" % self.oport] if ollama else []))

    def start(self):
        return subprocess.Popen([sys.executable, str(self.dir / "Sorigul" / "app" / "sorigul.py"), "--no-browser", "--port", str(self.port)],
                                env=self.env, stdout=self.out, stderr=subprocess.STDOUT)

    def restart(self):
        """프로그램만 껐다가 다시 켠다 (가짜 구글은 그대로)."""
        self.procs[-1].terminate()
        self.procs[-1].wait(timeout=10)
        self.procs[-1] = self.start()
        self.up(self.base + "/api/ping")

    @staticmethod
    def up(*urls):
        for url in urls:
            for _ in range(100):
                try:
                    urllib.request.urlopen(url, timeout=5).read()
                    break
                except Exception:
                    time.sleep(0.1)
            else:
                raise RuntimeError("did not start: " + url)

    def stop(self):
        for p in reversed(self.procs):
            p.terminate()
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()
        self.out.close()

    def call(self, method, path, body=None):
        data = None if method == "GET" else json.dumps(body or {}).encode("utf-8")
        req = urllib.request.Request(self.base + path, data=data, method=method, headers={"Content-Type": "application/json"} if data else {})
        try:
            r = urllib.request.urlopen(req, timeout=30)
        except urllib.error.HTTPError as e:
            r = e
        with r:
            code, raw = r.getcode(), r.read()
        text = raw.decode("utf-8", "replace")
        self.sent.append(text)
        try:
            return code, json.loads(text)
        except ValueError:
            return code, text

    def get(self, path):
        return self.call("GET", path)[1]

    def post(self, path, body=None):
        return self.call("POST", path, body)

    def ai(self):
        return self.get("/api/state?ai=1")["ai"]

    def knobs(self, **kw):
        """가짜 구글의 하는 짓을 정한다 (받은 요청의 목록도 비운다)."""
        urllib.request.urlopen(urllib.request.Request(self.google + "/_set", data=json.dumps(kw).encode("utf-8")), timeout=5).read()

    def log(self):
        with urllib.request.urlopen(self.google + "/_log", timeout=5) as r:
            return json.loads(r.read())["log"]

    def writes(self):
        return [x for x in self.log() if x["method"] == "POST"]

    def wait(self, want="done", sec=60):
        end, seen = time.time() + sec, []
        while time.time() < end:
            job = self.get("/api/state")["ai_job"]
            if job:
                seen.append(job.get("note"))
                if job["status"] in ("done", "error", "cancelled"):
                    if job["status"] != want:
                        raise AssertionError("job %s: %s" % (job["status"], job["error"]))
                    self.post("/api/ai/reset")
                    return dict(job, notes=[x for x in seen if x])
            time.sleep(0.03)
        raise AssertionError("timeout")

    def make(self, rid=RID_DOC, kinds="summary", model="cloud", want="done"):
        code, r = self.post("/api/ai/start?id=%s&kinds=%s&model=%s" % (rid, kinds, model))
        if code != 200:
            raise AssertionError(r)
        return self.wait(want)


class Base(unittest.TestCase):
    OLLAMA = True
    WAIT = "0.002"

    @classmethod
    def setUpClass(cls):
        cls.srv = Server(cls.OLLAMA, cls.WAIT)

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()

    def setUp(self):
        self.srv.knobs()
        self.srv.post("/api/cloud/key", {"key": ""})        # 이번에 켜 둔 동안 기억한 모델도 함께 잊는다
        self.srv.post("/api/cloud/key", {"key": KEY})


class Flow(Base):
    def test_long_script_is_read_once_per_document(self):
        job = self.srv.make(RID, "summary,minutes,tasks")
        reqs = self.srv.writes()
        self.assertEqual(len(reqs), 3)                      # 문서 하나에 부탁 하나
        whole = json.loads((self.srv.records / (RID + ".json")).read_text(encoding="utf-8"))["script"]
        self.assertGreater(len(whole), 30000)
        for x in reqs:
            body = json.loads(x["body"])
            self.assertIn(whole, body["contents"][0]["parts"][0]["text"])
            self.assertEqual(body["generationConfig"], {"maxOutputTokens": 20000, "thinkingConfig": {"thinkingLevel": "low"}})      # 목록이 알려 준 그 모델의 한도
            self.assertIn("한국어 비서", body["system_instruction"]["parts"][0]["text"])
            self.assertTrue(x["path"].startswith("/v1beta/models/gemini-3.10-flash:"))
        self.assertIn("12개까지", reqs[0]["body"])
        self.assertIn("40개까지", reqs[2]["body"])
        docs = self.srv.get("/api/record?id=" + RID)["docs"]
        self.assertEqual({d["model"] for d in docs.values()}, {"cloud:gemini-3.10-flash"})
        heads = [l for l in docs["summary"]["text"].splitlines() if l.startswith("## ")]
        self.assertEqual(heads, ["## 한눈에 보기", "## 시안 일정", "## 결정된 것", "## 다음에 할 일"])
        self.assertNotIn("99:59:59", docs["summary"]["text"])                           # 녹음보다 늦은 시각은 뗀다
        self.assertNotIn("생각하는 글", json.dumps(docs, ensure_ascii=False))
        self.assertTrue(docs["minutes"]["text"].startswith("# 회의록\n- 회의명: 시안 회의"))
        rows = [l.split(" | ") for l in docs["tasks"]["text"].splitlines()]
        self.assertEqual([r[:3] for r in rows], [["김하늘", "시안 보내기", "화요일"], ["미정", "예산 다시 확인하기", "-"]])
        self.assertEqual(len(s.task_rows(docs["tasks"]["text"])), 2)
        self.assertEqual((job["model"], job["proc"]), ("cloud", ""))

    def test_key_goes_only_in_the_header(self):
        self.srv.make()
        for x in self.srv.log():
            self.assertEqual(x["headers"].get("x-goog-api-key"), KEY)
            self.assertNotIn(KEY, x["path"])
            self.assertNotIn("key=", x["path"])
            self.assertNotIn(KEY, x["body"] + json.dumps({k: v for k, v in x["headers"].items() if k != "x-goog-api-key"}))
        self.assertEqual([x["path"] for x in self.srv.log() if x["method"] == "GET"], ["/v1beta/models?pageSize=1000"])

    def test_no_key(self):
        self.srv.post("/api/cloud/key", {"key": ""})
        for path, body in (("/api/ai/start?id=%s&kinds=summary&model=cloud" % RID_DOC, None), ("/api/ai/start?id=%s&kinds=quiz&n=5&model=cloud" % RID, None),
                           ("/api/ask", {"id": RID_ASK, "q": "언제까지인가요?", "model": "cloud"}), ("/api/settings", {"cloud_default": True})):
            code, r = self.srv.post(path, body)
            self.assertEqual((code, r["error"]), (400, s.CLOUD_NO_KEY))
        self.assertEqual(self.srv.post("/api/cloud/test")[1]["error"], s.CLOUD_NO_KEY)
        self.assertEqual(self.srv.log(), [])

    def test_choice_shows_only_with_a_key(self):
        ai = self.srv.ai()
        self.assertEqual([c["name"] for c in ai["choices"] if c["tag"] == "cloud"], ["클라우드 AI (구글 Gemini)"])
        self.assertEqual((ai["chosen"], ai["device"]), ("gemma3:4b", "gemma3:4b"))
        self.assertEqual(self.srv.post("/api/cloud/test"), (200, {"ok": True, "model": "gemini-3.10-flash", "cloud": self.srv.get("/api/settings")["cloud"]}))
        self.assertEqual(self.srv.get("/api/settings")["cloud"], {
            "has_key": True, "model": "auto", "default_on": False, "tasks_on": True, "models": ["gemini-3.10-flash", "gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.8-flash-lite", "gemini-3.8-pro"]})
        self.srv.post("/api/settings", {"cloud_default": True})
        self.srv.post("/api/cloud/key", {"key": ""})
        ai = self.srv.ai()
        self.assertNotIn("cloud", [c["tag"] for c in ai["choices"]])
        self.assertEqual((ai["chosen"], ai["cloud"]), ("gemma3:4b", {"has_key": False, "model": "auto", "default_on": False, "tasks_on": False, "models": []}))
        self.srv.post("/api/cloud/key", {"key": KEY})
        self.assertFalse(self.srv.ai()["cloud"]["default_on"])          # 다시 넣어도 저절로 기본이 되지 않는다

    def test_tasks_go_to_the_cloud_in_a_device_job(self):
        # 키를 넣어 둔 사람: 기기 안의 AI로 만드는 일에서도 할 일만은 클라우드가 만든다. 요약은 기기 안의 AI가 쓴다
        self.assertTrue(self.srv.ai()["cloud"]["tasks_on"])
        job = self.srv.make(RID, "summary,tasks", model="gemma3:4b")
        self.assertEqual(job["model"], "gemma3:4b")
        reqs = self.srv.writes()
        self.assertEqual(len(reqs), 1)                      # 할 일 하나만 구글로 갔다
        self.assertIn("40개까지", reqs[0]["body"])
        docs = self.srv.get("/api/record?id=" + RID)["docs"]
        self.assertEqual(docs["tasks"]["model"], "cloud:gemini-3.10-flash")
        self.assertEqual(docs["summary"]["model"], "gemma3:4b")
        self.assertTrue(docs["summary"]["text"].strip())
        self.assertIn(" | ", docs["tasks"]["text"])
        self.assertEqual(self.srv.ai()["chosen"], "gemma3:4b")          # 고른 모델은 그대로

    def test_tasks_only_job_is_done_by_the_cloud_alone(self):
        self.srv.make(RID, "tasks", model="gemma3:4b")
        self.assertEqual(len(self.srv.writes()), 1)
        self.assertEqual(self.srv.get("/api/record?id=" + RID)["docs"]["tasks"]["model"], "cloud:gemini-3.10-flash")

    def test_tasks_fall_back_to_the_device(self):
        self.srv.knobs(busy_models=["gemini-3.10-flash", "gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.8-flash-lite", "gemini-3.8-pro"])
        self.srv.make(RID, "tasks", model="gemma3:4b")                  # 구글이 붐벼도 일은 끝난다
        self.assertEqual(self.srv.get("/api/record?id=" + RID)["docs"]["tasks"]["model"], "gemma3:4b")

    def test_tasks_switch_off_keeps_everything_on_the_device(self):
        code, r = self.srv.post("/api/settings", {"cloud_tasks": False})
        self.assertEqual((code, r["cloud"]["tasks_on"]), (200, False))
        try:
            self.srv.make(RID, "tasks", model="gemma3:4b")
            self.assertEqual(self.srv.log(), [])
            self.assertEqual(self.srv.get("/api/record?id=" + RID)["docs"]["tasks"]["model"], "gemma3:4b")
        finally:
            self.srv.post("/api/settings", {"cloud_tasks": True})
        self.assertEqual(self.srv.post("/api/settings", {"cloud_tasks": "yes"})[0], 400)
        self.srv.post("/api/cloud/key", {"key": ""})
        self.assertEqual(self.srv.post("/api/settings", {"cloud_tasks": True})[0], 400)       # 키 없이 켤 수는 없다

    def test_picking_cloud_once_is_not_remembered(self):
        self.srv.make()
        self.assertEqual(self.srv.ai()["chosen"], "gemma3:4b")
        settings = (self.srv.dir / "Sorigul" / "runtime" / "settings.json").read_text(encoding="utf-8")
        self.assertNotIn('"ai_model": "cloud"', settings)

    def test_other_features_stay_on_the_device(self):
        for path, body in (("/api/ask", {"id": RID_ASK, "q": "시안은 언제까지인가요?"}), ("/api/ask/all", {"q": "시안은 언제까지인가요?"}),
                           ("/api/ai/start?id=%s&kinds=title" % RID_ASK, None), ("/api/ai/start?id=%s&kinds=translate&of=summary&to=en" % RID_ASK, None),
                           ("/api/ai/start?id=%s&kinds=quiz&n=5" % RID, None), ("/api/ai/start?id=%s&kinds=rewrite&of=summary&to=mail" % RID_ASK, None),
                           ("/api/ai/start?id=%s&kinds=slides&n=5" % RID, None)):
            code, r = self.srv.post(path, body)
            self.assertEqual(code, 200, (path, r))
            self.assertEqual(self.srv.wait()["model"], "gemma3:4b", path)
        self.assertEqual(self.srv.log(), [])

    def test_default_on_moves_everything(self):
        self.assertEqual(self.srv.post("/api/settings", {"cloud_default": True})[1]["cloud"]["default_on"], True)
        self.assertEqual(self.srv.ai()["chosen"], "cloud")
        self.srv.post("/api/ask", {"id": RID_ASK, "q": "시안은 언제까지인가요?"})
        self.assertIn("화요일까지", self.srv.wait()["answer"])
        self.srv.post("/api/ai/start?id=%s&kinds=title" % RID_ASK)
        self.srv.wait()
        self.assertEqual(self.srv.get("/api/record?id=" + RID_ASK)["title"], "클라우드가 지은 시안 제목")
        self.assertGreaterEqual(len(self.srv.writes()), 2)
        n = len(self.srv.writes())
        self.srv.make(RID_DOC, "summary", model="gemma3:4b")            # 기기 안의 것을 분명히 고르면 그것으로
        self.assertEqual(len(self.srv.writes()), n)
        self.srv.post("/api/settings", {"cloud_default": False})
        self.assertEqual(self.srv.ai()["chosen"], "gemma3:4b")

    def test_auto_title_after_a_cloud_summary_uses_the_device(self):
        self.srv.make(RID_TITLE)
        self.assertEqual(len(self.srv.writes()), 1)
        rec = self.srv.get("/api/record?id=" + RID_TITLE)
        self.assertNotIn(rec["title"], ("녹음 7", "클라우드가 지은 시안 제목"))        # 가짜 Ollama 가 지었다
        self.assertEqual(rec["docs"]["summary"]["model"], "cloud:gemini-3.10-flash")

    def test_very_long_script_uses_pieces_in_the_cloud(self):
        self.srv.knobs(thought=False)
        self.srv.make(RID_LONG, "summary")
        self.assertGreater(len(self.srv.writes()), 40)
        self.assertLess(max(len(json.loads(x["body"])["contents"][0]["parts"][0]["text"]) for x in self.srv.writes()), 12000)
        self.assertEqual(self.srv.get("/api/record?id=" + RID_LONG)["docs"]["summary"]["model"], "cloud:gemini-3.10-flash")

    def test_rate_limit_waits_and_retries(self):
        self.srv.knobs(rate=2, delay="60s")                 # 60초 × 0.002
        job = self.srv.make()
        self.assertEqual(len(self.srv.writes()), 3)
        self.assertIn("구글의 무료 한도 때문에 잠깐 기다리는 중이에요.", job["notes"])
        self.assertEqual(job["note"], "")
        self.srv.knobs(busy=1)
        self.srv.make()
        self.assertEqual(len(self.srv.writes()), 2)

    def test_rate_limit_gives_up(self):
        self.srv.knobs(rate=99, delay="1s")
        self.assertEqual(self.srv.make(want="error")["error"], s.CLOUD_QUOTA)
        self.assertEqual(len(self.srv.writes()), 7)
        self.srv.knobs(day=True)
        self.assertEqual(self.srv.make(want="error")["error"], s.CLOUD_QUOTA)
        self.assertEqual(len(set(x["path"] for x in self.srv.writes())), 5)
        self.assertEqual(len(self.srv.writes()), 5)         # 하루 한도는 기다려도 소용없다. 한도는 모델마다 따로라서 다음 모델로 넘어간다

    def test_next_model_and_remembering_it(self):
        self.srv.knobs(gone=["gemini-3.10-flash"], zero=["gemini-3.8-flash"])
        self.srv.make(kinds="summary,minutes")
        self.assertEqual([x["path"].split("/")[3].split(":")[0] for x in self.srv.writes()],
                         ["gemini-3.10-flash", "gemini-3.8-flash", "gemini-3.8-flash-lite", "gemini-3.8-flash-lite"])     # 새 flash 둘 다음은 가벼운 모델
        self.assertEqual(self.srv.get("/api/record?id=" + RID_DOC)["docs"]["minutes"]["model"], "cloud:gemini-3.8-flash-lite")
        self.srv.post("/api/cloud/key", {"key": ""})
        self.srv.post("/api/cloud/key", {"key": KEY})
        self.srv.knobs(gone=["gemini-3.10-flash", "gemini-3.5-flash", "gemini-3.8-flash-lite", "gemini-3.8-pro"], forbidden=["gemini-3.8-flash"])
        self.assertEqual(self.srv.make(want="error")["error"], s.CLOUD_NO_MODEL)
        self.assertEqual(len(self.srv.writes()), 5)         # 많아야 다섯 모델

    def names(self):
        return [x["path"].split("/")[3].split(":")[0] for x in self.srv.writes()]

    def test_thinking_is_kept_low(self):
        self.srv.make()
        self.assertEqual([json.loads(x["body"])["generationConfig"].get("thinkingConfig") for x in self.srv.writes()], [{"thinkingLevel": "low"}])
        self.srv.knobs(plain=["gemini-3.10-flash"])       # 생각의 깊이를 못 정하는 모델: 그것만 빼고 한 번 더, 그 뒤로는 처음부터 뺀다
        self.srv.make(kinds="summary,minutes")
        self.assertEqual(self.names(), ["gemini-3.10-flash"] * 3)
        self.assertEqual(["thinkingConfig" in json.loads(x["body"])["generationConfig"] for x in self.srv.writes()], [True, False, False])

    def test_busy_model_is_left_for_the_next_one(self):
        self.srv.knobs(busy_models=["gemini-3.10-flash"])
        job = self.srv.make(kinds="summary,minutes")
        self.assertEqual(self.names(), ["gemini-3.10-flash", "gemini-3.10-flash", "gemini-3.8-flash", "gemini-3.8-flash"])
        self.assertEqual(job["note"], "")
        self.assertEqual(self.srv.get("/api/record?id=" + RID_DOC)["docs"]["minutes"]["model"], "cloud:gemini-3.8-flash")
        self.srv.knobs(busy_models=["gemini-3.8-flash"])    # 잘 되던 모델이 붐비면: 방금 붐볐던 3.10 은 쉬게 두고 다음 것으로
        self.srv.make()
        self.assertEqual(self.names(), ["gemini-3.8-flash", "gemini-3.8-flash", "gemini-3.8-flash-lite"])
        self.srv.knobs(busy_models=["gemini-3.10-flash", "gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.8-flash-lite", "gemini-3.8-pro"])
        self.assertEqual(self.srv.make(want="error")["error"], s.CLOUD_BUSY)
        self.assertEqual(len(self.srv.writes()), 10)        # 모델마다 한 번씩만 더 해 본다

    def test_answer_that_does_not_begin_moves_on(self):
        self.srv.knobs(hold=8, hold_models=["gemini-3.10-flash"])      # 3초(SORIGUL_CLOUD_FIRST) 안에 답이 시작되지 않는다
        t0 = time.time()
        job = self.srv.make()
        self.assertLess(time.time() - t0, 7)
        self.assertEqual(self.names(), ["gemini-3.10-flash", "gemini-3.8-flash"])
        self.assertEqual(job["note"], "")
        self.assertEqual(self.srv.get("/api/record?id=" + RID_DOC)["docs"]["summary"]["model"], "cloud:gemini-3.8-flash")

    def test_resting_models_stay_so_after_a_restart(self):
        note = self.srv.dir / "Sorigul" / "runtime" / "cloud_rest.json"
        self.srv.make()
        self.assertFalse(note.exists())                     # 잘 되었으면 적을 것이 없다
        self.srv.knobs(busy_models=["gemini-3.10-flash"], zero=["gemini-3.8-flash"])
        self.srv.make()
        self.assertEqual(self.names(), ["gemini-3.10-flash", "gemini-3.10-flash", "gemini-3.8-flash", "gemini-3.8-flash-lite"])
        self.assertNotIn(KEY.encode(), note.read_bytes())
        self.assertEqual({m: round((t - time.time()) / 600) for m, t in json.loads(note.read_bytes())["rest"].items()}, {"gemini-3.10-flash": 1, "gemini-3.8-flash": 144})
        was = note.stat()
        self.srv.restart()
        self.srv.knobs()
        self.srv.make(kinds="summary,minutes")
        self.assertEqual(self.names(), ["gemini-3.8-flash-lite"] * 2)                   # 붐비던 모델을 다시 기다려 보지 않는다
        self.assertEqual((note.stat().st_mtime_ns, note.stat().st_ino), (was.st_mtime_ns, was.st_ino))      # 달라진 것이 없으면 다시 적지 않는다
        self.srv.post("/api/cloud/key", {"key": "test-key-9876543210"})
        self.assertFalse(note.exists())
        self.srv.knobs(key="test-key-9876543210")
        self.srv.make()
        self.assertEqual(self.names(), ["gemini-3.10-flash"])

    def test_fixed_model(self):
        self.assertEqual(self.srv.post("/api/settings", {"cloud_model": "https://evil.example"})[0], 400)
        self.assertEqual(self.srv.post("/api/settings", {"cloud_model": "gemini-3.8-pro"})[1]["cloud"]["model"], "gemini-3.8-pro")
        self.srv.make()
        self.assertEqual(self.srv.get("/api/record?id=" + RID_DOC)["docs"]["summary"]["model"], "cloud:gemini-3.8-pro")

    def test_list_failure_uses_the_fallback(self):
        self.srv.knobs(list_fail=500)
        self.srv.make()
        self.assertEqual(self.srv.get("/api/record?id=" + RID_DOC)["docs"]["summary"]["model"], "cloud:gemini-3.8-flash")

    def test_friendly_errors(self):
        self.srv.knobs(key="another-key")
        self.assertEqual(self.srv.make(want="error")["error"], s.CLOUD_BAD_KEY)
        self.assertEqual(self.srv.post("/api/cloud/test"), (400, {"error": s.CLOUD_BAD_KEY}))
        for kind in ("prompt", "answer"):
            self.srv.knobs(safety=kind)
            self.assertEqual(self.srv.make(want="error")["error"], s.CLOUD_BLOCKED)
        self.srv.knobs(cut=True)
        self.assertEqual(self.srv.make(want="error")["error"], s.CLOUD_CUT)

    def test_thinking_ate_the_answer(self):
        self.srv.knobs(empty_max=1)
        self.srv.make()
        self.assertEqual([json.loads(x["body"])["generationConfig"]["maxOutputTokens"] for x in self.srv.writes()], [10800, 20000])
        self.srv.knobs(empty_max=9)
        self.assertEqual(self.srv.make(want="error")["error"], s.CLOUD_EMPTY)
        self.assertEqual(len(self.srv.writes()), 2)

    def test_zz_key_is_nowhere(self):
        """(이름순으로 맨 뒤) 지금까지 화면에 보낸 모든 답과 내보내기, 일지에 키가 없다."""
        self.srv.knobs(gone=["gemini-3.10-flash"])
        self.srv.make(RID_ASK)
        self.assertTrue((self.srv.dir / "Sorigul" / "runtime" / "cloud_rest.json").is_file())
        self.srv.post("/api/cloud/test")
        self.assertEqual(self.srv.post("/api/cloud/key", {"key": KEY + " 망가진 것"}), (400, {"error": s.CLOUD_KEY_ODD}))
        for path in ("/api/state?ai=1", "/api/settings", "/api/record?id=" + RID_ASK, "/api/record/export?id=" + RID_ASK, "/api/record/share.html?id=" + RID_ASK,
                     "/api/record/export.md?id=" + RID_ASK, "/api/record/text?id=" + RID_ASK, "/api/record/srt?id=" + RID_ASK, "/api/records", "/api/people", "/api/voices", "/api/ask/all"):
            self.assertEqual(self.srv.call("GET", path)[0], 200, path)
        self.assertGreater(len(self.srv.sent), 30)
        for text in self.srv.sent:
            self.assertNotIn(KEY, text)
        home = self.srv.dir / "Sorigul"
        self.assertTrue((home / "runtime" / "log.txt").is_file())
        with_key = [p.name for p in list(home.rglob("*")) + [self.srv.dir / "server.out"] if p.is_file() and KEY.encode() in p.read_bytes()]
        self.assertEqual(with_key, ["settings.json"])       # 한 곳에만 있다
        self.srv.post("/api/cloud/key", {"key": ""})
        self.assertNotIn(KEY.encode(), (home / "runtime" / "settings.json").read_bytes())


class NoOllama(Base):
    OLLAMA = False
    WAIT = "1"

    def test_works_without_the_device_ai(self):
        self.assertFalse(self.srv.ai()["running"])
        self.srv.make(RID_TITLE)                            # 제목은 기기 안의 AI가 없으니 그대로 두고, 구글에도 묻지 않는다
        rec = self.srv.get("/api/record?id=" + RID_TITLE)
        self.assertEqual((rec["title"], rec["docs"]["summary"]["model"], len(self.srv.writes())), ("녹음 7", "cloud:gemini-3.10-flash", 1))

    def test_cancel_while_waiting(self):
        self.srv.knobs(rate=9, delay="60s")
        self.srv.post("/api/ai/start?id=%s&kinds=summary&model=cloud" % RID_DOC)
        for _ in range(100):
            if (self.srv.get("/api/state")["ai_job"] or {}).get("note"):
                break
            time.sleep(0.05)
        t0 = time.time()
        self.srv.post("/api/ai/cancel")
        self.assertEqual(self.srv.wait("cancelled", 5)["note"], "")
        self.assertLess(time.time() - t0, 3)

    def test_cancel_while_the_answer_is_coming(self):
        self.srv.knobs(slow=20)
        self.srv.post("/api/ai/start?id=%s&kinds=summary&model=cloud" % RID_DOC)
        for _ in range(100):
            if self.srv.writes():
                break
            time.sleep(0.05)
        time.sleep(0.3)
        t0 = time.time()
        self.srv.post("/api/ai/cancel")
        self.srv.wait("cancelled", 8)
        self.assertLess(time.time() - t0, 3)

    def test_zz_no_internet(self):
        self.srv.procs[0].terminate()
        self.srv.procs[0].wait(timeout=5)
        self.assertEqual(self.srv.post("/api/cloud/test"), (400, {"error": s.CLOUD_OFFLINE}))
        self.assertEqual(self.srv.make(want="error")["error"], s.CLOUD_OFFLINE)

    def setUp(self):
        if self.srv.procs[0].poll() is None:
            Base.setUp(self)


if __name__ == "__main__":
    prog = unittest.main(argv=[sys.argv[0]] + sys.argv[1:], exit=False, verbosity=1)
    r = prog.result
    bad = len(r.failures) + len(r.errors)
    print("RESULT: %d passed, %d failed" % (r.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
