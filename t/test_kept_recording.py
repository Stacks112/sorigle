# -*- coding: utf-8 -*-
"""받아쓰지 못한 녹음 시험: 마이크로 녹음한 것(/api/start 의 live=1)은 받아쓰기가 안 되거나 멈춰도 녹음이 남아서 다시 받아쓰거나 저장하거나 버릴 수 있는지,
잇달아 안 되어도 하나하나 모두 남는지, 꺼졌다 켜도(적어 둔 것이 망가졌거나 적지 못했어도) 남는지, 잘 끝나면 그것만 치워지는지, 예전 판이 남긴 하나도 보이는지.
다 받아썼는데 소리를 기록에 넣지 못했을 때도 남는지. 파일로 넣은 것과 끊긴 받아쓰기(t/test_unfinished.py)는 예전 그대로인지.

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
import threading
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

    def names(self):
        return [x["name"] for x in self.recs()]

    def test_every_one_is_kept(self):
        """잇달아 안 된 것이 모두 남는다: 새것부터, 저마다의 소리와 크기로. 하나를 받아쓰거나 버려도 나머지는 그대로다."""
        one, _j = self.failed(name="첫째.webm")
        two, _j = self.failed(BROKEN[:-3], name="둘째.webm")
        three, _j = self.failed(BROKEN[:-1] + b"z", name="첫째.webm")            # 이름과 크기가 첫째와 같아도 다른 녹음이다
        self.live(LONG, name="멈춘 것.webm")
        self.wait("transcribing")
        self.call("/api/cancel", b"")
        self.wait("cancelled")
        self.call("/api/reset", b"")
        want = [("멈춘 것.webm", len(LONG)), ("첫째.webm", len(BROKEN)), ("둘째.webm", len(BROKEN) - 3), ("첫째.webm", len(BROKEN))]
        self.assertEqual([(x["name"], x["size"]) for x in self.recs()], want)
        self.down()
        self.up()
        self.assertEqual(([(x["name"], x["size"]) for x in self.recs()], len(self.works())), (want, 4))
        self.assertEqual([self.sound(x)[1] for x in (one, two, three)], [BROKEN, BROKEN[:-3], BROKEN[:-1] + b"z"])
        file = next(x["file"] for x in json.loads(NOTE.read_text(encoding="utf-8"))["jobs"] if x["id"] == one)
        (WORK / file).write_bytes(GOOD)
        self.assertEqual(self.call("/api/unfinished/resume?id=" + one, b"")[0], 200)
        self.assertEqual(self.names(), ["멈춘 것.webm", "첫째.webm", "둘째.webm"])          # 도는 동안에도 나머지는 보인다
        self.assertEqual(self.wait("done", "error")["status"], "done")
        self.call("/api/reset", b"")
        self.assertEqual((self.names(), len(self.works())), (["멈춘 것.webm", "첫째.webm", "둘째.webm"], 3))
        code, r = self.call("/api/unfinished/drop?id=" + three, b"")
        self.assertEqual((code, [x["name"] for x in r["recs"]], len(self.works())), (200, ["멈춘 것.webm", "둘째.webm"], 2))
        self.assertEqual(self.sound(two)[1], BROKEN[:-3])

    def note(self, *jobs):
        """꺼 둔 채로 적어 둔 것과 녹음을 직접 놓는다: (id, 이름, 파일 이름, 더할 것)."""
        self.down()
        RECS.mkdir(parents=True, exist_ok=True)
        WORK.mkdir(parents=True, exist_ok=True)
        for x in jobs:
            (WORK / x[2]).write_bytes(GOOD)
        NOTE.write_text(json.dumps({"jobs": [dict({"id": i, "name": n, "file": f, "size": len(GOOD), "created": 1798000000 + k, "q": {"live": "1", "quality": "fast"}}, **more)
                                             for k, (i, n, f, more) in enumerate(jobs)]}), encoding="utf-8")
        self.up()

    def test_what_the_version_before_left(self):
        """예전 판이 적어 둔 하나(파일 이름에 표시가 없고 크기를 보이지 않던 것)도 그대로 보이고, 새로 안 된 것이 생겨도 남는다."""
        old = "0a" * 16
        self.note((old, "예전 녹음.webm", "0b" * 16 + ".webm", {"why": "예전 까닭이에요."}))
        self.assertEqual([(x["id"], x["name"], x["why"]) for x in self.recs()], [(old, "예전 녹음.webm", "예전 까닭이에요.")])
        self.assertEqual(self.sound(old), (200, GOOD, "audio/webm"))
        self.failed(name="새 녹음.webm")
        self.assertEqual(self.names(), ["새 녹음.webm", "예전 녹음.webm"])
        self.assertEqual(self.call("/api/unfinished/resume?id=" + old, b"")[0], 200)
        self.assertEqual(self.wait("done", "error")["status"], "done")
        self.call("/api/reset", b"")
        self.assertEqual(self.names(), ["새 녹음.webm"])

    def test_cut_off_recordings_are_not_counted(self):
        """받아쓰다 꺼진 마이크 녹음도 소리가 다른 데 없다: 몇 개든, 이름과 크기가 같아도 새 일이 밀어내지 않는다. 파일로 넣은 것은 예전처럼 다섯 개까지."""
        live = [("%032x" % k, "같은 이름.webm", "%032x.live.webm" % k, {}) for k in range(1, 8)]
        files = [("%032x" % k, "파일 %d.wav" % k, "%032x.wav" % k, {"q": {"quality": "fast"}}) for k in range(11, 18)]
        self.note(*(live + files))
        self.assertEqual(len(self.call("/api/unfinished")[1]["jobs"]), 14)
        self.live(GOOD, name="같은 이름.webm")
        self.assertEqual(self.wait("done", "error")["status"], "done")
        self.call("/api/reset", b"")
        got = self.call("/api/unfinished")[1]["jobs"]
        self.assertEqual([x["name"] for x in got], ["파일 17.wav", "파일 16.wav", "파일 15.wav", "파일 14.wav"] + ["같은 이름.webm"] * 7)
        self.assertEqual(len(self.works()), 11)

    def test_a_broken_note_loses_no_recording(self):
        """적어 둔 것을 읽을 수 없어도 녹음은 지우지 않고 받아쓰지 못한 녹음으로 보인다. 받다 만 파일은 치운다."""
        jid, _j = self.failed()
        for bad in ("{", ""):
            self.down()
            NOTE.write_text(bad, encoding="utf-8")
            (WORK / ("0c" * 16 + ".webm")).write_bytes(GOOD)             # 표시가 없는 것(예전 판의 것)도 이때는 지우지 않는다
            (WORK / ("0d" * 16 + ".live.webm.tmp")).write_bytes(GOOD)
            self.up()
            got = self.recs()
            self.assertEqual((len(got), len(self.works())), (2, 2), bad)
            self.assertEqual(sorted(self.sound(x["id"])[1] for x in got), sorted([BROKEN, GOOD]))
            self.assertTrue(all(x["name"].endswith(" 녹음.webm") and x["why"] == "받아쓰는 중에 소리글이 꺼졌어요." for x in got), got)
        good = next(x["id"] for x in got if self.sound(x["id"])[1] == GOOD)
        self.assertEqual(self.call("/api/unfinished/resume?id=" + good, b"")[0], 200)
        self.assertEqual(self.wait("done", "error")["status"], "done")
        self.call("/api/reset", b"")
        # 적어 둔 것이 멀쩡하면 거기 없는 이름 모를 파일은 예전처럼 치운다
        self.down()
        (WORK / ("0c" * 16 + ".webm")).write_bytes(GOOD)
        self.up()
        self.assertEqual((len(self.recs()), len(self.works())), (1, 1))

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
        two, _j = self.failed(name="그다음 녹음.webm")                      # 적지 못한 것이 여럿이어도 모두 남는다
        self.assertEqual([x["id"] for x in self.recs()], [two, jid])
        self.down()
        self.up()                                                          # 적지 못한 채 꺼졌다 켜도: 파일의 이름으로 안다
        got = self.recs()
        self.assertEqual(sorted(self.sound(x["id"])[1] for x in got), sorted([LONG, BROKEN]))
        for x in got:
            if self.sound(x["id"])[1] == BROKEN:                           # 가득 찬 때에도 버릴 수 있다 (자리를 내려고 버린다)
                self.assertEqual(self.call("/api/unfinished/drop?id=" + x["id"], b"")[0], 200)
        jid = self.recs()[0]["id"]
        self.assertEqual((len(self.recs()), len(self.works()), self.sound(jid)[1]), (1, 1, LONG))
        NOTE.rmdir()
        self.assertEqual(self.call("/api/unfinished/resume?id=" + jid, b"")[0], 200)
        self.wait("transcribing")
        self.call("/api/cancel", b"")
        self.wait("cancelled")
        self.call("/api/reset", b"")
        self.down()
        self.up()
        got = self.recs()
        self.assertEqual([x["why"] for x in got], ["받아쓰기를 멈췄어요."])
        self.assertTrue(got[0]["name"].endswith(" 녹음.webm"), got)

    def test_an_upload_that_breaks_off_is_no_recording(self):
        """올리다가 끊긴 것은 다 온 녹음이 아니다: 다 올 때까지 이름이 .tmp 라서, 그때 꺼져도 받아쓰지 못한 녹음으로 보이지 않는다."""
        for killed in (False, True):
            so = socket.create_connection(("127.0.0.1", int(self.base.rsplit(":", 1)[1])))
            so.sendall(("POST /api/start?name=a.webm&quality=fast&live=1 HTTP/1.1\r\nHost: %s\r\nContent-Length: %d\r\n\r\n" % (self.base[7:], len(LONG) + (3 << 20))).encode() + LONG)
            for _ in range(100):
                if self.works():
                    break
                time.sleep(0.05)
            self.assertRegex(self.works()[0], r"^[0-9a-f]{32}\.live\.webm\.tmp$")
            if killed:
                self.down()
            so.close()
            if killed:
                self.up()
            for _ in range(100):
                if not self.works():
                    break
                time.sleep(0.05)
            self.assertEqual((self.works(), self.recs()), ([], []), killed)
            self.call("/api/reset", b"")

    def test_a_sound_that_could_not_be_thrown_away(self):
        """버리라고 했는데 파일을 지우지 못하면(다른 프로그램이 쥐고 있다) 버렸다고 하지 않고, 그대로 보인다."""
        self.down()
        os.environ["SORIGUL_FAKE"] = "1"
        sys.path.insert(0, str(APP))
        import sorigul as s
        WORK.mkdir(parents=True, exist_ok=True)
        p = WORK / ("b" * 32 + ".live.webm")
        p.write_bytes(GOOD)
        job = s.Job("쥐고 있는 녹음.webm", p, "ko", "fast", live=True)
        self.assertTrue(s.keep_failed(job, "까닭"))
        srv = s.Server(("127.0.0.1", 0), s.Handler)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        type(self).base = "http://127.0.0.1:%d" % srv.server_address[1]
        real, s.file_retry = s.file_retry, lambda do, *a: (_ for _ in ()).throw(PermissionError(13, "in use")) if do is os.remove else do(*a)
        try:
            code, r = self.call("/api/unfinished/drop?id=" + job.id, b"")
            self.assertEqual((code, r["error"]), (500, "지우지 못했어요. 잠시 뒤에 다시 눌러 주세요."))
            self.assertEqual(([x["id"] for x in self.recs()], p.read_bytes()), ([job.id], GOOD))
            s.file_retry = real
            code, r = self.call("/api/unfinished/drop?id=" + job.id, b"")
            self.assertEqual((code, r["recs"], p.exists()), (200, [], False))
        finally:
            s.file_retry = real
            srv.shutdown()
            srv.server_close()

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

    def test_sound_that_could_not_go_with_its_record(self):
        """다 받아썼는데 녹음을 기록 폴더로 옮기지 못하면(디스크가 가득 참 등) 소리를 지우지 않고 맡아 두고, 그렇다고 알린다. 파일로 넣은 것은 알리기만 한다."""
        self.down()
        os.environ["SORIGUL_FAKE"] = "1"
        sys.path.insert(0, str(APP))
        import sorigul as s
        WORK.mkdir(parents=True, exist_ok=True)

        def full(src, dst):
            raise OSError(28, "No space left on device")
        real, s.move_file = s.move_file, full
        try:
            for live, tag in ((True, "c"), (False, "d")):
                p = WORK / (tag * 32 + ".webm")
                p.write_bytes(GOOD)
                job = s.Job("녹음.webm", p, "ko", "fast", live=live)
                s.run_job(job)
                view = job.snapshot()
                self.assertEqual((view["status"], view["lost_sound"], view["kept"], p.exists()), ("done", True, live, live))
                self.assertFalse(s.load_record(job.record_id)["audio"])
        finally:
            s.move_file = real
        self.assertEqual([x["why"] for x in s.failed_view()], ["받아쓴 글은 저장했지만, 녹음 소리는 기록에 넣지 못했어요."])
        job = s.Job("녹음.webm", WORK / ("e" * 32 + ".webm"), "ko", "fast", live=True)
        job.path.write_bytes(GOOD)
        s.run_job(job)
        self.assertEqual((job.status, job.lost_sound, job.kept, job.path.exists()), ("done", False, False, False))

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
