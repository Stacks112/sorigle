# -*- coding: utf-8 -*-
"""책갈피 시험: 스크립트 줄에 책갈피를 켜고 끄기 (POST /api/record/mark), GET /api/record 의 marks,
글을 고친 뒤 맞는 줄이 없어진 책갈피 버리기, ‘문단마다 시간 표시’를 껐다 켜도 책갈피가 남는 것, 개수 한도, 잘못된 요청. 녹음하면서 꽂은 책갈피(/api/start 의 marks)가
그때 말하던 문단의 책갈피가 되는지 (받아쓰기가 끊겼다가 이어서 했을 때는 t/test_unfinished.py).

여기 나오는 회의 글은 모두 시험하려고 지어낸 것이다.
sorigul.py 는 임시 폴더에 복사해서 쓰므로 pkg/ 에 아무것도 남기지 않는다.
쓰는 법: venv/bin/python -I t/test_marks.py   (끝에 "RESULT: n passed, m failed")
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-marks-"))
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

# 지어낸 회의 글
LINES = [
    "오늘은 봄맞이 화분 장터 준비를 이야기해요.",
    "참석자 2: 자리 배치는 지난번처럼 두 줄로 하죠.",
    "참석자 1: 좋아요. 안내문은 금요일까지 붙일게요.",
    "참석자 2: 비가 오면 실내로 옮기는 걸로 해요.",
]
SCRIPT = "[00:00] %s\n\n[00:12] %s\n\n[01:05] %s\n\n[1:02:03] %s" % tuple(LINES)


def new_record(script=SCRIPT):
    rid = time.strftime("%Y%m%d-%H%M%S-") + os.urandom(3).hex()
    s.save_record({"id": rid, "title": "t", "filename": "a.m4a", "created": time.time(), "duration": 3800,
                   "segments": [], "script": script, "docs": {}})
    return rid


class SplitAgain(unittest.TestCase):
    """말한 사람을 다시 나누면 문단이 새로 나뉜다. 시작 시각이 없어진 문단의 책갈피는 그때 말하고 있던 문단으로 옮겨 간다."""
    def split(self, segs, marks, turns):
        rid = time.strftime("%Y%m%d-%H%M%S-") + os.urandom(3).hex()
        s.RECORDS_DIR.mkdir(parents=True, exist_ok=True)
        (s.RECORDS_DIR / (rid + ".wav")).write_bytes(b"0")
        s.save_record({"id": rid, "title": "t", "filename": "a.wav", "created": time.time(), "duration": segs[-1]["end"], "audio": rid + ".wav",
                       "segments": segs, "script": s.to_text(segs, timestamps=True), "docs": {}, "marks": marks})
        self.assertEqual(s.record_marks(s.load_record(rid)), marks)          # 나누기 전에는 모두 문단의 시작이다
        keep, s.diarize = s.diarize, lambda audio, speakers, cancel, on_progress=None: turns
        try:
            job = s.SpkJob(rid, "auto")
            s.run_spk_job(job)
        finally:
            s.diarize = keep
        self.assertEqual((job.status, job.error), ("done", ""))
        rec = s.load_record(rid)
        starts = s.script_starts(rec["script"])
        self.assertTrue(set(rec.get("marks") or []) <= set(starts))
        return rec, starts

    def segs(self, who, step=6.0):
        return [{"start": i * step, "end": (i + 1) * step - 0.5, "text": "화분 이야기를 %d번째로 합니다." % i, "spk": w} for i, w in enumerate(who)]

    def test_a_paragraph_that_disappears(self):
        segs = self.segs([1, 2, 1, 2, 1, 2])         # 문단 여섯: 0, 6, 12, 18, 24, 30
        rec, starts = self.split(segs, [6, 18, 30], [(0.0, 18.0, 0), (18.0, 36.0, 1)])
        self.assertEqual(starts, [0, 18])
        self.assertEqual(rec["marks"], [0, 18])       # 6초의 것은 0초 문단으로, 30초의 것은 18초 문단으로 (겹치면 하나)

    def test_a_paragraph_that_moves_a_little(self):
        segs = self.segs([1, 2, 1])
        segs[1]["start"] = 6.9
        rec, starts = self.split(segs, [6], [(0.0, 6.5, 0), (6.5, 12.0, 1), (12.0, 18.0, 0)])
        self.assertEqual((starts, rec["marks"]), ([0, 6, 12], [6]))

    def test_new_paragraphs_in_between(self):
        segs = self.segs([1, 1, 1, 1])
        rec, starts = self.split(segs, [0], [(0.0, 6.0, 0), (6.0, 12.0, 1), (12.0, 18.0, 0), (18.0, 24.0, 1)])
        self.assertEqual((starts, rec["marks"]), ([0, 6, 12, 18], [0]))

    def test_split_while_the_times_are_off(self):
        rid = time.strftime("%Y%m%d-%H%M%S-") + os.urandom(3).hex()
        segs = self.segs([1, 2, 1, 2])
        s.RECORDS_DIR.mkdir(parents=True, exist_ok=True)
        (s.RECORDS_DIR / (rid + ".wav")).write_bytes(b"0")
        s.save_record({"id": rid, "title": "t", "filename": "a.wav", "created": time.time(), "duration": 24, "audio": rid + ".wav",
                       "segments": segs, "script": s.to_text(segs), "docs": {}, "marks": [6, 18]})
        keep, s.diarize = s.diarize, lambda audio, speakers, cancel, on_progress=None: [(0.0, 12.0, 0), (12.0, 24.0, 1)]
        try:
            s.run_spk_job(s.SpkJob(rid, "auto"))
        finally:
            s.diarize = keep
        rec = s.load_record(rid)
        self.assertEqual((s.script_starts(rec["script"]), rec["marks"]), ([0, 12], [0, 12]))      # 나누면 시각이 다시 붙고, 책갈피도 제 문단에 있다

    def test_without_bookmarks(self):
        rec, _ = self.split(self.segs([1, 2, 1]), [], [(0.0, 18.0, 0)])
        self.assertFalse(rec.get("marks"))


class Unit(unittest.TestCase):
    def test_starts_read_both_stamp_forms(self):
        self.assertEqual(s.script_starts(SCRIPT), [0, 12, 65, 3723])
        self.assertEqual(s.script_starts("[00:00:12] 가\n\n그냥 줄\n\n 가운데 [00:30] 표시"), [12])
        self.assertEqual(s.script_starts(""), [])

    def test_record_marks_keeps_matching_sorted_unique(self):
        rec = {"script": SCRIPT, "marks": [65, 12.3, 12, 3723.4, 40, "12", True, None, float("nan")]}
        self.assertEqual(s.record_marks(rec), [12, 65, 3723])
        self.assertEqual(s.record_marks({"script": SCRIPT}), [])
        self.assertEqual(s.record_marks({"script": SCRIPT, "marks": "12"}), [])

    def test_without_any_time_nothing_is_dropped(self):
        """줄 앞에 시각이 하나도 없으면(시간 표시를 끈 글) 맞는 줄이 없는 것이 아니라 알 수 없는 것이다: 모두 그대로 둔다."""
        plain = "\n\n".join(LINES)
        self.assertEqual(s.record_marks({"script": plain, "marks": [65, 12, 3723]}), [12, 65, 3723])
        self.assertEqual(s.record_marks({"script": plain, "marks": [65, 65, "12", True, None, -1, 360001, float("nan"), float("inf")]}), [65])      # 이상한 값은 그래도 버린다
        self.assertEqual(s.record_marks({"script": "", "marks": [12]}), [12])
        self.assertEqual(s.record_marks({"script": "[00:00] 가\n\n나", "marks": [0, 12]}), [0])                 # 시각이 하나라도 있으면 예전처럼 맞는 것만
        self.assertEqual(s.record_marks({"script": plain + " 가운데 [00:12] 표시", "marks": [12, 65]}), [12, 65])   # 줄 가운데의 시각은 줄의 시각이 아니다

    def test_times_off_and_on_again(self):
        rid = new_record()
        s.set_mark(rid, 12, True)
        s.set_mark(rid, 3723, True)
        s.update_record(rid, lambda r: r.update(script="\n\n".join(LINES)))          # 시간 표시를 끈다
        self.assertEqual(s.load_record(rid)["marks"], [12, 3723])
        self.assertEqual(s.record_view(s.load_record(rid))["marks"], [12, 3723])
        s.update_record(rid, lambda r: r.update(memo="그사이 다른 것을 저장해도"))
        with self.assertRaises(s.UserError):
            s.set_mark(rid, 65, True)               # 꺼 둔 동안에는 어느 줄인지 몰라 새로 꽂지 못한다. 있던 것은 그대로
        self.assertEqual(s.load_record(rid)["marks"], [12, 3723])
        s.update_record(rid, lambda r: r.update(script=SCRIPT))                         # 다시 켠다
        self.assertEqual(s.load_record(rid)["marks"], [12, 3723])

    def test_set_and_unset(self):
        rid = new_record()
        rec = s.set_mark(rid, 65, True)
        self.assertEqual(rec["marks"], [65])
        rec = s.set_mark(rid, 11.8, True)          # 줄 시작에 가까우면 그 줄로 맞춘다
        self.assertEqual(rec["marks"], [12, 65])
        rec = s.set_mark(rid, 12, True)            # 두 번 켜도 하나
        self.assertEqual(rec["marks"], [12, 65])
        rec = s.set_mark(rid, 65, False)
        self.assertEqual(s.record_view(s.load_record(rid))["marks"], [12])
        rec = s.set_mark(rid, 30, False)           # 없는 것을 꺼도 그대로
        self.assertEqual(rec["marks"], [12])
        with self.assertRaises(s.UserError):
            s.set_mark(rid, 30, True)              # 그 시각에 시작하는 줄이 없다

    def test_edit_rename_and_text_export(self):
        rid = new_record()
        s.set_mark(rid, 12, True)
        s.set_mark(rid, 65, True)
        before_txt = s.load_record(rid)["script"]
        # 이름을 바꿔도 시각은 그대로라 책갈피가 남는다
        s.update_record(rid, lambda r: r.update(script=r["script"].replace("참석자 2: ", "박하늘: ")))
        self.assertEqual(s.record_view(s.load_record(rid))["marks"], [12, 65])
        # 글을 고쳐 [01:05] 줄이 사라지면 그 책갈피는 버린다
        s.update_record(rid, lambda r: r.update(script=r["script"].replace("[01:05] ", "")))
        rec = s.load_record(rid)
        self.assertEqual(rec["marks"], [12])
        self.assertNotEqual(rec["script"], before_txt)
        # 스크립트 글에는 책갈피 표시가 들어가지 않는다
        self.assertNotIn("책갈피", rec["script"])

    def test_cap(self):
        lines = ["[%s] 줄 %d" % (s.fmt_stamp(i * 2), i) for i in range(s.MAX_MARKS + 3)]
        rid = new_record("\n\n".join(lines))
        s.update_record(rid, lambda r: r.update(marks=[i * 2 for i in range(s.MAX_MARKS)]))
        self.assertEqual(len(s.load_record(rid)["marks"]), s.MAX_MARKS)
        with self.assertRaises(s.UserError) as e:
            s.set_mark(rid, s.MAX_MARKS * 2, True)
        self.assertIn("500", str(e.exception))
        s.set_mark(rid, 0, True)                    # 이미 있는 것을 켜는 것은 괜찮다
        s.set_mark(rid, 0, False)
        s.set_mark(rid, s.MAX_MARKS * 2, True)      # 하나 끄면 다시 켤 수 있다
        self.assertEqual(len(s.load_record(rid)["marks"]), s.MAX_MARKS)


class WhileRecording(unittest.TestCase):
    """녹음하면서 꽂은 때(초) -> 그때 말하고 있던 문단의 시작."""
    SEGS = [{"start": 1.4, "end": 5.0, "text": " 화분을 고르고"}, {"start": 5.2, "end": 9.0, "text": " 흙을 담아요."},
            {"start": 20.0, "end": 30.0, "text": " 물은 아침에 줘요."}, {"start": 40.7, "end": 41.0, "text": "  "}, {"start": 50.9, "end": 60.0, "text": " 끝이에요."}]

    def test_parse(self):
        self.assertEqual(s.parse_marks(None), [])
        self.assertEqual(s.parse_marks("12.5,65, 7,"), [12.5, 65.0, 7.0])
        for bad in ("가", "1,-2", "nan", "inf", "360001", "1;2", ",".join(["1"] * (s.MAX_MARKS + 1))):
            self.assertIsNone(s.parse_marks(bad), bad[:20])
        self.assertEqual(len(s.parse_marks(",".join(["1"] * s.MAX_MARKS))), s.MAX_MARKS)

    def test_snap(self):
        for t, want in ((0, 1), (1.4, 1), (7.9, 1), (9.5, 1), (14.0, 1), (15.0, 20), (20.0, 20), (29.9, 20), (40.0, 20), (41.0, 50), (59.0, 50), (99.0, 50)):
            self.assertEqual(s.snap_marks([t], self.SEGS), [want], t)
        self.assertEqual(s.snap_marks([58, 3, 7, 25], self.SEGS), [1, 20, 50])       # 한 문단에 여러 번 꽂은 것은 하나
        self.assertEqual(s.snap_marks([3], []), [])
        # 스크립트의 줄과 늘 맞는다
        rec = {"script": s.to_text(self.SEGS, timestamps=True), "marks": s.snap_marks([3, 25, 58], self.SEGS)}
        self.assertEqual(s.record_marks(rec), [1, 20, 50])


# ---------------------------------------------------------------- API 시험
def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


class Server:
    def __init__(self):
        self.dir = TMP / ("srv-%d" % int.from_bytes(os.urandom(6), "big"))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        self.port = free_port()
        self.base = "http://127.0.0.1:%d" % self.port
        env = dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:%d" % free_port())
        self.out = open(self.dir / "server.out", "w")
        self.proc = subprocess.Popen([sys.executable, str(self.dir / "Sorigul" / "app" / "sorigul.py"), "--no-browser",
                                      "--port", str(self.port)], env=env, stdout=self.out, stderr=subprocess.STDOUT)
        for _ in range(80):
            try:
                self.call("GET", "/api/ping")
                return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError("server did not start")

    def stop(self):
        self.proc.terminate()
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        self.out.close()

    def call(self, method, path, body=None, headers=None):
        data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode("utf-8")
        if method == "POST" and data is None:
            data = b""
        req = urllib.request.Request(self.base + path, data=data, method=method)
        if body is not None and not isinstance(body, bytes):
            req.add_header("Content-Type", "application/json")
        for k, v in (headers or {}).items():
            req.add_header(k, v)
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                raw = r.read().decode("utf-8")
                return r.status, (json.loads(raw) if r.headers.get_content_type() == "application/json" else raw)      # 글은 "[00:00]" 으로 시작할 수 있다
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def record_file(self, rid):
        return self.dir / "Sorigul" / "기록" / (rid + ".json")


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = Server()

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()

    def make(self):
        rid = time.strftime("%Y%m%d-%H%M%S-") + os.urandom(3).hex()
        p = self.srv.record_file(rid)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps({"id": rid, "title": "봄 장터", "filename": "a.m4a", "created": time.time(), "duration": 3800,
                                 "segments": [], "script": SCRIPT, "docs": {}}, ensure_ascii=False), encoding="utf-8")
        return rid

    def mark(self, rid, t, on):
        return self.srv.call("POST", "/api/record/mark?id=%s&t=%s&on=%s" % (rid, t, on))

    def test_flow(self):
        srv, rid = self.srv, self.make()
        self.assertEqual(srv.call("GET", "/api/record?id=" + rid)[1]["marks"], [])      # 예전 기록: 빈 목록
        code, txt0 = srv.call("GET", "/api/record/text?id=%s&ts=1" % rid)
        self.assertEqual(self.mark(rid, 65, 1), (200, {"ok": True, "marks": [65]}))
        self.assertEqual(self.mark(rid, "12.2", 1), (200, {"ok": True, "marks": [12, 65]}))
        self.assertEqual(self.mark(rid, 3723, 1)[1]["marks"], [12, 65, 3723])
        self.assertEqual(srv.call("GET", "/api/record?id=" + rid)[1]["marks"], [12, 65, 3723])
        self.assertEqual(self.mark(rid, 65, 0), (200, {"ok": True, "marks": [12, 3723]}))
        self.assertEqual(srv.call("GET", "/api/record/text?id=%s&ts=1" % rid), (code, txt0))  # 내보내기 글은 그대로
        # 글을 저장해서 [1:02:03] 줄이 없어지면 그 책갈피는 버려진다. 이름 바꾸기만으로는 남는다.
        script = srv.call("GET", "/api/record?id=" + rid)[1]["script"]
        srv.call("POST", "/api/record/save?id=" + rid, {"script": script.replace("참석자 2: ", "박하늘: ")})
        self.assertEqual(srv.call("GET", "/api/record?id=" + rid)[1]["marks"], [12, 3723])
        srv.call("POST", "/api/record/save?id=" + rid, {"script": script.replace("[1:02:03] ", "")})
        self.assertEqual(srv.call("GET", "/api/record?id=" + rid)[1]["marks"], [12])
        on_disk = json.loads(srv.record_file(rid).read_text(encoding="utf-8"))
        self.assertEqual(on_disk["marks"], [12])

    def test_time_display_switch(self):
        """화면의 ‘문단마다 시간 표시’가 하는 그대로: 시각을 뺀 글을 받아 저장하고, 나중에 시각을 넣은 글을 받아 저장한다."""
        srv = self.srv
        segs = [{"start": a, "end": a + 5, "text": t, "spk": i % 2 + 1} for i, (a, t) in enumerate(zip((0, 12, 65), LINES))]
        rid = time.strftime("%Y%m%d-%H%M%S-") + os.urandom(3).hex()
        p = srv.record_file(rid)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps({"id": rid, "title": "봄 장터", "filename": "a.m4a", "created": time.time(), "duration": 70,
                                 "segments": segs, "script": s.to_text(segs, timestamps=True), "docs": {}}, ensure_ascii=False), encoding="utf-8")
        self.assertEqual(self.mark(rid, 12, 1)[1]["marks"], [12])
        self.assertEqual(self.mark(rid, 65, 1)[1]["marks"], [12, 65])
        for ts in ("0", "1", "0", "1"):
            code, text = srv.call("GET", "/api/record/text?id=%s&ts=%s" % (rid, ts))
            self.assertEqual((code, bool(s.script_starts(text))), (200, ts == "1"))
            self.assertEqual(srv.call("POST", "/api/record/save?id=" + rid, {"script": text})[0], 200)
            self.assertEqual(srv.call("GET", "/api/record?id=" + rid)[1]["marks"], [12, 65], ts)
            self.assertEqual(json.loads(p.read_text(encoding="utf-8"))["marks"], [12, 65], ts)

    def test_marks_made_while_recording(self):
        """가짜 받아쓰기는 3초짜리 문장 셋마다 2.5초를 쉬므로 문단은 0초, 11.9초, 23.8초에 시작한다."""
        srv, f = self.srv, io.BytesIO()
        with wave.open(f, "wb") as w:
            w.setparams((1, 2, 8000, 0, "NONE", ""))
            w.writeframes(b"\x00\x08\x00\xf8" * (30 * 4000))
        name = urllib.parse.quote("화분 녹음.wav")
        for bad in ("abc", "-1", "nan"):
            self.assertEqual(srv.call("POST", "/api/start?name=%s&quality=fast&marks=%s" % (name, bad), f.getvalue()),
                             (400, {"error": "설정이 올바르지 않아요."}), bad)
        got = []
        for marks in ("&marks=" + urllib.parse.quote("14.2,2,3.5,29"), ""):
            code, j = srv.call("POST", "/api/start?name=%s&quality=fast%s" % (name, marks), f.getvalue())
            self.assertEqual((code, j["ok"]), (200, True))
            for _ in range(200):
                job = srv.call("GET", "/api/state")[1]["job"]
                if job["status"] in ("done", "error"):
                    break
                time.sleep(0.05)
            self.assertEqual(job["status"], "done")
            rec = srv.call("GET", "/api/record?id=" + job["record_id"])[1]
            got.append((s.script_starts(rec["script"]), rec["marks"]))
        self.assertEqual(got, [([0, 11, 23], [0, 11, 23]), ([0, 11, 23], [])])
        # 보통 책갈피와 똑같이 끄고 켠다
        self.assertEqual(self.mark(job["record_id"], 11, 1)[1]["marks"], [11])

    def test_validation(self):
        srv, rid = self.srv, self.make()
        for t, on in (("", 1), ("abc", 1), ("-1", 1), ("nan", 1), ("inf", 1), ("999999", 1), ("12", 2), ("12", "")):
            code, j = self.mark(rid, t, on)
            self.assertEqual((code, j.get("error")), (400, "책갈피 설정이 올바르지 않아요."), (t, on))
        code, j = self.mark(rid, 30, 1)
        self.assertEqual((code, j["error"]), (400, "그 줄을 찾지 못했어요. 글이 그사이 바뀌었을 수 있어요."))
        self.assertEqual(self.mark("20200101-000000-aaaaaa", 12, 1)[0], 404)
        self.assertEqual(self.mark("../etc", 12, 1)[0], 404)
        self.assertEqual(srv.call("POST", "/api/record/mark?id=%s&t=12&on=1" % rid, headers={"Origin": "http://evil.example"})[0], 403)
        self.assertEqual(srv.call("GET", "/api/record?id=" + rid)[1]["marks"], [])

    def test_cap(self):
        srv, rid = self.srv, self.make()
        lines = ["[%s] 줄 %d" % (s.fmt_stamp(i), i) for i in range(s.MAX_MARKS + 1)]
        srv.call("POST", "/api/record/save?id=" + rid, {"script": "\n\n".join(lines)})
        p = srv.record_file(rid)
        d = json.loads(p.read_text(encoding="utf-8"))
        d["marks"] = list(range(s.MAX_MARKS))
        p.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
        code, j = self.mark(rid, s.MAX_MARKS, 1)
        self.assertEqual((code, j["error"]), (400, "책갈피는 500개까지 둘 수 있어요."))
        self.assertEqual(len(srv.call("GET", "/api/record?id=" + rid)[1]["marks"]), s.MAX_MARKS)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    result = unittest.TextTestRunner(verbosity=1, stream=sys.stdout).run(suite)
    bad = len(result.failures) + len(result.errors)
    print("RESULT: %d passed, %d failed" % (result.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
