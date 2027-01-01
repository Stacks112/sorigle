# -*- coding: utf-8 -*-
"""창 둘이 같은 것을 저마다 고칠 때의 시험 (서버 쪽). 창마다 고치기 시작할 때 알던 것(known)을 함께 보낸다.
- 글과 제목: 저장된 것이 그것이 아니면 넣지 않고 "changed" 로 답한다. 함께 온 다른 칸은 넣는다. known 이 없으면(예전 화면) 예전처럼 넣는다
- 목록(폴더, 단어장, 참석자, 자료 낱말): 이 창이 더하고 뺀 것만 지금 저장된 목록에 옮긴다. 사람·요약 틀·슬라이드: 이 창이 고친 칸(장)만 바꾼다
- 다음 창이 다시 보낸 것(again)이 이미 되어 있으면 잘된 것으로 답한다
- 휴지통: PC 의 날짜가 갑자기 뛰어도 한꺼번에 지우지 않는다. 오래되어 지워진 답은 몇 개인지 알려 준다

가짜 Whisper(SORIGUL_FAKE=1)를 쓴다. 이름과 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_two_windows.py   (끝에 "RESULT: n passed, m failed")
"""
import datetime
import importlib.util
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
import zlib
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-windows-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"):
    os.environ.pop(k, None)
