# -*- coding: utf-8 -*-
"""기록을 잃지 않는지 시험: 저장하고 옮기고 지우는 곳에서, 일이 어긋났을 때 녹음이나 글이 사라지거나 닿을 수 없게 되지 않는지.

- 마이크로 녹음한 것에서 말소리를 찾지 못했을 때 (녹음을 보관하지 않는 설정이면 그 소리는 다른 데 없다)
- 녹음을 기록 폴더로 옮긴 뒤 기록을 적기 전에 꺼졌을 때
- 폴더·단어장·사람·설정 파일을 지금 읽지 못할 때 (클라우드 드라이브가 끊겼거나 다른 프로그램이 오래 잡고 있다)
- 폴더 이름을 바꾸는 도중에 꺼지거나 기록 하나를 적지 못했을 때
- 다른 창이 되살린 기록을 낡은 휴지통 화면에서 완전히 지울 때
- 짝 없는 글자(반쪽짜리 이모지)가 든 글을 저장할 때, 이름이 이상한 녹음 파일을 넣었을 때

프로그램이 죽는 것은 파이썬을 따로 띄워 그 자리에서 os._exit 로 끝내서 흉내 낸다. 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_records_safety.py   (끝에 "RESULT: n passed, m failed")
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-safety-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

RIDS = ["20261226-0900%02d-aaaaaa" % i for i in range(1, 7)]
A, B = RIDS[:2]
SOUND = (ROOT / "t" / "short.mp3").read_bytes()


def record(rid, **extra):
    s.save_record(dict({"id": rid, "title": "화분 이야기", "filename": "가.m4a", "created": 1000.0, "date": "2026-12-26", "people": "", "duration": 60,
                        "segments": [], "script": "[00:00] 화분을 창가로 옮겼어요.", "docs": {}}, **extra))


def work(name, ext=".webm", live=True):
    """받아쓰기를 기다리는 녹음 하나와 그 일"""
    s.WORK_DIR.mkdir(parents=True, exist_ok=True)
    path = s.WORK_DIR / (os.urandom(16).hex() + (s.LIVE_TAG if live else "") + ext)
    path.write_bytes(SOUND)
    job = s.Job(name, path, "ko", "fast", live=live)
    s.note_unfinished(job, {"live": "1"} if live else {})
    return job


class Base(unittest.TestCase):
    def setUp(self):
        for d in (s.RECORDS_DIR, s.WORK_DIR, s.RESULT_DIR):
            shutil.rmtree(d, ignore_errors=True)
        s.SETTINGS_PATH.unlink(missing_ok=True)
        s._current = None

    def die(self, code):
        """따로 띄운 파이썬에서 code 를 하다가 죽는다 (os._exit(7))"""
        head = "import os, sys\nsys.path.insert(0, %r)\nimport sorigul as s\n" % str(APP)
        p = subprocess.run([sys.executable, "-I", "-B", "-c", head + code], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        self.assertEqual(p.returncode, 7, p.stdout.decode("utf-8", "replace")[-800:])

    def ask(self, path, body=None, method="POST"):
        """서버를 이 안에서 하나 띄워 물어본다."""
        server = s.Server(("127.0.0.1", 0), s.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            data = b"" if body is None else json.dumps(body).encode("utf-8")
            with opener.open(urllib.request.Request("http://127.0.0.1:%d%s" % (server.server_port, path), data=data if method == "POST" else None, method=method), timeout=20) as r:
                raw = r.read().decode("utf-8")
                return r.status, json.loads(raw) if "json" in r.headers["Content-Type"] else raw
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))
        finally:
            server.shutdown()
            server.server_close()


class Recording(Base):
    def run_quiet(self, job):
        """말소리를 하나도 찾지 못하는 엔진으로 받아쓴다"""
        class Quiet:
            def transcribe(self, audio, **kw):
                return iter(()), None
        with mock.patch.object(s, "ensure_model", lambda j, q: Quiet()):
            s.run_job(job)

    def test_nothing_heard_in_a_recording_that_is_not_kept(self):
        """녹음을 보관하지 않는 설정: 말소리를 찾지 못한 녹음을 빈 기록으로 바꾸고 소리를 지우면 회의가 통째로 사라진다."""
        s.update_settings({"keep_audio": False}, must=True)
        job = work("작은 소리.webm")
        self.run_quiet(job)
        left = s.failed_view()
        self.assertEqual([(x["id"], x["name"]) for x in left], [(job.id, "작은 소리.webm")])
        self.assertIn("말소리를 찾지 못했어요", left[0]["why"])
        self.assertEqual((job.status, job.kept, job.path.read_bytes() == SOUND, s.list_records()), ("error", True, True, []))

    def test_nothing_heard_otherwise(self):
        """소리를 보관하는 설정이거나 파일로 넣은 것이면 예전처럼: 기록이 생기고, 소리는 기록이나 사용자에게 있다."""
        job = work("작은 소리.webm")
        self.run_quiet(job)
        self.assertEqual((job.status, s.failed_view()), ("done", []))
        self.assertEqual((s.RECORDS_DIR / s.load_record(job.record_id)["audio"]).read_bytes(), SOUND)
        s.update_settings({"keep_audio": False}, must=True)
        job = work("파일.mp3", ".mp3", live=False)
        self.run_quiet(job)
        self.assertEqual((job.status, job.path.exists(), s.load_record(job.record_id)["audio"]), ("done", False, ""))

    def test_dies_between_the_sound_and_its_record(self):
        """녹음을 기록 폴더로 옮긴 뒤 기록을 적기 전에 꺼졌다: 다음에 켰을 때 그 녹음을 다시 받아쓸 수 있어야 한다."""
        self.die("""
