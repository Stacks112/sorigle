# -*- coding: utf-8 -*-
"""사람 목록과 휴지통 시험: 목록 더하기·고치기·지우기, 기록의 참석자와 그 글, 메일의 받는 사람, 내보내는 파일에 나가지 않는 것,
받아쓰기를 시작할 때 고른 참석자, 휴지통으로 옮기기·되살리기·완전히 지우기·30일 뒤 지우기, 휴지통의 기록이 다른 곳에 나오지 않는지.

진짜 AI는 쓰지 않는다 (stub/fake_ollama.py). 이름과 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_people_trash.py   (끝에 "RESULT: n passed, m failed")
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
import urllib.parse
import urllib.request
from unittest import mock
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-people-"))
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

RID = "20261222-100000-aaaaaa"
OTHER = "20261222-100001-bbbbbb"
DAY = 86400


def record(rid=RID, **more):
    rec = {"id": rid, "title": "화분 회의", "filename": "가.m4a", "created": time.time(), "date": "2026-12-22", "people": "",
           "duration": 60, "script": "[00:00] 하늘: 초록 받침으로 정했어요.\n\n[00:10] 물은 월요일에 줍니다.",
           "segments": [{"start": 0, "end": 5, "text": "초록 받침으로 정했어요.", "spk": 1}, {"start": 10, "end": 15, "text": "물은 월요일에 줍니다.", "spk": 1}],
           "spk_names": {"1": "하늘"}, "docs": {"summary": {"text": "- 초록 받침 [00:00]"}}, "folder": "", "star": False, "memo": "", "audio": rid + ".m4a"}
    rec.update(more)
    return rec


def put(rec, folder=None):
    folder = folder or s.RECORDS_DIR
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (rec["id"] + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")
    (folder / (rec["id"] + ".m4a")).write_bytes(b"not a real sound")


def names():
    return sorted(p.name for p in s.RECORDS_DIR.iterdir() if p != s.TRASH_DAYS_PATH)


def used_daily():
    """휴지통에 무언가 있는 동안 날마다 소리글을 썼다: 기한은 이 날들로도 센다 (t/test_two_windows.py)"""
    today = s.datetime.date.today().toordinal()
    s.write_json(s.TRASH_DAYS_PATH, {"days": list(range(today - 40, today))})


class Clean(unittest.TestCase):
    def setUp(self):
        shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
        s.RECORDS_DIR.mkdir(parents=True)


class People(Clean):
    def add(self, name, **kw):
        return s.save_person(dict(kw, name=name))

    def test_save_edit_delete(self):
        a = self.add("  이  하늘 ", org="초록상사", email="sky@test.invalid")
        self.assertEqual((a["name"], a["note"]), ("이 하늘", ""))
        b = s.save_person({"id": a["id"], "note": "금요일에 바쁨"})
        self.assertEqual((b["email"], b["note"], b["made"]), ("sky@test.invalid", "금요일에 바쁨", a["made"]))
        self.assertEqual(len(s.load_people()), 1)
        self.assertRaises(KeyError, s.save_person, {"id": "없음", "name": "가"})
        s.delete_person(a["id"])
        self.assertEqual(s.load_people(), [])
        self.assertRaises(KeyError, s.delete_person, a["id"])

    def test_names_are_unique(self):
        a = self.add("Sky Lee")
        with self.assertRaises(s.SamePerson) as e:
            self.add(" sky  LEE ")
        self.assertEqual(e.exception.pid, a["id"])
        b = self.add("바다")
        self.assertRaises(s.SamePerson, s.save_person, {"id": b["id"], "name": "SKY LEE"})
        self.assertEqual(s.save_person({"id": a["id"], "name": "SKY LEE"})["name"], "SKY LEE")

    def test_bad_input_and_limit(self):
        for bad in ({}, {"name": " "}, {"name": 3}, {"name": "가" * 61}, {"name": "가", "email": "주소 아님"}, {"name": "가", "id": 3}):
            self.assertRaises(s.UserError, s.save_person, bad)
        people = [{"id": "p%d" % i, "name": "사람 %d" % i, "org": "", "email": "", "note": "", "made": 1, "used": 0} for i in range(s.PEOPLE_MAX)]
        s._write_list(s.PEOPLE_PATH, "people", people + [{"id": "x"}, 3])
        self.assertEqual(len(s.load_people()), s.PEOPLE_MAX)
        self.assertRaises(s.UserError, self.add, "하나 더")
        self.assertEqual(s.save_person({"id": "p0", "name": "바뀐 이름"})["name"], "바뀐 이름")

    def test_text_is_composed_and_stays(self):
        a, b = self.add("이하늘", org="초록상사"), self.add("박바다")
        rec = record(people="예전에 적은 글")
        self.assertEqual(s.people_view(rec), {"people_ids": [], "attendees": [], "people_extra": "예전에 적은 글"})
        s.set_people(rec, [a["id"], b["id"], a["id"]], " 손님\n두 분 ")
        self.assertEqual((rec["people"], rec["people_ids"]), ("이하늘(초록상사), 박바다, 손님 두 분", [a["id"], b["id"]]))
        self.assertIn("참석자: 이하늘(초록상사), 박바다, 손님 두 분", s.meeting_header(rec))
        self.assertIn("- 참석자: 이하늘(초록상사), 박바다, 손님 두 분", s.build_minutes(rec, [], []))
        s.save_person({"id": a["id"], "name": "이노을"})
        s.delete_person(b["id"])
        self.assertEqual([x["name"] for x in s.people_view(rec)["attendees"]], ["이하늘", "박바다"])      # 고칠 때까지 그대로
        s.set_people(rec, rec["people_ids"], "")
        self.assertEqual(rec["people"], "이노을(초록상사), 박바다")        # 지운 사람은 그때의 이름으로 남는다
        self.assertRaises(s.UserError, s.set_people, rec, ["없는id"], "")
        s.set_people(rec, [], "")
        self.assertEqual((rec["people"], [k for k in rec if k.startswith("people_")]), ("", []))

    def test_too_long(self):
        ids = [self.add("긴 이름 %02d " % i + "가" * 45)["id"] for i in range(12)]
        self.assertRaises(s.UserError, s.set_people, record(), ids, "")
        rec = record()
        s.set_people(rec, ids + ["없는id"], "손님", fit=True)
        self.assertLessEqual(len(rec["people"]), s.PEOPLE_TEXT_MAX)
        self.assertTrue(rec["people"].endswith(", 손님") and len(rec["people_ids"]) >= 8)

    def test_exports(self):
        a = self.add("이하늘", org="초록상사", email="sky@test.invalid", note="비밀 쪽지")
        rec = record(rewrites={"mail": {"text": "제목: 화분\n\n안녕하세요.", "of": "summary", "made": 1, "model": "m", "src": "x"},
                               "messenger": {"text": "화분", "of": "summary", "made": 1, "model": "m", "src": "x"}})
        self.assertEqual(s.record_rewrites(rec)["mail"]["text"], "제목: 화분\n\n안녕하세요.")
        self.assertIn("- 참석자: 하늘\n", s.record_markdown(rec))
        s.set_people(rec, [a["id"]], "손님")
        got = s.record_rewrites(rec)
        self.assertEqual(got["mail"]["text"], "받는 사람: sky@test.invalid\n제목: 화분\n\n안녕하세요.")
        self.assertEqual(got["messenger"]["text"], "화분")
        md, page, out = s.record_markdown(rec), s.share_html(rec), json.dumps(s.record_file(rec), ensure_ascii=False)
        self.assertIn("- 참석자: 이하늘(초록상사), 손님\n", md)
        self.assertNotIn("말한 사람", md)               # '하늘'은 참석자 글에 들어 있다
        self.assertIn('<p class="info">참석자: 이하늘(초록상사), 손님</p>', page)
        for text in (md, page, out):
            self.assertIn("이하늘(초록상사), 손님", text)
            for w in (a["id"], "sky@test.invalid", "비밀 쪽지", "people_"):
                self.assertNotIn(w, text)
        back = s.read_record_file(s.record_file(rec))
        self.assertEqual((back["people"], "people_ids" in back), ("이하늘(초록상사), 손님", False))


class Trash(Clean):
    def test_there_and_back(self):
        put(record(folder="화단", memo="메모", asks=[{"q": "가", "a": "나", "at": 1}]))
        s.save_folders(["화단"])
        before = s.load_record(RID)
        self.assertTrue(s.trash_record(RID))
        self.assertEqual(names(), [RID + ".m4a", RID + ".trash.json", "_folders.json"])
        self.assertEqual(s.list_records(), [])
        self.assertRaises(KeyError, s.load_record, RID)
        t = s.list_trash()
        self.assertEqual([(x["id"], x["title"], x["days_left"], x["has_audio"]) for x in t], [(RID, "화분 회의", 30, True)])
        self.assertFalse(s.trash_record(RID))
        s.restore_record(RID)
        self.assertEqual(s.load_record(RID), before)
        self.assertEqual((s.list_trash(), names()), ([], [RID + ".json", RID + ".m4a", "_folders.json"]))
        self.assertRaises(KeyError, s.restore_record, RID)

    def test_folder_after_restore(self):
        for rid in (RID, OTHER):
            put(record(rid, folder="화단"))
        s.save_folders(["화단"])
        s.trash_record(RID)
        s.trash_record(OTHER)
        s.rename_folder("화단", "온실")
        self.assertEqual(s.restore_record(RID)["folder"], "온실")
        s.save_folders([])
        self.assertEqual(s.restore_record(OTHER)["folder"], "")

    def test_destroy_and_empty(self):
        for rid in (RID, OTHER):
            put(record(rid))
        s.trash_record(RID)
        s.destroy_record(RID)
        self.assertEqual(names(), [OTHER + ".json", OTHER + ".m4a"])
        s.trash_record(OTHER)
        put(record())
        self.assertEqual(s.empty_trash(), 1)
        self.assertEqual(names(), [RID + ".json", RID + ".m4a"])        # 살아 있는 기록은 건드리지 않는다
        s.destroy_record(RID)
        self.assertEqual(names(), [])

    def test_a_file_that_is_open_for_a_moment(self):
        """윈도우에서는 누가 파일을 잠깐 열고만 있어도 옮기기와 지우기가 거절된다: 조금 뒤에 다시 해 본다."""
        real = {"replace": os.replace, "remove": os.remove}
        for keep, ok in ((3, True), (99, False)):
            left = {}

            def busy(kind):
                def run(*args):
                    left.setdefault((kind, args), keep)
                    if left[(kind, args)]:
                        left[(kind, args)] -= 1
                        raise PermissionError(13, "열려 있음", str(args[0]))
                    return real[kind](*args)
                return run
            put(record())
            with mock.patch.object(s.os, "replace", busy("replace")), mock.patch.object(s.os, "remove", busy("remove")), \
                    mock.patch.object(s.time, "sleep", lambda sec: None):
                if ok:
                    s.trash_record(RID)
                    s.restore_record(RID)
                    s.trash_record(RID)
                    s.destroy_record(RID)
                    self.assertEqual(names(), [])
                else:
                    self.assertRaises(PermissionError, s.trash_record, RID)
        self.assertEqual(s.load_record(RID)["title"], "화분 회의")      # 끝내 안 되면 기록은 제자리에 있다

    def test_purge_after_30_days(self):
        calls, real = [], s.trash_purged
        s.trash_purged = lambda: calls.append(1)
        self.addCleanup(setattr, s, "trash_purged", real)
        used_daily()
        for rid, days in ((RID, 29.5), (OTHER, 30.1)):
            put(record(rid))
            s.trash_record(rid)
            rec = json.loads(s.trash_path(rid).read_text(encoding="utf-8"))
            rec["trashed"] -= days * DAY
            s.trash_path(rid).write_text(json.dumps(rec), encoding="utf-8")
        self.assertEqual([(x["id"], x["days_left"]) for x in s.list_trash()], [(RID, 1)])
        self.assertEqual((names(), calls), ([RID + ".m4a", RID + ".trash.json"], [1]))
        s.list_trash()
        self.assertEqual(calls, [1])

    def test_unreadable_and_stray_files(self):
        (s.RECORDS_DIR / (RID + ".json")).write_text("{망가짐", encoding="utf-8")
        self.assertTrue(s.trash_record(RID))
        self.assertEqual((s.list_trash(), names()), ([], [RID + ".trash.json"]))
        used_daily()
        old = time.time() - 31 * DAY
        os.utime(s.trash_path(RID), (old, old))
        s.list_trash()
        self.assertEqual(names(), [])
        # 같은 id 의 기록이 살아 있으면 휴지통 쪽 파일은 보이지도 지워지지도 않는다 (녹음을 함께 쓴다)
        put(record())
        s.trash_path(RID).write_text(json.dumps(record(trashed=1)), encoding="utf-8")
        self.assertEqual((s.list_trash(), s.empty_trash()), ([], 0))
        self.assertTrue((s.RECORDS_DIR / (RID + ".m4a")).exists())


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
        for rid in (RID, OTHER):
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
    def call(cls, path, body=None):
        """body 가 None 이면 GET, 아니면 POST."""
        data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode("utf-8")
        req = urllib.request.Request(cls.base + path, data=data, method="GET" if body is None else "POST")
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def test_1_people(self):
        self.assertEqual(self.call("/api/people"), (200, {"people": [], "max": 500}))
        code, r = self.call("/api/people/save", {"name": "이하늘", "org": "초록상사", "email": "sky@test.invalid"})
        self.assertEqual(code, 200, r)
        pid = type(self).pid = r["person"]["id"]
        code, r = self.call("/api/people/save", {"name": "이하늘"})
        self.assertEqual((code, r["same_id"]), (409, pid))
        self.assertEqual(self.call("/api/people/save", {"name": ""})[0], 400)
        self.assertEqual(self.call("/api/people/save", {"id": "없음"})[0], 404)
        self.assertEqual(self.call("/api/people/delete", {"id": "없음"})[0], 404)
        self.assertEqual(self.call("/api/people/save", b"x")[0], 400)
        code, r = self.call("/api/record/people?id=" + RID, {"ids": [pid], "extra": "손님"})
        self.assertEqual((code, r["people"], r["people_extra"], r["attendees"]), (200, "이하늘(초록상사), 손님", "손님", [{"id": pid, "name": "이하늘", "org": "초록상사"}]))
        p = self.call("/api/people")[1]["people"][0]
        self.assertEqual(p["records"], 1)
        self.assertGreater(p["used"], 0)
        self.assertNotIn("records", self.call("/api/people?counts=0")[1]["people"][0])
        for q, body, want in (("bad", {"ids": []}, 404), (RID, {"ids": "x"}, 400), (RID, {"ids": ["없음"]}, 400), (RID, {"ids": [], "extra": 3}, 400), (RID, {"ids": [], "extra": "가" * 501}, 400)):
            self.assertEqual(self.call("/api/record/people?id=" + q, body)[0], want, body)
        # 예전 방식(글로 저장)은 그대로다. 같은 글이면 고른 사람도 그대로, 다른 글이면 글만 남는다
        self.call("/api/record/save?id=" + RID, {"people": "이하늘(초록상사), 손님", "title": "화분 회의"})
        self.assertEqual(self.call("/api/record?id=" + RID)[1]["people_ids"], [pid])
        self.call("/api/record/save?id=" + RID, {"people": "바다, 노을"})
        r = self.call("/api/record?id=" + RID)[1]
        self.assertEqual((r["people"], r["people_ids"], r["people_extra"]), ("바다, 노을", [], "바다, 노을"))

    def test_2_start_with_attendees(self):
        q = {"name": "나.mp3", "quality": "fast", "attend": self.pid + ",없는id", "people": "손님"}
        self.assertEqual(self.call("/api/start?" + urllib.parse.urlencode(dict(q, people="가" * 501)), b"x")[0], 400)
        self.assertEqual(self.call("/api/start?" + urllib.parse.urlencode(q), (ROOT / "t" / "short.mp3").read_bytes())[0], 200)
        for _ in range(200):
            job = self.call("/api/state")[1]["job"]
            if job["status"] in ("done", "error"):
                break
            time.sleep(0.1)
        self.assertEqual(job["status"], "done")
        r = self.call("/api/record?id=" + job["record_id"])[1]
        self.assertEqual((r["people"], r["people_ids"]), ("이하늘(초록상사), 손님", [self.pid]))
        self.assertEqual(self.call("/api/record/delete?id=" + job["record_id"] + "&forever=1", b""), (200, {"ok": True}))
        self.assertEqual([p.name for p in self.recs.iterdir() if job["record_id"] in p.name], [])

    def test_3_mail_line(self):
        self.call("/api/record/people?id=" + RID, {"ids": [self.pid], "extra": ""})
        self.assertEqual(self.call("/api/ai/start?id=%s&kinds=rewrite&of=summary&to=mail&model=gemma3:4b" % RID, b"")[0], 200)
        self.assertEqual(self.call("/api/record/delete?id=" + RID, b"")[0], 409)            # AI가 쓰는 중에는 지우지 못한다
        self.assertEqual(self.call("/api/record/delete?id=" + RID + "&forever=1", b"")[0], 409)
        for _ in range(300):
            job = self.call("/api/state")[1]["ai_job"]
            if job["status"] in ("done", "error"):
                break
            time.sleep(0.1)
        self.assertEqual(job["status"], "done", job)
        self.assertTrue(job["text"].startswith("받는 사람: sky@test.invalid\n제목: "), job["text"])
        self.assertEqual(self.call("/api/record?id=" + RID)[1]["rewrites"]["mail"]["text"], job["text"])
        self.assertNotIn("sky@test.invalid", (self.recs / (RID + ".json")).read_text(encoding="utf-8"))
        self.assertNotIn("sky@test.invalid", json.dumps(self.call("/api/record/export?id=" + RID)[1]))
        self.call("/api/ai/reset", b"")

    def test_4_trash(self):
        ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a@test\r\nSUMMARY:화분\r\nDTSTART;VALUE=DATE:20261222\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
        self.assertEqual(self.call("/api/events/import", ics.encode("utf-8"))[0], 200)
        eid = self.call("/api/events")[1]["events"][0]["id"]
        rid_of = lambda: self.call("/api/events")[1]["events"][0]["rid"]
        self.assertEqual(self.call("/api/events/link", {"id": eid, "rid": RID})[0], 200)
        self.assertEqual(rid_of(), RID)
        self.assertEqual(self.call("/api/record/delete?id=" + RID, b""), (200, {"ok": True, "trashed": True}))
        r = self.call("/api/records")[1]
        self.assertEqual(([x["id"] for x in r["records"]], r["trash"]), ([OTHER], 1))
        for p in ("/api/record?id=", "/api/record/text?id=", "/api/record/audio?id=", "/api/record/export?id="):
            self.assertEqual(self.call(p + RID)[0], 404, p)
        self.assertEqual(self.call("/api/record/save?id=" + RID, {"title": "가"})[0], 404)
        self.assertEqual(self.call("/api/ask/all", {"q": "받침은 무슨 색인가요?", "ids": [RID], "model": "gemma3:4b"})[0], 400)       # 물어볼 기록이 없다
        code, r = self.call("/api/record?trash=1&id=" + RID)
        self.assertEqual((code, r["title"], r["trashed"] > 0), (200, "화분 회의", True))
        self.assertEqual(rid_of(), "")
        self.assertEqual(self.call("/api/people")[1]["people"][0]["records"], 0)
        r = self.call("/api/trash")[1]
        self.assertEqual((r["days"], [(x["id"], x["days_left"]) for x in r["records"]]), (30, [(RID, 30)]))
        self.assertEqual(self.call("/api/trash/restore?id=" + RID, b"")[0], 200)
        self.assertEqual((rid_of(), self.call("/api/trash")[1]["records"]), (RID, []))
        with urllib.request.urlopen(self.base + "/api/record/audio?id=" + RID) as f:
            self.assertEqual(f.read(), b"not a real sound")
        self.assertEqual(self.call("/api/trash/restore?id=" + RID, b"")[0], 404)
        self.assertEqual(self.call("/api/trash/restore?id=../x", b"")[0], 404)
        self.call("/api/record/delete?id=" + RID, b"")
        self.assertEqual(self.call("/api/trash/empty", b""), (200, {"ok": True, "deleted": 1}))
        self.assertEqual([p.name for p in self.recs.iterdir() if RID in p.name], [])
        self.assertEqual(self.call("/api/record/delete?id=..%2Fx", b"")[0], 404)


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
