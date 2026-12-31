# -*- coding: utf-8 -*-
"""녹음하는 동안 맡아 두기 시험 (/api/rec/part, left, sound, drop): 조각이 차례대로 쌓이고, 이어 붙이면 보낸 바이트 그대로인지, 같은 조각을 또 보내거나
건너뛰면 어떻게 되는지, 갑자기 꺼졌다 켜도 남는지, 잘 끝난 녹음은 아무것도 남기지 않는지, 받아쓰기가 넘겨받은 것만 치우는지(/api/start 의 take), 디스크가 가득 찼을 때.

가짜 Whisper(SORIGUL_FAKE=1)를 쓴다. 이름과 소리는 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_rec_parts.py   (끝에 "RESULT: n passed, m failed")
"""
import http.client
import io
import json
import os
import random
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-takes-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"):
    os.environ.pop(k, None)
os.environ["no_proxy"] = "*"
RECS, TAKES = TMP / "Sorigul" / "기록", TMP / "Sorigul" / "runtime" / "takes"
ONE, TWO = "mabc1230one", "mabc1230two"        # 녹음의 번호: 화면이 만드는 것과 같은 모양


def noise(n, seed):
    return random.Random(seed).randbytes(n)


PARTS = [noise(n, i) for i, n in enumerate((40000, 1, 70001, 1 << 20, 333))]


