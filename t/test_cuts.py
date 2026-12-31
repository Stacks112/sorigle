# -*- coding: utf-8 -*-
"""바뀐 줄만 보내는 저장(/api/record/save 의 cuts) 시험: 창이 닫힐 때는 64KB 까지만 보낼 수 있어서 긴 글은 화면이 바뀐 줄만 보낸다.
통째로 보낸 것과 똑같이 저장되는지(자막 조각, 고친 때, 책갈피까지), 글이 그사이 바뀌었으면 아무것도 바꾸지 않는지, 이상한 모양은 받지 않는지.

가짜 Whisper(SORIGUL_FAKE=1)를 쓴다. 이름과 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_cuts.py   (끝에 "RESULT: n passed, m failed")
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-cuts-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"):
    os.environ.pop(k, None)
os.environ["no_proxy"] = "*"
RECS = TMP / "Sorigul" / "기록"
WHOLE, CUT = "20270101-090000-aaaaaa", "20270101-090001-bbbbbb"
LINES = ["[%02d:%02d] %d번째 화분에 물을 줬어요. 🌱" % (k // 6, k % 6 * 10, k) for k in range(600)]
SCRIPT = "\n\n".join(LINES)


def record(rid):
    return {"id": rid, "title": "화분 회의", "filename": "가.m4a", "created": 1798000000, "date": "2027-01-01", "people": "", "duration": 6000, "script": SCRIPT, "memo": "첫 줄\n둘째 줄\n",
            "segments": [{"start": k * 10, "end": k * 10 + 9, "text": "%d번째 화분에 물을 줬어요. 🌱" % k} for k in range(600)], "marks": [30],
            "docs": {"summary": {"text": "## 요약\n- 물 주기\n- 흙 고르기", "made": 1, "lang": "ko"}}}


class Cuts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with socket.socket() as so:
            so.bind(("127.0.0.1", 0))
            port = so.getsockname()[1]
        cls.base = "http://127.0.0.1:%d" % port
        cls.proc = subprocess.Popen([sys.executable, "-B", str(APP / "sorigul.py"), "--no-browser", "--port", str(port)],
                                    env=dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:9"), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                urllib.request.urlopen(cls.base + "/api/ping", timeout=5).read()
                return
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("server did not start")

    @classmethod
    def tearDownClass(cls):
        cls.proc.kill()
        cls.proc.wait()

    def setUp(self):
        RECS.mkdir(parents=True, exist_ok=True)
        for rid in (WHOLE, CUT):
            (RECS / (rid + ".json")).write_text(json.dumps(record(rid), ensure_ascii=False), encoding="utf-8")

    def save(self, rid, body):
        req = urllib.request.Request(self.base + "/api/record/save?id=" + rid, data=json.dumps(body).encode("utf-8"), method="POST")
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def disk(self, rid):
        rec = json.loads((RECS / (rid + ".json")).read_text(encoding="utf-8"))
        for k in ("id", "updated"):
            rec.pop(k, None)
        rec["docs"]["summary"]["edited"] = bool(rec["docs"]["summary"].get("edited"))
        return rec

    def test_the_same_as_the_whole_text(self):
        """바뀐 줄만 보낸 것과 통째로 보낸 것이 똑같이 남는다."""
        script = SCRIPT.split("\n")
        now = script[:8] + ["[00:40] 넷째 화분은 창가로 옮겼어요. 🌵"] + script[9:]
        memo, summary = "첫 줄\n고친 둘째 줄\n더한 줄\n", "## 요약\n- 흙 고르기"
        cuts = {"script": {"at": 8, "of": len(script), "was": [script[8]], "new": [now[8]]}, "memo": {"at": 1, "of": 3, "was": ["둘째 줄"], "new": ["고친 둘째 줄", "더한 줄"]},
                "summary": {"at": 1, "of": 3, "was": ["- 물 주기"], "new": []}}
        code, a = self.save(WHOLE, {"title": "새 제목", "script": "\n".join(now), "memo": memo, "docs": {"summary": summary}})
        code2, b = self.save(CUT, {"title": "새 제목", "cuts": cuts})
        self.assertEqual((code, code2, a["script_edited_loose"], b["script_edited_loose"]), (200, 200, False, False))
        got = self.disk(CUT)
        self.assertEqual((got["script"], got["memo"], got["docs"]["summary"]["text"], got["title"]), ("\n".join(now), memo, summary, "새 제목"))
        self.assertEqual(got["segments"][4]["text"], "넷째 화분은 창가로 옮겼어요. 🌵")
        self.assertEqual(got, self.disk(WHOLE))

    def test_a_text_that_changed_meanwhile_is_left_alone(self):
        was = self.disk(CUT)
        lines = SCRIPT.split("\n")
        for cut in ({"at": 8, "of": len(lines), "was": ["[00:40] 다른 글"], "new": ["x"]}, {"at": 8, "of": len(lines) + 1, "was": [lines[8]], "new": ["x"]},
                    {"at": len(lines) + 5, "of": len(lines), "was": [lines[8]], "new": ["x"]}):
            code, r = self.save(CUT, {"title": "넣으면 안 되는 제목", "cuts": {"script": cut}})
            self.assertEqual((code, r["error"]), (400, "그사이 글이 바뀌어서 고친 것을 넣지 못했어요."))
        self.assertEqual(self.disk(CUT), was)           # 함께 온 다른 것도 넣지 않는다
        self.assertEqual(self.save(CUT, {"cuts": {"minutes": {"at": 0, "of": 1, "was": [""], "new": ["# 회의록", "- 안건"]}}})[0], 200)      # 아직 없던 글에 적은 것
        self.assertEqual(self.disk(CUT)["docs"]["minutes"]["text"], "# 회의록\n- 안건")

    def test_the_same_edit_that_got_there_first(self):
        """닫히기 전에 통째로 보내던 저장이 먼저 닿았다: 이미 그렇게 되어 있으면 그대로 두고, 함께 온 것은 넣는다."""
        lines = SCRIPT.split("\n")
        cut = {"at": 8, "of": len(lines), "was": [lines[8]], "new": ["[00:40] 고친 줄이에요.", "", "[00:45] 더한 줄이에요."]}
        now = "\n".join(lines[:8] + cut["new"] + lines[9:])
        self.assertEqual(self.save(CUT, {"script": now})[0], 200)
        self.assertEqual(self.save(CUT, {"title": "새 제목", "cuts": {"script": cut}})[0], 200)
        self.assertEqual((self.disk(CUT)["script"], self.disk(CUT)["title"]), (now, "새 제목"))

    def test_odd_shapes(self):
        was = self.disk(CUT)
        good = {"at": 0, "of": 3, "was": ["첫 줄"], "new": ["x"]}
        for cuts in (None, [], "x", {"title": good}, {"memo": 3}, {"memo": dict(good, at=-1)}, {"memo": dict(good, at=True)}, {"memo": dict(good, was="첫 줄")}, {"memo": dict(good, new=[3])}, {"memo": {}}):
            self.assertEqual(self.save(CUT, {"cuts": cuts}), (400, {"error": "저장할 내용이 올바르지 않아요."}), cuts)
        self.assertEqual(self.save(CUT, {"cuts": {"memo": dict(good, new=["가" * 20001])}}), (400, {"error": "메모가 너무 길어요. 20000자까지 쓸 수 있어요."}))
        self.assertEqual(self.disk(CUT), was)


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
