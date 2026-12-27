# -*- coding: utf-8 -*-
"""폴더 이름을 바꾸면 그 폴더를 가리키던 것이 모두 따라가는지 시험: 기록, 휴지통의 기록, 지금 받아쓰는 녹음, 끝내지 못한 받아쓰기,
그 폴더에 묻던 대화와 질문. (화면이 기억하는 폴더는 uitest/run_folders.js)

시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_folder_rename.py   (끝에 "RESULT: n passed, m failed")
"""
import json
import os
import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-folder-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402


def write_record(rid, title="기록", script="[00:00] 화분을 옮겼어요.", **extra):
    rec = dict({"id": rid, "title": title, "filename": "가.m4a", "created": 1000.0 + int(rid[9:15]), "date": "2026-12-26", "people": "",
                "duration": 60, "script": script, "segments": [], "docs": {}}, **extra)
    s.save_record(rec)
    return rec


A, B, C, D = ["20261226-0900%02d-aaaaaa" % i for i in range(1, 5)]


class Rename(unittest.TestCase):
    def setUp(self):
        shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
        s._current = None
        s.save_folders(["화분", "장터"])
        for rid, folder in ((A, "화분"), (B, "장터"), (C, "화분"), (D, "")):
            write_record(rid, folder=folder)
        s.trash_record(C)

    def tearDown(self):
        s._current = None

    def folder(self, rid):
        return s.load_record(rid)["folder"]

    def test_records_and_trash(self):
        self.assertEqual(s.rename_folder("화분", "큰 화분"), ["큰 화분", "장터"])
        self.assertEqual([self.folder(x) for x in (A, B, D)], ["큰 화분", "장터", ""])
        self.assertEqual({x["id"]: x["folder"] for x in s.list_records()}, {A: "큰 화분", B: "장터", D: ""})
        self.assertEqual([(x["id"], x["folder"]) for x in s.list_trash()], [(C, "큰 화분")])
        self.assertEqual(s.restore_record(C)["folder"], "큰 화분")

    def test_the_recording_being_transcribed(self):
        audio = TMP / "가.wav"
        for folder, want in (("화분", "큰 화분"), ("장터", "장터"), ("", "")):
            s.save_folders(["화분", "장터"])
            audio.write_bytes(b"0" * 100)
            s._current = job = s.Job("가.wav", audio, "ko", "fast", folder=folder)
            s.rename_folder("화분", "큰 화분")
            self.assertEqual(job.folder, want)
            self.assertEqual(s.load_record(s.new_record(job)["id"])["folder"], want)

    def test_a_transcription_cut_off(self):
        """받아쓰다 꺼진 일: 다음에 이어서 하면 새 이름의 폴더에 들어간다."""
        s._save_unfinished([{"id": "a1", "name": "가.wav", "file": "", "size": 1, "created": time.time(), "q": {"again": A, "folder": "화분", "lang": "ko"}},
                            {"id": "b1", "name": "나.wav", "file": "", "size": 2, "created": time.time(), "q": {"again": B, "folder": "장터", "lang": "ko"}}])
        s.rename_folder("화분", "큰 화분")
        self.assertEqual([x["q"]["folder"] for x in s._read_unfinished()], ["큰 화분", "장터"])
        self.assertEqual([x["q"]["lang"] for x in s._read_unfinished()], ["ko", "ko"])

    def test_questions_asked_of_the_folder(self):
        """그 폴더에 묻던 대화뿐 아니라, 이름을 짓지 않은 지난 질문의 범위도: 이어서 물으면 그 범위를 다시 쓴다."""
        scope = {"kind": "folder", "folder": "화분", "count": 1}
        s.add_askall({"id": "q1", "q": "언제 옮겨요?", "a": "금요일이요.", "made": 1, "model": "m", "scope": scope, "sources": []})
        s.add_askall({"id": "q2", "q": "장터는요?", "a": "토요일이요.", "made": 2, "model": "m", "scope": dict(scope, folder="장터"), "sources": []})
        s.rename_folder("화분", "큰 화분")
        self.assertEqual({x["id"]: x["scope"]["folder"] for x in s.load_askall()}, {"q1": "큰 화분", "q2": "장터"})
        self.assertEqual(s.askall_scope({"folder": s.load_askall()[1]["scope"]["folder"]})[1], [A])

    def test_a_refused_name_changes_nothing(self):
        for new in ("장터", "", "가" * 200):
            self.assertRaises(s.UserError, s.rename_folder, "화분", new)
        self.assertRaises(s.UserError, s.rename_folder, "없는 폴더", "가")
        self.assertEqual((s.load_folders(), self.folder(A)), (["화분", "장터"], "화분"))


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
