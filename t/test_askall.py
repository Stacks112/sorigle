# -*- coding: utf-8 -*-
"""모든 기록에 묻기 시험: 여러 기록에서 조각 고르기(기록마다 한도), 프롬프트, [기록 N 12:40] 표시 다듬기,
질문과 답 목록(새것부터 50개)과 지우기, 그리고 서버의 /api/ask/all, /api/ask/all/clear 흐름.

진짜 AI는 쓰지 않는다 (stub/fake_ollama.py). 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_askall.py   (끝에 "RESULT: n passed, m failed")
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-askall-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
for k in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"):
    os.environ.pop(k, None)   # 이 PC 안의 서버만 쓴다
os.environ["no_proxy"] = "*"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

# 지어낸 기록 여섯: 긴 회의, 짧은 회의 둘(하나는 '바깥일' 폴더), 문서, 글이 없는 기록, 상관없는 기록
R_LONG = "20261219-110000-aaaaaa"
R_SHORT = "20261218-110000-bbbbbb"
R_FOLD = "20261217-110000-cccccc"
R_DOC = "20261216-110000-dddddd"
R_EMPTY = "20261215-110000-eeeeee"
R_OTHER = "20261214-110000-ffffff"
FOLDER = "바깥일"


def write_record(where, rid, title, script, duration=600, **extra):
    rec = {"id": rid, "title": title, "filename": "가.m4a", "created": time.time(), "date": "%s-%s-%s" % (rid[:4], rid[4:6], rid[6:8]),
           "people": "", "duration": duration, "script": script, "segments": [], "docs": {}}
    rec.update(extra)
    where.mkdir(parents=True, exist_ok=True)
    (where / (rid + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")
    return rec


def long_script():
    """1시간. 어느 문단에나 견적서 이야기가 나온다: 한도가 없으면 이 기록이 자리를 다 차지한다."""
    return "\n\n".join("[%s] 참석자 1: 견적서 이야기를 다시 했습니다. 견적서 %d번째 줄을 함께 읽고 고칠 곳을 표시했습니다. " % (s.fmt_stamp(i * 30), i)
                       + "창문을 열고 잠깐 쉬었습니다. " * 8 for i in range(120))


def fill(folder):
    write_record(folder, R_LONG, "긴 회의", long_script(), 3600, segments=[{"start": 0, "end": 1, "text": "가", "spk": 1}])
    write_record(folder, R_SHORT, "짧은 회의", "[00:10] 참석자 1: 인사를 나눴습니다.\n\n[01:00] 참석자 2: 견적서는 금요일까지 보냅니다.", 90)
    write_record(folder, R_FOLD, "바깥 회의", "[00:20] 견적서를 한빛물산에 보여 주기로 했습니다.", 60, folder=FOLDER)
    write_record(folder, R_DOC, "견적 안내문", "[p.1] 달빛 문서입니다.\n\n[p.2] 견적서 쓰는 법을 적었습니다.\n\n[p.3] 끝입니다.", 0, source="doc", pages=3)
    write_record(folder, R_EMPTY, "빈 기록", "", 0)
    write_record(folder, R_OTHER, "산책 이야기", "[00:05] 강아지와 공원을 걸었습니다.", 30)
    (folder / "_folders.json").write_text(json.dumps({"folders": [FOLDER, "빈 폴더"]}, ensure_ascii=False), encoding="utf-8")


def pick(q, rids=None):
    w = s.ask_query(q)
    pool = {"n": 0, "found": []}
    for rid in rids or sorted((p.stem for p in s.record_files()), reverse=True):
        s.askall_scan(pool, rid, w)
    return s.askall_pick(pool, w)


class Pick(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fill(s.RECORDS_DIR)

    def test_several_records_with_a_cap_each(self):
        got = pick("견적서는 언제 보내나요?")
        by = {x["rid"]: x for x in got}
        self.assertEqual(set(by), {R_LONG, R_SHORT, R_FOLD, R_DOC})       # 글이 없는 기록과 상관없는 기록은 빠진다
        self.assertEqual([x["n"] for x in got], [1, 2, 3, 4])
        self.assertEqual(len(by[R_LONG]["chunks"]), s.ASKALL_PER_REC)      # 120문단이 모두 맞아도 세 조각까지
        starts = [c["start"] for c in by[R_LONG]["chunks"]]
        self.assertEqual(starts, sorted(starts))
        self.assertEqual([c["start"] for c in by[R_DOC]["chunks"]], [2])

    def test_record_cap_and_budget(self):
        rids = ["2026120%d-100000-00000%d" % (i, i) for i in range(1, 10)]
        for rid in rids:
            write_record(s.RECORDS_DIR, rid, "아주 긴 제목 " * 20, "\n\n".join(
                "[%s] 가: 견적서 " % s.fmt_stamp(i * 5) + "나눔 이야기 " * 8 for i in range(60)), 300)
        try:
            got = pick("견적서", rids)
            self.assertLessEqual(len(got), s.ASKALL_RECS)
            self.assertGreaterEqual(len(got), 2)
            self.assertTrue(all(len(x["chunks"]) <= s.ASKALL_PER_REC for x in got))
            part = s.prompt_askall("견적서", got).split("[뽑은 부분]\n", 1)[1].split("\n[뽑은 부분 끝]", 1)[0]
            self.assertLessEqual(len(part), s.ASK_BUDGET)                    # 제목 줄과 번호까지 쳐서 한 기록에 물을 때 안쪽
            self.assertGreater(len(part), s.ASK_BUDGET // 2)
            for rid in rids:
                write_record(s.RECORDS_DIR, rid, "짧음", "[00:01] 견적서", 5)
            self.assertEqual(len(pick("견적서", rids)), s.ASKALL_RECS)
        finally:
            for rid in rids:
                (s.RECORDS_DIR / (rid + ".json")).unlink()

    def test_nothing_in_common(self):
        self.assertEqual(pick("Zebra Quokka"), [])

    def test_missing_record_is_skipped(self):
        self.assertEqual([x["rid"] for x in pick("견적서", ["20200101-000000-000000", R_SHORT])], [R_SHORT])

    def test_same_scores_as_the_single_ask(self):
        ch = s.ask_chunks(long_script(), 3600)
        q = "견적서 7번째 줄"
        w = s.ask_query(q)
        hits = [s.ask_grams(c["text"]) & w.keys() for c in ch]
        self.assertEqual([round(x, 9) for x in s.ask_scores(ch, q)], [round(x, 9) for x in s.ask_hit_scores(hits, w, len(ch))])


class Prompt(unittest.TestCase):
    def test_tags_rules_and_question(self):
        fill(s.RECORDS_DIR)
        got = pick("견적서는 언제 보내나요?")
        p = s.prompt_askall("견적서는 언제 보내나요?", got)
        for x in got:
            self.assertIn("■ 기록 %d: %s (%s)" % (x["n"], x["title"], x["date"]), p)
        n = {x["rid"]: x["n"] for x in got}
        self.assertIn("[기록 %d 01:00] 참석자 2: 견적서는" % n[R_SHORT], p)
        self.assertIn("[기록 %d p.2] 견적서 쓰는 법" % n[R_DOC], p)
        self.assertIn(" · 문서 · 2쪽", p)
        self.assertIn("[질문]\n견적서는 언제 보내나요?", p)
        self.assertIn("[기록 1 12:40] 이나 [기록 2 p.3]", p)
        self.assertIn("서로 다른 사람", p)
        self.assertNotIn("\n[00:", p)                                       # 번호 없는 시각은 남지 않는다
        self.assertLessEqual(len(p), s.AI_DIRECT_MAX)
        self.assertNotIn("p.3]", s.prompt_askall("견적서", [x for x in got if not x["doc"]]))


def source(n, spans=(), pages=None, duration=600):
    return {"n": n, "rid": "r%d" % n, "title": "t", "date": "", "doc": pages is not None, "duration": duration, "speakers": False,
            "chunks": [{"start": a, "end": b, "text": ""} for a, b in spans] + [{"start": p, "end": p, "text": ""} for p in pages or []]}


class Clean(unittest.TestCase):
    SRC = [source(1, [(60, 120)]), source(2, [(300, 360)]), source(3, pages=[2, 4])]

    def check(self, text, want):
        self.assertEqual(s.clean_askall_answer(text, self.SRC), want, text)

    def test_good_ones_stay_and_others_go(self):
        self.check("금요일이에요. [기록 1 01:10]\n- 둘째 [기록 2 05:30]\n- 문서 [기록 3 p.2]", "금요일이에요. [기록 1 01:10]\n- 둘째 [기록 2 05:30]\n- 문서 [기록 3 p.2]")
        self.check("가 [기록 4 01:10]\n나 [기록 1 05:30]\n다 [기록 1 9:59:59]\n라 [기록 3 p.9]\n마 [기록 3 01:10]\n바 [기록 1 p.2]\n사 [기록 1].", "가\n나\n다\n라\n마\n바\n사.")
        self.check("언저리 [기록 1 00:35] 밖 [기록 1 00:25]", "언저리 [기록 1 00:35] 밖")     # 기록 하나에 물을 때와 같은 30초

    def test_shapes_are_repaired(self):
        self.check("가 [기록1 01:10], [기록 2, 05:30].", "가 [기록 1 01:10] [기록 2 05:30].")
        self.check("나 [기록 1 01:10, 기록 2 05:30, 기록 7 05:30]", "나 [기록 1 01:10] [기록 2 05:30]")
        self.check("다 [기록 1 01:10~01:50]", "다 [기록 1 01:10]")
        self.check("라 [기록 1] [01:10]", "라 [기록 1 01:10]")
        self.check("마 (기록 3 4쪽)", "마 [기록 3 p.4]")
        self.check("바 [기록 3 p.2, p.4, p.5]", "바 [기록 3 p.2] [기록 3 p.4]")
        self.check("사 [기록 2 05:30", "사 [기록 2 05:30]")

    def test_marks_without_a_number(self):
        self.check("가 [01:10] 나 [p.4] 다 [08:00] 라 [p.7]", "가 [기록 1 01:10] 나 [기록 3 p.4] 다 라")
        two = [source(1, [(60, 120)]), source(2, [(60, 120)])]
        self.assertEqual(s.clean_askall_answer("어느 쪽인지 모름 [01:10]", two), "어느 쪽인지 모름")

    def test_words_in_round_brackets(self):
        self.check("셋이에요 (기록 3건 가운데) (기록 9) (기록 2)", "셋이에요 (기록 3건 가운데) (기록 2)")

    def test_nothing_left(self):
        self.check("[기록 8 00:10]", s.ASKALL_NOT_FOUND)
        self.check("", s.ASKALL_NOT_FOUND)


class Free(unittest.TestCase):
    def test_scope(self):
        self.assertEqual(s.askall_scope({"scope": "none"}), ({"kind": "none", "count": 0}, []))
        self.assertEqual(s.askall_scope({"scope": "none", "folder": ""})[0]["kind"], "none")
        for body in ({"scope": "none", "folder": FOLDER}, {"scope": "none", "ids": [R_SHORT]}, {"scope": "none", "ids": []}):
            with self.assertRaises(s.UserError):
                s.askall_scope(body)

    def test_prompt_has_no_record(self):
        p = s.prompt_askfree("물은 몇 도에서 끓나요?")
        self.assertIn("[질문]\n물은 몇 도에서 끓나요?\n", p)
        self.assertNotIn("뽑은 부분", p)
        job = s.AskAllJob("가", "m", {"kind": "none", "count": 0}, [])
        self.assertEqual(s.ai_prompt(job, p), (s.ASKALL_FREE_SYSTEM, p))
        self.assertIn("모른다고", s.ASKALL_FREE_SYSTEM)
        self.assertEqual(s.ai_prompt(s.AskAllJob("가", "m", {"kind": "all", "count": 1}, [R_SHORT]), p)[0], s.AI_SYSTEM)


class Store(unittest.TestCase):
    def setUp(self):
        s.ASKALL_PATH.unlink(missing_ok=True)
        fill(s.RECORDS_DIR)

    def entry(self, i, rid=R_SHORT):
        return {"id": "e%d" % i, "q": "q%d" % i, "a": "a", "made": i, "model": "m", "scope": {"kind": "all", "count": 1},
                "sources": [{"n": 1, "rid": rid, "title": "짧은 회의", "date": "2026-12-18", "spans": [[10, 60]]}]}

    def test_newest_first_capped_and_cleared(self):
        for i in range(s.ASKALL_KEEP + 3):
            s.add_askall(self.entry(i))
        items = s.load_askall()
        self.assertEqual((len(items), items[0]["q"], items[-1]["q"]), (50, "q52", "q3"))
        s.clear_askall("e40")
        self.assertEqual(len(s.load_askall()), 49)
        self.assertNotIn("e40", [x["id"] for x in s.load_askall()])
        with self.assertRaises(KeyError):
            s.clear_askall("e40")
        s.clear_askall()
        self.assertEqual(s.load_askall(), [])

    def test_exists_and_not_a_record(self):
        s.add_askall(self.entry(1, "20200101-000000-000000"))
        s.add_askall(self.entry(2))
        self.assertEqual([x["sources"][0]["exists"] for x in s.askall_view()["items"]], [True, False])
        self.assertNotIn("exists", s.load_askall()[0]["sources"][0])
        self.assertNotIn("_askall", [p.stem for p in s.record_files()])        # 기록 목록에 끼지 않는다

    def test_file_held_for_a_moment(self):
        """윈도우에서는 백신이나 다른 요청이 파일을 잠깐 쥐고 있으면 열리지 않는다. 그때 빈 것으로 알고 새 답만 적으면 예전 답이 모두 사라진다."""
        s.add_askall(self.entry(1))
        left, real = [3], open

        def held(path, *a, **k):
            if str(path) == str(s.ASKALL_PATH) and left[0]:
                left[0] -= 1
                raise PermissionError(13, "held")
            return real(path, *a, **k)
        s.open = held
        try:
            s.add_askall(self.entry(2))
        finally:
            del s.open
        self.assertEqual(([x["id"] for x in s.load_askall()], left), (["e2", "e1"], [0]))

    def test_broken_file(self):
        s.ASKALL_PATH.write_text("{", encoding="utf-8")
        self.assertEqual(s.load_askall(), [])
        s.ASKALL_PATH.write_text(json.dumps({"items": ["x", {"id": 1}, self.entry(1)]}), encoding="utf-8")
        self.assertEqual([x["id"] for x in s.load_askall()], ["e1"])


class Thread(unittest.TestCase):
    """이어서 묻기: 앞의 답이 읽은 기록을 남기기, 부탁, 지워도 이어지는 대화."""
    # 이어서 묻기를 넣기 전의 코드가 보내던 요청의 몸통 (SHA-256): 두 기록에 묻기, 기록 없이 묻기
    GOLD = ["2e3091089f2c43f1076a8242c398ccfc4c3706026bf0a66bc394bfdd94a21bf9", "d7249ddd30cea1663ca2ed277c32840566da94c5be9c663c6a6e7b7eaabe9f41"]

    def setUp(self):
        s.ASKALL_PATH.unlink(missing_ok=True)

    def run_job(self, job):
        sent, keep = [], {k: getattr(s, k) for k in ("ollama_stream", "start_ollama", "model_present", "refresh_ai_status")}

        def stream(_job, _path, payload, on_item, timeout=3600):
            sent.append(json.dumps(payload, ensure_ascii=False).encode("utf-8"))
            on_item({"message": {"content": "답이에요."}})
        s.ollama_stream, s.start_ollama, s.model_present, s.refresh_ai_status = stream, lambda: True, lambda *a: True, lambda: {"models": []}
        try:
            s.run_askall_job(job)
        finally:
            for k, v in keep.items():
                setattr(s, k, v)
        self.assertEqual(job.status, "done", job.error)
        return sent

    def test_without_after_the_request_is_the_same_as_before(self):
        import hashlib
        a, b = "20261219-130000-aaaaaa", "20261219-130001-bbbbbb"
        write_record(s.RECORDS_DIR, a, "지어낸 회의", "[00:05] 참석자 1: 견적서는 금요일까지 보냅니다.\n\n[00:40] 참석자 2: 회의실은 제가 잡을게요.", 120,
                     segments=[{"start": 0, "end": 1, "text": "가", "spk": 1}])
        write_record(s.RECORDS_DIR, b, "지어낸 문서", "[p.1] 표지입니다.\n\n[p.2] 견적서 쓰는 법을 적었습니다.", 0, source="doc", pages=2)
        try:
            sent = self.run_job(s.AskAllJob("견적서는 언제까지 보내나요?", "m", {"kind": "all", "count": 2}, [b, a]))
            sent += self.run_job(s.AskAllJob("물은 몇 도에서 끓나요?", "m", {"kind": "none", "count": 0}, []))
        finally:
            for rid in (a, b):
                (s.RECORDS_DIR / (rid + ".json")).unlink()
        self.assertEqual([hashlib.sha256(x).hexdigest() for x in sent], self.GOLD)

    def test_earlier_sources_stay_as_candidates(self):
        fill(s.RECORDS_DIR)
        rids = ["2026120%d-100000-00000%d" % (i, i) for i in range(1, 9)]
        for rid in rids:                    # 새 질문의 말이 모두 들어 있는 기록 여덟: 앞의 기록을 밀어낸다
            write_record(s.RECORDS_DIR, rid, "담당 이야기", "[00:01] 담당은 돌아가며 정합니다. 담당 담당.", 9)
        try:
            prev = {"id": "p1", "thread": "p1", "q": "산책은 어디로 갔나요?", "a": "공원이요. [기록 1 00:05]",
                    "sources": [{"n": 1, "rid": R_OTHER, "title": "산책 이야기", "date": "", "spans": [[5, 30]]}]}
            q, every = "담당은 누구예요?", rids + [R_OTHER, R_LONG]
            self.assertNotIn(R_OTHER, [x["rid"] for x in pick(q, every)])
            job = s.AskAllJob(q, "m", {"kind": "all", "count": len(every)}, every, prev, [prev])
            sent = [json.loads(x) for x in self.run_job(job)]
            got = s.load_askall()[0]
            self.assertIn(R_OTHER, [x["rid"] for x in got["sources"]])
            self.assertEqual([x["n"] for x in got["sources"]], list(range(1, len(got["sources"]) + 1)))
            self.assertLessEqual(len(got["sources"]), s.ASKALL_RECS)
            p = sent[0]["messages"][-1]["content"]
            self.assertIn("강아지와 공원을 걸었습니다", p)
            self.assertIn("앞의 답에 나온 기록 번호는 지금 번호와 다릅니다.", p)
            self.assertEqual([m["content"] for m in sent[0]["messages"][1:3]], ["산책은 어디로 갔나요?", "공원이요."])
            self.assertEqual((got["after"], got["thread"]), ("p1", "p1"))
            # 겹치는 말이 하나도 없어도 앞의 답이 읽은 곳은 남는다. 고른 범위 밖의 기록은 넣지 않는다
            self.run_job(s.AskAllJob("Zebra?", "m", {"kind": "all", "count": 1}, [R_OTHER], dict(prev, q="Quokka?"), []))
            self.assertEqual([x["rid"] for x in s.load_askall()[0]["sources"]], [R_OTHER])
            self.assertEqual(self.run_job(s.AskAllJob("Zebra?", "m", {"kind": "all", "count": 1}, [R_SHORT], dict(prev, q="Quokka?"), [])), [])
        finally:
            for rid in rids:
                (s.RECORDS_DIR / (rid + ".json")).unlink()

    def test_free_question_has_the_rule_but_no_excerpts(self):
        p = s.prompt_askfree("그럼 얼음은요?", [{"q": "물은 몇 도에서 끓나요?", "a": "100도요."}])
        self.assertIn("앞에서 주고받은 대화에 이어지는 질문", p)
        self.assertNotIn("뽑은 부분", p)
        self.assertNotIn("근거", p)

    def test_deleting_in_the_middle(self):
        for i in range(1, 5):
            s.add_askall(dict({"id": "e%d" % i, "q": "q%d" % i, "a": "a%d" % i, "made": i, "model": "m", "scope": {"kind": "all", "count": 1}, "sources": [],
                               "thread": "e1"}, **({"after": "e%d" % (i - 1)} if i > 1 else {})))
        chain = lambda: [t["q"] for t in s.ask_turns(s.load_askall(), s.load_askall()[0])]
        self.assertEqual(chain(), ["q2", "q3", "q4"])
        s.clear_askall("e3")
        self.assertEqual(chain(), ["q1", "q2", "q4"])                       # 뒤의 것이 앞의 것에 이어진다
        s.clear_askall("e1")
        self.assertEqual(chain(), ["q2", "q4"])
        left = s.load_askall()
        self.assertEqual([(x["id"], x.get("after"), x["thread"]) for x in left], [("e4", "e2", "e1"), ("e2", None, "e1")])

    def test_old_items_are_threads_of_one(self):
        s.ASKALL_PATH.write_text(json.dumps({"items": [{"id": "o1", "q": "q", "a": "a", "scope": {}, "sources": []},
                                                       {"id": "o2", "q": "q", "a": "a", "scope": {}, "sources": [], "after": 3, "thread": []}]}), encoding="utf-8")
        self.assertEqual([(x["thread"], "after" in x) for x in s.load_askall()], [("o1", False), ("o2", False)])


# ---------------------------------------------------------------------------- 서버
def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


class Server:
    def __init__(self):
        self.dir = TMP / ("srv-%d" % int.from_bytes(os.urandom(6), "big"))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        recs = self.dir / "Sorigul" / "기록"
        fill(recs)
        self.port = free_port()
        self.base = "http://127.0.0.1:%d" % self.port
        self.oport = free_port()
        self.stub = subprocess.Popen([sys.executable, str(ROOT / "stub" / "fake_ollama.py"), str(self.oport), "gemma3:4b", "--slow"],
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        env = dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:%d" % self.oport)
        self.out = open(self.dir / "server.out", "w")
        self.proc = subprocess.Popen([sys.executable, str(self.dir / "Sorigul" / "app" / "sorigul.py"), "--no-browser",
                                      "--port", str(self.port)], env=env, stdout=self.out, stderr=subprocess.STDOUT)
        for _ in range(80):
            try:
                self.get("/api/ping")
                break
            except Exception:
                time.sleep(0.1)
        else:
            raise RuntimeError("server did not start")
        for _ in range(80):              # 가짜 Ollama 가 켜졌다고 서버가 알 때까지
            if self.get("/api/state?ai=1")["ai"]["running"]:
                return
            time.sleep(0.1)
        raise RuntimeError("fake ollama not seen")

    def stop(self):
        for p in (self.proc, self.stub):
            p.terminate()
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()
        self.out.close()

    def call(self, method, path, body=None):
        data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode("utf-8")
        if method == "POST" and data is None:
            data = b""
        req = urllib.request.Request(self.base + path, data=data, method=method)
        if body is not None and not isinstance(body, bytes):
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def get(self, path):
        return self.call("GET", path)[1]

    def post(self, path, body=None):
        return self.call("POST", path, body)

    def chats(self):
        with urllib.request.urlopen("http://127.0.0.1:%d/__log" % self.oport, timeout=5) as r:
            return [x for x in json.loads(r.read().decode("utf-8")) if "chat" in x]

    def wait_ai(self, timeout=60):
        seen = []
        end = time.time() + timeout
        while time.time() < end:
            job = self.get("/api/state")["ai_job"]
            seen.append(job)
            if job and job["status"] in ("done", "error", "cancelled"):
                self.post("/api/ai/reset")
                return job, seen
            time.sleep(0.05)
        raise AssertionError("ai job did not end")


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = Server()

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()

    def ask(self, **body):
        code, j = self.srv.post("/api/ask/all", body)
        self.assertEqual(code, 200, j)
        job, seen = self.srv.wait_ai()
        self.assertEqual(job["status"], "done", job)
        return job, seen

    def items(self):
        return self.srv.get("/api/ask/all")["items"]

    def test_1_all_records(self):
        srv = self.srv
        self.assertEqual(srv.get("/api/ask/all"), {"items": [], "max": 50})
        before = len(srv.chats())
        code, j = srv.post("/api/ask/all", {"q": " 견적서는\n언제 보내나요? ", "model": "gemma3:4b"})
        self.assertEqual(code, 200, j)
        # 쓰는 동안에는 기록 하나에 물을 때와 똑같이 409
        self.assertEqual(srv.post("/api/ask/all", {"q": "또"}), (409, {"error": s.ASK_BUSY}))
        self.assertEqual(srv.post("/api/ask", {"id": R_SHORT, "q": "또"}), (409, {"error": s.ASK_BUSY}))
        self.assertEqual(srv.post("/api/ask/all/clear", {})[0], 409)
        job, seen = srv.wait_ai()
        self.assertEqual((job["status"], job["kinds"], job["question"], job["rid"]), ("done", ["askall"], "견적서는 언제 보내나요?", ""))
        self.assertEqual(job["scope"], {"kind": "all", "count": 6})
        self.assertTrue(any(x and x["status"] == "writing" and x["kind"] == "askall" and x["text"] for x in seen))
        chats = srv.chats()[before:]
        self.assertEqual(len(chats), 1)                                        # 이어서 물어볼 질문은 고르지 않는다
        self.assertLessEqual(chats[0]["chars"], s.ASK_BUDGET + 1500)
        self.assertEqual(chats[0]["options"]["num_predict"], s.ASK_TOKENS)
        it = self.items()
        self.assertEqual(len(it), 1)
        it = it[0]
        self.assertEqual(set(it), {"id", "q", "a", "made", "model", "scope", "sources", "thread"})
        self.assertEqual(it["thread"], it["id"])
        self.assertEqual((it["id"], it["q"], it["a"], it["model"]), (job["id"], job["question"], job["answer"], "gemma3:4b"))
        src = {x["rid"]: x for x in it["sources"]}
        self.assertEqual(set(src), {R_LONG, R_SHORT, R_FOLD, R_DOC})
        self.assertTrue(all(x["exists"] for x in src.values()))
        self.assertEqual((src[R_DOC]["pages"], src[R_SHORT]["spans"]), ([2], [[10, 90]]))
        self.assertNotIn("spans", src[R_DOC])
        for x in src.values():                                                  # 좋은 표시는 남고
            self.assertIn("[기록 %d " % x["n"], it["a"])
        self.assertIn("[기록 %d p.2]" % src[R_DOC]["n"], it["a"])
        self.assertNotIn("기록 9", it["a"])                                      # 없는 기록과 엉터리 시각은 뗐다
        self.assertNotIn("9:59:59", it["a"])
        self.assertTrue((srv.dir / "Sorigul" / "기록" / "_askall.json").is_file())
        self.assertEqual(srv.get("/api/record?id=" + R_SHORT)["asks"], [])        # 기록에는 적지 않는다
        self.assertEqual(len(srv.get("/api/records")["records"]), 6)

    def test_2_folder_and_ids(self):
        self.ask(q="견적서", folder=FOLDER)
        it = self.items()[0]
        self.assertEqual(it["scope"], {"kind": "folder", "folder": FOLDER, "count": 1})
        self.assertEqual([x["rid"] for x in it["sources"]], [R_FOLD])
        self.ask(q="견적서", ids=[R_DOC, R_SHORT, R_SHORT, "20200101-000000-000000"])       # 없는 기록은 건너뛴다
        it = self.items()[0]
        self.assertEqual(it["scope"], {"kind": "ids", "count": 2})
        self.assertEqual({x["rid"] for x in it["sources"]}, {R_DOC, R_SHORT})

    def test_3_not_found_makes_no_ai_call(self):
        before, n = len(self.srv.chats()), len(self.items())
        job, _ = self.ask(q="Zebra Quokka")
        self.assertEqual(job["answer"], s.ASKALL_NOT_FOUND)
        self.assertEqual(len(self.srv.chats()), before)
        it = self.items()
        self.assertEqual((len(it), it[0]["a"], it[0]["sources"]), (n + 1, s.ASKALL_NOT_FOUND, []))

    def test_3b_without_records(self):
        srv = self.srv
        before, n = len(srv.chats()), len(self.items())
        for body in ({"q": "가", "scope": "none", "folder": FOLDER}, {"q": "가", "scope": "none", "ids": [R_SHORT]}, {"q": " ", "scope": "none"}):
            self.assertEqual(srv.post("/api/ask/all", body)[0], 400, body)
        job, seen = self.ask(q="Zebra Quokka", scope="none", model="gemma3:4b")       # 기록과 겹치지 않아도 AI에게 묻는다
        self.assertEqual((job["scope"], job["kinds"]), ({"kind": "none", "count": 0}, ["askall"]))
        self.assertFalse(any(x and x["status"] == "notes" for x in seen))             # 기록을 훑지 않는다
        chats = srv.chats()[before:]
        self.assertEqual(len(chats), 1)
        self.assertLess(chats[0]["chars"], 400)
        self.assertEqual(chats[0]["sys_head"], s.ASKALL_FREE_SYSTEM[:12])
        it = self.items()
        self.assertEqual(len(it), n + 1)
        self.assertEqual((it[0]["scope"], it[0]["sources"]), ({"kind": "none", "count": 0}, []))
        self.assertEqual(it[0]["a"], "물은 해수면에서 100도에 끓어요.\n- 높은 산에서는 더 낮은 온도에서 끓어요.")   # 지어낸 표시는 뗐다

    def test_3c_follow_up(self):
        srv = self.srv
        one, _ = self.ask(q="바깥 한빛물산 이야기는요?")
        first = self.items()[0]
        self.assertNotIn("after", first)
        two, _ = self.ask(q="그럼 그건 누가 하기로 했어?", after=one["id"])
        self.assertEqual((two["after"], two["thread"]), (one["id"], one["id"]))
        it, chat = self.items()[0], srv.chats()[-1]
        self.assertEqual((it["id"], it["after"], it["thread"]), (two["id"], one["id"], one["id"]))
        self.assertIn(R_FOLD, [x["rid"] for x in it["sources"]])
        self.assertEqual((chat["roles"], chat["turns"][0], chat["follow"]), (["system", "user", "assistant", "user"], "바깥 한빛물산 이야기는요?", True))
        self.assertNotRegex(chat["turns"][1], r"\[기록 \d")
        self.assertIn("한빛물산", chat["part"])
        three, _ = self.ask(q="그럼 물은 몇 도에서 끓나요?", scope="none", after=two["id"])           # 범위를 바꿔도 대화는 이어진다
        chat = srv.chats()[-1]
        self.assertEqual((len(chat["turns"]), chat["follow"], chat["part"], three["thread"]), (4, True, "", one["id"]))
        self.assertEqual(srv.post("/api/ask/all/clear", {"id": two["id"]})[0], 200)
        self.assertEqual(self.items()[0]["after"], one["id"])
        self.assertEqual(srv.post("/api/ask/all", {"q": "가", "after": two["id"]}), (404, {"error": s.ASK_AFTER_GONE}))
        self.assertEqual(srv.post("/api/ask/all", {"q": "가", "after": []})[0], 400)

    def test_4_cancel_stores_nothing(self):
        n = len(self.items())
        self.assertEqual(self.srv.post("/api/ask/all", {"q": "견적서"})[0], 200)
        time.sleep(0.3)
        self.srv.post("/api/ai/cancel")
        job, _ = self.srv.wait_ai()
        self.assertEqual(job["status"], "cancelled")
        self.assertEqual(len(self.items()), n)

    def test_5_documents_block_it(self):
        srv = self.srv
        self.assertEqual(srv.post("/api/ai/start?id=%s&kinds=summary&model=gemma3:4b" % R_SHORT)[0], 200)
        self.assertEqual(srv.post("/api/ask/all", {"q": "견적서"}), (409, {"error": s.ASK_BUSY}))
        srv.post("/api/ai/cancel")
        srv.wait_ai()

    def test_6_bad_input(self):
        srv = self.srv
        for body in ({}, {"q": "  "}, {"q": "가" * 301}, {"q": "가", "model": "bad model!"}, {"q": "가", "folder": "없는 폴더"},
                     {"q": "가", "folder": 3}, {"q": "가", "folder": "빈 폴더"}, {"q": "가", "ids": []}, {"q": "가", "ids": "x"},
                     {"q": "가", "ids": ["../x"]}, {"q": "가", "ids": [R_SHORT] * 201}, {"q": "가", "ids": ["20200101-000000-000000"]},
                     {"q": "가", "ids": [R_SHORT], "folder": FOLDER}, b"not json", b"[]"):
            self.assertEqual(srv.post("/api/ask/all", body)[0], 400, body)
        self.assertEqual(srv.post("/api/ask/all/clear", b"")[0], 400)
        self.assertEqual(srv.post("/api/ask/all/clear", {"id": 3})[0], 400)
        self.assertEqual(srv.post("/api/ask/all/clear", {"id": "없음"})[0], 404)

    def test_7_deleted_record_and_clear(self):
        srv = self.srv
        self.assertEqual(srv.post("/api/record/delete?id=" + R_FOLD)[0], 200)
        old = [x for it in self.items() for x in it["sources"] if x["rid"] == R_FOLD]
        self.assertTrue(old)
        self.assertTrue(all(x["exists"] is False and x["title"] == "바깥 회의" for x in old))
        items = self.items()
        self.assertEqual([x["made"] for x in items], sorted((x["made"] for x in items), reverse=True))
        code, j = srv.post("/api/ask/all/clear", {"id": items[1]["id"]})
        self.assertEqual((code, [x["id"] for x in j["items"]]), (200, [x["id"] for i, x in enumerate(items) if i != 1]))
        self.assertEqual(srv.post("/api/ask/all/clear", {}), (200, {"ok": True, "items": [], "max": 50}))
        self.assertEqual(self.items(), [])


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