s.WORK_DIR.mkdir(parents=True, exist_ok=True)
path = s.WORK_DIR / ("c" * 32 + s.LIVE_TAG + ".webm")
path.write_bytes(open(%r, "rb").read())
job = s.Job("긴 회의.webm", path, "ko", "fast", live=True)
s.note_unfinished(job, {"live": "1", "memo": "챙길 것"})
s.save_record = lambda rec: os._exit(7)
s.run_job(job)
os._exit(0)
""" % str(ROOT / "t" / "short.mp3"))
        s.clean_work_dir()
        left = s.load_unfinished()
        self.assertEqual([(x["name"], x["q"].get("memo")) for x in left], [("긴 회의.webm", "챙길 것")])
        self.assertEqual(s.unfinished_sound(left[0]).read_bytes(), SOUND)
        self.assertEqual((s.list_records(), list(s.RECORDS_DIR.glob("2*"))), ([], []))        # 기록이 되지 못한 소리가 기록 폴더에 몰래 남지도 않는다

    def test_dies_just_after_the_record_is_written(self):
        """기록까지 적고 바로 꺼졌다: 그 기록과 소리는 그대로이고, 이미 다 받아쓴 녹음을 다시 받아쓸지 묻지 않는다."""
        self.die("""
s.WORK_DIR.mkdir(parents=True, exist_ok=True)
path = s.WORK_DIR / ("d" * 32 + s.LIVE_TAG + ".webm")
path.write_bytes(open(%r, "rb").read())
job = s.Job("긴 회의.webm", path, "ko", "fast", live=True)
s.note_unfinished(job, {"live": "1"})
s.drop_work_file = lambda name: os._exit(7)
s.run_job(job)
os._exit(0)
""" % str(ROOT / "t" / "short.mp3"))
        s.clean_work_dir()
        recs = s.list_records()
        self.assertEqual(([x["title"] for x in recs], recs[0]["has_audio"], s.load_unfinished(), list(s.WORK_DIR.iterdir())), (["긴 회의"], True, [], []))
        self.assertEqual(s.audio_path(s.load_record(recs[0]["id"])).read_bytes(), SOUND)

    def test_the_sound_is_there_once_after_a_record_is_made(self):
        job = work("보통 녹음.webm")
        s.run_job(job)
        rec = s.load_record(job.record_id)
        self.assertEqual((job.status, rec["audio"], (s.RECORDS_DIR / rec["audio"]).read_bytes() == SOUND), ("done", job.record_id + ".webm", True))
        self.assertEqual(([p.name for p in s.WORK_DIR.iterdir()], s.load_unfinished(), (s.RECORDS_DIR / rec["audio"]).stat().st_nlink), ([], [], 1))

    def test_a_record_that_could_not_be_written_gives_the_sound_back(self):
        """기록을 적지 못했으면 녹음은 제자리에만 남는다: 두 이름을 쓸 수 있는 디스크에서도, 없는 디스크(USB 등)에서도."""
        def full(rec):
            raise OSError(28, "No space left on device")
        for how in ("link", "no link"):
            shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
            job = work("적지 못한 녹음.webm")
            with mock.patch.object(s, "save_record", full), mock.patch.object(s.os, "link", s.os.link if how == "link" else mock.Mock(side_effect=OSError(1, "not supported"))):
                s.run_job(job)
            self.assertEqual((job.status, job.kept, job.path.read_bytes() == SOUND), ("error", True, True), how)
            self.assertEqual([p.name for p in s.RECORDS_DIR.iterdir() if p.suffix == ".webm"], [], how)
            with mock.patch.object(s.os, "link", mock.Mock(side_effect=OSError(1, "not supported")) if how == "no link" else s.os.link):
                again = s.Job("적지 못한 녹음.webm", job.path, "ko", "fast", live=True)
                s.run_job(again)
            self.assertEqual((again.status, (s.RECORDS_DIR / (again.record_id + ".webm")).read_bytes() == SOUND, job.path.exists()), ("done", True, False), how)

    def test_a_sound_file_with_an_odd_name(self):
        """이름이 .json 이나 .tmp 로 끝나는 녹음: 딸린 녹음의 이름이 기록 파일이나 쓰다 만 파일의 이름과 같아지지 않는다."""
        for name in ("녹음.json", "녹음.tmp"):
            job = work(name, live=False)
            s.run_job(job)
            rec = s.load_record(job.record_id)
            self.assertEqual((job.status, rec["audio"]), ("done", job.record_id + ".bin"), name)
            self.assertEqual((s.RECORDS_DIR / rec["audio"]).read_bytes(), SOUND, name)
            s.delete_audio(rec)
            self.assertTrue(s.load_record(job.record_id)["script"], name)


class Lists(Base):
    """읽지 못한 목록 위에 새것만 적지 않는다"""
    def unread(self, path):
        real = open

        def held(p, mode="r", *a, **kw):
            if str(p) == str(path) and "r" in mode:
                raise OSError(22, "Invalid argument")       # 클라우드 드라이브에만 있는 파일을 내려받지 못할 때 윈도우가 이렇게 답한다
            return real(p, mode, *a, **kw)
        return mock.patch("builtins.open", held)

    def test_a_list_that_cannot_be_read(self):
        event = b"BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:%s\r\nSUMMARY:%s\r\nDTSTART:20301212T140000\r\nDTEND:20301212T150000\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
        vec = [1.0] + [0.0] * 15
        for path, add, get in (
                (s.PEOPLE_PATH, lambda n: s.save_person({"name": n}), lambda: [x["name"] for x in s.load_people()]),
                (s.FOLDERS_PATH, s.add_folder, s.load_folders),
                (s.VOCAB_PATH, lambda n: s.change_vocab(add=n), s.load_vocab),
                (s.SETTINGS_PATH, lambda n: s.save_form({"name": n, "heads": ["소제목"]}), lambda: [x["name"] for x in s.load_forms()]),
                (s.SETTINGS_PATH, lambda n: s.update_settings({"doc_lang": "en"}) if s.load_forms() or n == "둘째" else s.save_form({"name": n, "heads": ["소제목"]}), lambda: [x["name"] for x in s.load_forms()]),
                (s.VOICES_PATH, lambda n: s.remember_voice(n, vec, "m"), lambda: [x["name"] for x in s.load_voices()]),
                (s.EVENTS_PATH, lambda n: s.import_events(event % (n.encode("utf-8"), n.encode("utf-8"))), lambda: [x["title"] for x in s.load_events()]),
                (s.ASKALL_PATH, lambda n: s.add_askall({"id": "a" * 32, "q": n, "a": "답", "made": 1, "scope": {"kind": "all"}, "sources": []}), lambda: [x["q"] for x in s.load_askall()])):
            add("첫째")
            self.assertEqual(get(), ["첫째"], path.name)
            with self.unread(path):
                try:
                    add("둘째")
                except s.UserError as e:
                    self.assertNotIn("저장 공간", str(e), path.name)
            self.assertEqual(get(), ["첫째"], path.name)
            path.unlink()

    def test_a_folder_is_not_emptied(self):
        """폴더 목록을 읽지 못할 때 폴더 하나를 지워도, 다른 폴더의 기록이 폴더에서 나오지 않는다."""
        s.save_folders(["화분", "장터"])
        record(A, folder="화분")
        with self.unread(s.FOLDERS_PATH):
            code, j = self.ask("/api/folders", {"remove": "장터"})
        self.assertEqual((code, "읽지 못해서" in j["error"]), (400, True), j)
        self.assertEqual((s.load_folders(), s.load_record(A)["folder"]), (["화분", "장터"], "화분"))
        self.assertEqual(self.ask("/api/folders", {"remove": "장터"}), (200, {"folders": ["화분"]}))

    def test_the_trash_is_still_listed(self):
        """소리글을 쓴 날들(_trash_days.json)을 읽지 못해도 목록은 나오고, 적어 둔 날들은 그대로다."""
        record(A)
        s.trash_record(A)
        s.write_json(s.TRASH_DAYS_PATH, {"days": [1, 2, 3]})
        with self.unread(s.TRASH_DAYS_PATH), mock.patch.object(s, "_trash_days", (None, [])):
            self.assertEqual([x["id"] for x in s.list_trash()], [A])
        self.assertEqual(s.read_json(s.TRASH_DAYS_PATH), {"days": [1, 2, 3]})


class Folders(Base):
    def setUp(self):
        Base.setUp(self)
        s.save_folders(["화분", "장터"])
        for rid in RIDS:
            record(rid, folder="화분")
        s.trash_record(RIDS[5])

    def where(self):
        """기록마다의 폴더. 목록에 없는 폴더에 든 기록은 화면의 어느 폴더에도 나오지 않는다."""
        out = [s.load_record(x)["folder"] for x in RIDS[:5]] + [s.load_trashed(RIDS[5])["folder"]]
        self.assertTrue(set(out) <= set(s.load_folders()), (out, s.load_folders()))
        return out

    def test_dies_while_the_name_changes(self):
        self.die("""
