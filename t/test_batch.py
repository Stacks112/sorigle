# -*- coding: utf-8 -*-
"""여러 기록을 한꺼번에: 폴더로 옮기기, 중요 표시, 휴지통으로 옮기기와 되살리기(도중에 안 되는 것이 있을 때), 글을 담은 zip 의 내용과 이름, 한도, API.

이름과 글은 모두 지어낸 것이다. 진짜 AI는 쓰지 않는다 (stub/fake_ollama.py 는 'AI가 쓰는 중인 기록은 지우지 못한다'를 볼 때만).
쓰는 법: venv/bin/python -I t/test_batch.py   (끝에 "RESULT: n passed, m failed")
"""
import io
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unicodedata
import unittest
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from unittest import mock
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-batch-"))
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

A, B, C = ("20261220-10000%d-%s" % (i, x * 6) for i, x in enumerate("abc"))
GONE = "20261220-100009-ffffff"
SCRIPT = "[00:00] 초록 화분으로 정했어요.\n\n[00:10] 물은 월요일에 줍니다."


def record(rid=A, **more):
    rec = {"id": rid, "title": "화분 모임", "filename": "가.m4a", "created": 1766200000 + int(rid[14]), "date": "2026-12-20", "people": "", "duration": 60,
           "script": SCRIPT, "segments": [], "docs": {}, "folder": "", "star": False, "memo": "비밀 메모", "audio": rid + ".m4a"}
    rec.update(more)
    return rec


