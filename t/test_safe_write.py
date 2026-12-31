# -*- coding: utf-8 -*-
"""파일을 안전하게 쓰는지 시험: 기록, 휴지통의 기록, 메모(폴더·단어장·끝내지 못한 일), 설정은 모두 임시 파일에 다 쓰고 디스크까지 내린 다음
이름을 바꾼다 (write_json). 쓰는 도중이나 이름을 바꾸기 바로 전에 프로그램이 죽으면 예전 파일이 그대로 남고, 반쪽 파일은 생기지 않는다.
읽을 때도 본다: 읽지 못한 파일을 빈 것으로 알고 그 위에 새것만 적지 않는지, 저장하지 못한 설정을 저장했다고 답하지 않는지.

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
import threading
import time
import unittest
import urllib.error
import urllib.request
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

    LISTS = [("people", s.PEOPLE_PATH, lambda name: s.save_person({"name": name}), lambda: [x["name"] for x in s.load_people()]),
             ("settings", s.SETTINGS_PATH, lambda name: s.save_form({"name": name, "heads": ["소제목"]}), lambda: [x["name"] for x in s.load_forms()])]

    def test_a_list_that_cannot_be_read_for_a_moment(self):
        """사람 목록이나 설정을 읽는 그때 다른 곳이 잠깐 잡고 있어도, 빈 것으로 알고 새것만 적지 않는다."""
        for name, path, add, get in self.LISTS:
            path.unlink(missing_ok=True)
            add("먼저 적은 것")
            left, real = [3], open

            def held(p, *a, **kw):
                if str(p) == str(path) and left[0]:
                    left[0] -= 1
                    raise PermissionError(13, "in use")
                return real(p, *a, **kw)
            with mock.patch("builtins.open", held), mock.patch.object(s, "open", held, create=True), mock.patch.object(s.time, "sleep"):
                add("나중에 적은 것")
            self.assertEqual((sorted(get()), left), (["나중에 적은 것", "먼저 적은 것"], [0]), name)

    def test_a_broken_list_is_put_aside(self):
        """망가진 파일 위에 새것만 적으면 되살릴 길이 없다: 옆에 남겨 두고 새로 적는다. 지우라고 한 것(키, 목소리)은 거기서도 지운다."""
        for name, path, add, get in self.LISTS:
            aside = path.with_name(path.name + ".broken")
            for bad in (b'{"people": [{"name": "\xec\x9d', b"{", b""):
                path.write_bytes(bad)
                self.assertEqual(get(), [], name)
                add("새로 적은 것")
                self.assertEqual((get(), aside.read_bytes()), (["새로 적은 것"], bad), name)
        s.save_cloud_key("")
        self.assertFalse(s.SETTINGS_PATH.with_name(s.SETTINGS_PATH.name + ".broken").exists())
        s.VOICES_PATH.write_text("{", encoding="utf-8")
        self.assertEqual(s.load_voices(), [])
        s.forget_all_voices()
        self.assertEqual([x.name for x in s.RECORDS_DIR.glob("_voices*")], ["_voices.json"])

    def ask(self, path, body):
        """서버를 이 안에서 하나 띄워 물어본다."""
        server = s.Server(("127.0.0.1", 0), s.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            with opener.open(urllib.request.Request("http://127.0.0.1:%d%s" % (server.server_port, path), data=json.dumps(body).encode("utf-8"), method="POST"), timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))
        finally:
            server.shutdown()
            server.server_close()

    def test_settings_that_could_not_be_saved(self):
        """디스크가 가득 차서 적지 못한 설정, 틀, 키를 저장했다고 답하지 않는다."""
        say = "저장하지 못했어요. 남은 저장 공간이 있는지 확인하고 다시 해 주세요."

        def full(path, data):
            raise OSError(28, "No space left on device")
        with mock.patch.object(s, "write_json", full):
            self.assertEqual(self.ask("/api/settings", {"minutes_style": "# 회의록"}), (500, {"error": say}))
            self.assertEqual(self.ask("/api/forms/save", {"name": "새 틀", "heads": ["가"]}), (400, {"error": say}))
            self.assertEqual(self.ask("/api/cloud/key", {"key": "test-key-0123456789"}), (400, {"error": say}))
            s.update_settings({"doc_lang": "en"})       # 저절로 기억하는 것(마지막에 고른 언어 등)은 예전처럼 조용히 넘어간다
        self.assertEqual(self.ask("/api/settings", {"minutes_style": "# 회의록"})[1]["minutes_style"], "# 회의록")

    def test_a_text_the_ai_is_writing(self):
        """AI가 지금 쓰고 있는 글에 고친 것은 넣지 않고, 그렇다고 답한다 (화면이 저장된 줄 알지 않게). 함께 온 것은 저장한다."""
        busy = mock.Mock(active=True, kinds=["summary"], rid=RID)
        with mock.patch.object(s, "_ai_job", busy):
            code, r = self.ask("/api/record/save?id=" + RID, {"memo": "메모", "docs": {"summary": "고친 요약", "tasks": "고친 할 일"}})
        self.assertEqual((code, r["skipped"]), (200, ["summary"]))
        rec = s.load_record(RID)
        self.assertEqual((rec["memo"], sorted(rec["docs"]), rec["docs"]["tasks"]["text"]), ("메모", ["tasks"], "고친 할 일"))
        self.assertNotIn("skipped", self.ask("/api/record/save?id=" + RID, {"docs": {"summary": "고친 요약"}})[1])

    def test_a_text_file_that_could_not_be_written(self):
        """‘받아쓴 글’ 폴더의 글 파일은 덤이다: 그것을 적지 못했다고 다 받아쓴 기록을 잘못됐다고 하지 않는다."""
        s.WORK_DIR.mkdir(parents=True, exist_ok=True)
        path = s.WORK_DIR / "소리.mp3"
        shutil.copy(ROOT / "t" / "short.mp3", path)
        job = s.Job("소리.mp3", path, "ko", "fast")
        with mock.patch.object(s, "RESULT_DIR", s.rec_path(RID) / "없는 폴더"):
            s.run_job(job)
        self.assertEqual((job.status, job.result_file, job.error), ("done", "", ""))
        self.assertTrue(s.load_record(job.record_id)["script"])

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
