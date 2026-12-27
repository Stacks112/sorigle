# -*- coding: utf-8 -*-
"""파일을 안전하게 쓰는지 시험: 기록, 휴지통의 기록, 메모(폴더·단어장·끝내지 못한 일), 설정은 모두 임시 파일에 다 쓰고 디스크까지 내린 다음
이름을 바꾼다 (write_json). 쓰는 도중이나 이름을 바꾸기 바로 전에 프로그램이 죽으면 예전 파일이 그대로 남고, 반쪽 파일은 생기지 않는다.

프로그램이 죽는 것은 파이썬을 따로 띄워 그 자리에서 os._exit 로 끝내서 흉내 낸다 (정전으로 디스크가 순서를 바꾸는 것까지는 흉내 내지 못한다).
시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_safe_write.py   (끝에 "RESULT: n passed, m failed")
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-write-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

RID = "20261226-090000-aaaaaa"
OLD = "[00:00] 화분을 창가로 옮겼어요."
NEW_IS = "'[00:00] 화분을 베란다로 옮겼어요. ' + '물도 줬어요. ' * 40000"      # 새 글은 버퍼 하나보다 크다 (따로 띄운 파이썬에는 이 식으로 넘긴다)
NEW = eval(NEW_IS)


def record(script=OLD, **extra):
    return dict({"id": RID, "title": "화분 이야기", "filename": "가.m4a", "created": 1000.0, "duration": 60, "segments": [],
                 "script": script, "docs": {}}, **extra)


# 따로 띄운 파이썬에서 하는 일: 기록을 고치다가 when 에 죽는다
DIE = """
import json, os, sys
sys.path.insert(0, %(app)r)
import sorigul as s
real_dump, real_replace, when = json.dump, os.replace, %(when)r
def dump(data, f, **kw):
    text = json.dumps(data, **kw)
    f.write(text[:len(text) // 2]); f.flush(); os._exit(7)
def replace(a, b):
    if when == "after": real_replace(a, b)
    os._exit(7)
if when == "writing": json.dump = dump
else: os.replace = replace
%(do)s
os._exit(0)
"""


class Crash(unittest.TestCase):
    def setUp(self):
        shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
        s.save_record(record())
        s.save_folders(["화분"])
        s.save_vocab(["달빛보드"])
        s.save_settings({"model": "예전"})

    def die(self, when, do):
        p = subprocess.run([sys.executable, "-I", "-B", "-c", DIE % {"app": str(APP), "when": when, "do": do}], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        self.assertEqual(p.returncode, 7, p.stdout.decode("utf-8", "replace")[-800:])

    def test_a_record_is_the_old_one_or_the_new_one(self):
        do = "s.update_record(%r, lambda r: r.update(script=%s))" % (RID, NEW_IS)
        for when, want in (("writing", OLD), ("renaming", OLD), ("after", NEW)):
            s.save_record(record())
            self.die(when, do)
            self.assertEqual(json.loads(s.rec_path(RID).read_text(encoding="utf-8"))["script"], want, when)
            self.assertEqual([x["id"] for x in s.list_records()], [RID])             # 남은 임시 파일은 기록으로 보이지 않는다
        s.update_record(RID, lambda r: r.update(script=OLD + " 다시"))                # 남은 임시 파일이 다음 저장을 막지 않는다
        self.assertEqual(s.load_record(RID)["script"], OLD + " 다시")

    def test_trash_and_restore(self):
        self.die("renaming", "s.trash_record(%r)" % RID)
        self.assertEqual((s.load_record(RID)["script"], s.list_trash()), (OLD, []))
        self.assertTrue(s.trash_record(RID))
        self.die("renaming", "s.restore_record(%r)" % RID)
        self.assertEqual([x["id"] for x in s.list_trash()], [RID])
        s.restore_record(RID)
        self.assertEqual(s.load_record(RID)["script"], OLD)

    def test_notes_and_settings(self):
        for when in ("writing", "renaming"):
            self.die(when, "s.save_folders(['새 폴더'])")
            self.assertEqual(s.load_folders(), ["화분"])
            self.die(when, "s.save_vocab(['새 낱말'])")
            self.assertEqual(s.load_vocab(), ["달빛보드"])
            self.die(when, "s.save_settings({'model': '새'})")
            self.assertEqual(json.loads(s.SETTINGS_PATH.read_text(encoding="utf-8")), {"model": "예전"})

    def test_a_destroyed_record_leaves_no_half_written_copy(self):
        self.die("writing", "s.update_record(%r, lambda r: r.update(script=%s))" % (RID, NEW_IS))
        self.assertTrue(s.rec_path(RID).with_name(RID + ".json.tmp").exists())
        s.destroy_record(RID)
        self.assertEqual([p.name for p in s.RECORDS_DIR.iterdir() if RID in p.name], [])


class Order(unittest.TestCase):
    """쓰기 -> 디스크까지 내리기 -> 이름 바꾸기의 차례와, 잘 안 될 때."""
    def setUp(self):
        shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
        s.save_record(record())

    def watch(self, do):
        seen, fsync, replace = [], os.fsync, os.replace

        def on_sync(fd):
            seen.append(("fsync", os.fstat(fd).st_size))
            return fsync(fd)

        def on_replace(a, b):
            seen.append(("replace", Path(b).name, os.path.getsize(a)))
            return replace(a, b)
        with mock.patch.object(s.os, "fsync", on_sync), mock.patch.object(s.os, "replace", on_replace):
            do()
        return seen

    def test_everything_reaches_the_disk_before_the_rename(self):
        for do, name in ((lambda: s.save_record(record(NEW)), RID + ".json"), (lambda: s.save_folders(["가"]), "_folders.json"),
                         (lambda: s.save_settings({"model": "가"}), s.SETTINGS_PATH.name),
                         (lambda: s._save_unfinished([{"id": "a", "q": {}}]), s.UNFINISHED_PATH.name)):
            seen = self.watch(do)
            self.assertEqual([x[0] for x in seen][:2], ["fsync", "replace"], name)
            self.assertEqual((seen[1][1], seen[0][1]), (name, seen[1][2]), name)       # 내린 만큼이 파일 전부다
        self.assertEqual([x[0] for x in self.watch(lambda: s.trash_record(RID))], ["fsync", "replace", "replace"])

    def test_a_disk_without_fsync(self):
        with mock.patch.object(s.os, "fsync", side_effect=OSError(22, "fsync")):        # 웹판(브라우저 안의 파일)이나 몇몇 네트워크 드라이브
            s.save_record(record("[00:00] 그래도 저장돼요."))
        self.assertEqual(s.load_record(RID)["script"], "[00:00] 그래도 저장돼요.")

    def test_a_file_held_for_a_moment(self):
        """윈도우에서 백신이나 찾기가 파일을 잠깐 잡고 있으면 이름 바꾸기가 거절된다. 잠깐씩 쉬며 다시 해 본다."""
        for path, do, get in ((s.rec_path(RID), lambda: s.save_record(record("[00:00] 새 글")), lambda: s.load_record(RID)["script"]),
                              (s.SETTINGS_PATH, lambda: s.save_settings({"model": "새 글"}), lambda: json.loads(s.SETTINGS_PATH.read_text(encoding="utf-8"))["model"])):
            left, replace = [2], os.replace

            def held(a, b):
                if left[0]:
                    left[0] -= 1
                    raise PermissionError(13, "in use")
                return replace(a, b)
            with mock.patch.object(s.os, "replace", held), mock.patch.object(s.time, "sleep"):
                do()
            self.assertIn("새 글", get(), path.name)

    def test_a_full_disk_keeps_the_old_file(self):
        def full(data, f, **kw):
            f.write("{\"id\": ")
            raise OSError(28, "No space left on device")
        with mock.patch.object(s.json, "dump", full):
            self.assertRaises(OSError, s.save_record, record(NEW))
        self.assertEqual(s.load_record(RID)["script"], OLD)
        self.assertFalse(s.rec_path(RID).with_name(RID + ".json.tmp").exists())

    def test_the_file_looks_the_same_as_before(self):
        s.save_record(record("[00:00] 가나다"))
        text = s.rec_path(RID).read_text(encoding="utf-8")
        self.assertEqual(text, json.dumps(json.loads(text), ensure_ascii=False))        # 한 줄, 한글 그대로

    def test_quick(self):
        """기록 하나를 쓰는 데 눈에 띄게 걸리지 않는다 (디스크까지 내리는 값)."""
        t = time.time()
        for _ in range(20):
            s.save_record(record(NEW))
        self.assertLess((time.time() - t) / 20, 0.5)


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