real, left = s.save_record, [2]
def save(rec):
    if not left[0]: os._exit(7)
    left[0] -= 1
    real(rec)
s.save_record = save
s.rename_folder("화분", "큰 화분")
""")
        self.assertEqual(sorted(set(self.where())), ["큰 화분", "화분"])
        s.remove_folder("장터")                                       # 다른 폴더를 지워도 나뉜 기록들은 제 폴더에 남는다
        self.assertEqual(sorted(set(self.where())), ["큰 화분", "화분"])

    def test_one_record_that_cannot_be_written(self):
        """다른 곳이 기록 하나를 오래 잡고 있다: 나머지는 모두 옮기고, 그 기록은 옛 폴더에 남는다. 다시 해 보면 끝난다."""
        real, held = s.write_json, [True]

        def write(path, data):
            if held[0] and path.name == B + ".json":
                raise PermissionError(13, "in use")
            return real(path, data)
        with mock.patch.object(s, "write_json", write):
            code, j = self.ask("/api/folders/rename", {"from": "화분", "to": "큰 화분"})
        self.assertEqual((code, "1개" in j["error"]), (400, True), j)
        self.assertEqual(self.where(), ["큰 화분", "화분", "큰 화분", "큰 화분", "큰 화분", "큰 화분"])
        self.assertEqual(s.load_folders(), ["큰 화분", "화분", "장터"])
        self.assertEqual([x["ok"] for x in [s.batch_records("folder", [B], "큰 화분")]], [True])
        s.remove_folder("화분")
        self.assertEqual(self.where(), ["큰 화분"] * 6)

    def test_as_before(self):
        seen, real = [], s._write_list
        with mock.patch.object(s, "_write_list", lambda p, k, items: (seen.append(list(items)), real(p, k, items))):
            self.assertEqual(s.rename_folder("화분", "큰 화분"), ["큰 화분", "장터"])
        self.assertEqual((self.where(), s.load_folders(), seen[-1]), (["큰 화분"] * 6, ["큰 화분", "장터"], ["큰 화분", "장터"]))


class Trash(Base):
    def test_a_record_taken_back_in_another_window(self):
        """한 창에서 되살린 기록을, 휴지통을 열어 둔 채였던 다른 창에서 ‘완전히 지우기’로 지우지 않는다."""
        record(A, audio=A + ".m4a")
        (s.RECORDS_DIR / (A + ".m4a")).write_bytes(SOUND)
        s.trash_record(A)
        s.restore_record(A)
        code, j = self.ask("/api/record/delete?id=" + A + "&forever=1&trash=1")
        self.assertEqual((code, "되살린" in j.get("error", "")), (409, True), j)
        self.assertEqual(((s.RECORDS_DIR / (A + ".m4a")).read_bytes(), s.load_record(A)["title"]), (SOUND, "화분 이야기"))
        s.trash_record(A)
        self.assertEqual(self.ask("/api/record/delete?id=" + A + "&forever=1&trash=1"), (200, {"ok": True}))
        self.assertEqual([p.name for p in s.RECORDS_DIR.iterdir() if A in p.name], [])
        self.assertEqual(self.ask("/api/record/delete?id=" + A + "&forever=1&trash=1"), (200, {"ok": True}))      # 이미 없다
        record(B)
        self.assertEqual(self.ask("/api/record/delete?id=" + B + "&forever=1"), (200, {"ok": True}))               # trash 를 주지 않으면 예전처럼
        self.assertFalse(s.rec_path(B).exists())


class Words(Base):
    def test_half_of_a_letter(self):
        """짝 없는 서로게이트(반으로 잘린 이모지)가 든 글: 저장되지 않으면 그 칸에 고친 것을 모두 잃는다."""
        record(A)
        text, want = "받침 색 \ud83c 다시 보기 🌱", "받침 색 \ufffd 다시 보기 🌱"
        code, j = self.ask("/api/record/save?id=" + A, {"memo": text, "docs": {"minutes": text}})
        self.assertEqual((code, j.get("ok")), (200, True), j)
        got = self.ask("/api/record?id=" + A, method="GET")[1]
        self.assertEqual((got["memo"], got["docs"]["minutes"]["text"]), (want, want))
        code, j = self.ask("/api/record/save?id=" + A, {"memo": "이어서 고침", "known": {"memo": [s.text_sig(want)]}})      # 화면도 이렇게 바꿔서 안다 (index.html 의 whole)
        self.assertEqual((code, j.get("changed"), s.load_record(A)["memo"]), (200, None, "이어서 고침"))
        self.ask("/api/record/save?id=" + A, {"script": "[00:00] " + text})
        self.assertEqual(self.ask("/api/records", method="GET")[1]["records"][0]["preview"], want)
        for path in ("/api/record/export?id=", "/api/record/export.md?id=", "/api/record/share.html?id="):
            self.assertEqual(self.ask(path + A, method="GET")[0], 200, path)
        self.assertIn("받침 색", self.ask("/api/record/export.md?id=" + A, method="GET")[1])
        self.assertEqual(self.ask("/api/people/save", {"name": "하늘\ud83c"})[1]["person"]["name"], "하늘\ufffd")
        code, j = self.ask("/api/doc/start", {"name": "안내서\udf31.pdf", "pages": [{"n": 1, "text": "물은 월요일에 줍니다. \ud83c"}]})
        self.assertEqual((code, s.load_record(j["id"])["script"]), (200, "[p.1] 물은 월요일에 줍니다. \ufffd\n"))


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