os.environ["no_proxy"] = "*"
os.environ.update(SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:9")
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("sorigul", str(APP / "sorigul.py"))
s = importlib.util.module_from_spec(spec)
spec.loader.exec_module(s)
RECS = TMP / "Sorigul" / "기록"
RID = "20270101-090000-aaaaaa"
SCRIPT = "[00:00] 참석자 1: 화분에 물을 줘요. 🌱\n\n[00:10] 참석자 2: 흙을 골라요.\n"
DAY = 86400


def record(**more):
    return dict({"id": RID, "title": "화분 회의", "title_by": "user", "filename": "가.m4a", "created": 1798000000, "date": "2027-01-01", "people": "", "duration": 60, "script": SCRIPT, "memo": "첫 줄\n둘째 줄",
                 "segments": [{"start": 0, "end": 5, "text": "화분에 물을 줘요. 🌱", "spk": 1}, {"start": 10, "end": 15, "text": "흙을 골라요.", "spk": 2}],
                 "docs": {"summary": {"text": "## 요약\n- 물 주기", "made": 1, "lang": "ko"}}}, **more)


class Http(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with socket.socket() as so:
            so.bind(("127.0.0.1", 0))
            port = so.getsockname()[1]
        cls.base = "http://127.0.0.1:%d" % port
        cls.proc = subprocess.Popen([sys.executable, "-B", str(APP / "sorigul.py"), "--no-browser", "--port", str(port)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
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
        for p in RECS.iterdir():
            p.unlink()
        self.put()

    def put(self, **more):
        (RECS / (RID + ".json")).write_text(json.dumps(record(**more), ensure_ascii=False), encoding="utf-8")

    def disk(self, name=RID + ".json"):
        return json.loads((RECS / name).read_text(encoding="utf-8"))

    def call(self, path, body=None):
        data = None if body is None else json.dumps(body).encode("utf-8")
        try:
            with urllib.request.urlopen(urllib.request.Request(self.base + path, data=data, method="GET" if body is None else "POST"), timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def save(self, body):
        code, r = self.call("/api/record/save?id=" + RID, body)
        self.assertEqual(code, 200, r)
        return r

    # ---- 글과 제목
    def test_the_fingerprint(self):
        """화면의 textSig 와 같은 값 (같은 글을 uitest/run_windows.js 도 견준다)."""
        for t in ("", "가나다", SCRIPT, "\ud800 짝이 없는 글자", "x" * 70000):
            b = t.encode("utf-16-le", "surrogatepass")
            self.assertEqual(s.text_sig(t), "c%d.%08x" % (len(b) // 2, zlib.crc32(b)))
        self.assertEqual(s.text_sig("화분 🌱"), "c5.%08x" % zlib.crc32("화분 🌱".encode("utf-16-le")))

    def test_a_text_another_window_changed_is_not_overwritten(self):
        sig = s.text_sig
        old = {"script": SCRIPT, "memo": "첫 줄\n둘째 줄", "summary": "## 요약\n- 물 주기"}
        self.save({"script": SCRIPT.replace("흙을", "모래를"), "memo": "다른 창의 메모", "docs": {"summary": "다른 창의 요약"}})
        known = {k: [sig(v)] for k, v in old.items()}
        r = self.save({"script": SCRIPT + "x", "memo": "낡은 창의 메모", "docs": {"summary": "낡은 창의 요약", "minutes": "새 회의록"}, "star": True, "known": dict(known, minutes=[sig("")])})
        self.assertEqual(sorted(r["changed"]), ["memo", "script", "summary"])
        d = self.disk()
        self.assertEqual((d["memo"], d["docs"]["summary"]["text"], d["docs"]["minutes"]["text"], d["star"]), ("다른 창의 메모", "다른 창의 요약", "새 회의록", True))      # 함께 온 다른 것은 들어간다
        self.assertIn("모래를", d["script"])
        self.assertEqual(self.save({"memo": "낡은 창의 메모", "known": {"memo": known["memo"]}})["changed"], ["memo"])         # 넣을 것이 하나도 없어도
        self.assertEqual(self.disk(), d)                                                                                   # 고친 때까지 그대로다
        self.assertNotIn("changed", self.save({"memo": "낡은 창의 메모", "known": {"memo": known["memo"] + [sig("다른 창의 메모")]}}))      # 이 가운데 하나면 된다: 답을 듣지 못한 저장이 먼저 닿았다
        self.assertNotIn("changed", self.save({"memo": "낡은 창의 메모", "known": {"memo": [sig("딴 글")]}}))                    # 이미 고친 대로다
        self.assertEqual(self.save({"memo": "예전 화면"})["brief"]["id"], RID)                                                # known 을 모르는 예전 화면
        self.assertEqual(self.disk()["memo"], "예전 화면")

    def test_the_title(self):
        self.save({"title": "다른 창의 제목"})
        r = self.save({"title": "낡은 창의 제목", "date": "2027-01-02", "known": {"title": ["화분 회의"]}})
        self.assertEqual((r["changed"], r["brief"]["title"], r["brief"]["date"]), (["title"], "다른 창의 제목", "2027-01-02"))
        self.assertNotIn("changed", self.save({"title": " 고친 제목 ", "known": {"title": [" 다른 창의 제목 "]}}))        # 앞뒤 빈칸은 보지 않는다
        self.put(title="AI가 지은 제목", title_by="ai", title_auto_from="가")
        self.assertNotIn("changed", self.save({"title": "내가 적은 제목", "known": {"title": ["가"]}}))                  # AI가 지은 제목은 사용자가 적은 것에 자리를 내준다
        self.assertEqual(self.disk()["title"], "내가 적은 제목")

    def test_odd_known(self):
        for known in (None, [], "x", {"memo": "x"}, {"memo": [3]}, {"star": ["x"]}, {"people": ["x"]}, {"terms": "x"}):
            self.assertEqual(self.call("/api/record/save?id=" + RID, {"memo": "x", "known": known})[0], 400, known)
        self.assertEqual(self.disk()["memo"], "첫 줄\n둘째 줄")

    # ---- 참석자와 낱말
    def test_people_of_a_record(self):
        ids = [self.call("/api/people/save", {"name": n})[1]["person"]["id"] for n in ("이하늘", "정노을", "최바람")]
        to = "/api/record/people?id=" + RID
        self.call(to, {"ids": ids[:2], "extra": "한구름"})
        base = {"ids": ids[:2], "extra": "한구름"}
        self.assertEqual(self.call(to, {"ids": ids, "extra": "한구름", "known": base})[1]["people_ids"], ids)                         # 한 창은 최바람을 넣고
        r = self.call(to, {"ids": ids[1:2], "extra": "한구름, 박바다", "known": base})[1]                                            # 다른 창은 이하늘을 빼고 박바다를 적었다
        self.assertEqual((r["people_ids"], r["people_extra"], r["people"]), (ids[1:], "한구름, 박바다", "정노을, 최바람, 한구름, 박바다"))
        r = self.call(to, {"ids": ids[1:], "extra": "박바다", "known": {"ids": ids[1:], "extra": "한구름, 박바다"}})[1]
        self.assertEqual(r["people_extra"], "박바다")
        self.assertEqual(self.call(to, {"ids": [], "extra": ""})[1]["people"], "")                                                  # known 이 없으면 예전처럼 통째로
        # 글로만 적던 창과 목록에서 고른 창
        self.save({"people": "한구름"})
        self.call(to, {"ids": ids[:1], "extra": "한구름", "known": {"ids": [], "extra": "한구름"}})
        r = self.save({"people": "한구름, 박바다", "known": {"people": "한구름"}})
        self.assertEqual((r["people"]["people_ids"], r["people"]["people"], r.get("changed")), (ids[:1], "이하늘, 한구름, 박바다", None))
        self.assertNotIn("people", self.save({"people": "혼자", "known": {"people": "이하늘, 한구름, 박바다"}}))
        self.assertEqual(self.disk()["people"], "혼자")

    def test_terms_of_a_record(self):
        self.save({"terms": ["달빛보드", "화분"]})
        self.save({"terms": ["달빛보드", "화분", "모종"], "known": {"terms": ["달빛보드", "화분"]}})
        self.assertEqual(self.save({"terms": ["달빛보드", "받침"], "known": {"terms": ["달빛보드", "화분"]}})["terms"], ["달빛보드", "모종", "받침"])
        self.assertNotIn("terms", self.save({"terms": ["딴 말"]}))

    # ---- 목록
    def test_folders(self):
        self.call("/api/folders", {"folders": ["화분", "장터"]})
        self.save({"folder": "장터"})
        self.assertEqual(self.call("/api/folders", {"add": " 새 폴더 "})[1]["folders"], ["화분", "장터", "새 폴더"])           # 낡은 창이 모르던 ‘새 폴더’가
        self.assertEqual(self.call("/api/folders", {"remove": "화분"})[1]["folders"], ["장터", "새 폴더"])                   # 다른 폴더를 지워도 남는다
        self.assertEqual(self.disk()["folder"], "장터")
        self.assertEqual(self.call("/api/folders", {"remove": "없는 폴더"}), (200, {"folders": ["장터", "새 폴더"]}))
        self.assertEqual(self.call("/api/folders", {"add": "장터"})[0], 400)
        self.assertEqual(self.call("/api/folders", {"add": "화분", "at": 0})[1]["folders"], ["화분", "장터", "새 폴더"])      # 되돌리기
        self.assertEqual(self.call("/api/folders", {"add": "화분", "at": 2})[1]["folders"], ["화분", "장터", "새 폴더"])
        self.assertEqual(self.call("/api/folders", {"add": "장터", "again": True}), (200, {"folders": ["화분", "장터", "새 폴더"]}))
        self.assertEqual(self.call("/api/folders", {"add": "뒤에", "again": True})[1]["folders"][-1], "뒤에")
        self.call("/api/folders/rename", {"from": "장터", "to": "큰 장터"})
        self.assertEqual(self.call("/api/folders/rename", {"from": "장터", "to": "큰 장터", "again": True})[0], 200)
        self.assertEqual(self.call("/api/folders/rename", {"from": "장터", "to": "큰 장터"})[0], 400)
        self.call("/api/folders", {"remove": "큰 장터"})
        self.assertEqual(self.disk()["folder"], "")
        for bad in ({"add": ""}, {"add": 3}, {"add": "x" * 31}, {"add": "화분"}):
            self.assertEqual(self.call("/api/folders", bad)[0], 400, bad)
        self.assertEqual(self.call("/api/folders")[1]["folders"], ["화분", "새 폴더", "뒤에"])

    def test_vocab(self):
        self.call("/api/vocab", {"words": ["달빛보드"]})
        self.assertEqual(self.call("/api/vocab", {"add": "모종"})[1]["words"], ["달빛보드", "모종"])
        self.assertEqual(self.call("/api/vocab", {"remove": "달빛보드"})[1]["words"], ["모종"])
        self.assertEqual(self.call("/api/vocab", {"remove": "달빛보드"})[1]["words"], ["모종"])
        code, r = self.call("/api/vocab", {"add": "모종"})
        self.assertEqual((code, "이미 단어장에" in r["error"]), (400, True))
        self.assertEqual(self.call("/api/vocab", {"add": "모종", "again": True}), (200, {"words": ["모종"], "max": 50}))
        self.assertEqual(self.call("/api/vocab", {"add": None})[1]["words"], ["모종"])
        self.assertEqual(self.call("/api/vocab", {"add": "가"})[0], 400)

    def test_a_person(self):
        p = self.call("/api/people/save", {"name": "이하늘", "org": "초록상사"})[1]["person"]
        was = {k: p[k] for k in ("name", "org", "email", "note")}
        self.call("/api/people/save", dict(was, id=p["id"], email="a@example.com", known=was))
        r = self.call("/api/people/save", dict(was, id=p["id"], note="물 담당", known=was))[1]["person"]            # 메일을 모르던 창이 메모를 적었다
        self.assertEqual((r["email"], r["note"]), ("a@example.com", "물 담당"))
        code, r = self.call("/api/people/save", dict(was, id=p["id"], email="b@example.com", known=was))
        self.assertEqual((code, r["now"]["email"]), (409, "a@example.com"))
        self.assertIn("그사이 다른 창에서 이 사람의 메일을 먼저 바꿨어요(지금은 ‘a@example.com’)", r["error"])
        r = self.call("/api/people/save", dict(was, id=p["id"], note="물 담당", email="b@example.com", known={k: r["now"][k] for k in was}))[1]["person"]      # 알고 나서 한 번 더
        self.assertEqual((r["email"], r["note"]), ("b@example.com", "물 담당"))
        self.assertEqual(self.call("/api/people/save", dict(was, id=p["id"], org="", known=dict(was, org=3)))[0], 200)

    def test_a_template(self):
        f = self.call("/api/forms/save", {"name": "주간", "heads": ["한 일", "할 일"], "ask": "짧게"})[1]["form"]
        was = {k: f[k] for k in ("name", "heads", "ask")}
        self.call("/api/forms/save", dict(was, id=f["id"], ask="표로", known=was))
        r = self.call("/api/forms/save", dict(was, id=f["id"], heads=["한 일"], known=was))[1]["form"]
        self.assertEqual((r["heads"], r["ask"], r["name"]), (["한 일"], "표로", "주간"))
        code, r = self.call("/api/forms/save", dict(was, id=f["id"], heads=["막힌 일"], known=was))
        self.assertEqual((code, r["now"]["heads"]), (409, ["한 일"]))
        self.assertIn("소제목을 먼저 바꿨어요(지금은 ‘한 일’)", r["error"])
        for bad in ({}, {"name": "x"}, {"name": 3, "heads": [], "ask": ""}):
            self.assertEqual(self.call("/api/forms/save", dict(was, id=f["id"], known=bad))[0], 400)
        new = {"name": "새 틀", "heads": ["가"], "ask": ""}
        a = self.call("/api/forms/save", new)[1]["form"]["id"]
        self.assertEqual(self.call("/api/forms/save", dict(new, again=True))[1]["form"]["id"], a)
        self.assertEqual(self.call("/api/forms/save", dict(new, heads=["나"], again=True))[0], 400)
        gone = self.call("/api/forms/delete", {"id": a})[1]["removed"]
        self.assertEqual([self.call("/api/forms/restore", dict(gone, again=x))[0] for x in (False, False, True)], [200, 400, 200])

    def test_the_minutes_to_follow(self):
        self.call("/api/settings", {"minutes_style": "다른 창이 넣은 회의록"})
        code, r = self.call("/api/settings", {"minutes_style": "낡은 창의 회의록", "known": {"minutes_style": ""}})
        self.assertEqual((code, r["now"], "넣어 둔 회의록이 바뀌었어요" in r["error"]), (409, "다른 창이 넣은 회의록", True))
        self.assertEqual(self.call("/api/settings", {"minutes_style": "낡은 창의 회의록", "known": {"minutes_style": r["now"]}})[1]["minutes_style"], "낡은 창의 회의록")
        self.call("/api/settings", {"minutes_style": ""})

    def test_slides(self):
        items = [{"title": "하나", "bullets": ["가"]}, {"title": "둘", "bullets": ["나"], "notes": "말할 것"}, {"title": "셋", "bullets": []}]
        self.put(slides={"items": items, "made": 1, "of": "script"})
        to = "/api/record/slides/save?id=" + RID
        one, two = json.loads(json.dumps(items)), json.loads(json.dumps(items))
        one[0]["title"], two[1]["bullets"] = "고친 하나", ["다"]
        self.assertEqual(self.call(to, {"items": one, "known": items})[0], 200)
        r = self.call(to, {"items": two, "known": items})[1]["slides"]["items"]
        self.assertEqual([(x["title"], x["bullets"]) for x in r], [("고친 하나", ["가"]), ("둘", ["다"]), ("셋", [])])
        two = json.loads(json.dumps(items))
        two[0]["title"] = "또 고친 하나"
        code, r = self.call(to, {"items": two, "known": items})
        self.assertEqual((code, r["slides"]["items"][0]["title"]), (409, "고친 하나"))
        self.assertIn("슬라이드를 먼저 바꿨어요(지금은 ‘고친 하나’)", r["error"])
        self.assertEqual(self.call(to, {"items": two[:2], "known": items[:2]})[0], 409)          # 초안을 새로 만들었다
        self.assertEqual(self.call(to, {"items": two})[0], 200)                                  # 예전 화면

    def test_the_name_of_a_speaker(self):
        to = lambda name, was: "/api/record/speaker-name?" + urllib.parse.urlencode({"id": RID, "n": 1, "name": name, "was": was})
        self.assertEqual(self.call(to("이하늘", "참석자 1"), {})[0], 200)
        code, r = self.call(to("정노을", "참석자 1"), {})
        self.assertEqual((code, r["now"]["speaker_names"][0]["name"]), (409, "이하늘"))
        self.assertIn("이름을 ‘이하늘’(으)로 바꿨어요", r["error"])
        self.assertIn("이하늘: 화분에", self.disk()["script"])
        self.assertEqual(self.call(to("정노을", "이하늘"), {})[0], 200)

    def test_the_transcript_that_is_kept(self):
        """한 창이 이전 글로 되돌린 뒤에, 그것을 모르는 창이 ‘남겨 둔 글 지우기’를 누르면 지우려던 것이 아닌 글이 아주 지워진다."""
        old = {"script": "[00:00] 처음 받아쓴 글.\n", "segments": [{"start": 0, "end": 5, "text": "처음 받아쓴 글."}], "kept": 1798000000.5}
        undo, drop = ("/api/record/again/%s?id=%s&at=" % (what, RID) for what in ("undo", "drop"))
        self.put(prev=old, ver="a1")
        at = self.call("/api/record?id=" + RID)[1]["prev"]["at"]
        code, r = self.call(undo + repr(at), {})
        self.assertEqual((code, r["script"]), (200, old["script"]))
        for to in (drop, undo):
            code, got = self.call(to + repr(at), {})
            self.assertEqual((code, got["now"]["script"], got["now"]["prev"]["undone"]), (409, old["script"], True))
            self.assertIn("다른 창에서 이 기록의 글을 바꿔 놓았어요", got["error"])
        self.assertEqual(self.disk()["prev"]["script"], SCRIPT)
        self.assertEqual(self.call(drop + "x", {})[0], 400)
        self.assertEqual((self.call(undo + repr(r["prev"]["at"]), {})[1]["script"], self.call(undo[:-4], {})[1]["script"]), (SCRIPT, old["script"]))      # 아는 창, at 을 보내지 않는 예전 화면
        self.assertEqual(self.call(drop + repr(self.disk()["prev"]["kept"]), {})[1]["prev"], None)
        self.assertEqual(self.call(drop + repr(at), {})[0], 200)            # 이미 없다

    def test_words_fixed_again_in_the_other_window(self):
        """한 창이 낱말을 바로잡은 뒤에 다른 창이 또 바로잡았다. 앞의 창의 되돌리기가 뒤의 것을 말없이 되돌리면 안 된다."""
        fix = lambda a, b: self.call("/api/record/fix-apply", {"id": RID, "fixes": [{"from": a, "to": b}]})[1]
        undo = lambda **at: self.call("/api/record/fix-undo", dict({"id": RID}, **at))
        self.assertEqual(self.call("/api/record?id=" + RID)[1]["fix_at"], 0)
        one, two = fix("화분", "꽃병"), fix("흙", "모래")
        self.assertTrue(0 < one["fix_at"] < two["fix_at"] == self.disk()["fix_undo"]["time"])
        for at in (one["fix_at"], 0):                                       # 0: 되돌릴 것이 없다고 알던 창
            code, r = undo(at=at)
            self.assertEqual((code, r["now"]["script"], r["now"]["fix_at"], r["now"]["can_undo_fix"]), (409, two["script"], two["fix_at"], True))
            self.assertIn("다른 창에서 이 기록의 낱말을 다시 바로잡았어요", r["error"])
        self.assertEqual(self.disk()["script"], two["script"])
        self.assertEqual([undo(at=x)[0] for x in ("x", True, [1])], [400] * 3)
        code, r = undo(at=two["fix_at"])
        self.assertEqual((code, r["script"], r["fix_at"], r["can_undo_fix"]), (200, one["script"], 0, False))
        self.assertEqual(undo(at=two["fix_at"]), (400, {"error": "되돌릴 것이 없어요."}))       # 이미 없다
        fix("흙", "모래")
        self.assertEqual(undo()[1]["script"], one["script"])               # at 을 보내지 않는 예전 화면
        # 때를 적지 않은 것도, 그것을 본 창은 되돌린다
        self.put(script=SCRIPT.replace("흙", "모래"), fix_undo={"script": SCRIPT, "seg": []})
        r = self.call("/api/record?id=" + RID)[1]
        self.assertEqual((r["fix_at"], r["can_undo_fix"], undo(at=two["fix_at"])[0], undo(at=0)[1]["script"]), (0, True, 409, SCRIPT))

    def test_the_speaker_of_a_line_changed_again_in_the_other_window(self):
        lines = SCRIPT.split("\n")
        to = lambda i, text, n: self.call("/api/record/line-speaker", {"id": RID, "line": i, "text": text, "n": n})[1]
        undo = lambda **at: self.call("/api/record/line-speaker/undo", dict({"id": RID}, **at))
        self.put(segments=record()["segments"] + [{"start": 20, "end": 25, "text": "끝이에요.", "spk": 1}], script=SCRIPT + "\n[00:20] 참석자 1: 끝이에요.\n")
        one, two = to(0, lines[0], 2), to(4, "[00:20] 참석자 1: 끝이에요.", 2)
        self.assertTrue(0 < one["undo_at"] < two["undo_at"])
        code, r = undo(at=one["undo_at"])
        self.assertEqual((code, r["now"]["script"]), (409, two["script"]))
        self.assertIn("다른 창에서 이 기록의 말한 사람을 다시 바꿨어요", r["error"])
        self.assertEqual(self.disk()["script"], two["script"])
        self.assertEqual(undo(at="x")[0], 400)
        code, r = undo(at=two["undo_at"])
        self.assertEqual((code, r["script"]), (200, one["script"]))
        to(4, "[00:20] 참석자 1: 끝이에요.", 2)
        self.assertEqual(undo()[1]["script"], one["script"])               # 예전 화면


class Trash(unittest.TestCase):
    """휴지통은 PC 의 시계와, 소리글을 쓴 날을 함께 센다."""
    def setUp(self):
        s.RECORDS_DIR.mkdir(parents=True, exist_ok=True)
        for p in s.RECORDS_DIR.iterdir():
            p.unlink()
        self.now = datetime.datetime(2027, 1, 1, 12).timestamp()

    def drop(self, rid=RID):
        s.trash_path(rid).write_text(json.dumps(record(id=rid, trashed=self.now)), encoding="utf-8")

    def look(self, day):
        with mock.patch.object(s.time, "time", lambda: self.now + day * DAY):
            return [r["days_left"] for r in s.list_trash()]

    def test_used_every_day(self):
        self.drop()
        self.assertEqual([self.look(d) for d in range(0, 31)], [[min(30, 31 - d)] for d in range(0, 30)] + [[]])

    def test_the_clock_jumps(self):
        self.drop()
        for d in range(0, 6):
            self.look(d)
        self.assertEqual(self.look(4000), [22])              # 날짜가 십 년 뒤로 뛰었다: 사흘만 더 센다
        self.assertEqual([self.look(4000), self.look(4000)], [[22], [22]])
        self.assertEqual(self.look(6), [25])                 # 날짜를 바로잡으면 원래대로
        self.assertEqual(self.look(-9000), [30])             # 전지가 다 된 PC: 옛날로 돌아갔다가
        self.assertEqual(self.look(7), [24])
        for d in range(8, 30):
            self.assertEqual(len(self.look(d)), 1)
        self.assertEqual(self.look(30), [])

    def test_used_now_and_then(self):
        """한 달 만에 켜도 바로 지우지 않는다. 언젠가는 지운다."""
        self.drop()
        self.assertEqual((self.look(0), self.look(31), self.look(62)), ([30], [27], [24]))
        got = [self.look(31 * n) for n in range(3, 12)]
        self.assertEqual((got[0], got[-2], got[-1]), ([21], [], []))

    def test_what_was_there_before(self):
        """적어 둔 날이 없는 예전 휴지통: 처음 켠 날에 한꺼번에 지우지 않는다. 그 뒤에 지운 것은 저마다의 날부터 센다."""
        self.drop()
        self.assertEqual(self.look(40), [27])
        s.trash_path(RID).write_text("x", encoding="utf-8")
        os.utime(s.trash_path(RID), (self.now, self.now))
        self.assertEqual(self.look(40), [])                 # 읽을 수 없는 것은 목록에 없지만
        self.assertTrue(s.trash_path(RID).exists())         # 지우지도 않는다

    def test_the_note_cannot_be_written_or_read(self):
        self.drop()
        with mock.patch.object(s, "write_json", side_effect=OSError("full")):
            self.assertEqual(self.look(31), [27])
        s.TRASH_DAYS_PATH.write_text('{"days": ["x", null, true, 3.5]}', encoding="utf-8")
        self.assertEqual(self.look(31), [27])
        s.trash_path(RID).write_text(json.dumps(record(trashed=1e300)), encoding="utf-8")
        self.assertEqual(self.look(31), [30])


class OldAnswers(unittest.TestCase):
    def setUp(self):
        Trash.setUp(self)
        s.rec_path(RID).write_text(json.dumps(record()), encoding="utf-8")

    def test_the_answers_of_a_record(self):
        for i in range(89):
            s.add_ask(RID, "질문 %d" % i, "답", at=i + 1, chat="%032x" % 7)
        self.assertEqual(s.asks_full(), {})
        s.add_ask(RID, "질문", "답", at=100, chat="%032x" % 7)
        self.assertEqual(s.asks_full(), {RID: {"n": 90, "max": 100, "cut": 0}})
        for i in range(13):
            s.add_ask(RID, "질문 %d" % i, "답", at=200 + i, chat="%032x" % 8)
        self.assertEqual(s.asks_full(), {RID: {"n": 100, "max": 100, "cut": 3}})
        s.clear_asks(RID, s.record_asks(s.load_record(RID))[0]["id"])
        self.assertEqual(s.asks_full()[RID]["cut"], 3)
        s.clear_asks(RID)
        self.assertEqual((s.asks_full(), "asks_cut" in s.load_record(RID)), ({}, False))

    def test_the_answers_across_records(self):
        def add(i):
            s.add_askall({"id": "%032x" % (i + 1), "q": "질문", "a": "답", "made": i, "scope": {"kind": "all"}, "sources": [], "chat": "%032x" % 9, "thread": "%032x" % 9})
        s._askall_write(items=[{"id": "%032x" % (i + 1), "q": "질문", "a": "답", "made": i, "scope": {"kind": "all"}, "sources": [], "chat": "%032x" % 9} for i in range(299)][::-1])
        self.assertEqual(s.asks_full(), {"": {"n": 299, "max": 300, "cut": 0}})
        for i in range(299, 303):
            add(i)
        self.assertEqual(s.asks_full(), {"": {"n": 300, "max": 300, "cut": 3}})
        s.save_chat({"id": "%032x" % 9, "name": "물은 것"})           # 다른 것을 적어도 세던 수는 남는다
        self.assertEqual(s.asks_full()[""]["cut"], 3)
        s.clear_askall()
        self.assertEqual(s.asks_full(), {})


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
