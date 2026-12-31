# -*- coding: utf-8 -*-
"""기록 목록 시험: 바뀌지 않은 기록은 다시 읽지 않고(메모리에 추려 둔 것을 쓴다), 고치기·지우기·되살리기·녹음이 없어진 것·다른 곳에서 바뀐 파일은
바로 목록에 나타나야 한다. 제목 아래에 보이는 자주 나온 낱말(words)을 세는 법도 여기서 본다 (화면의 것과 같은지는 uitest/run_places.js).

시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_list_cache.py   (끝에 "RESULT: n passed, m failed")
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-list-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402
from unittest import mock


def write_record(rid, title="기록", script="[00:00] 화분을 옮겼어요.", **extra):
    rec = dict({"id": rid, "title": title, "filename": "가.m4a", "created": 1000.0 + int(rid[9:15]), "date": "2026-12-26", "people": "",
                "duration": 60, "script": script, "segments": [], "docs": {}}, **extra)
    s.save_record(rec)
    return rec


A, B, C = ["20261226-0900%02d-aaaaaa" % i for i in range(1, 4)]


def slow_list():
    """추려 둔 것 없이 파일을 모두 읽어 만든 목록 (예전의 list_records). 늘 이것과 같아야 한다."""
    out = [s.record_brief(json.loads(p.read_text(encoding="utf-8"))) for p in s.record_files()]
    return sorted(out, key=lambda r: r["created"], reverse=True)


class List(unittest.TestCase):
    def setUp(self):
        shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
        s.save_folders(["화분"])
        for rid, title in ((A, "가"), (B, "나"), (C, "다")):
            write_record(rid, title)

    def reads(self, do):
        """do 를 하는 동안 읽은 기록 파일의 수와 do 의 결과."""
        n, load = [0], json.load

        def count(f, *a, **kw):
            n[0] += 1
            return load(f, *a, **kw)
        with mock.patch.object(s.json, "load", count):
            out = do()
        return n[0], out

    def same(self):
        got = s.list_records()
        self.assertEqual(got, slow_list())
        return got

    def test_an_unchanged_library_is_not_read_again(self):
        s.trash_record(C)
        s.list_records(), s.list_trash()
        self.assertEqual(self.reads(s.list_records)[0], 0)
        self.assertEqual(self.reads(s.list_trash)[0], 0)
        s.update_record(A, lambda r: r.update(title="가가"))
        n, got = self.reads(s.list_records)
        self.assertEqual((n, [x["title"] for x in got]), (1, ["나", "가가"]))           # 고친 하나만 읽는다
        self.assertEqual(self.reads(s.list_records)[0], 0)

    def test_every_change_shows_at_once(self):
        self.assertEqual([x["title"] for x in self.same()], ["다", "나", "가"])
        s.update_record(B, lambda r: r.update(title="나나", star=True, folder="화분", docs={"summary": {"text": "요약"}}))
        got = {x["id"]: x for x in self.same()}[B]
        self.assertEqual((got["title"], got["star"], got["folder"], got["has"]["summary"]), ("나나", True, "화분", True))
        s.rename_folder("화분", "큰 화분")
        self.assertEqual({x["id"]: x["folder"] for x in self.same()}[B], "큰 화분")
        s.save_folders([])
        self.assertEqual({x["id"]: x["folder"] for x in self.same()}[B], "")
        s.trash_record(B)
        self.assertEqual(([x["id"] for x in self.same()], [(x["id"], x["title"]) for x in s.list_trash()]), ([C, A], [(B, "나나")]))
        s.restore_record(B)
        self.assertEqual(([x["id"] for x in self.same()], s.list_trash()), ([C, B, A], []))
        s.destroy_record(C)
        self.assertEqual([x["id"] for x in self.same()], [B, A])
        write_record("20261226-101010-bbbbbb", "새 기록")
        self.assertEqual([x["title"] for x in self.same()], ["새 기록", "나나", "가"])

    def test_a_record_trashed_again_after_an_edit(self):
        s.trash_record(A)
        first = s.list_trash()[0]["trashed"]
        s.restore_record(A)
        s.update_record(A, lambda r: r.update(title="고친 제목"))
        time.sleep(0.02)
        s.trash_record(A)
        got = s.list_trash()
        self.assertEqual([x["title"] for x in got], ["고친 제목"])
        self.assertGreater(got[0]["trashed"], first)

    def test_the_sound_is_looked_up_every_time(self):
        """기록 파일은 그대로인데 녹음 파일만 없어지거나 돌아올 수 있다."""
        s.update_record(A, lambda r: r.update(audio=A + ".m4a"))
        has = lambda: {x["id"]: x["has_audio"] for x in self.same()}[A]
        self.assertFalse(has())
        (s.RECORDS_DIR / (A + ".m4a")).write_bytes(b"0")
        self.assertTrue(has())
        (s.RECORDS_DIR / (A + ".m4a")).unlink()
        self.assertFalse(has())

    def test_a_file_changed_by_someone_else(self):
        """소리글이 아닌 프로그램이나 다른 탭(웹판)이 파일을 바꾸거나 지웠을 때."""
        s.list_records()
        rec = json.loads(s.rec_path(A).read_text(encoding="utf-8"))
        s.rec_path(A).write_text(json.dumps(dict(rec, title="밖에서 고친 제목"), ensure_ascii=False), encoding="utf-8")
        s.rec_path(B).unlink()
        self.assertEqual([x["title"] for x in self.same()], ["다", "밖에서 고친 제목"])

    def test_broken_and_busy_files(self):
        s.list_records()
        s.rec_path(A).write_text("{", encoding="utf-8")
        self.assertEqual([x["id"] for x in s.list_records()], [C, B])
        write_record(A, "고친 기록")
        self.assertEqual([x["id"] for x in s.list_records()], [C, B, A])
        # 잠깐 읽을 수 없는 파일은 목록에서 사라지지 않고, 풀리면 새 내용이 보인다
        rec = json.loads(s.rec_path(A).read_text(encoding="utf-8"))
        s.rec_path(A).write_text(json.dumps(dict(rec, title="잠긴 사이에 고침"), ensure_ascii=False), encoding="utf-8")
        with mock.patch.object(s, "open", side_effect=PermissionError(13, "in use"), create=True):
            self.assertEqual([x["title"] for x in s.list_records()], ["다", "나", "고친 기록"])
        self.assertEqual([x["title"] for x in s.list_records()], ["다", "나", "잠긴 사이에 고침"])

    def test_callers_cannot_change_what_is_kept(self):
        got = s.list_records()[0]
        got["title"], got["has"]["summary"] = "망가짐", True
        self.assertEqual((s.list_records()[0]["title"], s.list_records()[0]["has"]["summary"]), ("다", False))

    def test_old_trash_is_still_cleared(self):
        s.trash_record(A)
        s.list_trash()
        today = s.datetime.date.today().toordinal()     # 그동안 날마다 썼다: 기한은 쓴 날로도 센다 (t/test_two_windows.py)
        s.write_json(s.TRASH_DAYS_PATH, {"days": list(range(today, today + s.TRASH_DAYS + 1))})
        with mock.patch.object(s.time, "time", lambda now=time.time(): now + (s.TRASH_DAYS + 1) * 86400):
            self.assertEqual(s.list_trash(), [])
        self.assertFalse(s.trash_path(A).exists())
        s.trash_path(B).write_text("{", encoding="utf-8")       # 읽을 수 없는 것은 파일의 시각으로 센다
        s.rec_path(B).unlink()
        self.assertEqual(s.list_trash(), [])
        self.assertTrue(s.trash_path(B).exists())
        os.utime(s.trash_path(B), (1000, 1000))
        s.write_json(s.TRASH_DAYS_PATH, {"days": list(range(today - s.TRASH_DAYS, today + 1))})
        s.list_trash()
        self.assertFalse(s.trash_path(B).exists())

    def test_speed_of_a_large_library(self):
        for i in range(150):
            write_record("20261225-%06d-cccccc" % (100000 + i), "큰 기록 %d" % i, "[00:00] 화분 이야기를 했어요. " * 3000)
        t = time.time()
        first = s.list_records()
        t1, t = time.time() - t, time.time()
        self.assertEqual(s.list_records(), first)
        t2 = time.time() - t
        print("150 large records: first %.0f ms, again %.0f ms" % (t1 * 1000, t2 * 1000))
        self.assertLess(t2, t1 / 2)


class Words(unittest.TestCase):
    """목록의 줄에 보이는 자주 나온 낱말: 세 번 넘게 나온 것을 많이 나온 차례로 여섯까지. 셋이 안 되면 비운다(화면은 글의 첫머리를 보인다)."""

    def words(self, script, **extra):
        return s.brief_words(s.rec_defaults(dict({"id": A, "script": script, "lang": "ko"}, **extra)) or dict({"id": A, "script": script, "lang": "ko"}, **extra))

    def test_counts_words_without_their_endings(self):
        text = ("[00:00] 화분은 창가에 두고 받침도 샀어요. 화분이 무거워요.\n\n[00:10] 화분을 옮기고 받침을 닦고 창가에서 물뿌리개로 물을 줬어요.\n\n"
                "[00:20] 받침과 물뿌리개는 창고에 있어요. 물뿌리개가 창가까지 닿아요. 화분들도 봐 주세요.")
        self.assertEqual(self.words(text), ["화분", "창가", "받침", "물뿌리개"])      # 화분 넷, 나머지는 셋씩: 같으면 먼저 나온 것부터

    def test_too_few_or_none(self):
        self.assertEqual(self.words("[00:00] 화분 화분 화분 받침 받침 받침"), [])        # 둘뿐이면 비운다
        self.assertEqual(self.words(""), [])
        self.assertEqual(self.words(None), [])

    def test_at_most_six_and_common_words_are_left_out(self):
        names = ["화분", "받침", "창가", "흙", "모종삽", "이름표", "물뿌리개", "진열대", "장터"]
        text = " ".join(" ".join([w] * (12 - i)) for i, w in enumerate(names)) + " 그리고 그리고 그리고 그리고 오늘 오늘 오늘 123 123 123"
        self.assertEqual(self.words(text), ["화분", "받침", "창가", "모종삽", "이름표", "물뿌리개"])   # 한 글자(흙), 흔한 말, 숫자는 뺀다

    def test_people_are_not_words(self):
        text = "\n\n".join("[00:%02d] 이하늘: 화분과 받침을 창가에 두고 이하늘님이 이름표를 붙여요. 참석자 2 말대로요." % i for i in range(4))
        self.assertEqual(self.words(text, spk_names={"1": "이하늘"}, segments=[{"start": 0, "end": 1, "text": "가", "spk": 1}]), ["화분", "받침", "창가", "이름표"])

    def test_other_languages_have_no_list_of_common_words(self):
        text = "pot pot pot tray tray tray label label label"
        self.assertEqual(self.words(text, lang="en"), ["pot", "tray", "label"])
        self.assertEqual(self.words(text, lang="de"), [])

    def test_in_the_list(self):
        shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
        write_record(A, "가", "[00:00] " + "화분 받침 창가 " * 3)
        self.assertEqual(s.list_records()[0]["words"], ["화분", "받침", "창가"])
        s.update_record(A, lambda r: r.update(script="[00:00] 짧은 글이에요."))
        got = s.list_records()[0]
        self.assertEqual((got["words"], got["preview"]), ([], "짧은 글이에요."))


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
