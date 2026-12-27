# -*- coding: utf-8 -*-
"""받아쓰지 못한 녹음 시험: 마이크로 녹음한 것(/api/start 의 live=1)은 받아쓰기가 안 되거나 멈춰도 녹음이 남아서 다시 받아쓰거나 저장하거나 버릴 수 있는지,
가장 새것 하나만 남는지, 꺼졌다 켜도 남는지, 잘 끝나면 치워지는지. 파일로 넣은 것과 끊긴 받아쓰기(t/test_unfinished.py)는 예전 그대로인지.

가짜 Whisper(SORIGUL_FAKE=1)를 쓴다. 이름과 소리는 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_kept_recording.py   (끝에 "RESULT: n passed, m failed")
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-kept-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"):
    os.environ.pop(k, None)
os.environ["no_proxy"] = "*"
RECS, WORK = TMP / "Sorigul" / "기록", TMP / "Sorigul" / "runtime" / "work"
NOTE = RECS / "_unfinished.json"


def wav(sec):
    f = io.BytesIO()
    with wave.open(f, "wb") as w:
        w.setparams((1, 2, 8000, 0, "NONE", ""))
        w.writeframes(b"\x00\x08\x00\xf8" * (sec * 4000))
    return f.getvalue()


LONG = wav(180)         # 가짜 Whisper 로 9초쯤 걸린다


class Kept(unittest.TestCase):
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

    def recs(self):
        return self.call("/api/unfinished")[1]["recs"]

    def sound(self, rid):
        try:
            with urllib.request.urlopen(self.base + "/api/unfinished/sound?id=" + rid, timeout=20) as r:
                return r.status, r.read(), r.headers.get("Content-Type")
        except urllib.error.HTTPError as e:
            return e.code, e.read(), ""

    def works(self):
        return sorted(p.name for p in WORK.iterdir()) if WORK.exists() else []

    def live(self, body, name="2026-12-26 녹음.webm", **q):
        code, r = self.start(body, name=name, live="1", **q)
        self.assertEqual(code, 200, r)
        return r["id"]

    def failed(self, body=None, **q):
        jid = self.live(BROKEN if body is None else body, **q)
        j = self.wait("error", "done", "cancelled")
        self.assertEqual((j["id"], j["status"]), (jid, "error"))
        self.call("/api/reset", b"")
        return jid, j

    def test_kept_with_the_reason_and_saved_as_a_file(self):
        jid, j = self.failed()
        self.assertTrue(j["kept"])
        got = self.recs()
        self.assertEqual([(x["id"], x["name"], x["why"]) for x in got], [(jid, "2026-12-26 녹음.webm", j["error"])])
        self.assertTrue(abs(got[0]["created"] - time.time()) < 60 and "소리를 읽지 못했어요" in got[0]["why"])
        self.assertEqual(self.call("/api/unfinished")[1]["jobs"], [])       # 끊긴 받아쓰기와는 다른 칸이다
        self.assertEqual(self.sound(jid), (200, BROKEN, "audio/webm"))
        self.assertEqual([self.sound(x)[0] for x in ("", "../../x", "0" * 32)], [404] * 3)
        self.down()
        self.up()
        self.assertEqual((self.recs(), self.sound(jid)[1]), (got, BROKEN))              # 꺼졌다 켜도

    def test_again_with_the_same_options(self):
        self.call("/api/folders", {"folders": ["회사"]})
        jid, _j = self.failed(folder="회사", memo="챙길 것", marks="1.5", title="화분 고르기")
        (WORK / self.works()[0]).write_bytes(GOOD)          # 이번에는 읽을 수 있다 (크기는 같다)
        code, r = self.call("/api/unfinished/resume?id=" + jid, b"")
        self.assertEqual(code, 200, r)
        self.assertEqual((self.recs(), self.call("/api/unfinished")[1]["jobs"]), ([], []))      # 도는 동안에는 묻지 않는다
        j = self.wait("done", "error")
        self.assertEqual((j["status"], j["kept"]), ("done", False), j["error"])
        rec = self.call("/api/record?id=" + j["record_id"])[1]
        self.assertEqual((rec["title"], rec["folder"], rec["memo"], rec["has_audio"], len(rec["marks"])), ("화분 고르기", "회사", "챙길 것", True, 1))
        self.assertEqual((RECS / (j["record_id"] + ".webm")).read_bytes(), GOOD)
        self.call("/api/reset", b"")
        self.assertEqual((self.recs(), self.works(), NOTE.exists()), ([], [], False))
        self.assertEqual(self.call("/api/unfinished/resume?id=" + jid, b"")[0], 404)

    def test_failing_again_keeps_it_again(self):
        jid, _j = self.failed()
        new = self.call("/api/unfinished/resume?id=" + jid, b"")[1]["id"]
        self.assertTrue(self.wait("error")["kept"])
        self.call("/api/reset", b"")
        self.assertEqual(([x["id"] for x in self.recs()], self.sound(new)[1], len(self.works())), ([new], BROKEN, 1))

    def test_stopped(self):
        jid = self.live(LONG, lang="en")
        self.wait("transcribing")
        self.assertEqual(self.recs(), [])
        self.call("/api/cancel", b"")
        self.assertTrue(self.wait("cancelled")["kept"])
        self.call("/api/reset", b"")
        self.assertEqual([(x["id"], x["why"]) for x in self.recs()], [(jid, "받아쓰기를 멈췄어요.")])
        self.assertEqual(self.sound(jid)[1], LONG)
        self.assertEqual(self.call("/api/unfinished/drop?id=" + jid, b""), (200, {"ok": True, "jobs": [], "recs": []}))      # 버리기
        self.assertEqual((self.works(), NOTE.exists(), self.sound(jid)[0]), ([], False, 404))

    def test_only_the_latest_one(self):
        self.failed(name="첫째.webm")
        second, _j = self.failed(BROKEN[:-3], name="둘째.webm")
        self.assertEqual([(x["id"], x["name"]) for x in self.recs()], [(second, "둘째.webm")])
        self.assertEqual((len(self.works()), self.sound(second)[1]), (1, BROKEN[:-3]))

    def test_other_jobs_leave_it_alone_and_files_are_not_kept(self):
        jid, _j = self.failed()
        self.start(GOOD, name="파일.wav")
        self.wait("done")
        self.call("/api/reset", b"")
        self.start(BROKEN + b"x", name="안 되는 파일.wav")          # 파일로 넣은 것은 사용자에게 파일이 있다
        self.assertFalse(self.wait("error")["kept"])
        self.call("/api/reset", b"")
        self.assertEqual(([x["id"] for x in self.recs()], len(self.works())), ([jid], 1))

    def test_disk_full(self):
        """적어 두지 못해도(여기서는 그 자리에 폴더가 있어서) 켜 둔 동안에는 녹음이 남고, 적을 수 있게 되면 적는다."""
        jid = self.live(LONG)
        self.wait("transcribing")
        NOTE.unlink()
        NOTE.mkdir()
        self.call("/api/cancel", b"")
        self.assertTrue(self.wait("cancelled")["kept"])
        self.call("/api/reset", b"")
        self.assertEqual(([x["id"] for x in self.recs()], self.sound(jid)[1]), ([jid], LONG))
        NOTE.rmdir()
        self.assertEqual(self.call("/api/unfinished/resume?id=" + jid, b"")[0], 200)
        self.wait("transcribing")
        self.call("/api/cancel", b"")
        self.wait("cancelled")
        self.call("/api/reset", b"")
        self.down()
        self.up()
        self.assertEqual([(x["name"], x["why"]) for x in self.recs()], [("2026-12-26 녹음.webm", "받아쓰기를 멈췄어요.")])

    def test_record_that_could_not_be_written(self):
        """다 받아썼는데 기록을 적지 못하면, 기록 폴더로 옮긴 녹음을 제자리에 되돌려 놓는다 (그래야 맡아 둘 수 있다)."""
        self.down()
        os.environ["SORIGUL_FAKE"] = "1"
        sys.path.insert(0, str(APP))
        import sorigul as s
        WORK.mkdir(parents=True, exist_ok=True)
        p = WORK / ("a" * 32 + ".webm")
        p.write_bytes(GOOD)
        job = s.Job("녹음.webm", p, "ko", "fast", live=True)
        job.segments = [{"start": 0, "end": 1, "text": "가"}]
        real, s.save_record = s.save_record, lambda rec: (_ for _ in ()).throw(OSError(28, "No space left on device"))
        try:
            with self.assertRaises(OSError):
                s.new_record(job)
        finally:
            s.save_record = real
        self.assertEqual((p.read_bytes(), [x.name for x in RECS.glob("*.webm")]), (GOOD, []))
        self.assertTrue(s.keep_failed(job, "까닭") and job.kept and s.failed_view()[0]["why"] == "까닭")

    def test_cut_off_recording_still_asks_as_before(self):
        jid, _j = self.failed()
        cut = self.live(LONG, name="끊긴 녹음.webm")
        self.wait("transcribing")
        self.down()
        self.up()
        got = self.call("/api/unfinished")[1]
        self.assertEqual(([x["id"] for x in got["jobs"]], [x["id"] for x in got["recs"]]), ([cut], [jid]))
        self.assertEqual(self.call("/api/unfinished/resume?id=" + cut, b"")[0], 200)
        j = self.wait("done")
        self.assertTrue(self.call("/api/record?id=" + j["record_id"])[1]["has_audio"])
        self.assertEqual([x["id"] for x in self.recs()], [jid])


GOOD = wav(8)
BROKEN = b"\x00" * 44 + GOOD[44:]        # 머리가 망가져 읽을 수 없는 소리. 크기는 GOOD 과 같다


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
