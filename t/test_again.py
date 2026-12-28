# -*- coding: utf-8 -*-
"""이미 받아쓴 기록을 다시 받아쓰기(/api/start 의 again) 시험: 받아쓴 글만 바뀌고 제목·폴더·메모 같은 것은 그대로인지, 이전에 받아쓴 글이
글자 하나 다르지 않게 돌아오는지, 책갈피를 새 문단에 맞추는지, 만들어 둔 글을 지우지 않고 예전 글로 만든 것이라고 알리는지,
멈추거나 실패하거나 서버가 갑자기 꺼지면 기록이 그대로인지(그리고 다시 물어보는지), 녹음을 보관하지 않은 기록은 거절하는지.

가짜 Whisper·가짜 화자 분리·가짜 Ollama 를 쓴다. 이름과 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_again.py   (끝에 "RESULT: n passed, m failed")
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
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-again-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"):
    os.environ.pop(k, None)
os.environ["no_proxy"] = "*"
os.environ["SORIGUL_FAKE"] = "1"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

RECS, WORK = TMP / "Sorigul" / "기록", TMP / "Sorigul" / "runtime" / "work"
NOTE = RECS / "_unfinished.json"
KINDS = ("summary", "minutes", "tasks")


def wav(sec):
    f = io.BytesIO()
    with wave.open(f, "wb") as w:
        w.setparams((1, 2, 8000, 0, "NONE", ""))
        w.writeframes(b"\x00\x08\x00\xf8" * (sec * 4000))
    return f.getvalue()


SOUND, LONG = wav(30), wav(180)         # 가짜 Whisper 로 1초쯤, 9초쯤 걸린다


def free_port():
    with socket.socket() as so:
        so.bind(("127.0.0.1", 0))
        return so.getsockname()[1]


def seg(start, end, text, who=None):
    return dict({"start": start, "end": end, "text": text}, **({"speaker": who} if who else {}))


class Pure(unittest.TestCase):
    """기록 하나를 바꾸고 되돌리는 함수들."""

    def rec(self):
        old = [seg(0, 4, "첫 문단입니다."), seg(10, 14, "둘째 문단입니다."), seg(20, 26, "셋째 문단입니다.")]
        return {"id": "20261226-101010-abcdef", "title": "화분 회의", "segments": old, "script": s.to_text(old, timestamps=True), "duration": 30.0,
                "lang": "ko", "quality": "fast", "engine": "whisper", "marks": [10, 20], "asks": [{"q": "가", "a": "나"}],
                "docs": {"summary": {"text": "요약", "made": 5, "src": "0" * 16}, "minutes": {"text": "직접 적은 회의록"}}}

    def test_swap_and_back_is_exact(self):
        rec = self.rec()
        first = {k: json.loads(json.dumps(rec[k])) for k in s.VERSION_KEYS if k in rec}
        new = [seg(0, 6, "New words here.", 1), seg(12, 22, "Second part.", 2)]
        s.swap_transcript(rec, {"segments": new, "script": "새 글", "duration": 30.0, "lang": "en", "quality": "accurate", "engine": "whisper",
                                "spk_names": {"1": "하늘"}, "ver": "ab12"})
        self.assertEqual((rec["script"], rec["lang"], rec["ver"], rec["title"]), ("새 글", "en", "ab12", "화분 회의"))
        self.assertNotIn("marks", rec)                      # 새 글의 책갈피는 replace_transcript 가 따로 넣는다
        self.assertEqual({k: v for k, v in rec["prev"].items() if k != "kept"}, first)
        self.assertTrue(s.doc_stale(rec, rec["docs"]["summary"]))
        self.assertFalse(s.doc_stale(rec, rec["docs"]["minutes"]))      # 사람이 적은 글은 받아쓴 글로 만든 것이 아니다
        second = {k: json.loads(json.dumps(rec[k])) for k in s.VERSION_KEYS if k in rec}
        s.swap_transcript(rec, rec["prev"])
        self.assertEqual({k: rec[k] for k in s.VERSION_KEYS if k in rec}, first)
        self.assertEqual({k: v for k, v in rec["prev"].items() if k != "kept"}, second)
        self.assertFalse(s.doc_stale(rec, rec["docs"]["summary"]))
        self.assertFalse(any(k in rec for k in ("spk_names", "ver")))

    def test_same_words_do_not_make_documents_old(self):
        rec = self.rec()
        rec["docs"]["summary"].pop("src")
        s.swap_transcript(rec, dict({k: rec[k] for k in ("segments", "script", "duration", "lang")}, ver="ab12"))
        self.assertFalse(s.doc_stale(rec, rec["docs"]["summary"]))
        rec["script"] += "\n\n[00:28] 한 줄 더."
        self.assertTrue(s.doc_stale(rec, rec["docs"]["summary"]))

    def test_marks_go_to_the_paragraph_being_spoken(self):
        rec = self.rec()
        self.assertEqual(s.again_marks(rec, [seg(0, 9, "가"), seg(12, 30, "나")]), [12])          # 10초: 쉬는 때라 곧 시작하는 문단, 20초: 말하고 있던 문단
        self.assertEqual(s.again_marks(rec, [seg(0, 9.5, "가"), seg(9.6, 12, "나")]), [0])         # 한 문단으로 합쳐지면 책갈피도 하나
        self.assertEqual(s.again_marks(rec, [seg(0, 4, "가"), seg(10, 14, "나"), seg(20, 26, "다")]), [10, 20])
        self.assertEqual(s.again_marks(dict(rec, marks=[]), [seg(0, 9, "가")]), [])
        # ‘문단마다 시간 표시’를 꺼 둔 기록을 다시 받아써도 책갈피는 제 문단을 찾아간다
        self.assertEqual(s.again_marks(dict(rec, script=s.to_text(rec["segments"])), [seg(0, 9, "가"), seg(12, 30, "나")]), [12])

    def test_nothing_heard_does_not_wipe_the_record(self):
        s.RECORDS_DIR.mkdir(parents=True, exist_ok=True)
        rec = dict(self.rec(), created=1.0)
        s.save_record(rec)
        for segs in ([], [seg(0, 3, "  ")]):
            job = s.Job("화분 회의.wav", Path("/nonexistent"), "ja", "fast", again=rec["id"])
            job.segments = segs
            with self.assertRaises(s.UserError):
                s.replace_transcript(job)
            self.assertEqual(s.load_record(rec["id"])["script"], rec["script"])
        self.assertNotIn("prev", s.load_record(rec["id"]))

    def test_view_and_export_do_not_carry_the_kept_text(self):
        rec = self.rec()
        s.swap_transcript(rec, {"segments": [], "script": "새 글", "ver": "ab12"})
        v = s.record_view(dict(rec, created=1.0))
        self.assertEqual({k: v["prev"][k] for k in ("undone", "speakers", "lang", "quality", "engine")},
                         {"undone": False, "speakers": 0, "lang": "ko", "quality": "fast", "engine": "whisper"})
        self.assertNotIn("둘째 문단", json.dumps(v, ensure_ascii=False))
        self.assertEqual((v["docs"]["summary"]["stale"], "ver" in v["docs"]["summary"], "stale" in v["docs"]["minutes"]), (True, False, False))
        self.assertEqual((v["asks"][0]["stale"], "ver" in v["asks"][0]), (True, False))
        self.assertIsNone(s.record_view(dict(self.rec(), created=1.0))["prev"])

    def test_a_conversation_says_which_answers_are_old(self):
        """묻기 판의 대화에서도 다시 받아쓰기 전의 글로 쓴 답에 표시가 붙고, 되돌리면 없어진다."""
        shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
        rec = dict(self.rec(), created=1.0)
        s.save_record(rec)
        items = lambda: [x for c in s.chat_entries().values() for x in c if x.get("rid") == rec["id"]]
        self.assertEqual([("stale" in x, "ver" in x) for x in items()], [(False, False)])
        s.update_record(rec["id"], lambda r: s.swap_transcript(r, {"segments": [], "script": "새 글", "ver": "ab12"}))
        self.assertEqual([(x.get("stale"), "ver" in x) for x in items()], [(True, False)])
        s.update_record(rec["id"], lambda r: s.swap_transcript(r, r["prev"]))
        self.assertEqual([("stale" in x, "ver" in x) for x in items()], [(False, False)])


class Again(unittest.TestCase):
    proc = None

    @classmethod
    def setUpClass(cls):
        cls.oport = free_port()
        cls.stub = subprocess.Popen([sys.executable, "-B", str(ROOT / "stub" / "fake_ollama.py"), str(cls.oport), "gemma3:4b"],
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    @classmethod
    def tearDownClass(cls):
        cls.stub.terminate()
        cls.stub.wait()

    def up(self):
        port = free_port()
        type(self).base = "http://127.0.0.1:%d" % port
        type(self).proc = subprocess.Popen([sys.executable, "-B", str(APP / "sorigul.py"), "--no-browser", "--port", str(port)],
                                           env=dict(os.environ, SORIGUL_FAKE_SPEAKERS="ready", SORIGUL_FAKE_COHERE="1",
                                                    SORIGUL_OLLAMA="http://127.0.0.1:%d" % self.oport),
                                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                if self.call("/api/ping")[0] == 200:
                    return
            except OSError:
                time.sleep(0.1)
        self.fail("server did not start")

    def down(self):
        if self.proc is not None:
            self.proc.kill()        # 창을 닫는 것이 아니라 갑자기 꺼진 것처럼
            self.proc.wait()
            type(self).proc = None

    def setUp(self):
        shutil.rmtree(TMP / "Sorigul" / "runtime", ignore_errors=True)
        shutil.rmtree(RECS, ignore_errors=True)
        self.up()

    def tearDown(self):
        self.down()

    def call(self, path, body=None):
        req = urllib.request.Request(self.base + path, data=body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode("utf-8"),
                                     method="GET" if body is None else "POST")
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def ok(self, path, body=b""):
        code, r = self.call(path, body)
        self.assertEqual(code, 200, r)
        return r

    def wait(self, *states):
        for _ in range(400):
            j = self.call("/api/state")[1]["job"]
            if j["status"] in states:
                return j
            time.sleep(0.05)
        self.fail("job stuck: %s" % j["status"])

    def first(self, body=SOUND, **q):
        """받아쓴 기록 하나를 만든다."""
        self.ok("/api/start?" + urllib.parse.urlencode(dict({"name": "화분 회의.wav", "quality": "fast"}, **q)), body)
        return self.wait("done")["record_id"]

    def again(self, rid, **q):
        return self.call("/api/start?" + urllib.parse.urlencode(dict({"again": rid}, **q)), b"")

    def rec(self, rid):
        return self.call("/api/record?id=" + rid)[1]

    def on_disk(self, rid):
        return json.loads((RECS / (rid + ".json")).read_text(encoding="utf-8"))

    def write_docs(self, rid):
        self.ok("/api/ai/start?id=%s&kinds=summary,minutes,tasks&model=gemma3:4b" % rid)
        for _ in range(400):
            j = self.call("/api/state?ai=1")[1]["ai_job"]
            if j["status"] in ("done", "error", "cancelled"):
                break
            time.sleep(0.05)
        self.assertEqual(j["status"], "done", j)
        self.ok("/api/ai/reset")

    def dress(self, rid):
        """기록에 제목·폴더·메모·책갈피·고친 글을 넣는다. 고친 스크립트를 돌려준다."""
        self.ok("/api/folders", {"folders": ["회사"]})
        script = self.rec(rid)["script"].replace("시험 문장 2번입니다.", "분갈이는 봄에 하기로 했습니다.", 1)
        marks = [m for m in s.script_starts(script)][-1:]
        self.ok("/api/record/save?id=" + rid, {"title": "화분 고르기", "memo": "흙은 따로 산다", "people": "이하늘, 박바다", "folder": "회사", "star": True,
                                               "date": "2026-12-24", "script": script, "marks": marks})
        return script

    def test_replaces_the_script_and_keeps_the_rest(self):
        rid = self.first(terms="달빛보드")
        script = self.dress(rid)
        self.write_docs(rid)
        self.assertEqual(self.call("/api/ask", {"id": rid, "q": "시험 문장이 무엇인가요?"})[0], 200)
        for _ in range(200):
            if self.call("/api/state?ai=1")[1]["ai_job"]["status"] == "done":
                break
            time.sleep(0.05)
        self.ok("/api/ai/reset")
        before, disk = self.rec(rid), self.on_disk(rid)
        self.assertEqual((before["prev"], before["has_audio"], len(before["asks"])), (None, True, 1))
        self.assertFalse(any("stale" in before["docs"][k] for k in KINDS))
        sound = (RECS / disk["audio"]).read_bytes()

        code, r = self.again(rid, lang="en", quality="accurate", speakers="2", level="1", title="무시할 제목", folder="", memo="무시", auto="summary")
        self.assertEqual(code, 200, r)
        j = self.call("/api/state")[1]["job"]
        self.assertEqual((j["again"], j["filename"], j["lang"], j["quality"], j["level"], j["terms"], j["auto"]), (rid, "화분 고르기", "en", "accurate", True, 1, "none"))
        self.assertEqual(self.rec(rid)["script"], script)       # 다 받아쓸 때까지는 그대로
        j = self.wait("done", "error")
        self.assertEqual((j["status"], j["record_id"]), ("done", rid))

        after = self.rec(rid)
        self.assertEqual(len(self.call("/api/records")[1]["records"]), 1)
        for k in ("id", "title", "filename", "created", "date", "people", "folder", "star", "memo", "has_audio", "doc_lang"):
            self.assertEqual(after[k], before[k], k)
        self.assertEqual((RECS / self.on_disk(rid)["audio"]).read_bytes(), sound)
        self.assertNotIn("분갈이", after["script"])
        self.assertIn("참석자 1: ", after["script"])
        self.assertEqual((after["lang"], after["quality"], after["level"], after["speakers"]), ("en", "accurate", True, 2))
        # 만들어 둔 글은 그대로 있고, 예전 글로 만든 것이라고 알린다
        for k in KINDS:
            self.assertEqual((after["docs"][k]["text"], after["docs"][k]["stale"]), (before["docs"][k]["text"], True), k)
        self.assertTrue(after["asks"][0]["stale"])
        # 이전 글은 화면에 보낼 것만 알린다
        self.assertEqual({k: after["prev"][k] for k in ("undone", "speakers", "lang", "quality", "engine")},
                         {"undone": False, "speakers": 0, "lang": "ko", "quality": "fast", "engine": "whisper"})
        self.assertFalse(NOTE.exists())
        self.assertEqual(sorted(p.name for p in WORK.iterdir()) if WORK.exists() else [], [])

        # 요약을 새로 만들면 그 글만 새것이 된다
        self.ok("/api/ai/start?id=%s&kinds=summary&model=gemma3:4b" % rid)
        for _ in range(400):
            if self.call("/api/state?ai=1")[1]["ai_job"]["status"] == "done":
                break
            time.sleep(0.05)
        self.ok("/api/ai/reset")
        docs = self.rec(rid)["docs"]
        self.assertEqual(["stale" in docs[k] for k in KINDS], [False, True, True])

        # 되돌리면 글자 하나 다르지 않다. 한 번 더 누르면 다시 받아쓴 글이다
        second = self.on_disk(rid)
        v = self.ok("/api/record/again/undo?id=" + rid)
        self.assertEqual((v["script"], v["prev"]["undone"], v["marks"], v["speakers"]), (script, True, before["marks"], 0))
        now = self.on_disk(rid)
        for k in s.VERSION_KEYS:
            self.assertEqual(now.get(k), disk.get(k), k)
        self.assertEqual(["stale" in v["docs"][k] for k in KINDS], [True, False, False])
        v = self.ok("/api/record/again/undo?id=" + rid)
        now = self.on_disk(rid)
        for k in s.VERSION_KEYS:
            self.assertEqual(now.get(k), second.get(k), k)
        self.assertEqual((v["prev"]["undone"], v["script"]), (False, after["script"]))
        # 치우면 되돌릴 것이 없다
        self.assertIsNone(self.ok("/api/record/again/drop?id=" + rid)["prev"])
        self.assertNotIn("prev", self.on_disk(rid))
        self.assertEqual(self.call("/api/record/again/undo?id=" + rid, b""), (400, {"error": s.PREV_NONE}))
        self.assertEqual(self.rec(rid)["script"], after["script"])

    def test_only_one_older_version_is_kept(self):
        rid = self.first()
        script = self.dress(rid)
        self.assertEqual(self.again(rid)[0], 200)
        self.wait("done")
        middle = self.rec(rid)["script"].replace("시험 문장 1번입니다.", "가운데 글입니다.", 1)
        self.ok("/api/record/save?id=" + rid, {"script": middle})
        self.assertEqual(self.again(rid, quality="accurate")[0], 200)
        self.wait("done")
        self.assertNotIn("분갈이", json.dumps(self.on_disk(rid), ensure_ascii=False))
        self.assertNotIn("prev", self.on_disk(rid)["prev"])
        self.assertEqual(self.ok("/api/record/again/undo?id=" + rid)["script"], middle)
        self.assertNotEqual(middle, script)

    def test_bookmarks_are_moved_by_time(self):
        rid = self.first(LONG, marks="3,60,170")
        self.assertEqual(len(self.rec(rid)["marks"]), 3)
        self.assertEqual(self.again(rid, speakers="2")[0], 200)       # 말한 사람이 바뀌는 곳에서도 문단이 나뉜다
        self.wait("done")
        rec = self.rec(rid)
        starts = s.script_starts(rec["script"])
        self.assertEqual(len(rec["marks"]), 3)
        self.assertTrue(all(any(abs(m - x) < 1 for x in starts) for m in rec["marks"]), (rec["marks"], starts))
        self.assertTrue(160 < rec["marks"][2] <= 170 and rec["marks"][0] <= 3, rec["marks"])

    def test_cancel_and_error_leave_the_record_untouched(self):
        rid = self.first(LONG)
        self.dress(rid)
        disk = (RECS / (rid + ".json")).read_bytes()
        name = self.on_disk(rid)["audio"]
        self.assertEqual(self.again(rid, lang="ja")[0], 200)
        self.wait("transcribing")
        self.ok("/api/cancel")
        self.wait("cancelled")
        self.assertEqual((RECS / (rid + ".json")).read_bytes(), disk)
        self.assertEqual((RECS / name).read_bytes(), LONG)
        time.sleep(0.2)
        self.assertEqual((NOTE.exists(), self.call("/api/unfinished")[1]["jobs"]), (False, []))
        (RECS / name).write_bytes(b"not a sound")
        self.assertEqual(self.again(rid)[0], 200)
        self.assertEqual(self.wait("done", "error")["status"], "error")
        self.assertEqual((RECS / (rid + ".json")).read_bytes(), disk)
        self.assertEqual((RECS / name).read_bytes(), b"not a sound")     # 보관한 파일은 어떤 때에도 지우지 않는다

    def test_cut_off_is_offered_again(self):
        rid = self.first(LONG)
        self.dress(rid)
        disk = (RECS / (rid + ".json")).read_bytes()
        self.assertEqual(self.again(rid, lang="en", quality="accurate", vocab="0", speakers="3")[0], 200)
        self.wait("transcribing")
        note = json.loads(NOTE.read_text(encoding="utf-8"))["jobs"]
        self.assertEqual((len(note), note[0]["file"], note[0]["q"]), (1, "", {"again": rid, "lang": "en", "quality": "accurate", "vocab": "0", "speakers": "3"}))
        # 받아쓰는 동안에는 이 기록을 지우거나 되돌리지 못한다
        self.assertEqual(self.call("/api/record/delete?id=" + rid, b"")[0], 409)
        self.assertEqual(self.call("/api/record/again/undo?id=" + rid, b"")[0], 409)
        self.assertEqual(self.again(rid)[0], 409)
        self.down()
        self.up()
        self.assertEqual((RECS / (rid + ".json")).read_bytes(), disk)
        got = self.call("/api/unfinished")[1]["jobs"]
        self.assertEqual([(x["again"], x["name"]) for x in got], [(rid, "화분 고르기")])
        r = self.ok("/api/unfinished/resume?id=" + got[0]["id"])
        j = self.call("/api/state")[1]["job"]
        self.assertEqual((j["id"], j["again"], j["lang"], j["quality"]), (r["id"], rid, "en", "accurate"))
        self.assertEqual(self.wait("done", "error")["record_id"], rid)
        rec = self.rec(rid)
        self.assertEqual((rec["lang"], rec["speakers"], rec["title"], bool(rec["prev"])), ("en", 3, "화분 고르기", True))
        time.sleep(0.2)
        self.assertEqual((NOTE.exists(), len(self.call("/api/records")[1]["records"])), (False, 1))

    def test_cut_off_then_given_up(self):
        rid = self.first(LONG)
        disk = (RECS / (rid + ".json")).read_bytes()
        self.again(rid)
        self.wait("transcribing")
        self.down()
        self.up()
        jid = self.call("/api/unfinished")[1]["jobs"][0]["id"]
        self.assertEqual(self.call("/api/unfinished/drop?id=" + jid, b""), (200, {"ok": True, "jobs": []}))
        self.assertEqual((RECS / (rid + ".json")).read_bytes(), disk)
        self.assertEqual((RECS / self.on_disk(rid)["audio"]).read_bytes(), LONG)
        # 끊긴 뒤에 그 기록을 지웠으면 묻지 않는다
        self.again(rid)
        self.wait("transcribing")
        self.down()
        self.up()
        self.ok("/api/record/delete?id=" + rid)
        self.assertEqual(self.call("/api/unfinished")[1]["jobs"], [])

    def test_refusals(self):
        self.assertEqual(self.again("20260101-000000-abcdef")[0], 404)
        self.assertEqual(self.again("../../app/sorigul")[0], 404)
        self.assertEqual(self.call("/api/record/again/undo?id=20260101-000000-abcdef", b"")[0], 404)
        self.ok("/api/settings", {"keep_audio": False})
        rid = self.first()
        self.assertFalse(self.rec(rid)["has_audio"])
        code, r = self.again(rid)
        self.assertEqual((code, r["error"]), (400, "보관한 녹음 파일이 없어서 다시 받아쓸 수 없어요."))
        doc = self.ok("/api/doc/start", {"name": "안내문", "filename": "안내문.txt", "pages": [{"n": 1, "text": "봄에는 분갈이를 합니다. 흙은 넉넉히 준비합니다."}], "auto": "none"})
        code, r = self.again(doc["id"])
        self.assertEqual((code, r["error"]), (400, "문서는 다시 받아쓸 수 없어요."))
        self.assertEqual(self.again(rid, quality="best")[0], 400)

    def test_the_kept_text_never_leaves_in_a_file(self):
        rid = self.first()
        self.dress(rid)
        self.again(rid, speakers="2")
        self.wait("done")
        with urllib.request.urlopen(self.base + "/api/record/export?id=" + rid, timeout=20) as r:
            text = r.read().decode("utf-8")
        self.assertNotIn("분갈이", text)
        self.assertNotIn('"prev"', text)


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
