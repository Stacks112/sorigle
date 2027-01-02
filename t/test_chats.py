# -*- coding: utf-8 -*-
"""묻기 판의 대화 시험: 예전에 물은 것이 하나도 빠지지 않고 대화로 나오는지, 이름과 범위 기억하기, 지우기와 되돌리기,
범위(이 기록, 고른 기록들, 폴더, 사람, 모든 기록)가 질문하는 일까지 가는지, 그리고 클라우드 AI를 기본으로 켜지 않았으면
기기 안의 AI만 쓰는지.

진짜 AI나 진짜 구글은 쓰지 않는다 (stub/fake_ollama.py, stub/fake_gemini.py). 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_chats.py   (끝에 "RESULT: n passed, m failed")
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-chats-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY", "SORIGUL_CLOUD_URL", "SORIGUL_CLOUD_WAIT"):
    os.environ.pop(k, None)   # 이 PC 안의 서버만 쓴다
os.environ["no_proxy"] = "*"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

KEY = "test-key-0123456789"
# 지어낸 기록 넷: 회의, 다른 폴더의 회의, 문서, 아무 상관 없는 기록
R_MEET, R_FOLD, R_DOC, R_WALK = "20261219-110000-aaaaaa", "20261218-110000-bbbbbb", "20261217-110000-cccccc", "20261216-110000-dddddd"
FOLDER = "바깥일"
SKY = {"id": "p-sky", "name": "이하늘", "org": "초록 화분 가게", "email": "", "note": "", "made": 1, "used": 0}
NOL = {"id": "p-nol", "name": "박노을", "org": "", "email": "", "note": "", "made": 1, "used": 0}
LONELY = {"id": "p-none", "name": "최바람", "org": "", "email": "", "note": "", "made": 1, "used": 0}
OLD_ASKS = [{"q": "예전 질문 하나", "a": "예전 답 하나 [00:10]", "at": 10},                                         # id 도 대화도 없던 때
            {"id": "a1", "q": "견적서는 언제 보내나요?", "a": "금요일까지요. [01:00]", "at": 20, "thread": "a1"},
            {"id": "a2", "q": "누가 보내나요?", "a": "참석자 2요. [01:00]", "at": 30, "after": "a1", "thread": "a1"}]
OLD_ALL = [{"id": "m3", "q": "폴더에 물은 것", "a": "답 [기록 1 00:20]", "made": 60, "model": "m", "scope": {"kind": "folder", "folder": FOLDER, "count": 1},
            "sources": [{"n": 1, "rid": R_FOLD, "title": "바깥 회의", "date": "2026-12-18", "spans": [[20, 60]]}]},
           {"id": "m2", "q": "이어서 물은 것", "a": "답", "made": 50, "model": "m", "scope": {"kind": "all", "count": 4}, "sources": [], "after": "m1", "thread": "m1"},
           {"id": "m1", "q": "모든 기록에 물은 것", "a": "답", "made": 40, "model": "m", "scope": {"kind": "all", "count": 4}, "sources": []}]


def write_record(where, rid, title, script, duration=600, **extra):
    rec = {"id": rid, "title": title, "filename": "가.m4a", "created": time.time(), "date": "%s-%s-%s" % (rid[:4], rid[4:6], rid[6:8]),
           "people": "", "duration": duration, "script": script, "segments": [], "docs": {}}
    rec.update(extra)
    where.mkdir(parents=True, exist_ok=True)
    (where / (rid + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")


def fill(folder, old=True):
    """예전 판이 남긴 모양 그대로의 자료: 대화(chat)라는 말은 어디에도 없다."""
    write_record(folder, R_MEET, "주간 회의", "[00:10] 참석자 1: 인사를 나눴습니다.\n\n[01:00] 참석자 2: 견적서는 금요일까지 보냅니다.", 90,
                 segments=[{"start": 10, "end": 20, "text": "가", "spk": 1}, {"start": 60, "end": 70, "text": "나", "spk": 2}], spk_names={"2": "이하늘"},
                 asks=OLD_ASKS if old else [])
    write_record(folder, R_FOLD, "바깥 회의", "[00:20] 견적서를 한빛물산에 보여 주기로 했습니다.", 60, folder=FOLDER, people="박노을(골목 모임), 이하늘(초록 화분 가게)")
    write_record(folder, R_DOC, "견적 안내문", "[p.1] 달빛 문서입니다.\n\n[p.2] 견적서 쓰는 법을 적었습니다.", 0, source="doc", pages=2,
                 people="이하늘(초록 화분 가게)", people_ids=["p-sky"], people_was={"p-sky": ["이하늘", "초록 화분 가게"]}, people_extra="")
    write_record(folder, R_WALK, "산책 이야기", "[00:05] 강아지와 공원을 걸었고 견적서 생각은 하지 않았습니다.", 30, people="이하늘빛")
    (folder / "_folders.json").write_text(json.dumps({"folders": [FOLDER, "빈 폴더"]}, ensure_ascii=False), encoding="utf-8")
    (folder / "_people.json").write_text(json.dumps({"people": [SKY, NOL, LONELY]}, ensure_ascii=False), encoding="utf-8")
    if old:
        (folder / "_askall.json").write_text(json.dumps({"items": OLD_ALL}, ensure_ascii=False), encoding="utf-8")


def fresh(old=True):
    shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
    s._ask_index.clear()
    s._find_index.clear()
    fill(s.RECORDS_DIR, old)


def by_id():
    return {c["id"]: c for c in s.chats_view()}


class Store(unittest.TestCase):
    def test_everything_asked_before_is_a_conversation(self):
        fresh()
        old = s.ask_old_id("예전 질문 하나", 10)
        got = s.chats_view()
        self.assertEqual([(c["id"], c["count"], c["name"], c["named"]) for c in got],            # 마지막에 물은 것부터
                         [("m3", 1, "폴더에 물은 것", False), ("m1", 2, "모든 기록에 물은 것", False), ("a1", 2, "견적서는 언제 보내나요?", False), (old, 1, "예전 질문 하나", False)])
        by = by_id()
        self.assertEqual(by["a1"]["scope"], {"kind": "record", "rid": R_MEET, "title": "주간 회의", "exists": True})
        self.assertEqual(by["m3"]["scope"], {"kind": "folder", "folder": FOLDER, "exists": True})
        self.assertEqual((by["m1"]["scope"], by["m1"]["pin"]), ({"kind": "all", "exists": True}, False))
        view = s.chat_view("a1")
        self.assertEqual([(x["q"], x["a"], x["made"], x["rid"], x["scope"]["kind"], x.get("after")) for x in view["items"]],
                         [("견적서는 언제 보내나요?", "금요일까지요. [01:00]", 20, R_MEET, "record", None), ("누가 보내나요?", "참석자 2요. [01:00]", 30, R_MEET, "record", "a1")])
        self.assertTrue(s.chat_view("m3")["items"][0]["sources"][0]["exists"])
        # 읽기만 해서는 파일이 달라지지 않는다: 예전 판으로 되돌려도 그대로 열린다
        self.assertEqual(json.loads(s.ASKALL_PATH.read_text(encoding="utf-8")), {"items": OLD_ALL})
        self.assertEqual(json.loads(s.rec_path(R_MEET).read_text(encoding="utf-8"))["asks"], OLD_ASKS)

    def test_name_and_scope(self):
        fresh()
        s.save_chat({"id": "a1", "name": "  견적서 \n 이야기 "})
        s.save_chat({"id": "m1", "scope": {"kind": "ids", "ids": [R_MEET, R_DOC, R_MEET], "x": 1}, "pin": True})
        by = by_id()
        self.assertEqual((by["a1"]["name"], by["a1"]["named"], by["a1"]["scope"]["rid"]), ("견적서 이야기", True, R_MEET))
        self.assertEqual((by["m1"]["scope"], by["m1"]["pin"]), ({"kind": "ids", "ids": [R_MEET, R_DOC], "count": 2, "title": "주간 회의", "exists": True}, True))
        self.assertEqual([c["id"] for c in s.chats_view()][:2], ["m3", "m1"])           # 이름을 바꿔도 차례는 마지막에 물은 대로
        s.save_chat({"id": "a1", "name": " "})
        self.assertEqual((by_id()["a1"]["name"], by_id()["a1"]["named"]), ("견적서는 언제 보내나요?", False))
        for bad in ({"id": "a1"}, {"id": "a1", "name": 3}, {"id": "a1", "name": "가" * 61}, {"id": "a1", "scope": {"kind": "ids", "ids": []}},
                    {"id": "a1", "scope": {"kind": "record", "rid": "../x"}}, {"id": "a1", "scope": "all"}, {"id": "a1", "scope": {"kind": "folder"}}):
            self.assertRaises(s.UserError, s.save_chat, bad)
        self.assertRaises(KeyError, s.save_chat, {"id": "없는것", "name": "가"})
        self.assertEqual(len(json.loads(s.ASKALL_PATH.read_text(encoding="utf-8"))["items"]), 3)

    def test_rename_folder_and_missing_places(self):
        fresh()
        s.save_chat({"id": "m1", "scope": {"kind": "folder", "folder": FOLDER}, "pin": True})
        s.rename_folder(FOLDER, "가게 일")
        self.assertEqual(by_id()["m1"]["scope"], {"kind": "folder", "folder": "가게 일", "exists": True})
        self.assertEqual(by_id()["m3"]["scope"]["folder"], "가게 일")      # 범위를 따로 적어 두지 않은 예전 것도 따라간다: 이어서 물으면 이 범위를 쓴다
        self.assertTrue(by_id()["m3"]["scope"]["exists"])
        s.save_chat({"id": "m1", "scope": {"kind": "person", "person": "p-sky", "name": "이하늘"}})
        s.delete_person("p-sky")
        self.assertEqual(by_id()["m1"]["scope"], {"kind": "person", "person": "p-sky", "name": "이하늘", "exists": False})

    def test_trash_and_import_keep_the_conversations(self):
        fresh()
        s.save_chat({"id": "a1", "name": "견적서 이야기"})
        s.trash_record(R_MEET)
        self.assertNotIn("a1", by_id())
        self.assertRaises(KeyError, s.chat_view, "a1")
        s.restore_record(R_MEET)
        self.assertEqual((by_id()["a1"]["name"], by_id()["a1"]["count"]), ("견적서 이야기", 2))
        rec = s.load_record(R_MEET)
        rec["id"] = "20261220-110000-eeeeee"                           # 같은 기록을 내보냈다가 다시 가져온 것
        s.save_record(rec)
        self.assertEqual((by_id()["a1"]["count"], {x["rid"] for x in s.chat_view("a1")["items"]}), (2, {R_MEET}))

    def test_delete_and_undo(self):
        fresh()
        s.save_chat({"id": "a1", "name": "견적서 이야기"})
        before, rows = by_id(), s.chat_view("a1")["items"]
        s.delete_chat("a1")
        self.assertNotIn("a1", by_id())
        self.assertEqual([x["q"] for x in s.record_asks(s.load_record(R_MEET))], ["예전 질문 하나"])
        self.assertRaises(KeyError, s.delete_chat, "a1")
        self.assertRaises(KeyError, s.restore_chat, "m1")               # 되돌리는 것은 방금 지운 대화뿐
        s.restore_chat("a1")
        self.assertEqual(by_id(), before)
        self.assertEqual(s.chat_view("a1")["items"], rows)
        self.assertRaises(KeyError, s.restore_chat, "a1")               # 두 번 되돌리지 않는다
        # 여러 기록에 물은 대화도 같다. 지운 뒤에는 파일에서 빠지고, 되돌릴 때가 지나면 아주 없어진다
        s.delete_chat("m1")
        self.assertEqual([x["id"] for x in s.load_askall()], ["m3"])
        s.restore_chat("m1")
        self.assertEqual([x["id"] for x in s.load_askall()], ["m3", "m2", "m1"])
        s.delete_chat("m1")
        d = s._askall_file()
        d["undo"]["at"] -= s.CHAT_UNDO_SEC + 1
        s._write_meta(s.ASKALL_PATH, d)
        s.chats_view()
        self.assertNotIn("모든 기록에 물은 것", s.ASKALL_PATH.read_text(encoding="utf-8"))
        self.assertRaises(KeyError, s.restore_chat, "m1")

    def test_loose_questions_do_not_push_conversations_out(self):
        fresh()
        s.save_chat({"id": "a1", "name": "남길 대화"})
        for i in range(s.ASK_KEEP + 5):
            s.add_ask(R_MEET, "그냥 물은 것 %d" % i, "답", 100 + i)
        got = s.record_asks(s.load_record(R_MEET))
        self.assertEqual([x["id"] for x in got if s.chat_of(x) == "a1"], ["a1", "a2"])
        self.assertEqual(len([x for x in got if "chat" not in x]), s.ASK_KEEP)
        for i in range(s.CHAT_REC_KEEP + 5):
            s.add_ask(R_MEET, "대화에서 물은 것 %d" % i, "답", 200 + i, chat="big")
        got = s.record_asks(s.load_record(R_MEET))
        self.assertEqual((len([x for x in got if "chat" in x]), len(got)), (s.CHAT_REC_KEEP, s.CHAT_REC_KEEP + s.ASK_KEEP))
        self.assertEqual([x["at"] for x in got], sorted(x["at"] for x in got))
        s.save_chat({"id": "m1", "name": "남길 대화 둘"})
        for i in range(s.ASKALL_KEEP + 5):
            s.add_askall({"id": "n%d" % i, "q": "q", "a": "a", "made": 300 + i, "scope": {"kind": "all"}, "sources": []})
        self.assertEqual([x["id"] for x in s.load_askall() if x.get("chat")], ["m2", "m1"])
        self.assertEqual(len(s.load_askall()), s.ASKALL_KEEP + 2)

    def test_odd_file_is_survived(self):
        fresh()
        for bad in ("깨진 파일", "[]", '{"items": 3, "chats": 3, "undo": 3}',
                    '{"items": [], "chats": [3, {"id": "../x"}, {"id": "ok", "name": 3, "scope": {"kind": "이상"}, "used": "x"}], "undo": {"at": "x"}}'):
            s.ASKALL_PATH.write_text(bad, encoding="utf-8")
            self.assertEqual({c["id"] for c in s.chats_view()}, {"a1", s.ask_old_id("예전 질문 하나", 10)}, bad)
        self.assertEqual(s.load_chats(), [{"id": "ok", "name": "", "scope": None, "pin": False, "used": 0}])


class Scope(unittest.TestCase):
    def test_person(self):
        fresh()
        self.assertEqual(s.person_records(SKY), [R_MEET, R_FOLD, R_DOC])          # 말한 사람의 이름, 참석자 글, 목록에서 고른 참석자. ‘이하늘빛’은 다른 사람
        self.assertEqual(s.person_records(NOL), [R_FOLD])
        self.assertEqual(s.askall_scope({"person": "p-sky"}), ({"kind": "person", "person": "p-sky", "name": "이하늘", "count": 3}, [R_MEET, R_FOLD, R_DOC]))
        for bad in ({"person": "p-none"}, {"person": "없음"}, {"person": 3}, {"person": "p-sky", "folder": FOLDER}, {"person": "p-sky", "ids": [R_MEET]}, {"person": "p-sky", "scope": "none"}):
            self.assertRaises(s.UserError, s.askall_scope, bad)
        rec = s.load_record(R_WALK)
        rec["segments"], rec["spk_names"] = [{"start": 0, "end": 1, "text": "가", "spk": 1}], {"1": "최바람"}
        s.save_record(rec)                                                       # 이름을 붙이면 바로 그 사람의 기록이 된다
        self.assertEqual(s.person_records(LONELY), [R_WALK])


def free_port():
    with socket.socket() as x:
        x.bind(("127.0.0.1", 0))
        return x.getsockname()[1]


class Server:
    def __init__(self):
        self.dir = TMP / ("srv-%d" % int.from_bytes(os.urandom(6), "big"))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        fill(self.dir / "Sorigul" / "기록")
        self.port, self.oport, self.gport = free_port(), free_port(), free_port()
        self.base = "http://127.0.0.1:%d" % self.port
        quiet = dict(stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.stubs = [self.ollama(), subprocess.Popen([sys.executable, str(ROOT / "stub" / "fake_gemini.py"), str(self.gport)], **quiet)]
        env = dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:%d" % self.oport, SORIGUL_CLOUD_URL="http://127.0.0.1:%d" % self.gport)
        self.out = open(self.dir / "server.out", "w")
        self.proc = subprocess.Popen([sys.executable, str(self.dir / "Sorigul" / "app" / "sorigul.py"), "--no-browser", "--port", str(self.port)],
                                     env=env, stdout=self.out, stderr=subprocess.STDOUT)
        for _ in range(150):
            try:
                if self.get("/api/state?ai=1")["ai"]["running"]:
                    return
            except Exception:
                pass
            time.sleep(0.1)
        raise RuntimeError("server or fake ollama did not start")

    def ollama(self, *more):
        """가짜 Ollama 를 켠다. "--slow" 는 답을 천천히 써서, 쓰는 동안의 일을 볼 수 있게 한다."""
        return subprocess.Popen([sys.executable, str(ROOT / "stub" / "fake_ollama.py"), str(self.oport), "gemma3:4b", *more], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def restart_ollama(self, *more):
        self.stubs[0].terminate()
        self.stubs[0].wait(timeout=5)
        self.stubs[0] = self.ollama(*more)
        for _ in range(100):
            try:
                return self.device_calls()
            except OSError:
                time.sleep(0.05)
        raise RuntimeError("fake ollama did not come back")

    def stop(self):
        for p in [self.proc] + self.stubs:
            p.terminate()
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()
        self.out.close()

    def call(self, method, path, body=None):
        req = urllib.request.Request(self.base + path, data=None if method == "GET" else json.dumps(body or {}).encode("utf-8"), method=method)
        req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def get(self, path):
        code, j = self.call("GET", path)
        if code != 200:
            raise AssertionError((path, code, j))
        return j

    def post(self, path, body=None):
        return self.call("POST", path, body)

    def _log(self, port, path):
        with urllib.request.urlopen("http://127.0.0.1:%d%s" % (port, path), timeout=5) as r:
            return json.loads(r.read().decode("utf-8"))

    def device_calls(self):
        return [x for x in self._log(self.oport, "/__log") if "chat" in x]

    def cloud_calls(self):
        return [x for x in self._log(self.gport, "/_log")["log"] if x["method"] == "POST"]

    def wait_ai(self):
        for _ in range(1200):
            job = self.get("/api/state")["ai_job"]
            if job and job["status"] in ("done", "error", "cancelled"):
                self.post("/api/ai/reset")
                return job
            time.sleep(0.05)
        raise AssertionError("ai job did not end")


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = Server()

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()

    def ask(self, path, **body):
        code, j = self.srv.post(path, body)
        self.assertEqual(code, 200, j)
        job = self.srv.wait_ai()
        self.assertEqual((job["status"], job["id"], job["chat"]), ("done", j["id"], j.get("chat", job["chat"])), job)
        return j, job

    def chats(self):
        return {c["id"]: c for c in self.srv.get("/api/ask/chats")["chats"]}

    def test_1_old_ones_are_listed(self):
        self.assertEqual([c["count"] for c in self.srv.get("/api/ask/chats")["chats"]], [1, 2, 2, 1])
        self.assertEqual(self.srv.call("GET", "/api/ask/chat?id=x")[0], 404)

    def test_2_one_conversation_over_changing_scopes(self):
        srv = self.srv
        j, job = self.ask("/api/ask", id=R_MEET, q="견적서는 언제까지인가요?", chat="new")
        cid = j["chat"]
        self.assertEqual((cid, job["kinds"], job["rid"]), (j["id"], ["ask"], R_MEET))
        saved = srv.get("/api/record?id=" + R_MEET)["asks"][-1]                      # 그 기록에도 그대로 있다
        self.assertEqual((saved["id"], saved["chat"], saved["thread"], len(saved["next"]) > 0), (j["id"], cid, j["id"], True))
        self.assertEqual((self.chats()[cid]["scope"]["rid"], self.chats()[cid]["pin"]), (R_MEET, False))
        # 폴더로 범위를 바꿔 이어서 묻기: 앞의 대화가 함께 가고, 답은 폴더에서만 찾는다
        two, job = self.ask("/api/ask/all", q="그럼 그건 누가 하기로 했어?", folder=FOLDER, chat=cid, pin=True, after=j["id"])
        self.assertEqual((job["scope"], job["after"], job["thread"]), ({"kind": "folder", "folder": FOLDER, "count": 1}, j["id"], j["id"]))
        last = srv.device_calls()[-1]
        self.assertEqual((last["roles"], last["turns"][0]), (["system", "user", "assistant", "user"], "견적서는 언제까지인가요?"))
        self.assertNotRegex(last["turns"][1], r"\[\d\d:\d\d\]")
        # 고른 기록들, 사람, 모든 기록, 기록 없이
        for body, scope, rids in (({"ids": [R_DOC, R_FOLD]}, {"kind": "ids", "count": 2}, {R_DOC, R_FOLD}),
                                  ({"person": "p-nol"}, {"kind": "person", "person": "p-nol", "name": "박노을", "count": 1}, {R_FOLD}),
                                  ({}, {"kind": "all", "count": 4}, {R_MEET, R_FOLD, R_DOC, R_WALK})):
            _, job = self.ask("/api/ask/all", q="견적서", chat=cid, pin=True, **body)
            self.assertEqual(job["scope"], scope)
            it = srv.get("/api/ask/chat?id=" + cid)["items"][-1]
            self.assertEqual(({x["rid"] for x in it["sources"]}, it["scope"], it["chat"]), (rids, scope, cid))
            mine = self.chats()[cid]
            self.assertEqual((mine["scope"]["kind"], mine["pin"]), (scope["kind"], True))
        self.ask("/api/ask/all", q="물은 몇 도에서 끓나요?", scope="none", chat=cid)
        self.assertEqual((self.chats()[cid]["scope"]["kind"], self.chats()[cid]["count"]), ("none", 6))
        # 기록에 다시 물을 때, 다른 자리에 남은 답에도 이어진다
        three, job = self.ask("/api/ask", id=R_MEET, q="그건 언제였지?", chat=cid, after=two["id"])
        self.assertEqual((job["after"], job["thread"]), (two["id"], j["id"]))
        items = srv.get("/api/ask/chat?id=" + cid)["items"]
        self.assertEqual(([x["id"] for x in items][-1], len(items), items[0]["rid"], "rid" in items[1]), (three["id"], 7, R_MEET, False))
        self.assertEqual([x["made"] for x in items], sorted(x["made"] for x in items))
        # 대화를 밝히지 않고 그 답에 이어 물어도 같은 대화에 들고, 범위는 그대로다
        _, job = self.ask("/api/ask", id=R_MEET, q="또 누가 있었지?", after=three["id"])
        self.assertEqual((job["chat"], self.chats()[cid]["count"], self.chats()[cid]["scope"]["rid"]), (cid, 8, R_MEET))

    def test_3_continuing_an_old_one(self):
        j, job = self.ask("/api/ask", id=R_MEET, q="그건 어디로 보내나요?", chat="a1", after="a2")
        self.assertEqual((j["chat"], job["thread"], self.chats()["a1"]["count"]), ("a1", "a1", 3))
        asks = {x["id"]: x for x in self.srv.get("/api/record?id=" + R_MEET)["asks"]}
        self.assertEqual((asks["a1"].get("chat"), asks["a2"].get("chat")), ("a1", "a1"))      # 이어 쓰기 시작한 대화는 통째로 따로 센다

    def test_4_name_delete_undo(self):
        srv = self.srv
        code, j = srv.post("/api/ask/chats/save", {"id": "m1", "name": "모두에게 물은 것"})
        self.assertEqual((code, {c["id"]: c["name"] for c in j["chats"]}["m1"]), (200, "모두에게 물은 것"))
        code, j = srv.post("/api/ask/chats/delete", {"id": "m1"})
        self.assertEqual((code, "m1" in {c["id"] for c in j["chats"]}), (200, False))
        self.assertNotIn("m1", {x["id"] for x in srv.get("/api/ask/all")["items"]})           # 내 기록 화면의 목록에서도 빠진다
        self.assertEqual(srv.post("/api/ask/all", {"q": "가", "chat": "m1"}), (404, {"error": s.ASK_AFTER_GONE}))
        code, j = srv.post("/api/ask/chats/restore", {"id": "m1"})
        self.assertEqual((code, {c["id"]: (c["name"], c["count"]) for c in j["chats"]}["m1"]), (200, ("모두에게 물은 것", 2)))
        for path in ("save", "delete", "restore"):
            self.assertEqual(srv.post("/api/ask/chats/" + path, {"id": "없는"})[0], 400, path)
            self.assertEqual(srv.post("/api/ask/chats/" + path, {"id": "nothing", "name": "가"})[0], 404, path)
            self.assertEqual(srv.post("/api/ask/chats/" + path, {})[0], 400, path)

    def test_5_not_while_it_is_being_answered(self):
        srv = self.srv
        srv.restart_ollama("--slow")
        self.assertEqual(srv.post("/api/ask/all", {"q": "견적서", "chat": "m3", "folder": FOLDER})[0], 200)
        self.assertEqual(srv.post("/api/ask/chats/delete", {"id": "m3"}), (409, {"error": "답을 쓰는 중이에요. 끝난 뒤에 지워 주세요."}))
        srv.post("/api/ai/cancel")
        self.assertEqual(srv.wait_ai()["status"], "cancelled")
        self.assertEqual(self.chats()["m3"]["count"], 1)                       # 멈춘 질문은 남지 않는다
        self.assertEqual(srv.post("/api/ask/all", {"q": "견적서", "chat": "new"})[0], 200)
        srv.post("/api/ai/cancel")
        n = len(self.chats())
        srv.wait_ai()
        self.assertEqual(len(self.chats()), n)                                # 빈 대화도 남지 않는다
        srv.restart_ollama()

    def test_6_bad_input(self):
        for body in ({"chat": 3}, {"chat": "가 나"}, {"chat": "new", "person": "p-none"}, {"chat": "new", "ids": []}, {"chat": "new", "folder": "없는 폴더"}):
            self.assertEqual(self.srv.post("/api/ask/all", dict({"q": "가"}, **body))[0], 400, body)
        self.assertEqual(self.srv.post("/api/ask", {"id": R_MEET, "q": "가", "chat": "nothing"}), (404, {"error": s.ASK_AFTER_GONE}))

    def test_7_cloud_only_when_it_is_the_default(self):
        srv = self.srv
        self.assertEqual(srv.post("/api/cloud/key", {"key": KEY})[0], 200)
        before = len(srv.cloud_calls())
        for path, body in (("/api/ask", {"id": R_MEET}), ("/api/ask/all", {}), ("/api/ask/all", {"person": "p-sky"}), ("/api/ask/all", {"scope": "none"})):
            n = len(srv.device_calls())
            _, job = self.ask(path, q="견적서는 언제까지인가요?", chat="new", **body)
            self.assertNotEqual(job["model"], "cloud", body)
            self.assertGreater(len(srv.device_calls()), n)
        self.assertEqual(len(srv.cloud_calls()), before)                      # 키를 넣어 둔 것만으로는 아무것도 나가지 않는다
        self.assertEqual(srv.post("/api/settings", {"cloud_default": True})[0], 200)
        _, job = self.ask("/api/ask/all", q="견적서는 언제까지인가요?", chat="new")
        self.assertEqual(job["model"], "cloud")
        self.assertGreater(len(srv.cloud_calls()), before)
        srv.post("/api/cloud/key", {"key": ""})


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
