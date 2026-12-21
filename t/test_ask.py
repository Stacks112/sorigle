# -*- coding: utf-8 -*-
"""녹음에 물어보기(질문 탭) 시험: 조각 나누기, 질문과 맞는 조각 고르기, 프롬프트, 답의 시각 표시 다듬기,
질문과 답 저장(새것 30개까지)과 지우기, 그리고 서버의 /api/ask, /api/ask/clear 흐름.

진짜 AI는 쓰지 않는다 (stub/fake_ollama.py). 받아쓰기도 하지 않고 기록 파일을 직접 만든다.
시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_ask.py   (끝에 "RESULT: n passed, m failed")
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-ask-"))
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

# 지어낸 회의: 잡담 사이에 몇 가지 정한 일이 흩어져 있다. 90분, 2만 자가 넘는다.
FILLER = ("오늘 날씨 이야기와 주말에 본 영화 이야기를 잠깐 나눴습니다. 커피를 새로 내려 왔고 창문을 조금 열어 두었습니다. "
          "지난번 사진을 같이 보면서 웃었습니다. 점심은 각자 알아서 먹기로 하고 자리를 정리했습니다. "
          "복도 끝 화분에 물을 주는 차례도 이야기했고, 새로 들어온 의자가 편하다는 말도 나왔습니다.")
FACTS = {
    13: "견적서는 금요일까지 한빛물산에 다시 보내기로 결정했습니다.",
    53: "회의실 예약은 박준호 님이 맡아서 하겠다고 했습니다.",
    93: "다음 회의는 다음 주 화요일 오전 10시에 하겠습니다.",
}


def long_script():
    out = []
    for i in range(120):                     # 45초마다 한 문단
        body = FACTS.get(i, FILLER + " %d번째 이야기였습니다." % i)
        out.append("[%s] 참석자 %d: %s" % (s.fmt_stamp(i * 45), i % 3 + 1, body))
    return "\n\n".join(out)


def make_record(folder, rid, script, duration, summary="", asks=None, speakers=True):
    segs = [{"start": 0.0, "end": 1.0, "text": "가", "spk": 1}] if speakers else []
    rec = {"id": rid, "title": "지어낸 회의", "filename": "회의.m4a", "created": time.time(), "date": "2026-12-19",
           "people": "", "duration": duration, "script": script, "segments": segs,
           "docs": {"summary": {"text": summary}} if summary else {}}
    if asks is not None:
        rec["asks"] = asks
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (rid + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")
    return rec


class Chunks(unittest.TestCase):
    def test_keeps_stamps_and_speakers(self):
        script = "[00:05] 김민지: 첫 말입니다.\n\n[00:40] 참석자 2: 둘째 말입니다.\n\n[1:02:03] 셋째 말입니다."
        ch = s.ask_chunks(script, 4000, size=40)
        self.assertEqual([c["start"] for c in ch], [5, 40, 3723])
        self.assertEqual(ch[0]["text"], "[00:05] 김민지: 첫 말입니다.")
        self.assertEqual(ch[1]["text"], "[00:40] 참석자 2: 둘째 말입니다.")
        self.assertEqual([c["end"] for c in ch], [40, 3723, 4000])
        joined = s.ask_chunks(script, 4000)          # 짧은 문단은 한 조각으로 이어 붙인다
        self.assertEqual(len(joined), 1)
        self.assertEqual(joined[0]["text"].count("\n"), 2)

    def test_long_paragraph_is_split_with_the_same_head(self):
        para = "[02:00] 박준호: " + " ".join("문장 %d번은 이렇게 끝납니다." % i for i in range(60))
        ch = s.ask_chunks(para, 300, size=200)
        self.assertGreater(len(ch), 3)
        for c in ch:
            self.assertTrue(c["text"].startswith("[02:00] 박준호: "), c["text"][:30])
            self.assertLessEqual(len(c["text"]), 200)
            self.assertEqual(c["start"], 120)

    def test_script_without_stamps(self):
        ch = s.ask_chunks("그냥 적은 글입니다.\n\n둘째 문단입니다.", 0)
        self.assertEqual(len(ch), 1)
        self.assertIsNone(ch[0]["start"])
        self.assertEqual(s.ask_spans({"chunks": ch, "summary": ""}), [])

    def test_empty(self):
        self.assertEqual(s.ask_chunks("", 0), [])
        self.assertEqual(s.ask_pick([], "무엇이 결정됐나요?"), [])


class Pick(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.script = long_script()
        cls.chunks = s.ask_chunks(cls.script, 90 * 60)

    def test_long_talk_is_big_enough(self):
        self.assertGreater(len(self.script), 20000)

    def picked_text(self, q):
        return "\n".join(c["text"] for c in s.ask_pick(self.chunks, q))

    def test_finds_the_matching_part_within_budget_and_in_time_order(self):
        for q, want in (("견적서는 언제까지 보내나요?", FACTS[13]), ("회의실 예약은 누가 하나요?", FACTS[53]),
                        ("무엇이 결정됐나요?", FACTS[13]), ("누가 무엇을 맡았나요?", FACTS[53]),
                        ("다음 일정은 언제인가요?", FACTS[93])):
            got = s.ask_pick(self.chunks, q)
            self.assertIn(want, "\n".join(c["text"] for c in got), q)
            self.assertLessEqual(sum(len(c["text"]) + 2 for c in got), s.ASK_BUDGET)
            starts = [c["start"] for c in got]
            self.assertEqual(starts, sorted(starts))

    def test_question_words_do_not_count(self):
        q = s.ask_query("무엇이 결정됐나요?")
        self.assertNotIn("무엇", q)
        self.assertNotIn("나요", q)
        self.assertEqual(q["결정"], 1.0)
        self.assertEqual(q["확정"], 0.5)           # 넓은 질문: 같은 뜻의 말을 가볍게 더한다
        self.assertNotIn("맡아", s.ask_query("견적서 금액은요?"))

    def test_rare_words_weigh_more(self):
        sc = s.ask_scores(self.chunks, "한빛물산 이야기")
        best = max(range(len(sc)), key=lambda i: sc[i])
        self.assertIn("한빛물산", self.chunks[best]["text"])

    def test_nothing_in_common(self):
        self.assertEqual(s.ask_pick(self.chunks, "Zebra Quokka"), [])


class Prompt(unittest.TestCase):
    def test_prompt_has_rules_excerpts_and_question(self):
        rec = {"title": "지어낸 회의", "segments": [{"start": 0, "end": 1, "text": "가", "spk": 1}]}
        ctx = {"chunks": [{"start": 5, "end": 9, "text": "[00:05] 가: 하나"}, {"start": 60, "end": 70, "text": "[01:00] 나: 둘"}],
               "summary": "## 한눈에 보기\n- 정한 것 [00:05]"}
        p = s.prompt_ask(rec, "무엇을 정했나요?", ctx)
        self.assertIn("[뽑은 부분]\n[00:05] 가: 하나\n…\n[01:00] 나: 둘\n[뽑은 부분 끝]", p)
        self.assertIn("[이미 만든 요약]\n## 한눈에 보기", p)
        self.assertIn("[질문]\n무엇을 정했나요?", p)
        self.assertIn("있는 내용만으로", p)
        self.assertIn("한국어로 짧게", p)
        self.assertIn("[12:40] 이나 [1:02:03]", p)
        self.assertIn("찾지 못했어요", p)
        self.assertIn("참석자 1:", p)                   # 말한 사람을 나눈 기록
        self.assertTrue(p.index("[이미 만든 요약]") < p.index("[뽑은 부분]") < p.index("[질문]"))
        bare = s.prompt_ask({"title": "x", "segments": []}, "질문", {"chunks": ctx["chunks"], "summary": ""})
        self.assertNotIn("[이미 만든 요약]", bare)
        self.assertNotIn("참석자 1:", bare)
        self.assertIn("위 [뽑은 부분]에 있는", bare)

    def test_summary_is_cut_by_lines(self):
        rec = {"docs": {"summary": {"text": "\n".join("- 줄 %d [00:%02d]" % (i, i) for i in range(200))}}}
        got = s.ask_summary(rec)
        self.assertLessEqual(len(got), s.ASK_SUMMARY_CHARS)
        self.assertTrue(got.endswith("]"))
        self.assertEqual(s.ask_summary({}), "")

    def test_context_uses_segments_when_script_is_empty(self):
        rec = {"script": "", "duration": 30, "segments": [{"start": 3, "end": 6, "text": "견적서를 다시 보냅니다."}]}
        ctx = s.ask_context(rec, "견적서")
        self.assertEqual(len(ctx["chunks"]), 1)
        self.assertTrue(ctx["chunks"][0]["text"].startswith("[00:03]"))


class Clean(unittest.TestCase):
    def test_drops_late_and_far_stamps(self):
        ctx = {"chunks": [{"start": 600, "end": 660, "text": ""}], "summary": "- 요약 [30:00]"}
        spans = s.ask_spans(ctx)
        text = ("금요일까지 보내요. [10:05]\n- 앞뒤 언저리 [09:40] [11:20]\n- 먼 곳 [05:00]\n- 요약에서 [30:10]\n"
                "- 녹음보다 늦음 [9:59:59]\n- 닫히지 않음 [10:10")
        out = s.clean_ask_answer(text, 3600, spans)
        self.assertEqual(out, "금요일까지 보내요. [10:05]\n- 앞뒤 언저리 [09:40] [11:20]\n- 먼 곳\n- 요약에서 [30:10]\n"
                              "- 녹음보다 늦음\n- 닫히지 않음 [10:10]")

    def test_nothing_left(self):
        self.assertEqual(s.clean_ask_answer("[01:00]", 30, []), s.ASK_NOT_FOUND)
        self.assertEqual(s.clean_ask_answer("", 30, []), s.ASK_NOT_FOUND)

    def test_question_cleanup(self):
        self.assertEqual(s.clean_question("  누가\n 맡았나요?\t "), "누가 맡았나요?")
        for bad in ("", "   ", None, 3, "가" * (s.ASK_Q_MAX + 1)):
            with self.assertRaises(s.UserError):
                s.clean_question(bad)
        self.assertEqual(len(s.clean_question("가" * s.ASK_Q_MAX)), s.ASK_Q_MAX)


class Next(unittest.TestCase):
    """답 아래의 '이어서 물어보기' 질문."""
    def test_cleanup(self):
        reply = ("1. 견적서는 언제까지 보내나요?\n2) \"회의실 예약은 누가 하나요?\"\n- 다음 회의는 언제인가요\n"
                 "3. 회의실 예약은 누가 하나요?\n이 질문은 아주 길어서 사십 자를 훌쩍 넘어 버리기 때문에 빠져야 하는 질문인가요?\n"
                 "견적서 금액이 정리돼 있습니다.\n4. 견적서는 누구에게 보내나요?\n5. 예산은 얼마인가요?\n")
        got = s.clean_next_questions(reply, "견적서는 언제까지 보내나요?")
        self.assertEqual(got, ["회의실 예약은 누가 하나요?", "다음 회의는 언제인가요?", "견적서는 누구에게 보내나요?"])
        for q in got:
            self.assertLessEqual(len(q), s.ASK_NEXT_CHARS)
            self.assertTrue(q.endswith("?"))
            self.assertNotIn("\n", q)

    def test_marks_quotes_stamps_and_labels_are_removed(self):
        reply = "질문 1: 「예산은 누가 보나요？」\n② ‘회의는 몇 시에 끝났나요?’ [00:12]\n**다음 일정은 언제야?**\n- 정말요? 그럼 언제요?"
        self.assertEqual(s.clean_next_questions(reply, "무엇을 정했나요?"),
                         ["예산은 누가 보나요?", "회의는 몇 시에 끝났나요?", "다음 일정은 언제야?"])

    def test_repeats_of_the_question_or_of_earlier_ones_are_dropped(self):
        reply = "견적서는 언제 까지 보내나요\n회의실은 누가 잡나요?\n회의실은 누가  잡나요?"
        self.assertEqual(s.clean_next_questions(reply, "견적서는 언제까지 보내나요?", ["회의실은 누가 잡나요?"]), [])
        self.assertEqual(s.clean_next_questions(reply, "다른 질문?"), ["견적서는 언제 까지 보내나요?", "회의실은 누가 잡나요?"])

    def test_nothing_usable(self):
        for reply in ("", "잘 모르겠습니다.", "?", "1. ?\n2. 가?", "녹음에서 이 내용은 찾지 못했어요."):
            self.assertEqual(s.clean_next_questions(reply, "무엇을 정했나요?"), [], reply)

    def test_prompt_shares_the_answer_prompt_head(self):
        rec = {"title": "지어낸 회의", "segments": []}
        ctx = {"chunks": [{"start": 5, "end": 9, "text": "[00:05] 가: 하나"}], "summary": ""}
        ask = s.prompt_ask(rec, "무엇을 정했나요?", ctx)
        nxt = s.prompt_next(rec, "무엇을 정했나요?", ctx, "하나를 정했어요. [00:05]")
        head = s.ask_head(rec, "무엇을 정했나요?", ctx)
        self.assertTrue(ask.startswith(head) and nxt.startswith(head))      # 앞부분이 같아 Ollama 가 읽어 둔 것을 다시 쓴다
        self.assertIn("[답]\n하나를 정했어요. [00:05]", nxt)
        self.assertIn("[이어서 물어볼 질문]", nxt)
        self.assertIn("세 개", nxt)
        self.assertNotIn("[이어서 물어볼 질문]", ask)


class Store(unittest.TestCase):
    RID = "20261219-100000-aaaaaa"

    def test_next_is_kept_with_the_entry(self):
        rid = "20261219-100002-cccccc"
        old = [{"q": "예전 질문", "a": "예전 답", "at": 5}, {"q": "깨진 다음", "a": "답", "at": 6, "next": "문자열"},
               {"q": "섞인 다음", "a": "답", "at": 7, "next": ["좋은 질문인가요?", 3, "", "둘째?", "셋째?", "넷째?"]}]
        make_record(s.RECORDS_DIR, rid, "[00:00] 가: 나", 10, asks=old)
        got = s.record_view(s.load_record(rid))["asks"]
        self.assertEqual([x["next"] for x in got], [[], [], ["좋은 질문인가요?", "둘째?", "셋째?"]])   # 예전 기록에는 없다
        rec = s.add_ask(rid, "새 질문", "새 답", 123.5)
        self.assertEqual(s.record_asks(rec)[-1], {"q": "새 질문", "a": "새 답", "at": 123.5, "next": []})
        rec = s.set_ask_next(rid, "새 질문", 123.5, ["하나?", "둘?"])
        self.assertEqual(s.record_asks(rec)[-1]["next"], ["하나?", "둘?"])
        self.assertEqual(s.record_asks(rec)[0], {"q": "예전 질문", "a": "예전 답", "at": 5, "next": []})
        s.clear_asks(rid)
        rec = s.set_ask_next(rid, "새 질문", 123.5, ["하나?"])          # 그 사이에 지웠으면 아무것도 되살리지 않는다
        self.assertEqual(s.record_asks(rec), [])

    def test_keep_newest_and_clear(self):
        old = [{"q": "q%d" % i, "a": "a%d" % i, "at": i} for i in range(s.ASK_KEEP)] + ["깨진 것", {"q": 1, "a": "x"}]
        make_record(s.RECORDS_DIR, self.RID, "[00:00] 가: 나", 10, asks=old)
        self.assertEqual(len(s.record_view(s.load_record(self.RID))["asks"]), s.ASK_KEEP)
        rec = s.add_ask(self.RID, "새 질문", "새 답")
        got = s.record_asks(rec)
        self.assertEqual(len(got), s.ASK_KEEP)
        self.assertEqual(got[0]["q"], "q1")                  # 가장 오래된 것이 밀려났다
        self.assertEqual((got[-1]["q"], got[-1]["a"]), ("새 질문", "새 답"))
        s.clear_asks(self.RID)
        self.assertEqual(s.record_view(s.load_record(self.RID))["asks"], [])

    def test_old_record_has_no_asks(self):
        make_record(s.RECORDS_DIR, "20261219-100001-bbbbbb", "[00:00] 가: 나", 10)
        self.assertEqual(s.record_view(s.load_record("20261219-100001-bbbbbb"))["asks"], [])


# ---------------------------------------------------------------------------- 서버
def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


RID = "20261219-110000-cccccc"       # 긴 녹음, 요약 없음
RID_SUM = "20261219-110001-dddddd"   # 요약이 있는 기록
RID_FULL = "20261219-110002-eeeeee"  # 이미 30개 물어본 기록


class Server:
    def __init__(self):
        self.dir = TMP / ("srv-%d" % time.monotonic_ns())
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        recs = self.dir / "Sorigul" / "기록"
        make_record(recs, RID, long_script(), 90 * 60)
        make_record(recs, RID_SUM, "[00:00] 참석자 1: 오늘은 짧게 끝냅니다.\n\n[00:20] 참석자 2: 네, 알겠습니다.", 40,
                    summary="## 한눈에 보기\n- 견적서는 금요일까지 보내기로 함 [00:20]")
        make_record(recs, RID_FULL, long_script(), 90 * 60, asks=[{"q": "q%d" % i, "a": "a", "at": i} for i in range(30)])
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

    def test_1_ask_and_answer(self):
        srv = self.srv
        before = len(srv.chats())
        code, j = srv.post("/api/ask", {"id": RID, "q": " 견적서는\n언제까지 보내나요? ", "model": "gemma3:4b"})
        self.assertEqual(code, 200, j)
        # 쓰는 동안: 다른 질문, 문서 만들기, 지우기는 받지 않는다
        code, j2 = srv.post("/api/ask", {"id": RID, "q": "또 물어봐요"})
        self.assertEqual((code, j2["error"]), (409, s.ASK_BUSY))
        self.assertEqual(srv.post("/api/ai/start?id=%s&kinds=summary&model=gemma3:4b" % RID)[0], 409)
        code, j3 = srv.post("/api/ask/clear", {"id": RID})
        self.assertEqual((code, j3["error"]), (409, "답을 쓰는 중이에요. 끝난 뒤에 지워 주세요."))
        job, seen = srv.wait_ai()
        self.assertEqual(job["status"], "done", job)
        self.assertEqual((job["kinds"], job["question"]), (["ask"], "견적서는 언제까지 보내나요?"))
        self.assertTrue(any(x and x["status"] == "writing" and x["kind"] == "ask" and x["text"] for x in seen))   # 쓰는 대로 보인다
        self.assertIn("견적서는 금요일까지", job["answer"])
        self.assertTrue(s.STAMP_RE.search(job["answer"]), job["answer"])        # 뽑은 부분의 시각은 남고
        self.assertNotIn("9:59:59", job["answer"])                              # 녹음보다 늦은 시각은 뗐다
        chats = srv.chats()[before:]
        self.assertEqual(len(chats), 2)                                          # 답 하나, 그리고 이어서 물어볼 질문을 고르는 짧은 부탁 하나
        self.assertLessEqual(chats[0]["chars"], s.ASK_BUDGET + 1500)            # 받아쓴 글을 통째로 보내지 않는다
        self.assertEqual(chats[0]["options"]["num_predict"], s.ASK_TOKENS)
        self.assertEqual(chats[1]["options"]["num_predict"], s.ASK_NEXT_TOKENS)
        self.assertEqual(chats[1]["head"], chats[0]["head"])
        # 답은 다음 질문을 고르기 전에 이미 저장되고 보인다
        nexting = [x for x in seen if x and x["status"] == "next"]
        self.assertTrue(nexting)
        self.assertEqual((nexting[0]["answer"], nexting[0]["text"], nexting[0]["next"]), (job["answer"], job["answer"], []))
        self.assertEqual(job["next"], ["회의실 예약은 누가 하나요?", "다음 회의는 언제인가요?", "견적서는 누구에게 보내나요?"])
        rec = srv.get("/api/record?id=" + RID)
        self.assertEqual(len(rec["asks"]), 1)
        self.assertEqual((rec["asks"][0]["q"], rec["asks"][0]["a"]), ("견적서는 언제까지 보내나요?", job["answer"]))
        self.assertEqual(rec["asks"][0]["next"], job["next"])
        self.assertGreater(rec["asks"][0]["at"], 0)
        self.assertEqual(rec["docs"]["summary"], {"text": ""})                   # 문서는 건드리지 않았다

    def test_2_cancel_keeps_list(self):
        srv = self.srv
        self.assertEqual(srv.post("/api/ask", {"id": RID, "q": "회의실 예약은 누가 하나요?"})[0], 200)
        time.sleep(0.3)
        self.assertEqual(srv.post("/api/ai/cancel")[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual(job["status"], "cancelled")
        self.assertEqual(len(srv.get("/api/record?id=" + RID)["asks"]), 1)

    def test_3_documents_block_questions(self):
        srv = self.srv
        self.assertEqual(srv.post("/api/ai/start?id=%s&kinds=summary&model=gemma3:4b" % RID_SUM)[0], 200)
        code, j = srv.post("/api/ask", {"id": RID_SUM, "q": "무엇이 결정됐나요?"})
        self.assertEqual((code, j["error"]), (409, s.ASK_BUSY))
        srv.post("/api/ai/cancel")
        srv.wait_ai()

    def test_4_summary_goes_along(self):
        srv = self.srv
        before = len(srv.chats())
        self.assertEqual(srv.post("/api/ask", {"id": RID_SUM, "q": "무엇이 결정됐나요?"})[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual(job["status"], "done", job)
        self.assertIn("[00:20]", job["answer"])
        chat = srv.chats()[before:]
        self.assertEqual([c["options"]["num_predict"] for c in chat], [s.ASK_TOKENS, s.ASK_NEXT_TOKENS])

    def test_5_nothing_found_does_not_ask_the_ai(self):
        srv = self.srv
        before = len(srv.chats())
        self.assertEqual(srv.post("/api/ask", {"id": RID, "q": "Zebra Quokka"})[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual((job["status"], job["answer"], job["next"]), ("done", s.ASK_NOT_FOUND, []))
        self.assertEqual(len(srv.chats()), before)
        self.assertEqual(srv.get("/api/record?id=" + RID)["asks"][-1]["a"], s.ASK_NOT_FOUND)

    def test_6_list_is_capped(self):
        srv = self.srv
        self.assertEqual(srv.post("/api/ask", {"id": RID_FULL, "q": "Zebra"})[0], 200)
        srv.wait_ai()
        asks = srv.get("/api/record?id=" + RID_FULL)["asks"]
        self.assertEqual((len(asks), asks[0]["q"], asks[-1]["q"]), (s.ASK_KEEP, "q1", "Zebra"))

    def test_6b_cancel_while_choosing_next_keeps_the_answer(self):
        srv = self.srv
        n = len(srv.get("/api/record?id=" + RID)["asks"])
        self.assertEqual(srv.post("/api/ask", {"id": RID, "q": "다음 회의는 언제인가요?"})[0], 200)
        end = time.time() + 30
        while time.time() < end:
            job = srv.get("/api/state")["ai_job"]
            if job["status"] in ("next", "done", "error", "cancelled"):
                break
            time.sleep(0.05)
        self.assertEqual(job["status"], "next", job)
        self.assertTrue(job["answer"])
        asks = srv.get("/api/record?id=" + RID)["asks"]                     # 고르는 동안 이미 저장돼 있다
        self.assertEqual((len(asks), asks[-1]["a"], asks[-1]["next"]), (n + 1, job["answer"], []))
        self.assertEqual(srv.post("/api/ask", {"id": RID, "q": "또"})[1]["error"], s.ASK_BUSY)
        self.assertEqual(srv.post("/api/ai/cancel")[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual((job["status"], job["next"]), ("done", []))         # 멈춰도 답은 남는다
        asks = srv.get("/api/record?id=" + RID)["asks"]
        self.assertEqual((len(asks), asks[-1]["q"], asks[-1]["next"]), (n + 1, "다음 회의는 언제인가요?", []))

    def test_6c_nothing_usable_shows_none(self):
        srv = self.srv
        before = len(srv.chats())
        self.assertEqual(srv.post("/api/ask", {"id": RID, "q": "견적서 아무거나 알려 줘"})[0], 200)
        job, _ = srv.wait_ai()
        self.assertEqual((job["status"], job["next"]), ("done", []))
        self.assertEqual(len(srv.chats()) - before, 2)
        self.assertEqual(srv.get("/api/record?id=" + RID)["asks"][-1]["next"], [])

    def test_7_bad_requests(self):
        srv = self.srv
        self.assertEqual(srv.post("/api/ask", {"id": "20991231-000000-ffffff", "q": "가"})[0], 404)
        self.assertEqual(srv.post("/api/ask", {"id": "../x", "q": "가"})[0], 404)
        self.assertEqual(srv.post("/api/ask", {"id": RID, "q": "  "}), (400, {"error": "물어볼 내용을 적어 주세요."}))
        self.assertEqual(srv.post("/api/ask", {"id": RID, "q": "가" * 301})[0], 400)
        self.assertEqual(srv.post("/api/ask", {"id": RID, "q": "가", "model": "bad model!"})[0], 400)
        self.assertEqual(srv.post("/api/ask", b"not json")[0], 400)
        self.assertEqual(srv.post("/api/ask/clear", {"id": "20991231-000000-ffffff"})[0], 404)
        req = urllib.request.Request(srv.base + "/api/ask", data=b'{"id":"x","q":"y"}', method="POST",
                                     headers={"Content-Type": "application/json", "Origin": "http://evil.example"})
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(req, timeout=5)
        self.assertEqual(cm.exception.code, 403)

    def test_8_clear(self):
        srv = self.srv
        self.assertGreater(len(srv.get("/api/record?id=" + RID)["asks"]), 0)
        self.assertEqual(srv.post("/api/ask/clear", {"id": RID}), (200, {"ok": True, "asks": []}))
        self.assertEqual(srv.get("/api/record?id=" + RID)["asks"], [])


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
