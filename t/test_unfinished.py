# -*- coding: utf-8 -*-
"""끝내지 못한 받아쓰기 시험: 받아쓰는 중에 서버를 강제로 끄고 다시 켜서, 적어 둔 것이 남는지, 같은 선택지로 다시 시작하는지, 그만두면 치워지는지,
잘 끝나거나 멈추거나 실패한 일은 아무것도 남기지 않는지. '작은 소리 키우기' 선택지(level)가 작업과 기록에 남는지도 본다.

가짜 Whisper(SORIGUL_FAKE=1)를 쓴다. 이름과 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_unfinished.py   (끝에 "RESULT: n passed, m failed")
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-unfinished-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"):
    os.environ.pop(k, None)
os.environ["no_proxy"] = "*"
RECS, WORK = TMP / "Sorigul" / "기록", TMP / "Sorigul" / "runtime" / "work"
NOTE = RECS / "_unfinished.json"
SHORT = (ROOT / "t" / "short.mp3").read_bytes()


def wav(sec):
    f = io.BytesIO()
    with wave.open(f, "wb") as w:
        w.setparams((1, 2, 8000, 0, "NONE", ""))
        w.writeframes(b"\x00\x08\x00\xf8" * (sec * 4000))
    return f.getvalue()


LONG = wav(180)         # 가짜 Whisper 로 9초쯤 걸린다


class Unfinished(unittest.TestCase):
    proc = None

    def up(self):
        with socket.socket() as so:
            so.bind(("127.0.0.1", 0))
            port = so.getsockname()[1]
        type(self).base = "http://127.0.0.1:%d" % port
        type(self).proc = subprocess.Popen([sys.executable, "-B", str(APP / "sorigul.py"), "--no-browser", "--port", str(port)],
                                           env=dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:9"),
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

    def start(self, body=LONG, **q):
        return self.call("/api/start?" + urllib.parse.urlencode(dict({"name": "화분 회의.wav", "quality": "fast"}, **q)), body)

    def job(self):
        return self.call("/api/state")[1]["job"]

    def wait(self, *states):
        for _ in range(300):
            j = self.job()
            if j["status"] in states:
                return j
            time.sleep(0.05)
        self.fail("job stuck: %s" % j["status"])

    def jobs(self):
        return self.call("/api/unfinished")[1]["jobs"]

    def works(self):
        return sorted(p.name for p in WORK.iterdir()) if WORK.exists() else []

    def cut_off(self, **q):
        """받아쓰는 중에 꺼졌다가 다시 켜진다."""
        code, r = self.start(**q)
        self.assertEqual(code, 200, r)
        self.wait("transcribing")
        self.down()
        self.up()
        return r["id"]

    def clean(self):
        time.sleep(0.2)
        self.assertFalse(NOTE.exists())
        self.assertEqual((self.jobs(), self.works()), ([], []))

    def test_note_then_resume_with_the_same_options(self):
        self.call("/api/folders", {"folders": ["회사"]})
        self.call("/api/vocab", {"words": ["소리글"]})
        q = dict(folder="회사", vocab="1", memo="첫 줄 & 둘째=줄\n끝", terms="달빛보드\n초록상사", title="화분 고르기", people="이하늘", level="1", lang="en",
                 auto="summary", form="lecture", doc_lang="en")
        self.start(**q)
        self.wait("transcribing")
        note = json.loads(NOTE.read_text(encoding="utf-8"))["jobs"]
        self.assertEqual((len(note), note[0]["name"], note[0]["size"], note[0]["q"]), (1, "화분 회의.wav", len(LONG), dict(q, quality="fast")))
        self.assertEqual(self.jobs(), [])           # 도는 동안에는 끊긴 일이 아니다
        self.assertEqual(self.call("/api/unfinished/drop?id=" + note[0]["id"], b"")[0], 409)
        self.down()
        self.assertEqual(self.works(), [note[0]["file"]])
        self.up()
        self.assertIsNone(self.job())               # 스스로 시작하지 않는다
        got = self.jobs()
        self.assertEqual([(x["id"], x["name"]) for x in got], [(note[0]["id"], "화분 회의.wav")])
        self.assertEqual(sorted(got[0]), ["created", "id", "name"])
        self.assertEqual((WORK / note[0]["file"]).read_bytes(), LONG)
        code, r = self.call("/api/unfinished/resume?id=" + note[0]["id"], b"")
        self.assertEqual((code, r["ok"]), (200, True))
        self.assertNotEqual(r["id"], note[0]["id"])
        j = self.job()
        self.assertEqual((j["id"], j["folder"], j["vocab"], j["terms"], j["level"], j["lang"], j["auto"], j["form"], j["hotwords"]),
                         (r["id"], "회사", True, 2, True, "en", "summary", "lecture", "달빛보드 초록상사 소리글"))
        self.assertEqual(self.jobs(), [])
        self.assertEqual(self.call("/api/unfinished/resume?id=" + r["id"], b"")[0], 409)
        j = self.wait("done", "error")
        self.assertEqual(j["status"], "done")
        rec = self.call("/api/record?id=" + j["record_id"])[1]
        self.assertEqual((rec["title"], rec["memo"], rec["folder"], rec["people"], rec["level"], rec["doc_lang"], rec["has_audio"], rec["duration"]),
                         ("화분 고르기", q["memo"], "회사", "이하늘", True, "en", True, 180.0))
        self.clean()

    def test_bookmarks_made_while_recording_survive(self):
        """녹음하면서 꽂은 책갈피: 받아쓰기가 끊겨도 적어 둔 것에 남아, 이어서 받아쓴 기록의 책갈피가 된다."""
        jid = self.cut_off(marks="14.2,3.5,170")
        self.assertEqual(json.loads(NOTE.read_text(encoding="utf-8"))["jobs"][0]["q"]["marks"], "14.2,3.5,170")
        self.down()
        self.up()                                   # 두 번 꺼져도
        code, r = self.call("/api/unfinished/resume?id=" + jid, b"")
        self.assertEqual(code, 200, r)
        rid = self.wait("done", "error")["record_id"]
        rec = self.call("/api/record?id=" + rid)[1]
        self.assertEqual(rec["marks"][:2], [0, 11])
        self.assertEqual(len(rec["marks"]), 3)
        self.assertTrue(all("[%02d:%02d] " % (m // 60, m % 60) in rec["script"] for m in rec["marks"]) and 160 < rec["marks"][2] <= 170, rec["marks"])
        self.clean()

    def test_drop(self):
        jid = self.cut_off()
        self.assertEqual(self.call("/api/unfinished/drop?id=" + jid, b""), (200, {"ok": True, "jobs": []}))
        self.clean()
        self.assertEqual(self.call("/api/unfinished/resume?id=" + jid, b"")[0], 404)
        self.assertEqual(self.call("/api/unfinished/drop?id=../x", b"")[0], 200)
        self.assertEqual(self.call("/api/records")[1]["records"], [])

    def test_ends_leave_nothing(self):
        self.start(SHORT, name="가.mp3")
        rid = self.wait("done")["record_id"]
        self.clean()
        self.assertFalse(self.call("/api/record?id=" + rid)[1]["level"])
        self.start()
        self.wait("transcribing")
        self.assertTrue(NOTE.exists())
        self.call("/api/cancel", b"")
        self.wait("cancelled")
        self.clean()
        self.start(b"not a sound")
        self.wait("error")
        self.clean()
        self.assertEqual(self.start(level="2")[0], 400)
        self.assertEqual(self.start(level="")[0], 200)
        self.assertFalse(self.job()["level"])
        self.call("/api/cancel", b"")
        self.wait("cancelled")
        self.clean()

    def test_newest_only_for_the_same_file(self):
        first = self.cut_off(memo="처음")
        self.cut_off(name="다른 회의.wav")
        last = self.cut_off(memo="나중")
        got = self.jobs()
        self.assertEqual([x["name"] for x in got], ["화분 회의.wav", "다른 회의.wav"])
        self.assertEqual(got[0]["id"], last)
        self.assertNotEqual(first, last)
        self.assertEqual(len(self.works()), 2)
        # 다른 일이 잘 끝나도 남은 것은 그대로다
        self.start(SHORT, name="가.mp3")
        self.wait("done")
        time.sleep(0.2)
        self.assertEqual((len(self.jobs()), len(self.works())), (2, 2))

    def test_refused_resume_keeps_the_note(self):
        jid = self.cut_off()
        self.start(name="다른 회의.wav")
        self.assertEqual(self.call("/api/unfinished/resume?id=" + jid, b"")[0], 409)
        self.assertEqual([x["id"] for x in self.jobs()], [jid])
        self.call("/api/cancel", b"")
        self.wait("cancelled")
        self.assertEqual([x["id"] for x in self.jobs()], [jid])
        self.assertEqual(self.call("/api/unfinished/resume?id=" + jid, b"")[0], 200)

    def test_folder_gone_meanwhile(self):
        self.call("/api/folders", {"folders": ["회사"]})
        jid = self.cut_off(folder="회사")
        self.call("/api/folders", {"folders": []})
        self.assertEqual(self.call("/api/unfinished/resume?id=" + jid, b"")[0], 200)
        self.assertEqual(self.job()["folder"], "")

    def test_broken_or_lost(self):
        self.cut_off()
        self.down()
        (WORK / self.works()[0]).unlink()           # 녹음이 없으면 카드도 없다
        self.up()
        self.clean()
        for bad in ("{", "[]", '{"jobs": 3}', '{"jobs": [1, {"id": 3}, {"id": "a", "name": "b", "file": "../../app/sorigul.py", "size": 1, "created": 1, "q": {}}]}'):
            self.down()
            NOTE.write_text(bad, encoding="utf-8")
            self.up()
            self.assertEqual(self.jobs(), [], bad)
        self.assertTrue((APP / "sorigul.py").exists())
        self.assertEqual(self.start(SHORT, name="가.mp3")[0], 200)
        self.wait("done")
        self.clean()

    def test_origin_check(self):
        req = urllib.request.Request(self.base + "/api/unfinished/drop?id=x", data=b"", headers={"Origin": "http://evil.example"})
        with self.assertRaises(urllib.error.HTTPError) as e:
            urllib.request.urlopen(req)
        self.assertEqual(e.exception.code, 403)


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