class Parts(unittest.TestCase):
    proc = None

    def up(self):
        with socket.socket() as so:
            so.bind(("127.0.0.1", 0))
            type(self).port = so.getsockname()[1]
        type(self).base = "http://127.0.0.1:%d" % self.port
        type(self).proc = subprocess.Popen([sys.executable, "-B", str(APP / "sorigul.py"), "--no-browser", "--port", str(self.port)],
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
            self.proc.kill()        # 갑자기 꺼진 것처럼
            self.proc.wait()
            type(self).proc = None

    def setUp(self):
        shutil.rmtree(TMP / "Sorigul" / "runtime", ignore_errors=True)
        shutil.rmtree(RECS, ignore_errors=True)
        self.up()

    def tearDown(self):
        self.down()

    def call(self, path, body=None):
        req = urllib.request.Request(self.base + path, data=body, method="GET" if body is None else "POST")
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def part(self, tid, seq, body=b"", **q):
        return self.call("/api/rec/part?" + urllib.parse.urlencode(dict({"id": tid, "seq": seq}, **q)), body)

    def left(self):
        return self.call("/api/rec/left")[1]["recs"]

    def sound(self, tid):
        try:
            with urllib.request.urlopen(self.base + "/api/rec/sound?id=" + urllib.parse.quote(tid), timeout=20) as r:
                return r.status, r.read(), r.headers.get("Content-Type")
        except urllib.error.HTTPError as e:
            return e.code, None, ""

    def aged(self, tid, sec):
        """마지막 조각이 sec 초 전에 온 것처럼."""
        note = TAKES / tid / "note.json"
        x = json.loads(note.read_text(encoding="utf-8"))
        note.write_text(json.dumps(dict(x, updated=x["updated"] - sec)), encoding="utf-8")
        for p in TAKES.joinpath(tid).glob("*.part"):
            os.utime(p, (time.time() - sec,) * 2)

    def test_in_order_and_byte_for_byte(self):
        size = 0
        for i, b in enumerate(PARTS):
            size += len(b)
            self.assertEqual(self.part(ONE, i + 1, b), (200, {"ok": True, "parts": i + 1, "bytes": size}))
        self.assertEqual(self.sound(ONE), (200, b"".join(PARTS), "audio/webm"))
        files = sorted(p.name for p in (TAKES / ONE).iterdir())
        self.assertEqual(files, ["%06d.part" % (i + 1) for i in range(len(PARTS))] + ["note.json"])     # 조각마다 제 파일이고, 받다 만 것은 없다
        self.assertEqual((TAKES / ONE / "000003.part").read_bytes(), PARTS[2])

    def test_sent_side_by_side_when_the_window_closes(self):
        """last=1: 앞의 조각을 아직 적는 중일 때 온 다음 조각은 앞의 것을 잠깐 기다린다. 앞의 것이 끝내 오지 않으면 보통처럼 거절한다."""
        self.part(ONE, 1, PARTS[0])
        got = {}
        late = [threading.Thread(target=lambda n=n: got.__setitem__(n, self.part(ONE, n, PARTS[n - 1], last=1))) for n in (4, 3)]
        for t in late:
            t.start()
        time.sleep(0.5)
        self.assertEqual((got, self.left()[0]["parts"]), ({}, 1))
        self.assertEqual(self.part(ONE, 2, PARTS[1])[0], 200)
        for t in late:
            t.join(10)
        self.assertEqual({n: (code, r["parts"] >= n) for n, (code, r) in got.items()}, {3: (200, True), 4: (200, True)})
        self.assertEqual(self.sound(ONE)[1], b"".join(PARTS[:4]))
        t0 = time.time()
        self.assertEqual((self.part(ONE, 6, b"x")[0], time.time() - t0 < 2), (409, True))        # 보통 조각은 기다리지 않는다
        code, r = self.part(ONE, 6, b"x", last=1)
        self.assertEqual((code, r["parts"], self.sound(ONE)[1]), (409, 4, b"".join(PARTS[:4])))

    def test_the_same_part_again_and_a_gap(self):
        self.part(ONE, 1, PARTS[0])
        self.part(ONE, 2, PARTS[2])
        want = {"ok": True, "parts": 2, "bytes": len(PARTS[0]) + len(PARTS[2])}
        self.assertEqual([self.part(ONE, 2, PARTS[2]), self.part(ONE, 1, PARTS[0]), self.part(ONE, 1, b"other")], [(200, want)] * 3)
        for seq in (4, 5, 900):
            code, r = self.part(ONE, seq, PARTS[3])
            self.assertEqual((code, r["parts"], "error" in r), (409, 2, True))
        self.assertEqual(self.part(TWO, 2, PARTS[1])[1]["parts"], 0)          # 처음 보는 녹음의 둘째 조각
        self.assertEqual(self.part(ONE, 3)[0], 409)                                  # 빈 조각은 넣지 않는다
        self.assertEqual(self.sound(ONE)[1], PARTS[0] + PARTS[2])
        self.assertEqual([x["id"] for x in self.left()], [ONE])
        self.assertFalse((TAKES / TWO).exists())

    def test_bad_ids(self):
        bad = ["", "short", "../../runtime", "..%2f..", "a" * 41, "ABCDEFGHIJKL", "mabc1230one\n", "mabc/1230/one", "mabc1230one.", "녹음녹음녹음녹음녹음", "mabc1230one\x00"]
        for tid in bad:
            self.assertEqual((self.part(tid, 1, b"x")[0], self.sound(tid)[0], self.call("/api/rec/drop?id=" + urllib.parse.quote(tid), b"")[0]), (400, 404, 400), tid)
        for seq in ("", "0", "-1", "1.5", "x", "1 ", "+1", "1" * 9, "１"):
            self.assertEqual(self.part(ONE, seq, b"x")[0], 400, seq)
        self.assertFalse(TAKES.exists() and any(TAKES.iterdir()))
        self.assertEqual(self.call("/api/rec/part?seq=1", b"x")[0], 400)

    def test_what_is_written_with_the_sound(self):
        q = {"title": "화분 고르기", "memo": "첫 줄\n둘째 줄", "marks": "1.5,62", "started": "1798600000.5", "sec": "760", "source": "both",
             "mime": "audio/webm;codecs=opus", "attend": "p1,p2", "people": "정노을, 최바람", "event": "ev1", "lock": "b1"}
        self.part(ONE, 1, PARTS[0], title="예전 제목", sec="10")
        self.part(ONE, 2, PARTS[1], **q)
        x, = self.left()
        self.assertTrue(abs(x.pop("updated") - time.time()) < 20)
        want = dict(q, id=ONE, marks=[1.5, 62], started=1798600000.5, sec=760, parts=2, bytes=len(PARTS[0]) + 1, busy=True, sent=False)
        self.assertEqual(x, want)
        self.part(ONE, 2, title="다시 적은 제목", sec="765")       # 잠깐 멈춘 동안: 소리 없이 마지막 번호로
        x, = self.left()
        self.assertEqual((x["title"], x["sec"], x["memo"], x["parts"]), ("다시 적은 제목", 765, "", 2))
        self.part(ONE, 1, PARTS[0], title="늦게 온 것", sec="10")     # 앞의 번호는 적어 둔 것을 되돌리지 않는다
        self.assertEqual(self.left()[0]["title"], "다시 적은 제목")
        self.part(ONE, 3, PARTS[4], title="가" * 300, memo="나" * 6000, marks="x,1", sec="nan", started="-5")      # 이상한 것이 와도 소리는 받는다
        x, = self.left()
        self.assertEqual((len(x["title"]), len(x["memo"]), x["marks"], x["sec"], x["parts"]), (200, 5000, [], 0, 3))
        self.assertTrue(abs(x["started"] - time.time()) < 60)

    def test_busy_or_left_over(self):
        self.part(ONE, 1, PARTS[0], started="100")
        self.part(TWO, 1, PARTS[1], started="200")
        self.assertEqual([(x["id"], x["busy"]) for x in self.left()], [(TWO, True), (ONE, True)])       # 새것부터
        self.aged(ONE, 40)
        self.assertEqual([(x["id"], x["busy"]) for x in self.left()], [(TWO, True), (ONE, False)])
        self.part(ONE, 1)                                              # 멈춰 둔 녹음이 살아 있다고 알리면 다시 녹음하는 중이다
        self.assertEqual([x["busy"] for x in self.left()], [True, True])

    def test_drop(self):
        for tid in (ONE, TWO):
            self.part(tid, 1, PARTS[0])
        code, r = self.call("/api/rec/drop?id=" + ONE, b"")
        self.assertEqual((code, r["ok"], [x["id"] for x in r["recs"]]), (200, True, [TWO]))
        self.assertEqual((self.sound(ONE)[0], self.sound(TWO)[1], [p.name for p in TAKES.iterdir()]), (404, PARTS[0], [TWO]))
        self.assertEqual(self.call("/api/rec/drop?id=" + ONE, b"")[0], 200)     # 두 번 눌러도
        code, r = self.part(ONE, 2, PARTS[1])                                    # 아직 녹음하던 화면은 처음부터 다시 보내면 된다
        self.assertEqual((code, r["parts"]), (409, 0))
        self.assertEqual(self.part(ONE, 1, PARTS[0] + PARTS[1])[0], 200)
        self.assertEqual(self.sound(ONE)[1], PARTS[0] + PARTS[1])

    def test_after_a_crash(self):
        """갑자기 꺼졌다 켜도 그때까지의 것이 그대로 있고, 받다 만 조각은 치우며, 꺼지지 않은 화면은 이어서 보낼 수 있다."""
        self.part(ONE, 1, PARTS[0], title="봄 화분", marks="3")
        self.part(ONE, 2, PARTS[3], title="봄 화분", marks="3")
        c = http.client.HTTPConnection("127.0.0.1", self.port)             # 보내다가 끊긴 조각
        c.putrequest("POST", "/api/rec/part?id=%s&seq=3" % ONE)
        c.putheader("Content-Length", "500000")
        c.endheaders()
        c.send(PARTS[2])
        time.sleep(0.4)
        before = self.left()
        self.down()
        c.close()
        self.assertTrue(list((TAKES / ONE).glob("*.tmp")))
        (TAKES / "mabc1230empty").mkdir()                                    # 첫 조각도 받지 못한 것
        shutil.copytree(TAKES / ONE, TAKES / (TWO + ".gone"))                # 지우다 만 것
        self.up()
        self.assertEqual(self.left(), before)
        self.assertEqual((before[0]["title"], before[0]["parts"], self.sound(ONE)[1]), ("봄 화분", 2, PARTS[0] + PARTS[3]))
        self.assertEqual([p.name for p in TAKES.iterdir()], [ONE])
        self.assertEqual(sorted(p.name for p in (TAKES / ONE).iterdir()), ["000001.part", "000002.part", "note.json"])
        self.assertEqual(self.part(ONE, 3, PARTS[4])[1]["parts"], 3)
        self.assertEqual(self.sound(ONE)[1], PARTS[0] + PARTS[3] + PARTS[4])

    def test_cut_off_part_is_not_stored(self):
        self.part(ONE, 1, PARTS[0])
        c = http.client.HTTPConnection("127.0.0.1", self.port)
        c.putrequest("POST", "/api/rec/part?id=%s&seq=2" % ONE)
        c.putheader("Content-Length", "500000")
        c.endheaders()
        c.send(PARTS[2])
        c.close()
        time.sleep(0.4)
        self.assertEqual(([x["parts"] for x in self.left()], self.sound(ONE)[1]), ([1], PARTS[0]))
        self.assertEqual(self.part(ONE, 2, PARTS[4])[1]["parts"], 2)
        self.assertEqual(self.sound(ONE)[1], PARTS[0] + PARTS[4])
        self.assertEqual(list((TAKES / ONE).glob("*.tmp")), [])

    def test_files_that_went_missing(self):
        """적어 둔 말이 없어져도 소리는 돌려주고, 가운데 조각이 없어졌으면 그 앞까지만. 남은 뒤쪽 조각이 새것에 이어 붙지 않는다."""
        for i in range(4):
            self.part(ONE, i + 1, PARTS[i], title="봄 화분")
        (TAKES / ONE / "note.json").write_text("{", encoding="utf-8")
        x, = self.left()
        self.assertEqual((x["title"], x["marks"], x["sec"], x["parts"], x["busy"]), ("", [], 0, 4, True))
        (TAKES / ONE / "000003.part").unlink()
        self.assertEqual((self.left()[0]["parts"], self.sound(ONE)[1]), (2, PARTS[0] + PARTS[1]))
        self.assertEqual(self.part(ONE, 5, b"x")[1]["parts"], 2)
        self.part(ONE, 3, PARTS[4])
        self.assertEqual(self.sound(ONE)[1], PARTS[0] + PARTS[1] + PARTS[4])

    def test_a_folder_that_cannot_be_read_at_the_start(self):
        """켤 때 녹음의 폴더를 읽지 못했으면(윈도우에서 다른 곳이 잠깐 쥐고 있다) 빈 것으로 알고 지우지 않는다. 정말 빈 것과 받다 만 조각은 치운다."""
        self.part(ONE, 1, PARTS[0])
        self.down()
        (TAKES / TWO).mkdir()
        (TAKES / ONE / "x.tmp").write_bytes(b"x")
        code = ("import os, sys\nsys.path.insert(0, sys.argv[1])\nimport sorigul as s\nreal, scan = os.listdir, os.scandir\n"
                "def no(p):\n    raise PermissionError(13, 'in use')\n"
                "os.listdir = lambda p='.': no(p) if str(p).endswith(sys.argv[2]) else real(p)\n"
                "os.scandir = lambda p='.': no(p) if str(p).endswith(sys.argv[2]) else scan(p)\n"
                "s.TAKES_DIR.__class__.iterdir = lambda d: iter([d / n for n in real(d)])\ns.clean_takes()")
        subprocess.run([sys.executable, "-B", "-c", code, str(APP), ONE], check=True, stdout=subprocess.DEVNULL)
        self.assertEqual(sorted(p.name for p in (TAKES / ONE).iterdir()), ["000001.part", "note.json", "x.tmp"])
        self.assertFalse((TAKES / TWO).exists())
        self.up()
        self.assertEqual((self.sound(ONE)[1], sorted(p.name for p in (TAKES / ONE).iterdir())), (PARTS[0], ["000001.part", "note.json"]))

    def test_no_room(self):
        """적지 못하면 507 과 까닭. 자리가 나면 같은 조각을 다시 보내면 된다."""
        self.part(ONE, 1, PARTS[0])
        TAKES.rename(TAKES.with_name("was"))
        TAKES.write_text("")                                                 # 폴더를 만들 수 없게
        code, r = self.part(ONE, 1, PARTS[3])
        self.assertEqual((code, r), (507, {"error": "녹음을 적어 두지 못했어요.", "full": False}))
        self.assertEqual(self.left(), [])
        TAKES.unlink()
        TAKES.with_name("was").rename(TAKES)
        self.assertEqual(self.part(ONE, 2, PARTS[3])[1]["parts"], 2)
        # 가득 찬 디스크 (ENOSPC): 진짜로 채우지 않고 파일을 내리는 일(fsync)이 거절하게 한다
        self.down()
        code = ("import os, sys, errno, threading, time, json, urllib.request, urllib.error\nsys.path.insert(0, sys.argv[1])\nimport sorigul as s\n"
                "def no(fd): raise OSError(errno.ENOSPC, 'No space left on device')\n"
                "srv = s.Server(('127.0.0.1', 0), s.Handler)\nthreading.Thread(target=srv.serve_forever, daemon=True).start()\n"
                "url = 'http://127.0.0.1:%d/api/rec/part?seq=3&id=' % srv.server_address[1] + sys.argv[2]\n"
                "real, os.fsync = os.fsync, no\n"
                "try:\n    urllib.request.urlopen(url, data=b'x' * 3000000)\nexcept urllib.error.HTTPError as e:\n    print(e.code, json.loads(e.read())['full'])\n"
                "print(len(s.take_parts(s.take_dir(sys.argv[2]))), len(list(s.take_dir(sys.argv[2]).glob('*.tmp'))))\nos.fsync = real\n"
                "print(json.load(urllib.request.urlopen(url, data=b'x' * 3000000))['parts'])\n")
        out = subprocess.run([sys.executable, "-B", "-c", code, str(APP), ONE], env=dict(os.environ, SORIGUL_FAKE="1"), capture_output=True, text=True, timeout=30)
        self.assertEqual(out.stdout.split(), ["507", "True", "2", "0", "3"], out.stderr[-600:])

    def test_a_recording_that_ends_normally_leaves_nothing(self):
        f = io.BytesIO()
        with wave.open(f, "wb") as w:
            w.setparams((1, 2, 8000, 0, "NONE", ""))
            w.writeframes(b"\x00\x08\x00\xf8" * 32000)
        whole, cut = f.getvalue(), 50000
        self.part(ONE, 1, whole[:cut], title="봄 화분")
        self.part(ONE, 2, whole[cut:], title="봄 화분")
        code, r = self.call("/api/start?" + urllib.parse.urlencode({"name": "봄 화분.webm", "quality": "fast", "live": "1", "titled": "1", "marks": "1"}), self.sound(ONE)[1])
        self.assertEqual(code, 200, r)
        self.assertEqual(self.call("/api/rec/drop?id=%s&used=1" % ONE, b"")[1], {"ok": True, "recs": []})
        for _ in range(200):
            j = self.call("/api/state")[1]["job"]
            if j["status"] in ("done", "error"):
                break
            time.sleep(0.05)
        self.assertEqual(j["status"], "done", j)
        self.assertEqual((RECS / (j["record_id"] + ".webm")).read_bytes(), whole)
        self.assertEqual((list(TAKES.iterdir()), self.left(), self.call("/api/unfinished")[1]["recs"]), ([], [], []))

    def start(self, body, **q):
        return self.call("/api/start?" + urllib.parse.urlencode(dict({"name": "봄 화분.webm", "quality": "fast"}, **q)), body)

    def over(self):
        for _ in range(400):
            j = self.call("/api/state")[1]["job"]
            if j is None or j["status"] in ("done", "error", "cancelled"):
                break
            time.sleep(0.05)
        self.call("/api/reset", b"")
        return j and j["status"]

    def test_handed_over_at_the_start(self):
        """받아쓰기가 소리를 넘겨받으면 화면이 치우라고 하기 전에도 치운다: 그사이 창이 닫혀도 두 번 묻지 않는다. 넘겨받지 못했으면 그대로 둔다."""
        f = io.BytesIO()
        with wave.open(f, "wb") as w:
            w.setparams((1, 2, 8000, 0, "NONE", ""))
            w.writeframes(b"\x00\x08\x00\xf8" * 32000)
        whole = f.getvalue()
        for tid in (ONE, TWO):
            self.part(tid, 1, whole)
        one = {"live": "1", "take": ONE}
        # 시작하지 못했다: 설정이 이상하다, 빈 소리, 보내다가 끊겼다. 마이크로 녹음한 것이 아니다, 이상한 번호
        self.assertEqual([self.start(whole, **dict(one, lang="xx"))[0], self.start(b"", **one)[0]], [400, 400])
        c = http.client.HTTPConnection("127.0.0.1", self.port)
        c.putrequest("POST", "/api/start?name=x.webm&quality=fast&live=1&take=" + ONE)
        c.putheader("Content-Length", str(len(whole)))
        c.endheaders()
        c.send(whole[:1000])
        c.close()
        time.sleep(0.4)
        self.call("/api/reset", b"")
        self.assertEqual([self.start(whole, take=ONE)[0], self.over(), self.start(whole, live="1", take="../takes")[0], self.over()], [200, "done", 200, "done"])
        self.assertEqual([(x["id"], x["sent"], x["bytes"]) for x in sorted(self.left(), key=lambda x: x["id"])], [(ONE, False, len(whole)), (TWO, False, len(whole))])
        # 넘겨받았다: 답이 왔을 때 벌써 치워져 있고, 다른 것은 그대로다. 받아쓰는 중에 꺼져도 끝내지 못한 받아쓰기로 나온다
        code, r = self.start(whole, **one)
        self.assertEqual((code, [x["id"] for x in self.left()], [p.name for p in TAKES.iterdir()]), (200, [TWO], [TWO]))
        self.assertEqual(self.call("/api/start?name=y.webm&quality=fast&live=1&take=" + TWO, whole)[0], 409)      # 다른 것을 받아쓰는 중
        self.assertEqual([(x["id"], x["sent"]) for x in self.left()], [(TWO, False)])
        self.down()
        self.up()
        self.assertEqual([x["id"] for x in self.call("/api/unfinished")[1]["jobs"]], [r["id"]])
        self.assertEqual(self.call("/api/unfinished/resume?id=" + r["id"], b"")[0], 200)
        self.assertEqual((self.over(), [x["id"] for x in self.left()]), ("done", [TWO]))
        # 받아쓰기는 시작했지만 그 녹음을 맡아 두지 못했다: 조각을 지우지 않고 그렇게 표시만 한다. 화면이 보내던 조각이 뒤에 와도 표시는 남는다
        note = RECS / "_unfinished.json"
        note.mkdir()
        self.assertEqual(self.start(whole, live="1", take=TWO)[0], 200)
        self.assertEqual(([(x["id"], x["sent"]) for x in self.left()], self.sound(TWO)[1]), ([(TWO, True)], whole))
        self.part(TWO, 1, title="봄 화분")
        self.assertEqual([(x["title"], x["sent"]) for x in self.left()], [("봄 화분", True)])
        self.assertEqual(self.over(), "done")
        self.assertEqual(self.call("/api/rec/drop?id=%s&used=1" % TWO, b"")[1]["recs"], [])


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