def put(rec, folder=None):
    folder = folder or s.RECORDS_DIR
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (rec["id"] + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")
    (folder / (rec["id"] + ".m4a")).write_bytes(b"not a real sound")


def entries(data):
    """zip 을 열어 {이름: 바이트} 로. 망가진 곳이 없는지도 본다."""
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        assert z.testzip() is None
        names = z.namelist()
        assert len(names) == len(set(names))
        return {n: z.read(n) for n in names}


class Clean(unittest.TestCase):
    def setUp(self):
        shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
        s.RECORDS_DIR.mkdir(parents=True)
        for rid in (A, B, C):
            put(record(rid))


class Batch(Clean):
    def test_move(self):
        s.save_folders(["화단", "온실"])
        r = s.batch_records("folder", [A, C], "화단")
        self.assertEqual((r["ok"], r["done"], r["failed"], [b["folder"] for b in r["briefs"]]), (True, [A, C], [], ["화단", "화단"]))
        self.assertEqual([s.load_record(x)["folder"] for x in (A, B, C)], ["화단", "", "화단"])
        self.assertTrue(s.batch_records("folder", [A], "")["ok"])
        self.assertEqual(s.load_record(A)["folder"], "")
        self.assertRaises(s.UserError, s.batch_records, "folder", [A], "없는 폴더")
        self.assertEqual(s.load_record(A)["folder"], "")

    def test_star_and_nothing_to_do(self):
        self.assertTrue(s.batch_records("star", [A, B], True)["ok"])
        self.assertEqual([s.load_record(x)["star"] for x in (A, B, C)], [True, True, False])
        with mock.patch.object(s, "save_record", side_effect=AssertionError("다시 쓰지 않아도 된다")):
            r = s.batch_records("star", [A, B], True)       # 이미 그런 것은 된 것으로 치고 파일을 건드리지 않는다
        self.assertEqual((r["done"], len(r["briefs"])), ([A, B], 2))
        self.assertTrue(s.batch_records("star", [A], False)["ok"])
        self.assertEqual([s.load_record(x)["star"] for x in (A, B)], [False, True])

    def test_a_failure_in_the_middle(self):
        """가운데 하나를 저장하지 못해도 나머지는 되고, 된 것과 안 된 것을 따로 알린다."""
        real = s.save_record

        def broken(rec):
            if rec["id"] == B:
                raise OSError("디스크가 가득 참")
            real(rec)
        with mock.patch.object(s, "save_record", broken):
            r = s.batch_records("star", [A, B, C], True)
        self.assertEqual((r["ok"], r["done"], r["failed"]), (False, [A, C], [{"id": B, "error": s.BATCH_FAILED}]))
        self.assertEqual([s.load_record(x)["star"] for x in (A, B, C)], [True, False, True])
        r = s.batch_records("star", [GONE, A, "../밖"], False)
        self.assertEqual((r["done"], r["failed"]), ([A], [{"id": x, "error": "기록을 찾지 못했어요."} for x in (GONE, "../밖")]))

    def test_trash_and_back(self):
        s.save_folders(["화단"])
        s.batch_records("folder", [A], "화단")
        before = {x: s.load_record(x) for x in (A, B)}
        r = s.batch_records("trash", [A, GONE, B])
        self.assertEqual((r["ok"], r["done"], [x["id"] for x in r["failed"]], r["briefs"]), (False, [A, B], [GONE], []))
        self.assertEqual(([x["id"] for x in s.list_records()], sorted(x["id"] for x in s.list_trash())), ([C], [A, B]))
        self.assertTrue((s.RECORDS_DIR / (A + ".m4a")).exists())           # 녹음은 휴지통에 있는 동안 그대로 둔다
        self.assertEqual(s.batch_records("trash", [A])["done"], [A])       # 두 번 눌러도 된 것으로
        r = s.batch_records("restore", [A, B, C])
        self.assertEqual((r["done"], r["failed"]), ([A, B], [{"id": C, "error": "휴지통에서 그 기록을 찾지 못했어요."}]))
        self.assertEqual({x: s.load_record(x) for x in (A, B)}, before)

    def test_busy_record_stays(self):
        job = s.AiJob(B, ["summary"], "m", "meeting", "ko")
        with mock.patch.object(s, "_ai_job", job):
            r = s.batch_records("trash", [A, B, C])
            self.assertEqual((r["done"], [x["id"] for x in r["failed"]]), ([A, C], [B]))
            self.assertIn("AI가 글을 만드는 중", r["failed"][0]["error"])
            self.assertEqual(s.batch_records("star", [B], True)["done"], [B])      # 지우는 일이 아니면 해도 된다
        self.assertEqual([x["id"] for x in s.list_records()], [B])

    def test_ids(self):
        self.assertEqual(s.batch_ids({"ids": [A, B, A]}, 2, "많음"), [A, B])
        for bad in ({}, {"ids": "x"}, {"ids": [1]}, {"ids": []}, {"ids": None}, {"ids": [A, B, C]}):
            self.assertRaises(s.UserError, s.batch_ids, bad, 2, "많음")


class Zip(Clean):
    def test_contents(self):
        put(record(A, title="3분기 회의", docs={"summary": {"text": "## 한눈에 보기\n- 화분"}, "minutes": {"text": " \n"}, "tasks": {"text": "하늘 | 물 주기 | 월요일"}}))
        put(record(B, title="온실 안내", source="doc", pages=1, script="[p.1] 첫 쪽"))
        got = entries(s.records_zip([A, B]))
        self.assertEqual(list(got), ["3분기 회의_스크립트.txt", "3분기 회의_요약.txt", "3분기 회의_할 일.txt", "온실 안내_본문.txt"])
        self.assertEqual(got["3분기 회의_스크립트.txt"], b"\xef\xbb\xbf" + SCRIPT.replace("\n", "\r\n").encode("utf-8"))      # 화면의 '.txt 저장'과 같은 글
        self.assertEqual(got["3분기 회의_요약.txt"].decode("utf-8-sig"), "## 한눈에 보기\r\n- 화분")
        self.assertEqual(got["온실 안내_본문.txt"].decode("utf-8-sig"), "[p.1] 첫 쪽")
        self.assertNotIn("비밀 메모".encode("utf-8"), b"".join(got.values()))       # 메모는 넣지 않는다
        with zipfile.ZipFile(io.BytesIO(s.records_zip([A]))) as z:
            self.assertTrue(all(i.flag_bits & 0x800 for i in z.infolist()))         # 한글 이름은 UTF-8 로 적었다고 표시한다
            self.assertEqual(z.infolist()[0].date_time[:3], time.localtime(1766200000)[:3])

    def test_same_titles(self):
        put(record(A, title="Plan"))
        put(record(B, title="plan"))
        put(record(C, title="Plan (2)"))
        got = list(entries(s.records_zip([A, B, C])))
        self.assertEqual(got, ["Plan_스크립트.txt", "plan (2)_스크립트.txt", "Plan (2) (2)_스크립트.txt"])
        self.assertEqual(len({n.casefold() for n in got}), 3)

    def test_names_windows_takes(self):
        titles = ['가/나\\다:라*마?바"사<아>자|차', "..", "CON", "끝에 점... ", "", "줄\n바꿈\t탭", "../../밖", "긴" * 300, unicodedata.normalize("NFD", "화분"), "화분"]
        ids = ["20261221-1000%02d-abcdef" % i for i in range(len(titles))]
        for rid, t in zip(ids, titles):
            put(record(rid, title=t))
        got = list(entries(s.records_zip(ids)))
        self.assertEqual(len(got), len(titles))
        for n in got:
            self.assertIsNone(re.search(r'[\\/:*?"<>|\x00-\x1f\x7f]', n), n)
            self.assertFalse(n.startswith((" ", ".")) or n[:-4].endswith((" ", ".")), n)
            self.assertLess(len(n), 130)
            self.assertIsNone(re.match(r"(?i)(con|prn|aux|nul|com\d|lpt\d)(\.|$)", n), n)
        self.assertEqual(got[0], "가_나_다_라_마_바_사_아_자_차_스크립트.txt")
        self.assertEqual(got[1], "녹음_스크립트.txt")
        self.assertEqual(got[-2:], ["화분_스크립트.txt", "화분 (2)_스크립트.txt"])

    def test_missing_and_broken(self):
        (s.RECORDS_DIR / (B + ".json")).write_text("{망가짐", encoding="utf-8")
        put(record(C, created="어제", script=None))
        got = entries(s.records_zip([A, B, GONE, C]))
        self.assertEqual(list(got), ["화분 모임_스크립트.txt", "화분 모임 (2)_스크립트.txt", s.ZIP_LOST_NAME])
        self.assertIn("2개는", got[s.ZIP_LOST_NAME].decode("utf-8-sig"))
        self.assertEqual(got["화분 모임 (2)_스크립트.txt"], b"\xef\xbb\xbf")
        self.assertRaises(KeyError, s.records_zip, [GONE, "../밖"])
        s.trash_record(A)
        self.assertRaises(KeyError, s.records_zip, [A])               # 휴지통의 기록은 받지 않는다


def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        home = TMP / "srv"
        shutil.copytree(APP, home / "Sorigul" / "app", ignore=shutil.ignore_patterns("__pycache__"))
        cls.recs = home / "Sorigul" / "기록"
        for rid in (A, B, C):
            put(record(rid), cls.recs)
        port, oport = free_port(), free_port()
        cls.base = "http://127.0.0.1:%d" % port
        cls.stub = subprocess.Popen([sys.executable, str(ROOT / "stub" / "fake_ollama.py"), str(oport), "gemma3:4b", "--slow"],
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cls.out = open(home / "server.out", "w")
        cls.proc = subprocess.Popen([sys.executable, str(home / "Sorigul" / "app" / "sorigul.py"), "--no-browser", "--port", str(port)],
                                    env=dict(os.environ, SORIGUL_OLLAMA="http://127.0.0.1:%d" % oport), stdout=cls.out, stderr=subprocess.STDOUT)
        for _ in range(100):
            try:
                if cls.call("/api/state?ai=1")[1]["ai"]["running"]:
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
    def raw(cls, path, body=None, headers=None):
        data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode("utf-8")
        req = urllib.request.Request(cls.base + path, data=data, method="GET" if body is None else "POST", headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status, r.read(), r.headers
        except urllib.error.HTTPError as e:
            return e.code, e.read(), e.headers

    @classmethod
    def call(cls, path, body=None, headers=None):
        code, data, _ = cls.raw(path, body, headers)
        return code, json.loads(data.decode("utf-8"))

    def test_1_batch(self):
        self.call("/api/folders", {"folders": ["화단"]})
        code, r = self.call("/api/records/batch", {"action": "folder", "ids": [A, B, GONE], "folder": " 화단 "})
        self.assertEqual((code, r["ok"], r["done"], [x["id"] for x in r["failed"]]), (200, False, [A, B], [GONE]))
        self.assertEqual([b["folder"] for b in r["briefs"]], ["화단", "화단"])
        code, r = self.call("/api/records/batch", {"action": "star", "ids": [A, B, C], "star": True})
        self.assertEqual((code, r["ok"], len(r["done"])), (200, True, 3))
        recs = {x["id"]: x for x in self.call("/api/records")[1]["records"]}
        self.assertEqual([(recs[x]["folder"], recs[x]["star"]) for x in (A, B, C)], [("화단", True), ("화단", True), ("", True)])
        code, r = self.call("/api/records/batch", {"action": "trash", "ids": [A, B]})
        self.assertEqual((code, r), (200, {"ok": True, "done": [A, B], "failed": [], "briefs": []}))
        self.assertEqual(self.call("/api/records")[1]["trash"], 2)
        code, r = self.call("/api/records/batch", {"action": "restore", "ids": [A, B]})
        self.assertEqual((code, r["ok"], [b["star"] for b in r["briefs"]]), (200, True, [True, True]))
        with urllib.request.urlopen(self.base + "/api/record/audio?id=" + A) as f:
            self.assertEqual(f.read(), b"not a real sound")

    def test_2_bad_requests(self):
        for body in ({}, {"action": "folder", "ids": [A]}, {"action": "folder", "ids": [A], "folder": 3}, {"action": "star", "ids": [A], "star": 1}, {"action": "star", "ids": [A]},
                     {"action": "forever", "ids": [A]}, {"action": ["star"], "ids": [A], "star": True}, {"action": "trash", "ids": A}, {"action": "trash", "ids": [3]}, b"x", b""):
            self.assertEqual(self.call("/api/records/batch", body), (400, {"error": s.BATCH_BAD}), body)
        self.assertEqual(self.call("/api/records/batch", {"action": "trash", "ids": []}), (400, {"error": s.BATCH_NONE}))
        self.assertEqual(self.call("/api/records/batch", {"action": "folder", "ids": [A], "folder": "없는 폴더"}), (400, {"error": "그런 폴더가 없어요."}))
        code, r = self.call("/api/records/batch", {"action": "trash", "ids": ["x%d" % i for i in range(s.BATCH_MAX + 1)]})
        self.assertEqual((code, "1000개까지" in r["error"]), (400, True))
        for p in ("/api/records/batch", "/api/records/zip"):
            self.assertEqual(self.call(p, {"action": "trash", "ids": [A]}, {"Origin": "http://evil.invalid"})[0], 403)
        self.assertEqual(len(self.call("/api/records")[1]["records"]), 3)

    def test_3_zip(self):
        code, data, head = self.raw("/api/records/zip", {"ids": [C, A]})
        self.assertEqual((code, head["Content-Type"], int(head["Content-Length"])), (200, "application/zip", len(data)))
        self.assertIn('filename="records.zip"', head["Content-Disposition"])
        self.assertIn(urllib.parse.quote("소리글_기록_"), head["Content-Disposition"])
        got = entries(data)
        self.assertEqual(list(got), ["화분 모임_스크립트.txt", "화분 모임 (2)_스크립트.txt"])
        self.assertEqual(got["화분 모임_스크립트.txt"].decode("utf-8-sig").replace("\r\n", "\n"), self.call("/api/record?id=" + C)[1]["script"])
        self.assertEqual(self.call("/api/records/zip", {"ids": []}), (400, {"error": s.BATCH_NONE}))
        self.assertEqual(self.call("/api/records/zip", b"[]"), (400, {"error": s.BATCH_BAD}))
        self.assertEqual(self.call("/api/records/zip", {"ids": [GONE]}), (404, {"error": "기록을 찾지 못했어요."}))

    def test_4_zip_limit(self):
        ids = ["20261222-1%05d-abcdef" % i for i in range(s.ZIP_MAX + 1)]
        self.assertEqual(self.call("/api/records/zip", {"ids": ids}), (400, {"error": "글은 한 번에 200개까지 받을 수 있어요. 기록을 나눠서 골라 주세요."}))
        for rid in ids:
            put(record(rid), self.recs)
        code, data, _ = self.raw("/api/records/zip", {"ids": ids[:s.ZIP_MAX]})
        self.assertEqual((code, len(entries(data))), (200, s.ZIP_MAX))
        code, r = self.call("/api/records/batch", {"action": "trash", "ids": ids})
        self.assertEqual((code, len(r["done"])), (200, s.ZIP_MAX + 1))
        self.assertEqual(self.call("/api/trash/empty", b"")[1]["deleted"], s.ZIP_MAX + 1)

    def test_5_busy(self):
        """AI가 글을 만드는 기록은 남고, 까닭을 알린다."""
        self.assertEqual(self.call("/api/ai/start?id=%s&kinds=summary&model=gemma3:4b" % B, b"")[0], 200)
        code, r = self.call("/api/records/batch", {"action": "trash", "ids": [A, B]})
        self.assertEqual((code, r["ok"], r["done"], r["failed"]), (200, False, [A], [{"id": B, "error": "이 기록으로 AI가 글을 만드는 중이에요. 끝난 뒤에 지워 주세요."}]))
        for _ in range(300):
            if self.call("/api/state")[1]["ai_job"]["status"] in ("done", "error"):
                break
            time.sleep(0.1)
        self.assertIn("화분 모임_요약.txt", entries(self.raw("/api/records/zip", {"ids": [B]})[1]))


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
