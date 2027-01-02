# -*- coding: utf-8 -*-
"""문서 기록(문서 분석) 시험: PDF·글 파일에서 읽은 쪽 글로 기록을 만들고(POST /api/doc/start), 본문의 쪽 표시 [p.N],
요약·질문·번역이 시각 대신 쪽을 붙이는지, 녹음에만 있는 기능(회의록·할 일·자막·책갈피·말한 사람 나누기)을 막는지.

진짜 AI는 쓰지 않는다 (stub/fake_ollama.py). 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_docs.py   (끝에 "RESULT: n passed, m failed")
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-docs-"))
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

# 지어낸 안내서 세 쪽
PAGES = [
    {"n": 1, "text": "봄맞이 화단 가꾸기 안내\n\n이 안내서는 마을 화단을 함께 가꾸는 방법을 적은 것입니다.\n씨앗은 3월 둘째 주에 뿌립니다."},
    {"n": 2, "text": "물 주기\n\n- 아침에 한 번 물을 줍니다.\n- 비가 온 날은 주지 않습니다.\n견적서는 금요일까지 꽃집에 다시 보내기로 했습니다."},
    {"n": 3, "text": "다음 모임은 4월 첫째 주 토요일 오전 10시에 엽니다. 장갑과 모종삽을 챙겨 오세요."},
]


class Script(unittest.TestCase):
    def test_paragraphs(self):
        self.assertEqual(s.doc_paragraphs("첫 줄\n이어진 줄\n\n둘째 문단"), ["첫 줄 이어진 줄", "둘째 문단"])
        self.assertEqual(s.doc_paragraphs("머리말\n- 하나\n- 둘\n1. 셋"), ["머리말", "- 하나", "- 둘", "1. 셋"])
        self.assertEqual(s.doc_paragraphs("# 제목\n본문 첫 줄\n이어서\n## 둘째\n- 항목"), ["# 제목", "본문 첫 줄 이어서", "## 둘째", "- 항목"])
        self.assertEqual(s.doc_paragraphs("  \n\n \t "), [])
        # 본문에 원래 있던 [p.3] 이나 [12:40] 꼴은 쪽 표시나 시각 표시로 읽히지 않게 한 칸 띄운다
        self.assertEqual(s.doc_paragraphs("앞 [p.3] 참고, [12:40] 회의"), ["앞 [ p.3] 참고, [ 12:40] 회의"])

    def test_script_has_page_marks(self):
        segs = [{"page": 1, "text": "가나다\n\n라마바"}, {"page": 4, "text": "사아자"}]
        self.assertEqual(s.doc_script(segs), "[p.1] 가나다\n\n라마바\n\n[p.4] 사아자\n")
        self.assertEqual(s.doc_script(segs, marks=False), "가나다\n\n라마바\n\n사아자\n")
        self.assertEqual(s.to_text(segs, timestamps=True), s.doc_script(segs))     # 조각에서 다시 만들 때도 쪽 표시
        self.assertEqual(s.to_text(segs), s.doc_script(segs, marks=False))
        self.assertEqual(s.doc_text_plain("[p.1] 가\n\n나\n\n[p.12] 다"), "가\n\n나\n\n다")
        self.assertEqual(s.script_preview("[p.1] 가나다\n\n[p.2] 라마"), "가나다 라마")

    def test_marks_regexes(self):
        self.assertEqual(s.STAMP_RE.findall("[12:40] [1:02:03] [p.3] [p.12]"), ["[12:40]", "[1:02:03]", "[p.3]", "[p.12]"])
        self.assertEqual(s.TIME_STAMP_RE.findall("[12:40] [p.3]"), ["[12:40]"])
        self.assertIsNone(s.stamp_seconds("[p.3]"))
        self.assertEqual(s.stamp_seconds("[p.3] 그리고 [01:05]"), 65)
        # 녹음: 늦은 시각은 예전처럼 떼고, 쪽 표시는 건드리지 않는다
        self.assertEqual(s.drop_late_stamps("- 가 [00:10]\n- 나 [9:59:59]\n- 다 [p.2]", 60), "- 가 [00:10]\n- 나\n- 다 [p.2]")


class Pages(unittest.TestCase):
    def test_clean_pages(self):
        got = s.clean_doc_pages(PAGES)
        self.assertEqual([n for n, _t in got], [1, 2, 3])
        self.assertEqual(s.clean_doc_pages([{"text": "가"}, {"text": "나"}]), [(1, "가"), (2, "나")])

    def test_limits(self):
        def err(pages):
            with self.assertRaises(s.UserError) as cm:
                s.clean_doc_pages(pages)
            return str(cm.exception)
        self.assertEqual(err([]), s.DOCREC_EMPTY)
        self.assertEqual(err([{"n": 1, "text": "  \n "}]), s.DOCREC_EMPTY)
        self.assertEqual(err("가"), s.DOCREC_BAD)
        self.assertEqual(err([{"n": 1, "text": 3}]), s.DOCREC_BAD)
        self.assertEqual(err([{"n": 2, "text": "가"}, {"n": 2, "text": "나"}]), s.DOCREC_BAD)
        self.assertEqual(err([{"n": "1", "text": "가"}]), s.DOCREC_BAD)
        self.assertEqual(err([{"n": i, "text": "가"} for i in range(1, 502)]), "문서는 500쪽까지 올릴 수 있어요.")
        self.assertEqual(len(s.clean_doc_pages([{"n": i, "text": "가"} for i in range(1, 501)])), 500)
        self.assertEqual(err([{"n": 1, "text": "가" * 800001}]), "문서가 너무 길어요. 800,000자까지 올릴 수 있어요.")
        self.assertEqual(len(s.clean_doc_pages([{"n": 1, "text": "가" * 800000}])), 1)


class Cites(unittest.TestCase):
    def test_fix_page_cites(self):
        text = ("## 한눈에 보기\n- 씨앗은 3월에 [p.1]\n- 엉뚱한 쪽 [p.999]\n- 시각 [00:12]\n- 다른 모양 [P. 2] [3쪽]\n"
                "- 닫히지 않음 [p.2\n## 빈 칸\n- " + s.SUMMARY_NONE)
        self.assertEqual(s.fix_page_cites(text, 3),
                         "## 한눈에 보기\n- 씨앗은 3월에 [p.1]\n- 엉뚱한 쪽\n- 시각\n- 다른 모양 [p.2] [p.3]\n"
                         "- 닫히지 않음 [p.2]\n## 빈 칸\n- 문서에 없음")
        self.assertEqual(s.fix_page_cites("- 가 [p.0]", 3), "- 가")

    def test_many_pages_in_one_bracket(self):
        # 한 괄호에 여러 쪽: 쪽마다 하나씩 풀고, 없는 쪽은 뗀다
        self.assertEqual(s.split_page_cites("- 가 [p.2, p.3, p.4]"), "- 가 [p.2] [p.3] [p.4]")
        self.assertEqual(s.split_page_cites("- 나 [P 1,2]"), "- 나 [p.1] [p.2]")
        self.assertEqual(s.split_page_cites("- 다 [p.2]"), "- 다 [p.2]")
        self.assertEqual(s.fix_page_cites("- 라 [p.2, p.9]", 3), "- 라 [p.2]")
        self.assertEqual(s.clean_ask_answer("답이에요 [p.1, p.3].", 0, [], pages={1, 3}), "답이에요 [p.1] [p.3].")

    def test_ask_chunks_and_answer(self):
        script = "[p.1] 첫 쪽 글입니다.\n\n이어진 문단입니다.\n\n[p.3] 셋째 쪽 글입니다."
        ch = s.ask_doc_chunks(script)
        self.assertEqual([c["start"] for c in ch], [1, 3])
        self.assertEqual(ch[0]["text"], "[p.1] 첫 쪽 글입니다.\n[p.1] 이어진 문단입니다.")
        pages = s.ask_pages({"chunks": ch, "summary": "- 요약 [p.2]"})
        self.assertEqual(pages, {1, 2, 3})
        ans = s.clean_ask_answer("씨앗은 3월에 뿌려요. [p.1]\n- 없는 쪽 [p.7] [9:59:59]\n- 닫히지 않음 [p.3", 0, [], pages=pages,
                                 not_found=s.DOCREC_NOT_FOUND)
        self.assertEqual(ans, "씨앗은 3월에 뿌려요. [p.1]\n- 없는 쪽\n- 닫히지 않음 [p.3]")
        self.assertEqual(s.clean_ask_answer("[p.7]", 0, [], pages={1}, not_found=s.DOCREC_NOT_FOUND), s.DOCREC_NOT_FOUND)
        # 녹음의 답은 예전과 같다: 쪽 표시는 그대로 두고 시각만 다룬다
        self.assertEqual(s.clean_ask_answer("가 [00:10] [p.2] [09:00]", 600, [(0, 40)]), "가 [00:10] [p.2]")


class Words(unittest.TestCase):
    def test_doc_words_keeps_content(self):
        rec = {"id": "x", "title": "녹음 장비 안내", "date": "2026-12-21", "source": "doc", "pages": 2}
        p = s.prompt_doc("summary", rec, "[p.1] 녹음 장비는 시각에 맞춰 켭니다.", "받아쓴 글", form="lecture")
        job = type("J", (), {"doc": True})()
        system, out = s.ai_prompt(job, p)
        self.assertEqual(system, s.DOC_SYSTEM)
        self.assertIn("[p.1] 녹음 장비는 시각에 맞춰 켭니다.", out)       # 문서의 글은 바꾸지 않는다
        self.assertIn("제목: 녹음 장비 안내", out)                        # 제목도 그대로
        body = out.replace("[p.1] 녹음 장비는 시각에 맞춰 켭니다.", "").replace("제목: 녹음 장비 안내", "")
        self.assertNotIn("녹음", body)
        self.assertNotIn("시각", body)
        self.assertNotIn("받아쓴", body)
        self.assertIn("[p.3] 같은 쪽 표시", out)
        self.assertIn("[문서 본문]", out)
        self.assertIn("소제목은 아래에 적힌 것만", out)
        self.assertNotIn("참석자", out)

    def test_recordings_unchanged(self):
        rec = {"id": "x", "title": "회의", "date": "2026-12-21"}
        p = s.prompt_doc("summary", rec, "[00:01] 가나다라마바사", "받아쓴 글")
        self.assertEqual(s.ai_prompt(type("J", (), {})(), p), (s.AI_SYSTEM, p))
        self.assertIn("참석자:", s.meeting_header(rec))

    def test_ask_and_trans_prompts(self):
        ctx = {"chunks": [{"start": 2, "end": 2, "text": "[p.2] 녹음 버튼을 누릅니다."}], "summary": ""}
        rec = {"id": "x", "title": "설명서", "source": "doc", "pages": 3}
        _sys, out = s.ai_prompt(type("J", (), {"doc": True})(), s.prompt_ask(rec, "녹음은 어떻게 하나요?", ctx))
        self.assertIn("[p.2] 녹음 버튼을 누릅니다.", out)
        self.assertIn("[질문]\n녹음은 어떻게 하나요?", out)
        self.assertIn("'문서에서 이 내용은 찾지 못했어요.'", out)
        lines, items = s.trans_units("script", "[p.1] 첫 문단입니다.\n\n둘째 문단입니다.")
        self.assertEqual(items, ["첫 문단입니다.", "둘째 문단입니다."])
        self.assertEqual(s.trans_fill(lines, items, {0: "First."}), "[p.1] First.\n\n둘째 문단입니다.")
        self.assertEqual(s.trans_fix("내용 [p.2]", "Text [9:59:59]"), "Text [p.2]")


class Records(unittest.TestCase):
    def test_new_doc_record(self):
        rec = s.new_doc_record("화단 안내.pdf", s.clean_doc_pages(PAGES))
        self.assertEqual((rec["source"], rec["pages"], rec["title"], rec["duration"]), ("doc", 3, "화단 안내", 0))
        self.assertEqual([x["page"] for x in rec["segments"]], [1, 2, 3])
        self.assertTrue(rec["script"].startswith("[p.1] 봄맞이 화단 가꾸기 안내\n\n이 안내서는"))
        self.assertIn("\n\n[p.2] 물 주기\n\n- 아침에 한 번 물을 줍니다.\n\n- 비가 온 날은 주지 않습니다. 견적서는", rec["script"])
        v = s.record_view(s.load_record(rec["id"]))
        self.assertEqual((v["doc"], v["pages"], v["times"], v["marks"], v["speakers"], v["has_audio"]), (True, 3, [], [], 0, False))
        b = s.record_brief(rec)
        self.assertEqual((b["doc"], b["pages"]), (True, 3))
        with self.assertRaises(s.UserError):
            s.set_mark(rec["id"], 0, True)
        s.rec_path(rec["id"]).unlink()

    def test_title(self):
        self.assertEqual(s.doc_title("화단 안내.PDF"), "화단 안내")
        self.assertEqual(s.doc_title("v1.2 계획"), "v1.2 계획")
        self.assertEqual(s.doc_title("  "), "문서")
        rec = s.new_doc_record("새 이름", s.clean_doc_pages(PAGES), filename="원래.txt")
        self.assertEqual((rec["title"], rec["filename"]), ("새 이름", "원래.txt"))
        s.rec_path(rec["id"]).unlink()

    def test_recording_brief(self):
        b = s.record_brief({"id": "20261221-000000-aaaaaa", "script": "[00:01] 가", "duration": 5})
        self.assertNotIn("doc", b)          # 녹음의 brief 는 예전과 같은 칸만
        self.assertNotIn("pages", b)


def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


REC = "20261221-090000-abcdef"      # 녹음 기록 하나 (문서와 섞여도 예전처럼 도는지)


class Server:
    def __init__(self):
        self.dir = TMP / ("srv-%d" % int.from_bytes(os.urandom(6), "big"))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        recs = self.dir / "Sorigul" / "기록"
        recs.mkdir(parents=True)
        rec = {"id": REC, "title": "지어낸 회의", "filename": "회의.m4a", "created": time.time() - 100, "date": "2026-12-21",
               "people": "", "duration": 40, "script": "[00:00] 오늘은 견적서 이야기를 합니다. 금요일까지 보냅니다.\n\n[00:20] 네, 알겠습니다.",
               "segments": [{"start": 0.0, "end": 5.0, "text": "오늘은 견적서 이야기를 합니다."}], "docs": {}}
        (recs / (REC + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")
        (recs / "_folders.json").write_text(json.dumps({"folders": ["자료"]}, ensure_ascii=False), encoding="utf-8")
        self.port = free_port()
        self.base = "http://127.0.0.1:%d" % self.port
        self.oport = free_port()
        self.stub = subprocess.Popen([sys.executable, str(ROOT / "stub" / "fake_ollama.py"), str(self.oport), "gemma3:4b"],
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
        for _ in range(80):
            if self.get("/api/state?ai=1")["ai"]["running"]:
                break
            time.sleep(0.1)
        else:
            raise RuntimeError("fake ollama not seen")
        self.call("POST", "/api/settings", {"ai_model": "gemma3:4b"})

    def stop(self):
        for p in (self.proc, self.stub):
            p.terminate()
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()
        self.out.close()

    def call(self, method, path, body=None, raw=False):
        data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode("utf-8")
        if method == "POST" and data is None:
            data = b""
        req = urllib.request.Request(self.base + path, data=data, method=method)
        if body is not None and not isinstance(body, bytes):
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                b = r.read().decode("utf-8")
                return r.status, (b if raw else json.loads(b))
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
        end = time.time() + timeout
        while time.time() < end:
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
        cls.rid = None

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()

    def test_1_create(self):
        srv = self.srv
        code, j = srv.post("/api/doc/start", {"name": "화단 안내.pdf", "folder": "자료", "pages": PAGES, "auto": "none"})
        self.assertEqual(code, 200, j)
        self.assertEqual((j["ok"], j["ai"], j["brief"]["doc"], j["brief"]["pages"], j["brief"]["folder"]), (True, False, True, 3, "자료"))
        type(self).rid = j["id"]
        rec = srv.get("/api/record?id=" + j["id"])
        self.assertEqual((rec["doc"], rec["pages"], rec["title"], rec["filename"], rec["duration"]), (True, 3, "화단 안내", "화단 안내.pdf", 0))
        self.assertTrue(rec["script"].startswith("[p.1] 봄맞이"))
        self.assertEqual((rec["times"], rec["marks"], rec["has_audio"], rec["speakers"]), ([], [], False, 0))
        briefs = {b["id"]: b for b in srv.get("/api/records")["records"]}
        self.assertEqual((briefs[j["id"]]["doc"], briefs[j["id"]]["pages"]), (True, 3))
        self.assertNotIn("doc", briefs[REC])

    def test_2_bad_requests(self):
        srv = self.srv
        bad = lambda body: srv.post("/api/doc/start", body)      # noqa: E731
        self.assertEqual(bad({"name": "a", "pages": []}), (400, {"error": s.DOCREC_EMPTY}))
        self.assertEqual(bad({"name": "a", "pages": [{"n": 1, "text": "   "}]}), (400, {"error": s.DOCREC_EMPTY}))
        self.assertEqual(bad({"name": "a", "pages": [{"n": i, "text": "가"} for i in range(1, 502)]}),
                         (400, {"error": "문서는 500쪽까지 올릴 수 있어요."}))
        self.assertEqual(bad({"name": "a", "pages": [{"n": 1, "text": "가" * 800001}]}),
                         (400, {"error": "문서가 너무 길어요. 800,000자까지 올릴 수 있어요."}))
        self.assertEqual(bad(b"not json"), (400, {"error": s.DOCREC_BAD}))
        self.assertEqual(bad({"name": "a", "pages": "x"}), (400, {"error": s.DOCREC_BAD}))
        self.assertEqual(bad({"name": "a", "pages": PAGES, "auto": "all"}), (400, {"error": "설정이 올바르지 않아요."}))
        self.assertEqual(bad({"name": "a", "pages": PAGES, "form": "song"}), (400, {"error": "설정이 올바르지 않아요."}))
        self.assertEqual(bad({"name": "a", "pages": PAGES, "folder": "없는 폴더"}), (400, {"error": "그런 폴더가 없어요."}))
        self.assertEqual(bad({"name": "a", "pages": PAGES, "auto": "summary", "form": "custom"}),
                         (400, {"error": "‘내 틀’의 소제목을 먼저 적고 저장해 주세요."}))

    def test_3_recording_only_features(self):
        srv, rid = self.srv, self.rid
        for kinds in ("minutes", "tasks", "summary,minutes,tasks"):
            self.assertEqual(srv.post("/api/ai/start?id=%s&kinds=%s&model=gemma3:4b" % (rid, kinds)),
                             (400, {"error": s.DOCREC_NO_KINDS}))
        self.assertEqual(srv.post("/api/record/srt?id=" + rid)[0], 404)       # GET 만 있다
        self.assertEqual(srv.call("GET", "/api/record/srt?id=" + rid), (400, {"error": "문서에는 자막 파일(.srt)이 없어요."}))
        self.assertEqual(srv.post("/api/record/mark?id=%s&t=0&on=1" % rid), (400, {"error": "문서에는 책갈피를 둘 수 없어요."}))
        self.assertEqual(srv.post("/api/record/speakers?id=%s&n=auto" % rid)[0], 400)
        self.assertEqual(srv.call("GET", "/api/record/audio?id=" + rid)[0], 404)
        code, text = srv.call("GET", "/api/record/text?id=%s&ts=1" % rid, raw=True)
        self.assertTrue(text.startswith("[p.1] 봄맞이"))
        code, text = srv.call("GET", "/api/record/text?id=%s&ts=0" % rid, raw=True)
        self.assertTrue(text.startswith("봄맞이"))
        self.assertNotIn("[p.", text)
        # 요약이 없고 질문과 겹치는 곳도 없으면 AI에게 묻지 않고 문서에 맞는 말로 답한다
        self.assertEqual(srv.post("/api/ask", {"id": rid, "q": "우주선 발사", "model": "gemma3:4b"})[0], 200)
        self.assertEqual(srv.wait_ai()["status"], "done")
        self.assertEqual(srv.get("/api/record?id=" + rid)["asks"][-1]["a"], s.DOCREC_NOT_FOUND)

    def test_4_summary_cites_pages(self):
        srv, rid = self.srv, self.rid
        before = len(srv.chats())
        code, j = srv.post("/api/ai/start?id=%s&kinds=summary&model=gemma3:4b&form=lecture" % rid)
        self.assertEqual(code, 200, j)
        job = self.srv.wait_ai()
        self.assertEqual(job["status"], "done", job)
        text = srv.get("/api/record?id=" + rid)["docs"]["summary"]["text"]
        self.assertIn("[p.1]", text)
        self.assertNotIn("[9:59:59]", text)
        self.assertNotRegex(text, r"\[\d{1,2}:\d{2}")
        self.assertIn("- 문서에 없음", text)
        new = srv.chats()[before:]
        self.assertTrue(new and all(c["sys_head"].startswith("당신은 문서를") for c in new), new)
        self.assertFalse(any("녹음" in c["head"] for c in new), new)

    def test_5_ask_cites_pages(self):
        srv, rid = self.srv, self.rid
        code, j = srv.post("/api/ask", {"id": rid, "q": "견적서는 언제까지 보내나요?", "model": "gemma3:4b"})
        self.assertEqual(code, 200, j)
        job = srv.wait_ai()
        self.assertEqual(job["status"], "done", job)
        a = srv.get("/api/record?id=" + rid)["asks"][-1]["a"]
        self.assertRegex(a, r"\[p\.[123]\]")
        self.assertNotIn("[p.999]", a)
        self.assertNotIn("[9:59:59]", a)

    def test_6_translate_script(self):
        srv, rid = self.srv, self.rid
        code, j = srv.post("/api/ai/start?id=%s&kinds=translate&of=script&to=en&model=gemma3:4b" % rid)
        self.assertEqual(code, 200, j)
        self.assertEqual(srv.wait_ai()["status"], "done")
        t = srv.get("/api/record?id=" + rid)["trans"]["script"]["text"]
        self.assertTrue(t.startswith("[p.1] [EN] 봄맞이"), t)
        self.assertIn("\n\n[p.2] [EN] 물 주기", t)
        self.assertNotIn("[9:59:59]", t)

    def test_7_auto_summary_and_recording(self):
        srv = self.srv
        code, j = srv.post("/api/doc/start", {"name": "메모.txt", "pages": PAGES, "auto": "summary"})
        self.assertEqual((code, j["ai"]), (200, True), j)
        job = srv.wait_ai()
        self.assertEqual((job["status"], job["form"], job["rid"]), ("done", "lecture", j["id"]))
        self.assertIn("[p.", srv.get("/api/record?id=" + j["id"])["docs"]["summary"]["text"])
        # 녹음 기록은 예전처럼: 회의 말투, 시각 표시
        before = len(srv.chats())
        self.assertEqual(srv.post("/api/ai/start?id=%s&kinds=summary,minutes&model=gemma3:4b" % REC)[0], 200)
        self.assertEqual(srv.wait_ai()["status"], "done")
        new = srv.chats()[before:]
        self.assertTrue(new and all(c["sys_head"].startswith("당신은 회의나") for c in new), new)
        rec = srv.get("/api/record?id=" + REC)
        self.assertFalse(rec["doc"])
        self.assertIn("[00:03]", rec["docs"]["minutes"]["text"])
        self.assertEqual(srv.call("GET", "/api/record/srt?id=" + REC, raw=True)[0], 200)

    def test_9_long_document(self):
        srv = self.srv
        long_pages = [{"n": i, "text": ("%d쪽의 지어낸 글입니다. 화단의 흙을 고르고 거름을 섞는 방법을 적었습니다. " % i) * 30} for i in range(1, 11)]
        code, j = srv.post("/api/doc/start", {"name": "긴 안내서.pdf", "pages": long_pages})
        self.assertEqual(code, 200, j)
        for form in ("meeting", "lecture"):
            code, k = srv.post("/api/ai/start?id=%s&kinds=summary&model=gemma3:4b&form=%s" % (j["id"], form))
            self.assertEqual(code, 200, k)
            job = srv.wait_ai()
            self.assertEqual(job["status"], "done", job)
            text = srv.get("/api/record?id=" + j["id"])["docs"]["summary"]["text"]
            self.assertTrue(text.strip())
            self.assertNotRegex(text, r"\[\d{1,2}:\d{2}")
            self.assertFalse([n for n in s.PAGE_MARK_RE.findall(text) if not 1 <= int(n) <= 10], text)

    def test_8_edit_and_delete(self):
        srv, rid = self.srv, self.rid
        code, j = srv.post("/api/record/save?id=" + rid, {"script": "[p.1] 고친 글입니다.\n\n[p.2] 둘째 쪽.", "title": "새 이름"})
        self.assertEqual(code, 200, j)
        self.assertEqual((j["brief"]["doc"], j["brief"]["title"]), (True, "새 이름"))
        code, text = srv.call("GET", "/api/record/text?id=%s&ts=0" % rid, raw=True)
        self.assertEqual(text, "고친 글입니다.\n\n둘째 쪽.")
        self.assertEqual(srv.post("/api/record/delete?id=" + rid), (200, {"ok": True, "trashed": True}))
        self.assertEqual(srv.call("GET", "/api/record?id=" + rid)[0], 404)


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
