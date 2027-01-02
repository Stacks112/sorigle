# -*- coding: utf-8 -*-
"""공유용 파일(.html)과 기록 파일(.sorigul.json) 시험: 글이 다 들어가고 이스케이프되는지, 바깥 주소와 스크립트가 없는지, parts,
내보내기 → 가져오기에서 내용이 남고 목소리와 녹음이 빠지는지, 틀린 파일을 받지 않는지, 손으로 고친 파일이 앱을 깨뜨리지 못하는지.

받아쓰기도 AI도 쓰지 않고 기록 파일을 직접 만든다. 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_share.py   (끝에 "RESULT: n passed, m failed")
"""
import json
import os
import re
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
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
(ROOT / "tmp-backend").mkdir(exist_ok=True)
TMP = Path(tempfile.mkdtemp(prefix="sorigul-share-", dir=str(ROOT / "tmp-backend")))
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

RID, DID, BARE = "20261222-100000-abcdef", "20261222-100001-abcdee", "20261222-100002-abcded"
EVIL = '화분 <script>alert("1")</script> \'회의\' & 받침'
SCRIPT = ("[00:00] 하늘: 초록 <b>받침</b>으로 정했어요.\n\n[00:30] 참석자 2: 물은 \"월요일\"에 줍니다.\n\n"
          "[1:02:03] 하늘: 다음 주에 봐요.\n")
SEGS = [{"start": 0.0, "end": 4.5, "text": "초록 <b>받침</b>으로 정했어요.", "spk": 1},
        {"start": 30.0, "end": 33.0, "text": "물은 \"월요일\"에 줍니다.", "spk": 2},
        {"start": 3723.0, "end": 3725.0, "text": "다음 주에 봐요.", "spk": 1}]
SUMMARY = "## 정한 것\n- ★ 초록 받침 [00:00]\n- **물** 주기 <월요일>\n\n마무리 문장\n둘째 줄\n\n1. 하나\n2. 둘"
VEC = [0.6, 0.8] + [0.0] * 30


def full_record():
    h = s.trans_hash(SCRIPT)
    return {"id": RID, "title": EVIL, "filename": "C:\\녹음 폴더\\화분.m4a", "created": 1766000000.5, "date": "2026-12-22",
            "people": "하늘, 바다", "duration": 3725.0, "lang": "ko", "quality": "accurate", "engine": "whisper",
            "segments": json.loads(json.dumps(SEGS)), "script": SCRIPT, "folder": "화단", "star": True, "memo": "비밀 메모",
            "audio": RID + ".m4a", "terms": ["초록받침", "물주기"], "spk_names": {"1": "하늘"}, "marks": [30, 3723],
            "spk_voices": {"model": "m", "vecs": {"1": VEC}}, "spk_auto": {"1": "하늘"},
            "digest": {"hash": "x", "topics": []}, "fix_undo": {"script": "옛 글", "seg": [], "time": 1},
            "docs": {"summary": {"text": SUMMARY, "made": 5.0, "model": "gemma3:4b", "form": "custom", "heads": ["정한 것"], "src": h},
                     "minutes": {"text": "# 회의록 제목\n본문 줄", "made": 6.0, "model": "gemma3:4b"},
                     "tasks": {"text": "담당자 | 할 일 | 기한 | 근거\n미정 | 창고 치우기 | - | -\n하늘 | ★ 받침 사기 | 금요일 | [00:30]"}},
            "asks": [{"q": "무슨 색인가요?", "a": "초록이에요. [00:00]", "at": 7.0, "next": ["물은 언제 주나요?"]}],
            "trans": {"summary": {"lang": "en", "text": "Green trays", "made": 8.0, "model": "gemma3:4b", "src": s.trans_hash(SUMMARY)}},
            "quiz": {"items": [{"q": "색은?", "choices": ["초록", "파랑", "빨강", "노랑"], "answer": 0, "why": "정했어요", "t": 0}],
                     "made": 9.0, "model": "gemma3:4b", "src": h},
            "slides": {"items": [{"title": "화분 회의", "bullets": ["2026.12.22"]}, {"title": "색", "bullets": ["초록", "받침"]}],
                       "made": 10.0, "model": "gemma3:4b", "of": "script", "src": h, "edited": 11.0},
            "rewrites": {"messenger": {"text": "초록 받침으로 정했어요.", "of": "summary", "made": 12.0, "model": "gemma3:4b", "src": s.trans_hash(SUMMARY)}}}


