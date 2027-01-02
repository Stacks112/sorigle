# -*- coding: utf-8 -*-
"""끝내지 못한 글 만들기(요약·회의록·할 일) 시험: 만드는 중에 서버를 강제로 끄고 다시 켜서, 적어 둔 것이 남는지, 몇 단계까지 해 두었는지 맞게 알리는지,
이어서 만들면 다 한 단계는 다시 하지 않는지(가짜 AI가 받은 부탁을 센다), 잘 끝나거나 실패하거나 멈춘 일은 아무것도 남기지 않는지,
그만두기, 지운 기록과 이미 있는 글, 클라우드 AI로 만들던 것(키가 있을 때와 지운 뒤).

진짜 AI는 쓰지 않는다 (stub/fake_ollama.py, stub/fake_gemini.py, 또는 ai_chat 을 바꿔 끼운다). 시험에 쓰는 글과 키는 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_ai_unfinished.py   (끝에 "RESULT: n passed, m failed")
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-docs-unfinished-"))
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
MODEL = "gemma3:4b"
ALL = ["summary", "minutes", "tasks"]
RID, RID_TWIN, RID_SHORT, RID_OTHER = ["20261226-10000%d-bbbbbb" % i for i in range(4)]


def script(chars):
    """지어낸 회의 글: 20초마다 한 문단."""
    out, i, n = [], 0, 0
    while n < chars:
        line = "[%02d:%02d] 참석자 %d: 화단 %d번 자리에 꽃씨를 심고 물을 주는 순서를 다시 정하기로 했습니다." % (i // 3, i % 3 * 20, i % 2 + 1, i)
        out.append(line)
        n += len(line) + 2
        i += 1
    return "\n\n".join(out), i * 20


def fill(folder):
    folder.mkdir(parents=True, exist_ok=True)
    for rid, size, title in ((RID, 9000, "지어낸 화단 회의"), (RID_TWIN, 9000, "지어낸 화단 회의"), (RID_SHORT, 500, "짧은 화단 이야기"), (RID_OTHER, 500, "다른 이야기")):
        text, sec = script(size)
        (folder / (rid + ".json")).write_text(json.dumps({
            "id": rid, "title": title, "filename": "가.m4a", "created": time.time(), "date": "2026-12-26", "people": "",
            "duration": sec, "script": text, "segments": [{"start": 0, "end": 1, "text": "가"}], "docs": {}}, ensure_ascii=False), encoding="utf-8")


def free_port():
    with socket.socket() as x:
        x.bind(("127.0.0.1", 0))
        return x.getsockname()[1]


class Killed(BaseException):
    """프로그램이 갑자기 꺼진 것 흉내: run_ai_job 의 except Exception 이 잡지 못한다."""


class Note(unittest.TestCase):
    """서버 없이: 언제 적고 지우는지, 무엇을 보여 주는지."""

    def setUp(self):
        shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
        fill(s.RECORDS_DIR)
        self.real = {k: getattr(s, k) for k in ("ai_chat", "ready_ai", "watch_ai_proc", "log", "_save_unfinished", "unfinished_docs_saved")}
        self.calls, self.die, self.seen = [], {}, None
        s.ai_chat = self.chat
        s.ready_ai = lambda job: None
        s.watch_ai_proc = lambda job: None
        s.log = lambda *a: None
        s._ai_job = None

    def tearDown(self):
        for k, v in self.real.items():
            setattr(s, k, v)
        s._ai_job = None

    def chat(self, job, prompt, max_tokens, live=True, turns=()):
        self.calls.append((prompt, job.status, job.had + job.step, job.had + job.steps))
        self.seen = self.jobs()
        act = self.die.get(len(self.calls))
        if act:
            raise act
        if max_tokens == s.AI_TODO_TOKENS:
            return "- 꽃씨 %d번 사기 (참석자 1) %s\n" % (len(self.calls), s.STAMP_RE.search(prompt).group(0))
        if max_tokens == s.AI_PART_TOKENS:
            return "## 화단\n- 꽃씨를 심음 [00:20]\n- 결정: 금요일에 심기 [00:20]\n- 물은 아침에 주기 [00:40]\n"
        return "- 꽃씨를 심는 순서를 정함 [00:20]\n- 물을 아침에 주기로 함 [00:40]\n"

    def jobs(self):
        return json.loads(s.UNFINISHED_DOCS_PATH.read_text(encoding="utf-8"))["jobs"] if s.UNFINISHED_DOCS_PATH.exists() else []

    def run_job(self, rid=RID, kinds=ALL, die=None, model=MODEL, form="meeting", lang="ko"):
        """일 하나를 끝까지, 또는 die = {몇 번째 부탁: 무엇으로} 에서 끊는다."""
        self.calls, self.die = [], die or {}
        job = s.AiJob(rid, kinds, model, form, lang)
        try:
            s.run_ai_job(job)
        except Killed:
            pass
        return job

    def edit(self, rid, **docs):
        s.update_record(rid, lambda r: r["docs"].update(docs))

    def test_written_at_the_start_and_removed_at_every_known_end(self):
        gone = []
        s.unfinished_docs_saved = lambda ids: gone.append(list(ids))
        job = self.run_job(RID_SHORT, ["summary"], form="lecture", lang="en")
        self.assertEqual(self.seen, [{"id": job.id, "rid": RID_SHORT, "kinds": ["summary"], "model": MODEL, "form": "lecture", "doc_lang": "en", "created": job.t_start}])
        self.assertEqual((job.status, self.jobs(), s.UNFINISHED_DOCS_PATH.exists()), ("done", [], False))
        self.assertEqual(gone, [[], [job.id]])          # 웹판이 저장소에 옮길 때: 적을 때와 지울 때
        for act, status in ((s.UserError("여기서 끊김"), "error"), (RuntimeError("뜻밖의 오류"), "error"), (s.Cancelled(), "cancelled")):
            job = self.run_job(RID_SHORT, ["minutes"], {1: act})
            self.assertEqual((job.status, len(self.seen), self.jobs()), (status, 1, []))
        job = self.run_job("20261226-999999-bbbbbb")    # 없는 기록
        self.assertEqual((job.status, self.jobs()), ("error", []))

    def test_removed_before_the_end_is_told(self):
        told = []

        class Watch(s.AiJob):
            def set(me, **kw):
                if kw.get("status") in ("done", "error", "cancelled"):
                    told.append(self.jobs())
                s.AiJob.set(me, **kw)
        for die in ({}, {1: s.UserError("끊김")}, {1: s.Cancelled()}):
            self.calls, self.die = [], die
            s.run_ai_job(Watch(RID_SHORT, ["summary"], MODEL))
        self.assertEqual(told, [[], [], []])

    def test_a_note_that_cannot_be_written_does_not_stop_the_work(self):
        def bad(*a, **k):
            raise PermissionError("잠김")
        s._save_unfinished = bad
        self.assertEqual(self.run_job(RID_SHORT, ["summary"]).status, "done")

    def test_steps_told_are_the_steps_shown(self):
        whole = self.run_job(RID_TWIN)
        self.assertEqual(whole.status, "done")
        first, n_all = self.calls, len(self.calls)
        n = len([c for c in first if c[1] == "notes"]) // 2
        self.assertGreaterEqual(n, 3)
        for at in range(1, n_all + 1):
            shutil.rmtree(s.RECORDS_DIR)
            fill(s.RECORDS_DIR)
            self.run_job(die={at: Killed()})
            view = s.unfinished_docs_view()
            self.assertEqual(len(view), 1, at)
            done, total = view[0]["done"], view[0]["total"]
            if at == 1:
                self.assertEqual((done, total), (0, 0))      # 해 둔 것이 없다
            else:
                self.assertEqual((done, total), (min(at - 1, 2 * n), 2 * n))
            if self.calls[-1][1] == "notes":
                self.assertEqual(self.calls[-1][2:], (at, 2 * n))       # 끊길 때 화면에 보이던 셈
            again = self.run_job(kinds=view[0]["kinds"])
            self.assertEqual((again.status, [c[0] for c in self.calls]), ("done", [c[0] for c in first[at - 1:]]), at)     # 끊긴 부탁부터
            if self.calls[0][1] == "notes":
                self.assertEqual(self.calls[0][2:], (at, 2 * n))        # 이어서 할 때도 같은 셈
            self.assertEqual(s.unfinished_docs_view(), [])

    def test_only_what_is_still_missing(self):
        self.run_job(RID_SHORT, die={2: Killed()})
        x = s.unfinished_docs_view()[0]
        self.assertEqual((x["rid"], x["title"], x["kinds"], x["model"], x["form"], x["doc_lang"], x["done"], x["total"], x["cloud"], x["cloud_gone"]),
                         (RID_SHORT, "짧은 화단 이야기", ["minutes", "tasks"], MODEL, "meeting", "ko", 0, 0, False, False))
        now = time.time() + 1
        self.edit(RID_SHORT, minutes={"text": "# 회의록", "made": now, "lang": "ko"})
        self.assertEqual(s.unfinished_docs_view()[0]["kinds"], ["tasks"])
        self.edit(RID_SHORT, tasks={"text": "가 | 나 | - | -", "edited": now})
        self.assertEqual(s.unfinished_docs_view(), [])

    def test_making_again(self):
        """있던 요약을 다시 만들다 끊기면 옛 요약이 남아 있어도 이어서 할지 묻는다. 그 뒤에 손으로 고친 글은 덮지 않는다."""
        self.run_job(RID_SHORT, ["summary"])
        time.sleep(0.01)
        self.run_job(RID_SHORT, ["summary"], {1: Killed()})
        self.assertEqual(s.unfinished_docs_view()[0]["kinds"], ["summary"])
        doc = s.load_record(RID_SHORT)["docs"]["summary"]
        self.edit(RID_SHORT, summary=dict(doc, text="직접 고친 요약", edited=time.time()))
        self.assertEqual(s.unfinished_docs_view(), [])

    def test_several_records(self):
        self.run_job(RID, die={3: Killed()})
        self.run_job(RID_SHORT, ["summary"], {1: Killed()})
        self.assertEqual([(x["rid"], x["kinds"]) for x in s.unfinished_docs_view()], [(RID_SHORT, ["summary"]), (RID, ALL)])      # 새것부터
        self.run_job(RID_OTHER, ["summary"])        # 다른 일이 잘 끝나도 남은 것은 그대로다
        self.assertEqual([x["rid"] for x in s.unfinished_docs_view()], [RID_SHORT, RID])
        self.run_job(RID, ["summary"])              # 같은 기록의 요약만 따로 만들었다: 나머지는 아직 끊긴 것이다
        self.assertEqual([(x["rid"], x["kinds"]) for x in s.unfinished_docs_view()], [(RID_SHORT, ["summary"]), (RID, ["minutes", "tasks"])])
        self.run_job(RID_SHORT, ["summary"], {1: Killed()})
        self.assertEqual([x["rid"] for x in s.unfinished_docs_view()], [RID_SHORT, RID])
        self.assertEqual(len(self.jobs()), 2)       # 같은 일은 하나만
        for i in range(7):
            rid = "20261226-20000%d-bbbbbb" % i
            s.save_record(dict(s.load_record(RID_SHORT), id=rid, docs={}))
            self.run_job(rid, ["summary"], {1: Killed()})
        self.assertEqual([x["rid"][-8:-7] for x in s.unfinished_docs_view()], list("65432"))      # 다섯까지

    def test_hidden_while_the_ai_works(self):
        self.run_job(RID_SHORT, ["summary"], {1: Killed()})
        s._ai_job = s.TitleJob(RID_OTHER, MODEL)
        self.assertEqual(s.unfinished_docs_view(), [])
        s._ai_job.set(status="done")
        self.assertEqual(len(s.unfinished_docs_view()), 1)

    def test_other_ai_work_is_not_noted(self):
        self.edit(RID_SHORT, summary={"text": "## 한눈에 보기\n- 꽃씨를 심는 순서를 정했다.", "made": 1, "lang": "ko"})
        s.run_title_job(s.TitleJob(RID_SHORT, MODEL))
        s.run_trans_job(s.TransJob(RID_SHORT, "summary", "en", MODEL))
        s.run_rewrite_job(s.RewriteJob(RID_SHORT, "summary", "messenger", MODEL))
        self.assertGreaterEqual(len(self.calls), 3)
        self.assertEqual((self.seen, self.jobs()), ([], []))

    def test_odd_notes_are_ignored(self):
        self.run_job(RID_SHORT, ["summary"], {1: Killed()})
        good = self.jobs()[0]
        for bad in ({"rid": "../app/sorigul"}, {"rid": 3}, {"kinds": []}, {"kinds": ["ask"]}, {"kinds": 3}, {"model": "모델; rm"}, {"model": None}, {"form": "x"}, {"form": []},
                    {"doc_lang": "xx"}, {"created": "어제"}, {"id": ""}, {"id": 3}):
            s.UNFINISHED_DOCS_PATH.write_text(json.dumps({"jobs": [dict(good, **bad), 3]}), encoding="utf-8")
            self.assertEqual(s.unfinished_docs_view(), [], bad)
        for bad in ("{", "[]", "", '{"jobs": 3}'):
            s.UNFINISHED_DOCS_PATH.write_text(bad, encoding="utf-8")
            self.assertEqual(s.unfinished_docs_view(), [], bad)
        self.assertEqual((self.run_job(RID_SHORT, ["summary"]).status, self.jobs()), ("done", []))


class World:
    """진짜 서버 + 가짜 Ollama + 가짜 구글. 서버는 갑자기 껐다 켤 수 있다."""

    def __init__(self):
        self.dir = TMP / ("srv-%d" % int.from_bytes(os.urandom(6), "big"))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        self.records = self.dir / "Sorigul" / "기록"
        self.note = self.records / "_unfinished_docs.json"
        fill(self.records)
        self.oport, self.gport = free_port(), free_port()
        self.google = "http://127.0.0.1:%d" % self.gport
        self.quiet = dict(stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.proc = self.ollama = None
        self.gemini = subprocess.Popen([sys.executable, str(ROOT / "stub" / "fake_gemini.py"), str(self.gport)], **self.quiet)
        self.ready(self.google + "/_log")
        self.ai(slow=False)
        self.up()

    @staticmethod
    def ready(url):
        for _ in range(150):
            try:
                urllib.request.urlopen(url, timeout=5).read()
                return
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("did not start: " + url)

    @staticmethod
    def stop(p):
        if p is not None:
            p.kill()
            p.wait()

    def ai(self, slow):
        """가짜 Ollama 를 새로 띄운다 (받은 부탁의 목록도 비워진다)."""
        self.stop(self.ollama)
        self.ollama = subprocess.Popen([sys.executable, str(ROOT / "stub" / "fake_ollama.py"), str(self.oport), MODEL] + (["--slow"] if slow else []), **self.quiet)
        self.ready("http://127.0.0.1:%d/api/version" % self.oport)

    def up(self):
        port = free_port()
        self.base = "http://127.0.0.1:%d" % port
        env = dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:%d" % self.oport, SORIGUL_CLOUD_URL=self.google, SORIGUL_CLOUD_WAIT="0.002", PATH="/nonexistent")
        self.proc = subprocess.Popen([sys.executable, "-B", str(self.dir / "Sorigul" / "app" / "sorigul.py"), "--no-browser", "--port", str(port)], env=env, **self.quiet)
        self.ready(self.base + "/api/ping")

    def crash(self):
        """창을 닫는 것이 아니라 갑자기 꺼졌다가 다시 켜진 것처럼."""
        self.stop(self.proc)
        self.up()

    def close(self):
        for p in (self.proc, self.ollama, self.gemini):
            self.stop(p)

    def call(self, path, body=None):
        req = urllib.request.Request(self.base + path, data=body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode("utf-8"),
                                     method="GET" if body is None else "POST")
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def docs(self):
        return self.call("/api/unfinished")[1]["docs"]

    def start(self, rid, kinds="summary", model=MODEL, more=""):
        return self.call("/api/ai/start?id=%s&kinds=%s&model=%s%s" % (rid, kinds, model, more), b"")

    def go_on(self, x):
        """화면의 ‘이어서 만들기’가 보내는 것."""
        return self.start(x["rid"], ",".join(x["kinds"]), x["model"], "&form=%s&doc_lang=%s" % (x["form"], x["doc_lang"]))

    def wait(self, want="done", sec=60):
        end = time.time() + sec
        while time.time() < end:
            job = self.call("/api/state")[1]["ai_job"]
            if job and job["status"] in ("done", "error", "cancelled"):
                if job["status"] != want:
                    raise AssertionError("job %s: %s" % (job["status"], job["error"]))
                self.call("/api/ai/reset", b"")
                return job
            time.sleep(0.05)
        raise AssertionError("timeout")

    def until(self, fn, sec=40):
        end = time.time() + sec
        while time.time() < end:
            v = fn()
            if v:
                return v
            time.sleep(0.05)
        raise AssertionError("timeout")

    def rec(self, rid):
        return json.loads((self.records / (rid + ".json")).read_text(encoding="utf-8"))

    def chats(self):
        with urllib.request.urlopen("http://127.0.0.1:%d/__log" % self.oport, timeout=5) as r:
            return [x["sha"] for x in json.loads(r.read()) if "chat" in x]

    def knobs(self, **kw):
        urllib.request.urlopen(urllib.request.Request(self.google + "/_set", data=json.dumps(kw).encode("utf-8")), timeout=5).read()

    def sent(self):
        with urllib.request.urlopen(self.google + "/_log", timeout=5) as r:
            return len([x for x in json.loads(r.read())["log"] if x["method"] == "POST"])


class Server(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.w = World()

    @classmethod
    def tearDownClass(cls):
        cls.w.close()

    def tearDown(self):
        if self.w.note.exists():
            self.w.stop(self.w.proc)
            self.w.note.unlink()
            self.w.up()
        self.w.ai(slow=False)
        fill(self.w.records)

    def cut(self, rid=RID_SHORT, kinds="summary", model=MODEL, more=""):
        """글을 쓰는 중에 꺼졌다가 다시 켜진다."""
        w = self.w
        if model == "cloud":
            w.knobs(slow=20)
        else:
            w.ai(slow=True)
        code, r = w.start(rid, kinds, model, more)
        self.assertEqual(code, 200, r)
        w.until(lambda: w.note.exists() and (w.sent() if model == "cloud" else w.chats()))
        w.stop(w.proc)
        w.knobs()
        w.ai(slow=False)
        w.up()
        return r["id"]

    def test_killed_half_way_then_continued(self):
        w = self.w
        w.start(RID_TWIN, ",".join(ALL))
        w.wait()
        whole = w.chats()               # 끊기지 않았을 때의 부탁들 (글자 하나까지 같은지 본다)
        w.ai(slow=True)
        t0 = time.time()
        code, r = w.start(RID, ",".join(ALL))
        self.assertEqual(code, 200)
        w.until(lambda: (w.rec(RID).get("notes_part") or {}).get("parts"))
        self.assertEqual(w.docs(), [])                                  # 도는 동안에는 끊긴 일이 아니다
        self.assertEqual(w.call("/api/unfinished/docs/drop?id=" + r["id"], b"")[0], 409)
        w.stop(w.proc)
        self.assertEqual([x["id"] for x in json.loads(w.note.read_text(encoding="utf-8"))["jobs"]], [r["id"]])
        part = w.rec(RID)["notes_part"]
        w.ai(slow=False)
        w.up()
        self.assertIsNone(w.call("/api/state")[1]["ai_job"])            # 스스로 시작하지 않는다
        got = w.docs()
        self.assertEqual(len(got), 1)
        x = got[0]
        self.assertEqual({k: x[k] for k in x if k != "created"}, {
            "id": r["id"], "rid": RID, "title": "지어낸 화단 회의", "kinds": ALL, "model": MODEL, "form": "meeting", "doc_lang": "ko",
            "cloud": False, "cloud_gone": False, "done": len(part["parts"]), "total": 2 * part["n"]})
        self.assertTrue(t0 - 1 <= x["created"] <= time.time())
        time.sleep(0.3)
        self.assertEqual(w.chats(), [])
        self.assertEqual(w.go_on(x)[0], 200)
        w.wait()
        self.assertEqual(w.chats(), whole[len(part["parts"]):])         # 다 읽은 조각은 다시 읽히지 않는다
        a, b = w.rec(RID)["docs"], w.rec(RID_TWIN)["docs"]
        self.assertEqual([a[k]["text"] for k in ALL], [b[k]["text"] for k in ALL])
        self.assertEqual((w.note.exists(), w.docs()), (False, []))

    def test_drop(self):
        w = self.w
        jid = self.cut()
        self.assertEqual([x["id"] for x in w.docs()], [jid])
        self.assertEqual(w.call("/api/unfinished/docs/drop?id=../x", b"")[1]["docs"][0]["id"], jid)
        self.assertEqual(w.call("/api/unfinished/docs/drop?id=" + jid, b""), (200, {"ok": True, "docs": []}))
        self.assertFalse(w.note.exists())
        w.crash()
        self.assertEqual(w.docs(), [])
        self.assertEqual(w.rec(RID_SHORT)["docs"], {})      # 기록은 그대로
        req = urllib.request.Request(w.base + "/api/unfinished/docs/drop?id=x", data=b"", headers={"Origin": "http://evil.example"})
        with self.assertRaises(urllib.error.HTTPError) as e:
            urllib.request.urlopen(req)
        self.assertEqual(e.exception.code, 403)

    def test_same_choices(self):
        self.cut(more="&form=lecture&doc_lang=en")
        x = self.w.docs()[0]
        self.assertEqual((x["form"], x["doc_lang"], x["done"], x["total"]), ("lecture", "en", 0, 0))
        self.assertEqual(self.w.go_on(x)[0], 200)
        job = self.w.wait()
        self.assertEqual((job["form"], job["doc_lang"], job["kinds"]), ("lecture", "en", ["summary"]))
        self.assertEqual(self.w.rec(RID_SHORT)["docs"]["summary"]["form"], "lecture")

    def test_record_gone_or_already_written(self):
        w = self.w
        self.cut(kinds="summary,minutes")
        w.call("/api/record/delete?id=" + RID_SHORT, b"")
        self.assertEqual(w.docs(), [])
        w.call("/api/trash/restore?id=" + RID_SHORT, b"")
        self.assertEqual(w.docs()[0]["kinds"], ["summary", "minutes"])      # 되살리면 다시 묻는다
        w.start(RID_SHORT, "summary")
        w.wait()
        self.assertEqual(w.docs()[0]["kinds"], ["minutes"])
        w.start(RID_SHORT, "minutes")
        w.wait()
        self.assertEqual((w.docs(), w.note.exists()), ([], False))
        self.cut(RID_OTHER)
        w.call("/api/record/delete?id=%s&forever=1" % RID_OTHER, b"")
        self.assertEqual(w.docs(), [])
        w.start(RID_SHORT, "summary")
        w.wait()
        self.assertFalse(w.note.exists())       # 아주 지운 기록의 것은 다음에 적을 때 치워진다

    def test_other_ai_work_hides_it_for_a_while(self):
        w = self.w
        jid = self.cut()
        w.ai(slow=True)
        self.assertEqual(w.call("/api/ask", {"id": RID_OTHER, "q": "화단 3번 자리에 꽃씨를 심고 물을 주는 순서는?", "model": MODEL})[0], 200)
        self.assertEqual(w.docs(), [])
        self.assertEqual(w.go_on({"rid": RID_SHORT, "kinds": ["summary"], "model": MODEL, "form": "meeting", "doc_lang": "ko"})[0], 409)       # 보통의 만들기와 같은 확인
        w.call("/api/ai/cancel", b"")
        w.wait("cancelled")
        self.assertEqual([x["id"] for x in w.docs()], [jid])

    def test_cancel_and_error_leave_nothing(self):
        w = self.w
        w.ai(slow=True)
        w.start(RID_SHORT)
        w.until(lambda: w.note.exists())
        w.call("/api/ai/cancel", b"")
        w.wait("cancelled")
        self.assertEqual((w.note.exists(), w.docs()), (False, []))
        w.stop(w.ollama)                        # AI가 꺼져 있다: 오류를 알렸으므로 남기지 않는다
        w.start(RID_SHORT)
        w.wait("error")
        self.assertEqual((w.note.exists(), w.docs()), (False, []))

    def test_cloud(self):
        w = self.w
        w.call("/api/cloud/key", {"key": KEY})
        self.cut(model="cloud")
        x = w.docs()[0]
        self.assertEqual((x["model"], x["cloud"], x["cloud_gone"], x["done"], x["total"]), ("cloud", True, False, 0, 0))
        self.assertNotIn(KEY, w.note.read_text(encoding="utf-8"))
        time.sleep(0.3)
        self.assertEqual(w.sent(), 0)           # 묻기 전에는 다시 보내지 않는다
        self.assertEqual(w.go_on(x)[0], 200)
        w.wait()
        self.assertEqual((w.sent(), w.chats()), (1, []))
        self.assertTrue(w.rec(RID_SHORT)["docs"]["summary"]["model"].startswith("cloud:"))
        self.assertEqual(w.docs(), [])
        self.assertEqual(w.call("/api/state?ai=1")[1]["ai"]["chosen"], MODEL)       # 클라우드는 이어서 만들어도 기본이 되지 않는다

    def test_cloud_key_removed_meanwhile(self):
        w = self.w
        w.call("/api/cloud/key", {"key": KEY})
        self.cut(RID_OTHER, model="cloud")
        w.call("/api/cloud/key", {"key": ""})
        x = w.docs()[0]
        self.assertEqual((x["model"], x["cloud"], x["cloud_gone"]), (MODEL, False, True))
        self.assertEqual(w.start(RID_OTHER, "summary", "cloud")[0], 400)        # 키 없이 클라우드로는 시작하지 못하고, 적어 둔 것은 남는다
        self.assertEqual(len(w.docs()), 1)
        self.assertEqual(w.go_on(x)[0], 200)
        w.wait()
        self.assertEqual((w.sent(), len(w.chats())), (0, 1))
        self.assertEqual(w.rec(RID_OTHER)["docs"]["summary"]["model"], MODEL)


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
