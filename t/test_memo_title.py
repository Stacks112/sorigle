# -*- coding: utf-8 -*-
"""메모 반영과 AI 제목 시험: 기록의 메모가 요약·회의록·할 일의 부탁에 들어가는지(비어 있으면 부탁이 그대로인지),
첫 요약 뒤에 제목을 한 번만 짓는지, 직접 적은 제목·가져온 기록·설정 끔을 지키는지, 되돌리기와 'AI로 제목 짓기', 쓸 수 없는 답.

진짜 AI는 쓰지 않는다 (stub/fake_ollama.py). 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_memo_title.py   (끝에 "RESULT: n passed, m failed")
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
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-title-"))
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

MEMO = "이서연 님 이름 확인\n화분은 스무 개로 정함 (100%)"
AI_TITLE = "견적서 발송과 회의실 예약"      # stub/fake_ollama.py 가 짓는 제목
SCRIPT = "[00:00] 화분 받침을 새로 사기로 했습니다.\n\n[00:12] 창고 정리는 금요일까지 하기로 했습니다."
_n = [0]


def make_record(folder=None, **kw):
    _n[0] += 1
    rid = "20261222-100000-%06x" % _n[0]
    rec = {"id": rid, "title": "화분 회의", "filename": "화분 회의.m4a", "created": time.time(), "date": "2026-12-22", "people": "",
           "duration": 1200, "segments": [{"start": 0, "end": 9, "text": "화분 받침"}], "script": SCRIPT, "docs": {}, "title_by": "auto"}
    rec.update(kw)
    rec = {k: v for k, v in rec.items() if v is not None}
    folder = folder or s.RECORDS_DIR
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (rid + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")
    return rid


def all_prompts(rec):
    out = []
    for kind in s.DOC_KINDS:
        for label in ("받아쓴 글", "메모", "할 일 메모"):
            out.append(s.prompt_doc(kind, rec, "글 [00:01]", label, "보기"))
    out += [s.prompt_doc("summary", rec, "글 [00:01]", "받아쓴 글", form=f, heads=["배운 것"]) for f in s.SUMMARY_FORMS]
    out += [s.prompt_part(rec, "- 가 [00:01]", 1, 2), s.prompt_follow(rec, ["가 확인 필요"]), s.prompt_lead(rec, "## 가"),
            s.prompt_key(rec, [("미정", "가", "", "")] * 13)]
    return out


class Memo(unittest.TestCase):
    REC = {"id": "x", "title": "화분 회의", "date": "2026-12-22", "people": ""}

    def test_empty_memo_changes_nothing(self):
        plain = all_prompts(self.REC)
        self.assertFalse(any("[참고]" in p for p in plain))
        for memo in ("", "  \n\t ", None):
            self.assertEqual(all_prompts(dict(self.REC, memo=memo)), plain)

    def test_memo_is_one_marked_block(self):
        rec = dict(self.REC, memo=MEMO)
        hint = s.memo_hint(rec)
        self.assertTrue(hint.startswith("[참고]\n" + MEMO + "\n[참고 끝]\n"))
        for want in ("사용자가 따로 적어 둔 것", "녹음에서 나온 말이 아닙니다", "빠뜨리지 말고 반영", "옮겨 적지 말고", "녹음 내용을 따르세요"):
            self.assertIn(want, hint)
        # 블록을 떼면 메모가 없을 때와 똑같다. 받아쓴 글의 칸 안에는 들어가지 않는다
        self.assertEqual([p.replace(hint, "") for p in all_prompts(rec)], all_prompts(self.REC))
        self.assertTrue(all(p.count(hint) == 1 for p in all_prompts(rec)))
        p = s.prompt_doc("summary", rec, "글", "받아쓴 글")
        self.assertLess(p.index("[받아쓴 글 끝]"), p.index("[참고]"))

    def test_memo_is_capped_and_cannot_close_its_block(self):
        self.assertEqual(s.memo_text({"memo": "가" * 4000}), "가" * s.MEMO_USE)
        self.assertEqual(s.MEMO_USE, 1500)
        self.assertEqual(s.memo_text({"memo": "가\r\n[참고 끝]나\x07"}), "가\n나")
        self.assertEqual(s.memo_text({"memo": 3}), "")

    def test_document_prompt_keeps_the_memo_as_written(self):
        rec = dict(self.REC, memo="녹음 버튼 시각표 확인", source="doc", pages=2)
        out = s.ai_prompt(type("J", (), {"doc": True})(), s.prompt_doc("summary", rec, "[p.1] 글", "받아쓴 글"))[1]
        self.assertIn("[참고]\n녹음 버튼 시각표 확인\n[참고 끝]\n", out)
        self.assertIn("문서에서 나온 말이 아닙니다", out)


class Clean(unittest.TestCase):
    def test_good(self):
        for raw, want in (("화분 구입 계획", "화분 구입 계획"), ("\"화분 구입 계획.\"\n", "화분 구입 계획"), ("**제목: 화분 구입 계획**", "화분 구입 계획"),
                          ("# 화분 구입 [00:12]", "화분 구입"), ("화분 회의.m4a", "화분 회의"), ("AI 도입 계획과 개요", "AI 도입 계획과 개요"),
                          ("가" * 30, "가" * 30)):
            self.assertEqual(s.clean_title(raw), want, raw)

    def test_bad(self):
        for raw in ("", "  \n", "가" * 31, "화분 구입\n창고 정리", "제목:", "죄송하지만 지을 수 없습니다", "화분을 새로 사기로 했습니다.", "화분을 사요",
                    "무엇을 할까?", "회의록", "요약", "Meeting notes", "...", "가"):
            self.assertEqual(s.clean_title(raw), "", raw)


class Rule(unittest.TestCase):
    def test_who_named_it(self):
        def auto(**kw):
            return s.is_auto_title(kw)
        self.assertTrue(auto(title="화분 회의", filename="화분 회의.m4a"))                 # 예전 기록: 파일 이름 그대로
        self.assertFalse(auto(title="봄 화분", filename="화분 회의.m4a"))                   # 예전 기록: 고친 제목
        self.assertFalse(auto(title="", filename="화분 회의.m4a"))
        self.assertFalse(auto(title="화분 회의", filename=""))
        self.assertTrue(auto(title="2026-12-22 녹음", filename="2026-12-22 녹음.webm"))     # 예전 마이크 녹음: 채워 둔 제목 그대로
        self.assertFalse(auto(title="화분 회의", filename="화분 회의.webm"))                # 예전 마이크 녹음: 적은 제목일 수 있다
        self.assertTrue(auto(title="화분 회의", filename="화분 회의.webm", title_by="auto"))
        self.assertFalse(auto(title="화분 회의", filename="화분 회의.m4a", title_by="user"))
        self.assertFalse(auto(title="화분 회의", filename="화분 회의.m4a", title_by="ai"))
        self.assertTrue(auto(title="v1.2 안내", filename="v1.2 안내.pdf", source="doc"))
        self.assertFalse(auto(title="안내", filename="v1.2 안내.pdf", source="doc"))

    def test_new_records(self):
        job = s.Job("화분.m4a", Path("/nonexistent"), "ko", "fast")
        job.segments = [{"start": 0, "end": 1, "text": "가"}]
        self.assertEqual(s.new_record(job)["title_by"], "auto")
        job.titled = True
        self.assertEqual(s.new_record(job)["title_by"], "user")
        pages = [(1, "본문 글입니다.")]
        self.assertEqual(s.new_doc_record("안내", pages, "", "안내.pdf")["title_by"], "auto")
        self.assertEqual(s.new_doc_record("내가 적은 이름", pages, "", "안내.pdf")["title_by"], "user")


class Auto(unittest.TestCase):
    """auto_title 만 따로: ai_chat 을 바꿔 끼워 답을 정한다."""
    def run_auto(self, reply, during=None, **kw):
        kw.setdefault("title_due", True)
        rid = make_record(docs={"summary": {"text": "## 한눈에 보기\n- 화분 받침을 새로 산다 [00:01]", "made": 1}}, **kw)
        job = s.AiJob(rid, ["summary"], "m")
        self.prompts = []

        def chat(_job, prompt, max_tokens, live=True):
            self.prompts.append(prompt)
            if during:
                during(rid)
            if isinstance(reply, Exception):
                raise reply
            return reply
        real, s.ai_chat = s.ai_chat, chat
        try:
            s.auto_title(job)
        finally:
            s.ai_chat = real
        return s.load_record(rid)

    def test_named_once_with_the_old_title_kept(self):
        r = self.run_auto("화분 받침 구입")
        self.assertEqual((r["title"], r["title_by"], r["title_auto_from"]), ("화분 받침 구입", "ai", "화분 회의"))
        self.assertNotIn("title_due", r)
        self.assertNotIn("[00:01]", self.prompts[0])
        self.assertEqual(self.run_auto("다른 제목", title_due=False)["title"], "화분 회의")
        self.assertEqual(self.prompts, [])

    def test_bad_answers_and_failures_leave_the_title(self):
        for reply in ("", "가" * 40, "하나 둘\n셋 넷", "지을 수 없습니다", s.UserError("x"), RuntimeError("x"), s.Cancelled()):
            r = self.run_auto(reply)
            self.assertEqual((r["title"], r["title_by"]), ("화분 회의", "auto"), reply)
            self.assertNotIn("title_auto_from", r)

    def test_user_titles_are_not_touched(self):
        self.assertEqual(self.run_auto("새 이름", title_by="user")["title"], "화분 회의")
        self.assertEqual(self.prompts, [])
        self.assertEqual(self.run_auto("새 이름", title="직접 적은 제목", title_by=None)["title"], "직접 적은 제목")
        self.assertEqual(self.prompts, [])

        def rename(rid):      # 짓는 사이에 사용자가 고쳤다
            s.update_record(rid, lambda r: (r.__setitem__("title", "방금 고침"), s.title_by_user(r)))
        r = self.run_auto("새 이름", during=rename)
        self.assertEqual((r["title"], r["title_by"]), ("방금 고침", "user"))

    def test_first_document_only(self):
        rec = {"docs": {"tasks": {"text": "가", "made": 1}, "minutes": {"text": "손으로 적음"}}}
        s.set_doc(rec, "summary", {"text": "가", "made": 2})
        self.assertTrue(rec.pop("title_due"))
        s.set_doc(rec, "minutes", {"text": "가", "made": 3})
        s.set_doc(rec, "summary", {"text": "가", "made": 4})
        self.assertNotIn("title_due", rec)
        rec = {}
        s.set_doc(rec, "tasks", {"text": "가", "made": 2})
        self.assertNotIn("title_due", rec)

    def test_minutes_source_skips_the_form_lines(self):
        rec = {"docs": {"minutes": {"text": "# 회의록\n- 회의명: 화분.m4a\n- 일시: 2026-12-22\n- 참석자: 없음\n## 안건\n1. 화분 받침 [00:01]"}}}
        self.assertEqual(s.title_source(rec), "## 안건\n1. 화분 받침")
        self.assertEqual(s.title_source({"docs": {}}), "")


def free_port():
    with socket.socket() as k:
        k.bind(("127.0.0.1", 0))
        return k.getsockname()[1]


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = TMP / "srv"
        (cls.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, cls.dir / "Sorigul" / "app" / name)
        cls.recs = cls.dir / "Sorigul" / "기록"
        port, oport = free_port(), free_port()
        cls.base, cls.ol = "http://127.0.0.1:%d" % port, "http://127.0.0.1:%d" % oport
        cls.stub = subprocess.Popen([sys.executable, str(ROOT / "stub" / "fake_ollama.py"), str(oport), "gemma3:4b"],
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        env = dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA=cls.ol)
        cls.out = open(cls.dir / "server.out", "w")
        cls.proc = subprocess.Popen([sys.executable, str(cls.dir / "Sorigul" / "app" / "sorigul.py"), "--no-browser", "--port", str(port)],
                                    env=env, stdout=cls.out, stderr=subprocess.STDOUT)
        for _ in range(150):
            try:
                if cls.call("GET", "/api/state?ai=1")[1]["ai"]["running"]:
                    return
            except Exception:
                pass
            time.sleep(0.1)
        raise RuntimeError("server did not start")

    @classmethod
    def tearDownClass(cls):
        for p in (cls.proc, cls.stub):
            p.terminate()
            p.wait(timeout=10)
        cls.out.close()

    @classmethod
    def call(cls, method, path, body=None, base=None):
        data = None if method == "GET" else body if isinstance(body, bytes) else json.dumps(body or {}).encode("utf-8")
        req = urllib.request.Request((base or cls.base) + path, data=data, method=method, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def rec(self, rid):
        return self.call("GET", "/api/record?id=" + rid)[1]

    def wait(self):
        for _ in range(300):
            j = self.call("GET", "/api/state")[1]["ai_job"]
            if j and j["status"] in ("done", "error", "cancelled"):
                return j
            time.sleep(0.05)
        self.fail("ai job did not end")

    def make(self, rid, kinds="summary", form=""):
        """AI 일을 하나 하고 (끝난 일, 그동안의 AI 부탁 목록)을 돌려준다."""
        n = len(self.call("GET", "/__log", base=self.ol)[1])
        code, j = self.call("POST", "/api/ai/start?id=%s&kinds=%s&model=gemma3:4b%s" % (rid, kinds, "&form=" + form if form else ""))
        self.assertEqual(code, 200, j)
        job = self.wait()
        return job, self.call("GET", "/__log", base=self.ol)[1][n:]

    def test_memo_reaches_short_prompts(self):
        self.call("POST", "/api/settings", {"summary_heads": ["배운 것", "빈 칸"]})
        rid = make_record(self.recs, memo=MEMO, title_by="user")
        job, log = self.make(rid, "summary,minutes,tasks")
        self.assertEqual((job["status"], [x["memo"] for x in log]), ("done", [MEMO] * 3))
        for form in ("lecture", "interview", "call", "custom"):
            self.assertEqual([x["memo"] for x in self.make(rid, "summary", form)[1]], [MEMO], form)
        self.call("POST", "/api/record/save?id=" + rid, {"memo": "나" * 5000})
        self.assertEqual([x["memo"] for x in self.make(rid)[1]], ["나" * 1500])
        self.call("POST", "/api/record/save?id=" + rid, {"memo": ""})
        self.assertEqual([x["memo"] for x in self.make(rid)[1]], [""])

    def test_memo_change_redoes_the_digest_of_a_long_script(self):
        long = "\n\n".join("[%02d:%02d] 화분 받침과 창고 이야기를 %d번째로 길게 나누었습니다. 화분은 스무 개를 삽니다." % (i // 6, i % 6 * 10, i) for i in range(120))
        rid = make_record(self.recs, script=long, title_by="user")
        self.assertGreater(len(long), s.AI_DIRECT_MAX)
        first = self.make(rid, "minutes")[1]
        self.assertFalse(any(x["memo"] for x in first))
        again = self.make(rid, "minutes")[1]
        self.assertLess(len(again), len(first))              # 읽어 둔 것을 그대로 쓴다
        self.call("POST", "/api/record/save?id=" + rid, {"memo": MEMO})
        got = self.make(rid, "minutes")[1]
        self.assertTrue(any(x["memo"] == MEMO and x["head"].startswith("회의를 받아쓴 글에서 차례대로 뽑은 메모의 일부") for x in got), got)
        self.assertFalse(any(x["head"].startswith("녹음을 받아쓴 글의 일부") for x in got))      # 받아쓴 글은 다시 읽히지 않는다

    def test_auto_title_flow(self):
        rid = make_record(self.recs)
        self.assertFalse(self.rec(rid)["title_ai"])
        job, log = self.make(rid)
        self.assertEqual((job["status"], job["done_kinds"], [x["title"] for x in log]), ("done", ["summary"], [False, True]))
        r = self.rec(rid)
        self.assertEqual((r["title"], r["title_ai"], r["title_auto_from"]), (AI_TITLE, True, "화분 회의"))
        self.assertTrue(r["docs"]["summary"]["text"])
        self.assertFalse(any(x["title"] for x in self.make(rid, "summary,minutes")[1]))      # 두 번 짓지 않는다
        code, j = self.call("POST", "/api/record/title/restore?id=" + rid)
        self.assertEqual((code, j["title"], j["brief"]["title"]), (200, "화분 회의", "화분 회의"))
        self.assertEqual(self.call("POST", "/api/record/title/restore?id=" + rid)[0], 409)
        self.assertEqual(self.call("POST", "/api/record/title/restore?id=20200101-000000-ffffff")[0], 404)
        self.assertFalse(any(x["title"] for x in self.make(rid)[1]))
        self.assertEqual((self.rec(rid)["title"], self.rec(rid)["title_ai"]), ("화분 회의", False))

    def test_minutes_first_and_tasks_only(self):
        rid = make_record(self.recs)
        self.assertFalse(any(x["title"] for x in self.make(rid, "tasks")[1]))
        self.make(rid, "minutes")
        self.assertEqual(self.rec(rid)["title"], AI_TITLE)
        rid = make_record(self.recs)
        log = self.make(rid, "summary,minutes,tasks")[1]
        self.assertEqual([x["title"] for x in log], [False, False, False, True])

    def test_setting_off(self):
        self.assertIs(self.call("GET", "/api/settings")[1]["ai_title"], True)
        self.assertEqual(self.call("POST", "/api/settings", {"ai_title": "no"})[0], 400)
        self.assertIs(self.call("POST", "/api/settings", {"ai_title": False})[1]["ai_title"], False)
        try:
            rid = make_record(self.recs)
            self.assertFalse(any(x["title"] for x in self.make(rid)[1]))
            self.assertEqual(self.rec(rid)["title"], "화분 회의")
            self.assertEqual(self.make(rid, "title")[0]["status"], "done")       # 직접 누르면 설정과 상관없이 짓는다
            self.assertEqual(self.rec(rid)["title"], AI_TITLE)
        finally:
            self.call("POST", "/api/settings", {"ai_title": True})

    def test_renamed_and_imported_are_kept(self):
        rid = make_record(self.recs)
        self.call("POST", "/api/record/save?id=" + rid, {"title": "봄 화분"})
        self.assertFalse(any(x["title"] for x in self.make(rid)[1]))
        self.assertEqual(self.rec(rid)["title"], "봄 화분")
        # 같은 제목을 다시 보낸 것은 고친 것이 아니다. 다른 칸을 고쳐도 마찬가지
        rid = make_record(self.recs)
        self.call("POST", "/api/record/save?id=" + rid, {"title": "화분 회의", "people": "이서연"})
        data = self.call("GET", "/api/record/export?id=" + rid)[1]
        self.make(rid)
        self.assertEqual(self.rec(rid)["title"], AI_TITLE)
        # AI가 지은 제목을 고치면 사용자가 지은 제목이 된다
        self.call("POST", "/api/record/save?id=" + rid, {"title": "내 제목"})
        self.assertFalse(self.rec(rid)["title_ai"])
        got = self.call("POST", "/api/record/import", data)[1]
        self.make(got["id"])
        self.assertEqual(self.rec(got["id"])["title"], "화분 회의")

    def test_manual(self):
        rid = make_record(self.recs, title="봄 화분", title_by="user")
        self.assertEqual(self.call("POST", "/api/ai/start?id=" + rid + "&kinds=title")[0], 409)     # 요약이 없다
        self.make(rid)
        job, log = self.make(rid, "title")
        self.assertEqual((job["status"], job["kinds"], job["text"], len(log)), ("done", ["title"], AI_TITLE, 1))
        r = self.rec(rid)
        self.assertEqual((r["title"], r["title_ai"], r["title_auto_from"]), (AI_TITLE, True, "봄 화분"))
        self.make(rid, "title")
        self.assertEqual(self.rec(rid)["title_auto_from"], "봄 화분")
        self.call("POST", "/api/record/title/restore?id=" + rid)
        for bad in ("빈 제목", "긴 제목", "여러 줄 제목"):
            self.call("POST", "/api/record/save?id=" + rid, {"docs": {"summary": "## 한눈에 보기\n- %s 이야기" % bad}})
            job, _ = self.make(rid, "title")
            self.assertEqual(job["status"], "error", bad)
            self.assertTrue(job["error"])
            self.assertEqual((self.rec(rid)["title"], self.rec(rid)["title_ai"]), ("봄 화분", False), bad)

    def test_documents(self):
        pages = [{"n": 1, "text": "화단 가꾸기 안내입니다. 씨앗은 3월 둘째 주에 뿌립니다. 물은 아침에 줍니다."}]
        for name, want in (("화단 안내", AI_TITLE), ("내가 적은 이름", "내가 적은 이름")):
            code, j = self.call("POST", "/api/doc/start", {"name": name, "filename": "화단 안내.pdf", "pages": pages, "auto": "summary"})
            self.assertEqual((code, j["ai"]), (200, True), j)
            self.assertEqual(self.wait()["status"], "done")
            self.assertEqual(self.rec(j["id"])["title"], want)

    def test_typed_mic_title(self):
        audio = (ROOT / "t" / "short.mp3").read_bytes()
        for titled, by in (("", "auto"), ("&titled=1", "user")):
            code, j = self.call("POST", "/api/start?name=%s&quality=fast%s" % (urllib.parse.quote("화분.webm"), titled), audio)
            self.assertEqual(code, 200, j)
            for _ in range(300):
                job = self.call("GET", "/api/state")[1]["job"]
                if job and job["status"] in ("done", "error"):
                    break
                time.sleep(0.1)
            self.assertEqual(job["status"], "done", job)
            saved = json.loads((self.recs / (job["record_id"] + ".json")).read_text(encoding="utf-8"))
            self.assertEqual((saved["title"], saved["title_by"]), ("화분", by))
            self.call("POST", "/api/reset")


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