def doc_record():
    segs = [{"page": 1, "text": "화단 안내서\n\n받침은 <초록>입니다."}, {"page": 3, "text": "물은 월요일에 줍니다."}]
    return {"id": DID, "title": "화단 안내서.", "filename": "화단.pdf", "created": 1766000001.0, "date": "2026-12-22", "people": "",
            "duration": 0, "lang": "", "quality": "", "engine": "", "source": "doc", "pages": 3, "segments": segs,
            "script": s.doc_script(segs), "docs": {"summary": {"text": "- 초록 받침 [p.1]", "made": 1.0, "model": "gemma3:4b", "form": "lecture"}},
            "folder": "", "star": False, "memo": "", "audio": "", "terms": []}


def write_records(folder):
    folder.mkdir(parents=True, exist_ok=True)
    bare = {"id": BARE, "title": "", "filename": "", "created": 1766000002.0, "date": "", "duration": 5,
            "segments": [{"start": 0.0, "end": 2.0, "text": "짧은 말"}], "script": "[00:00] 짧은 말\n", "docs": {}}
    for rec in (full_record(), doc_record(), bare):
        (folder / (rec["id"] + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")
    (folder / (RID + ".m4a")).write_bytes(b"not a real sound")
    (folder / "_folders.json").write_text(json.dumps({"folders": ["화단"]}, ensure_ascii=False), encoding="utf-8")


def wrap(rec, **kw):
    return dict({"app": "sorigul", "kind": "record", "format": 1, "version": "x", "record": rec}, **kw)


class Share(unittest.TestCase):
    def page(self, rec=None, parts=s.SHARE_PARTS):
        return s.share_html(rec or full_record(), parts)

    def test_texts_escaped_and_self_contained(self):
        p = self.page()
        self.assertIn("화분 &lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt; &#x27;회의&#x27; &amp; 받침", p)
        self.assertIn("초록 &lt;b&gt;받침&lt;/b&gt;으로 정했어요.", p)
        self.assertIn("물은 &quot;월요일&quot;에 줍니다.", p)
        for w in ("2026.12.22", "1시간 2분", "말한 사람: 하늘, 참석자 2", '<b class="who">하늘</b>', '<span class="t">1:02:03</span>', "소리글로 만든"):
            self.assertIn(w, p)
        for w in ("<script", "http://", "https://", "<img", "<link", " src=", "@import", "url("):
            self.assertNotIn(w, p.lower())
        for w in ("비밀 메모", "무슨 색인가요", "옛 글"):          # 메모·질문은 공유하지 않는다
            self.assertNotIn(w, p)

    def test_markup(self):
        p = self.page()
        self.assertIn("<h4>정한 것</h4>\n<ul>\n<li class=\"key\">★ 초록 받침 <span class=\"t\">[00:00]</span></li>\n"
                      "<li><strong>물</strong> 주기 &lt;월요일&gt;</li>\n</ul>\n<p>마무리 문장<br>둘째 줄</p>\n<ol>\n<li>하나</li>\n<li>둘</li>\n</ol>", p)
        self.assertIn("<h3>회의록 제목</h3>\n<p>본문 줄</p>", p)
        self.assertIn('<h3>하늘 (1)</h3>\n<ul>\n<li class="key">★ 받침 사기 <span class="due">· 금요일</span>'
                      '<span class="why"><span class="t">[00:30]</span></span></li>', p)
        self.assertLess(p.index("하늘 (1)"), p.index("미정 (1)"))
        self.assertNotIn("담당자", p)
        self.assertEqual(s.share_markdown("**<i>굵게</i>** <a>"), "<p><strong>&lt;i&gt;굵게&lt;/i&gt;</strong> &lt;a&gt;</p>")

    def test_tags_balance(self):
        from html.parser import HTMLParser
        case, stack = self, []

        class P(HTMLParser):
            def handle_starttag(self, tag, attrs):
                if tag not in ("meta", "br"):
                    stack.append(tag)

            def handle_endtag(self, tag):
                case.assertEqual(stack.pop(), tag)
        for rec in (full_record(), doc_record()):
            P().feed(self.page(rec))
            self.assertEqual(stack, [])

    def test_parts(self):
        ids = lambda p: re.findall(r'<section id="(\w+)"', p)
        self.assertEqual(ids(self.page()), ["summary", "minutes", "tasks", "script"])
        self.assertEqual(ids(self.page(parts=["script", "summary"])), ["summary", "script"])
        self.assertNotIn("정했어요", self.page(parts=["tasks"]))
        rec = full_record()
        rec["docs"] = {}
        self.assertEqual(ids(self.page(rec)), ["script"])           # 없는 결과는 빠진다
        self.assertNotIn("<nav>", self.page(rec))

    def test_doc_page_heads(self):
        p = self.page(doc_record())
        self.assertIn('<h3 class="page">[p.1]</h3>\n<p>화단 안내서</p>\n<p>받침은 &lt;초록&gt;입니다.</p>\n<h3 class="page">[p.3]</h3>', p)
        self.assertIn("문서 · 3쪽", p)
        self.assertIn(">본문</h2>", p)
        self.assertNotIn("녹음", p)

    def test_names(self):
        for title, want in (("a/b:c?", "a_b_c_"), ("끝점. ", "끝점"), ("", "녹음"), ("...", "녹음"), ("con", "_con"),
                            ("NUL.txt", "_NUL.txt"), ("콘", "콘"), ("가" * 300, "가" * 100)):
            self.assertEqual(s.download_stem({"title": title}), want)


class ReadFile(unittest.TestCase):
    def test_hostile_values_are_tamed(self):
        big = 10 ** 400
        rec = {"id": RID, "title": "가" * 999 + "\ud800", "script": "\ud800[00:00] 말\x00\n", "created": float("nan"), "duration": big,
               "segments": [{"start": -5, "end": big, "text": "말", "spk": -3, "x": 1}, {"start": 9, "end": 1, "text": "둘", "spk": True}],
               "audio": "../x.m4a", "folder": ["화단"], "star": "yes", "memo": 5, "terms": ["가나", 3, "가나", "가", "다라"], "zzz": {"a": 1},
               "engine": ["x"], "quality": {"a": 1}, "lang": 3, "filename": "../../etc/화분.m4a", "date": None, "people": [],
               "spk_names": {"1": "없는 사람", "x": 4}, "spk_voices": {"model": "m"}, "spk_auto": {"1": "a"},
               "marks": [True, "x", float("inf"), 0, big], "docs": {"summary": {"text": "요약", "made": "x", "form": [1], "heads": [3]}, "minutes": "x",
                                                                    "tasks": {"text": 3}, "evil": {"text": "x"}},
               "asks": [1, {"q": "가", "a": "나", "at": float("inf"), "next": "x"}, {"q": 1, "a": 2}], "trans": {"summary": {"lang": ["en"], "text": "x"}},
               "quiz": {"items": [{"q": "가", "choices": ["1", "2", "3", "4"], "answer": 1, "t": big}, {"q": "나"}]},
               "slides": {"items": [{"title": "가" * 500, "bullets": ["나" * 999] * 50}, 3], "of": 4},
               "rewrites": {"mail": {"text": "가\x00", "of": "minutes", "made": float("nan"), "x": 1}, "messenger": {"text": "가", "of": ["summary"]}, "fax": {"text": "가", "of": "summary"}}}
        out = s.read_record_file(wrap(rec))
        json.dumps(out, ensure_ascii=False, allow_nan=False).encode("utf-8")
        self.assertEqual(len(out["title"]), 200)
        self.assertEqual(out["script"], "[00:00] 말\n")
        self.assertEqual(out["segments"], [{"start": 0.0, "end": 359999.0, "text": "말"}, {"start": 9, "end": 9, "text": "둘"}])
        self.assertEqual((out["audio"], out["folder"], out["star"], out["memo"], out["engine"], out["quality"], out["lang"], out["filename"]),
                         ("", "", False, "", "", "", "", "화분.m4a"))
        self.assertEqual(out["terms"], ["가나", "다라"])
        self.assertEqual(list(out["docs"]), ["summary"])
        self.assertEqual(out["docs"]["summary"], {"text": "요약", "made": 0.0})
        aid = out["asks"][0]["id"]              # id 가 없던 것에는 새로 붙는다
        self.assertRegex(aid, r"^old-[0-9a-f]{16}$")
        self.assertEqual(out["asks"], [{"id": aid, "thread": aid, "q": "가", "a": "나", "at": 0.0, "next": []}])
        self.assertEqual((out["quiz"]["items"][0]["t"], len(out["quiz"]["items"])), (359999.0, 1))
        self.assertEqual([len(b) for b in out["slides"]["items"][0]["bullets"]], [200] * 8)
        self.assertEqual(out["rewrites"], {"mail": {"made": 0.0, "text": "가", "of": "minutes"}})
        for k in ("id", "zzz", "trans", "spk_names", "spk_voices", "spk_auto"):
            self.assertNotIn(k, out)
        view = s.record_view(dict(out, id=RID))
        json.dumps(view, allow_nan=False)
        s.share_html(dict(out, id=RID))
        s.to_srt(out["segments"])

    def test_refused(self):
        ok = {"title": "가", "segments": [], "script": "말"}
        s.read_record_file(wrap(ok))
        for bad in ([], wrap(ok, app="other"), wrap(ok, kind="list"), wrap(ok, format=0), wrap(ok, format="1"), wrap(ok, format=True), wrap(ok, format=2),
                    wrap([]), wrap({"title": "가", "script": "말"}), wrap(dict(ok, segments={})), wrap(dict(ok, script=3)), wrap(dict(ok, title=3)),
                    wrap(dict(ok, segments=[3])), wrap(dict(ok, segments=[{"text": "가"}])), wrap(dict(ok, segments=[{"start": "0", "end": 1, "text": "가"}])),
                    wrap(dict(ok, segments=[{"start": 0, "end": 1}])), wrap(dict(ok, source="doc", segments=[{"start": 0, "end": 1, "text": "가"}])),
                    wrap(dict(ok, source="doc", segments=[{"page": 2, "text": "가"}, {"page": 1, "text": "나"}]))):
            with self.assertRaises(s.UserError):
                s.read_record_file(bad)


def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


RID = "20261221-110000-aaaaaa"        # 긴 스크립트 (시각 있음)
RID_SHORT = "20261221-110001-bbbbbb"  # 너무 짧은 스크립트
RID_BROKEN = "20261221-110002-cccccc"  # 거의 모든 부분에서 모양이 틀린 답
RID_SOME = "20261221-110003-dddddd"   # 한 부분만 모양이 틀린 답, 시각 없는 기록
OLD = {"items": [{"q": "예전 질문", "choices": ["a", "b", "c", "d"], "answer": 0, "why": "", "t": None}] * 3,
       "made": 1, "model": "gemma3:4b", "src": "x"}


class Server:
    def __init__(self):
        self.dir = TMP / ("srv-%d" % int.from_bytes(os.urandom(6), "big"))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
        recs = self.dir / "Sorigul" / "기록"
        write_records(recs)
        self.port = free_port()
        self.base = "http://127.0.0.1:%d" % self.port
        env = dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA="http://127.0.0.1:9")
        self.out = open(self.dir / "server.out", "w")
        self.proc = subprocess.Popen([sys.executable, str(self.dir / "Sorigul" / "app" / "sorigul.py"), "--no-browser",
                                      "--port", str(self.port)], env=env, stdout=self.out, stderr=subprocess.STDOUT)
        for _ in range(80):
            try:
                self.get("/api/ping")
                return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError("server did not start")

    def stop(self):
        for p in (self.proc,):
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

    def raw(self, path):
        try:
            with urllib.request.urlopen(self.base + path, timeout=20) as r:
                return r.status, dict(r.headers), r.read()
        except urllib.error.HTTPError as e:
            return e.code, dict(e.headers), e.read()

    def post(self, path, body=None):
        return self.call("POST", path, body)


class Http(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = Server()

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()

    def on_disk(self, rid):
        return json.loads((self.srv.dir / "Sorigul" / "기록" / (rid + ".json")).read_text(encoding="utf-8"))

    def test_share(self):
        code, h, data = self.srv.raw("/api/record/share.html?id=" + RID)
        self.assertEqual((code, h["Content-Type"]), (200, "text/html; charset=utf-8"))
        self.assertIn("attachment", h["Content-Disposition"])
        self.assertIn(urllib.parse.quote("화분 _script_alert(_1_)__script_ '회의' & 받침.html"), h["Content-Disposition"])
        page = data.decode("utf-8")
        self.assertEqual(page, s.share_html(full_record()))
        page = self.srv.raw("/api/record/share.html?id=" + RID + "&parts=minutes,script")[2].decode("utf-8")
        self.assertEqual(re.findall(r'<section id="(\w+)"', page), ["minutes", "script"])
        self.assertEqual(self.srv.raw("/api/record/share.html?id=" + RID + "&parts=memo")[0], 400)
        for p in ("share.html", "export"):
            self.assertEqual(self.srv.raw("/api/record/%s?id=20991231-000000-ffffff" % p)[0], 404)
            self.assertEqual(self.srv.raw("/api/record/%s?id=../x" % p)[0], 404)

    def test_round_trip(self):
        srv = self.srv
        code, h, data = srv.raw("/api/record/export?id=" + RID)
        self.assertEqual((code, h["Content-Type"]), (200, "application/json; charset=utf-8"))
        self.assertIn(urllib.parse.quote(".sorigul.json"), h["Content-Disposition"])
        d = json.loads(data)
        self.assertEqual((d["app"], d["kind"], d["format"], d["version"]), ("sorigul", "record", 1, s.VERSION))
        for k in ("id", "audio", "spk_voices", "spk_auto", "digest", "fix_undo"):
            self.assertNotIn(k, d["record"])
        self.assertEqual(d["record"]["filename"], "화분.m4a")
        for w in ("0.6, 0.8", "녹음 폴더", RID):
            self.assertNotIn(w, data.decode("utf-8"))
        code, j = srv.post("/api/record/import", data)
        self.assertEqual(code, 200, j)
        rid = j["id"]
        self.assertRegex(rid, s.REC_ID_RE)
        self.assertEqual((j["brief"]["id"], j["brief"]["has_audio"], j["brief"]["folder"], j["brief"]["star"]), (rid, False, "화단", True))
        old, new = srv.get("/api/record?id=" + RID), srv.get("/api/record?id=" + rid)
        self.assertTrue(old["has_audio"])
        self.assertFalse(new["has_audio"])
        self.assertEqual(new["speaker_voices"], [])
        self.assertEqual(new["speaker_auto"], [])
        self.assertEqual(new["filename"], "화분.m4a")
        same = set(old) - {"id", "has_audio", "speaker_voices", "speaker_auto", "filename", "can_undo_fix", "fix_at"}
        for k in ("script", "docs", "speaker_names", "marks", "asks", "trans", "quiz", "slides", "rewrites", "times", "memo", "terms", "created"):
            self.assertIn(k, same)
        for k in sorted(same):
            self.assertEqual(new[k], old[k], k)
        self.assertEqual([new["trans"]["summary"]["stale"], new["quiz"]["stale"], new["slides"]["stale"]], [False] * 3)
        disk = self.on_disk(rid)
        self.assertEqual(disk["audio"], "")
        self.assertEqual(disk["segments"], SEGS)
        self.assertEqual(disk["docs"], full_record()["docs"])
        self.assertNotIn("spk_voices", disk)
        code, again = srv.post("/api/record/import", b"\xef\xbb\xbf" + data)      # 메모장이 붙이는 BOM 이 있어도, 두 번 가져와도
        self.assertEqual(code, 200)
        self.assertEqual(len({RID, rid, again["id"]}), 3)
        ids = [r["id"] for r in srv.get("/api/records")["records"]]
        self.assertTrue({RID, rid, again["id"]} <= set(ids))
        # 가져온 기록을 다시 내보내면 같은 내용
        d2 = json.loads(srv.raw("/api/record/export?id=" + rid)[2])
        self.assertEqual(d2["record"]["segments"], d["record"]["segments"])
        self.assertEqual(d2["record"]["quiz"], d["record"]["quiz"])
        self.assertEqual(srv.post("/api/record/save?id=" + rid, {"title": "고친 제목"})[0], 200)
        self.assertEqual(srv.get("/api/record?id=" + RID)["title"], EVIL)

    def test_doc_round_trip_and_bare(self):
        srv = self.srv
        code, j = srv.post("/api/record/import", srv.raw("/api/record/export?id=" + DID)[2])
        self.assertEqual((code, j["brief"]["doc"], j["brief"]["pages"]), (200, True, 3))
        old, new = srv.get("/api/record?id=" + DID), srv.get("/api/record?id=" + j["id"])
        for k in set(old) - {"id"}:
            self.assertEqual(new[k], old[k], k)
        self.assertEqual(self.on_disk(j["id"])["segments"], doc_record()["segments"])
        code, j = srv.post("/api/record/import", srv.raw("/api/record/export?id=" + BARE)[2])
        self.assertEqual((code, j["brief"]["title"]), (200, "녹음"))

    def test_unknown_folder_is_left_out(self):
        code, j = self.srv.post("/api/record/import", wrap(dict(full_record(), folder="없는 폴더")))
        self.assertEqual((code, j["brief"]["folder"]), (200, ""))
        self.assertEqual(self.srv.get("/api/folders")["folders"], ["화단"])

    def test_bad_imports(self):
        srv, rec = self.srv, full_record()
        before = len(srv.get("/api/records")["records"])
        cases = [(wrap(rec, app="other"), s.REC_FILE_BAD), (wrap(rec, format=9), s.REC_FILE_NEW), (wrap(rec, format="1"), s.REC_FILE_BAD),
                 (b"nope", s.REC_FILE_BAD), (b"", s.REC_FILE_BAD), (b"[1]", s.REC_FILE_BAD), (b"\xff\xfe", s.REC_FILE_BAD),
                 (b"[" * 200000, s.REC_FILE_BAD), (rec, s.REC_FILE_BAD),
                 (wrap({k: v for k, v in rec.items() if k != "segments"}), s.REC_FILE_BROKEN),
                 (b" " * (s.REC_FILE_MAX_BYTES + 1), s.REC_FILE_TOO_BIG)]
        for body, want in cases:
            code, j = srv.post("/api/record/import", body)
            self.assertEqual((code, j["error"]), (400, want))
        self.assertEqual(len(srv.get("/api/records")["records"]), before)


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
