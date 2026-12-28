# -*- coding: utf-8 -*-
"""내 기록에서 찾기 시험: 띄어쓰기를 가리지 않는 한글, 낱말 여러 개, 어느 칸에서 찾았는지, 앞뒤 글과 시각, 고치고 지우고 되살린 뒤,
휴지통 빼기, 기록이 300개일 때의 빠르기, API.

이름과 글은 모두 지어낸 것이다. AI도 받아쓰기도 쓰지 않는다.
쓰는 법: venv/bin/python -I t/test_find.py   (끝에 "RESULT: n passed, m failed")
"""
import json
import os
import random
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unicodedata
import unittest
import urllib.error
import urllib.parse
import urllib.request
from unittest import mock
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-find-"))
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

A, B, C, D = ("20261220-10000%d-%s" % (i, x * 6) for i, x in enumerate("abcd"))
SCRIPT = ("[00:00] 하늘: 오늘은 초록 화분 이야기부터 할게요.\n\n[00:12] 바다: 물 주기 표는 지난주 회의 록에 붙여 두었어요. 받침도 골라야 해요.\n\n"
          "[01:05] 하늘: 받침은 둥근 것으로 정하고 견적서는 금요일까지 받기로 해요.\n\n[1:02:03] 바다: 견적서 이야기는 여기까지요.")


def record(rid=A, **more):
    rec = {"id": rid, "title": "화분 모임", "filename": "온실_녹음.m4a", "created": 1766200000 + int(rid[14]), "date": "2026-12-20", "people": "",
           "duration": 3800, "script": SCRIPT, "segments": [{"start": 0, "end": 5, "text": "가", "spk": 1}, {"start": 12, "end": 15, "text": "나", "spk": 2}],
           "spk_names": {"1": "하늘", "2": "바다"}, "docs": {}, "folder": "", "star": False, "memo": "", "audio": ""}
    rec.update(more)
    return rec


def put(rec, folder=None):
    folder = folder or s.RECORDS_DIR
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (rec["id"] + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")


def find(q):
    return {x["id"]: x["hits"] for x in s.find_records(q)}


def one(q, part=None):
    """기록 하나만 있을 때 그 기록에서 찾은 자리 (part 를 주면 그 칸의 것)."""
    hits = find(q).get(A, [])
    return next((h for h in hits if part in (None, h["part"])), None)


def marked(hit):
    return hit["text"][1::2]


class Clean(unittest.TestCase):
    def setUp(self):
        shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
        s.RECORDS_DIR.mkdir(parents=True)


class Words(unittest.TestCase):
    """낱말이 맞는지 보는 규칙만 (글 한 줄에서)."""
    def hit(self, q, text):
        words = s.find_words(q)
        low = s._find_low(s.find_clean(text))
        ok = all(s.find_pattern([w]).search(low) for w in words)
        return ok or bool(len(words) > 1 and s.find_pattern(words).search(low))

    def test_korean_spacing(self):
        for q, text in (("회의 록", "지난 회의록을 보세요"), ("회의록", "지난 회의 록을 보세요"), ("회 의 록", "회의록"), ("회 의록", "지난 회의 록"), ("견적서보내기", "견적서 보내기로 했어요"),
                        ("AI회의", "다음 AI 회의"), ("3월", "내년 3 월쯤"), ("ai 회의", "AI회의"), ("프로젝트  일정", "프로젝트일정"), ("회의록", "회의   록")):
            self.assertTrue(self.hit(q, text), (q, text))

    def test_short_words_do_not_cross_words(self):
        """세 글자까지는 띄어 쓴 두 말의 꼬리와 머리를 이어 읽지 않는다."""
        for q, text in (("사과", "회사 과장님"), ("의사", "회의 사진"), ("대표", "기대 표정"), ("회의록", "국회 의록")):
            self.assertEqual(self.hit(q, text), q == "회의록" and text.startswith("회의"), (q, text))
        self.assertTrue(self.hit("사과", "맛있는 사 과"))       # 말의 첫머리에서 갈라 쓴 것은 찾는다
        self.assertTrue(self.hit("사과", "회사 과장이 사과를 샀어요"))

    def test_latin_keeps_spaces(self):
        self.assertFalse(self.hit("therapist", "the rapist"))
        self.assertFalse(self.hit("12", "1 2"))
        self.assertTrue(self.hit("road map", "The ROAD MAP v2"))
        self.assertTrue(self.hit("RoadMap", "roadmap"))

    def test_all_words_must_appear(self):
        self.assertTrue(self.hit("금요일 견적", "견적은 금요일까지"))
        self.assertFalse(self.hit("금요일 견적 예산", "견적은 금요일까지"))

    def test_query_is_tidied(self):
        self.assertEqual(s.find_words("  Plan   회의 plan\n"), ["plan", "회의"])
        self.assertEqual(s.find_words("회의ㄹ"), ["회의"])                      # 한글을 치는 중에 남은 글자
        self.assertEqual(s.find_words("ㅋㅋ"), ["ㅋㅋ"])
        self.assertEqual(s.find_words("   "), [])
        self.assertEqual(s.find_words(None), [])
        self.assertEqual(len(s.find_words(" ".join("낱말%d" % i for i in range(50)))), s.FIND_WORDS)
        self.assertRaises(s.UserError, s.find_records, " ")
        for q in ("(", "[a", "a.b", "\\", "*+?", "$^"):          # 특별한 글자도 그냥 글자로
            self.assertTrue(self.hit(q, "글 " + q + " 글"), q)
        self.assertFalse(self.hit("a.b", "axb"))

    def test_shapes_of_letters(self):
        self.assertTrue(self.hit("화분", unicodedata.normalize("NFD", "초록 화분")))        # 맥에서 온 파일 이름은 자모가 풀려 있다
        self.assertTrue(self.hit(unicodedata.normalize("NFD", "화분"), "초록 화분"))
        low = s._find_low("İstanbul 회의")
        self.assertEqual((len(low), low[1:]), (len("İstanbul 회의"), "stanbul 회의"))


class Where(Clean):
    def test_script_hit(self):
        put(record())
        h = one("받침은")
        self.assertEqual((h["part"], h["label"], h["t"], h["line"], h["find"]), ("script", "받아쓴 글", 65, 4, "받침은"))
        self.assertEqual(h["text"], ["하늘: ", "받침은", " 둥근 것으로 정하고 견적서는 금요일까지 받기로 해요."])
        self.assertEqual(SCRIPT.split("\n")[h["line"]][:7], "[01:05]")
        h = one("이야기는")
        self.assertEqual((h["t"], h["line"]), (3723, 6))
        h = one("회의록")                                                # 붙여 적어도 띄어 쓴 곳을 찾고, 거기 적힌 그대로 돌려준다
        self.assertEqual((h["find"], h["t"], marked(h)), ("회의 록", 12, ["회의 록"]))
        self.assertIsNone(one("01:05"))                                  # 시각 표시는 글이 아니다

    def test_words_together_first(self):
        put(record())
        h = one("견적서 받침")                 # 받침은 앞 문단에도 나오지만 둘이 함께 나온 문단을 보인다
        self.assertEqual((h["t"], marked(h)), (65, ["받침", "견적서"]))
        h = one("리본 화분 받침")              # 없는 낱말이 있으면 찾지 않는다
        self.assertIsNone(h)
        h = one("화분 견적서 받침")             # 다른 문단에 있는 낱말은 그 앞뒤를 짧게 이어 보인다
        self.assertEqual((h["t"], h["find"]), (65, "견적서"))
        self.assertEqual(marked(h), ["받침", "견적서", "화분"])
        self.assertEqual("".join(h["text"][-3:]), "는 금요일까지 받기로 해요. … 하늘: 오늘은 초록 화분 이야기부터 할게요.")
        h = one("견적서 이야기")               # 이어 적은 그대로 나온 곳이 먼저
        self.assertEqual((h["t"], h["find"]), (3723, "견적서 이야기"))

    def test_labels(self):
        put(record(memo="보라색 리본 챙기기", people="정노을(초록상사)", docs={
            "summary": {"text": "## 한눈에 보기\n- **구리 받침** 두 개 [00:12]"}, "minutes": {"text": "# 회의록\n## 결정\n1. 화요일 점검 [00:00]"},
            "tasks": {"text": "하늘 | 영수증 모으기 | 금요일 | [01:05]"}}))
        for q, part, label in (("모임", "title", "제목"), ("둥근", "script", "받아쓴 글"), ("구리", "summary", "요약"), ("점검", "minutes", "회의록"),
                               ("영수증", "tasks", "할 일"), ("리본", "memo", "메모"), ("노을", "people", "참석자"), ("온실_녹음", "file", "파일 이름")):
            h = one(q)
            self.assertEqual((h["part"], h["label"], marked(h)), (part, label, [q]), q)
            self.assertEqual([k in h for k in ("t", "line")], [part == "script"] * 2)
        self.assertEqual(one("구리 받침")["text"], ["", "구리 받침", " 두 개"])          # 꾸밈과 시각 표시는 뗀다
        self.assertEqual(one("점검")["text"], ["화요일 ", "점검", ""])
        self.assertEqual(one("영수증")["text"], ["하늘 · ", "영수증", " 모으기 · 금요일"])
        self.assertEqual([h["part"] for h in find("화요일")[A]], ["minutes"])

    def test_other_documents(self):
        put(record(trans={"summary": {"text": "- Copper saucer", "lang": "en"}}, rewrites={"mail": {"text": "제목: 유리 온실", "of": "minutes"}},
                   asks=[{"q": "비료는 언제?", "a": "봄에 줘요 [00:12]", "at": 1}], quiz={"items": [{"q": "몇 번 물을 주나요?", "choices": ["세 번"], "answer": 0, "why": "비밀 해설"}]},
                   slides={"items": [{"title": "햇빛 정리", "bullets": ["창가에 두기"]}]}))
        for q, part, label, of in (("copper", "trans", "번역본", "summary"), ("유리 온실", "rewrites", "보낼 글", "minutes"), ("봄에", "asks", "질문과 답", None),
                                   ("몇 번", "quiz", "퀴즈", None), ("창가", "slides", "슬라이드", None)):
            h = one(q)
            self.assertEqual((h["part"], h["label"], h.get("of")), (part, label, of), q)
        self.assertIsNone(one("비밀 해설"))              # 퀴즈의 답과 해설은 미리 보이지 않게 찾지 않는다

    def test_document_record_has_pages(self):
        put(record(title="온실 안내", source="doc", pages=3, segments=[], spk_names={}, script="[p.1] 첫 쪽입니다.\n\n둘째 문단에 자갈.\n\n[p.3] 셋째 쪽의 이끼."))
        h = one("자갈")
        self.assertEqual((h["label"], h["page"], h["line"], "t" in h), ("본문", 1, 2, False))
        self.assertEqual(one("이끼")["page"], 3)

    def test_speaker_names(self):
        put(record(script="[00:00] 이름 없이 고친 글"))
        self.assertEqual(one("바다")["part"], "people")
        put(record(people="하늘, 바다"))
        self.assertEqual(one("하늘", "people")["text"], ["", "하늘", ", 바다"])           # 참석자 글에 있는 이름을 또 적지 않는다

    def test_every_word_gets_a_place(self):
        """칸이 셋을 넘어도 찾은 낱말이 저마다 한 번은 보인다."""
        put(record(title="장미 모임", script="[00:00] 장미를 심어요.", memo="튤립도 있어요", docs={k: {"text": "- 장미"} for k in s.DOC_KINDS}))
        hits = find("장미 튤립")[A]
        self.assertEqual([h["part"] for h in hits], ["title", "script", "memo"])
        self.assertEqual(len(find("장미")[A]), s.FIND_HITS)
        self.assertEqual(find("장미 해바라기"), {})

    def test_snippet_is_cut_at_words(self):
        body = "앞에 있는 긴 이야기 " * 10 + "여기에 보물이 있어요 " + "뒤에 있는 긴 이야기 " * 20
        put(record(script="[00:00] " + body.strip()))
        h = one("보물")
        text = "".join(h["text"])
        self.assertTrue(text.startswith("…") and text.endswith("…"), text)
        self.assertLess(len(text), s.FIND_BEFORE + s.FIND_AFTER + 10)
        self.assertTrue(all(w in body for w in text.strip("…").split()), text)
        self.assertNotIn("\n", text)
        long = "가나다라마바사 " * 24 + "보물 지도"
        put(record(title=long))
        self.assertEqual("".join(one("보물", "title")["text"]), long)                     # 제목은 자르지 않는다

    def test_emoji_and_odd_spaces(self):
        put(record(script="[00:00] 🌱🌱 새싹\u00a0\u00a0이야기\r\n\r\n[00:09] 다음 줄"))
        h = one("새싹 이야기")
        self.assertEqual((h["text"], h["line"]), (["🌱🌱 ", "새싹 이야기", ""], 0))
        self.assertEqual((one("다음")["line"], one("다음")["t"]), (2, 9))

    def test_odd_records(self):
        """모양이 이상한 칸이 있어도 멈추지 않는다."""
        put(record(title=None, script=None, docs=None, people=3, spk_names=[], memo=None, filename=None, trans=[], rewrites=[1], asks={"a": 1}, quiz=[], slides=3, created="어제"))
        (s.RECORDS_DIR / (B + ".json")).write_text("{망가짐", encoding="utf-8")
        (s.RECORDS_DIR / (C + ".json")).write_text(json.dumps(record(D), ensure_ascii=False), encoding="utf-8")      # 파일 이름과 id 가 다르다
        (s.RECORDS_DIR / "_people.json").write_text('{"people": [{"name": "하늘"}]}', encoding="utf-8")
        self.assertEqual(find("하늘"), {})
        self.assertEqual(find("녹음")[A][0]["text"], ["", "녹음", ""])         # 제목이 없으면 화면에 보이는 제목으로


class Fresh(Clean):
    """메모리에 둔 것이 낡지 않는지."""
    def test_edit_rename_delete_restore(self):
        for rid in (A, B):
            put(record(rid))
        self.assertEqual(list(find("화분")), [B, A])                 # 새것부터
        s.update_record(A, lambda r: r.update(title="선인장 모임", script="[00:00] 선인장만 봐요."))
        self.assertEqual((list(find("화분")), list(find("선인장"))), ([B], [A]))
        s.update_record(A, lambda r: r.update(memo="화분 메모"))
        self.assertEqual(find("화분")[A][0]["part"], "memo")
        s.trash_record(A)
        self.assertEqual((list(find("화분")), find("선인장")), ([B], {}))        # 휴지통의 기록은 나오지 않는다
        s.restore_record(A)
        self.assertEqual(list(find("선인장")), [A])
        s.destroy_record(A)
        self.assertEqual(find("선인장"), {})
        self.assertNotIn(A, s._find_index)
        put(record(C, title="새 선인장"))                            # 밖에서 넣은 파일도
        self.assertEqual(list(find("선인장")), [C])
        s.rename_speaker(B, 1, "구름")
        self.assertIn("구름", "".join(find("구름")[B][0]["text"]))

    def test_same_size_same_time(self):
        """크기와 시각이 똑같아도, 저장한 기록은 다시 읽는다."""
        put(record(title="가나다"))
        self.assertEqual(list(find("가나다")), [A])
        st = s.rec_path(A).stat()
        with mock.patch.object(s.time, "time", lambda: 1766200000.5):
            s.update_record(A, lambda r: r.update(title="라마바"))
        os.utime(s.rec_path(A), ns=(st.st_atime_ns, st.st_mtime_ns))
        self.assertEqual((find("가나다"), list(find("라마바"))), ({}, [A]))

    def test_reads_only_what_changed(self):
        for rid in (A, B, C):
            put(record(rid))
        calls, real = [], s.find_entry
        with mock.patch.object(s, "find_entry", lambda rec: calls.append(rec["id"]) or real(rec)):
            find("화분")
            find("화")
            find("받침")
            self.assertEqual(sorted(calls), [A, B, C])
            s.update_record(B, lambda r: r.update(star=True))
            find("받침")
            find("받침")
            self.assertEqual(sorted(calls), [A, B, B, C])

    def test_many_long_records_are_fast(self):
        random.seed(7)
        pool = "회의 견적 일정 화분 물주기 과장 회사 시안 예산 화요일 금요일 다음 주에 보내기로 했어요 그런데 이제 확인을 부탁드려요 Alpha beta 온실 담당 이야기를".split()
        for i in range(300):
            lines = ["[%s] %s" % (s.fmt_stamp(k * 12), " ".join(random.choice(pool) for _ in range(14))) for k in range(300)]
            put(record("20261101-%06d-aaaaaa" % i, created=1766000000 + i, title="지어낸 모임 %d" % i, script="\n\n".join(lines) + ("\n\n[1:30:00] 맨 끝의 보랏빛 고래" if i == 123 else "")))
        t = time.perf_counter()
        self.assertEqual([x[9:15] for x in find("보랏빛고래")], ["000123"])
        first = time.perf_counter() - t
        worst = 0
        for q in ("보랏빛 고래", "보", "회의", "사과", "견적 금요일 온실", "없는말이에요", "a", "회 의"):
            t = time.perf_counter()
            find(q)
            worst = max(worst, time.perf_counter() - t)
        print("300 records: first %.2f s, then at most %.3f s" % (first, worst))
        self.assertLess(first, 20)
        self.assertLess(worst, 1.0)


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
        for rid in (A, B):
            put(record(rid), cls.recs)
        port = free_port()
        cls.base = "http://127.0.0.1:%d" % port
        cls.out = open(home / "server.out", "w")
        cls.proc = subprocess.Popen([sys.executable, str(home / "Sorigul" / "app" / "sorigul.py"), "--no-browser", "--port", str(port)],
                                    env=dict(os.environ, SORIGUL_OLLAMA="http://127.0.0.1:9"), stdout=cls.out, stderr=subprocess.STDOUT)
        for _ in range(100):
            try:
                cls.call("/api/ping")
                return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError("server did not start")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait(timeout=10)
        cls.out.close()

    @classmethod
    def call(cls, path, body=None, headers=None):
        data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode("utf-8")
        req = urllib.request.Request(cls.base + path, data=data, method="GET" if body is None else "POST", headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def find(self, q):
        return self.call("/api/records/find?q=" + urllib.parse.quote(q))

    def test_1_find(self):
        code, r = self.find("받침은")
        self.assertEqual((code, r["q"], [x["id"] for x in r["results"]]), (200, "받침은", [B, A]))
        self.assertEqual(r["results"][0]["hits"], [{"part": "script", "label": "받아쓴 글", "text": ["하늘: ", "받침은", " 둥근 것으로 정하고 견적서는 금요일까지 받기로 해요."],
                                                    "find": "받침은", "line": 4, "t": 65}])
        self.assertEqual(self.find("없는 말이에요"), (200, {"q": "없는 말이에요", "results": []}))
        for q in ("", "%20%20"):
            self.assertEqual(self.call("/api/records/find?q=" + q), (400, {"error": "찾을 말을 적어 주세요."}))
        self.assertEqual(self.call("/api/records/find"), (400, {"error": "찾을 말을 적어 주세요."}))
        self.assertEqual(self.call("/api/records/find?q=a", headers={"Origin": "http://evil.invalid"})[0], 403)

    def test_2_follows_changes(self):
        self.assertEqual(self.call("/api/record/save?id=" + A, {"title": "이끼 모임", "memo": "자갈 사기"})[0], 200)
        self.assertEqual([x["id"] for x in self.find("이끼")[1]["results"]], [A])
        self.assertEqual(self.find("자갈")[1]["results"][0]["hits"][0]["label"], "메모")
        self.call("/api/record/delete?id=" + A, b"")
        self.assertEqual(self.find("이끼")[1]["results"], [])
        self.call("/api/trash/restore?id=" + A, b"")
        self.assertEqual(len(self.find("이끼")[1]["results"]), 1)
        self.assertEqual(sorted(self.call("/api/records")[1]["records"][0]), ["created", "date", "duration", "filename", "folder", "has", "has_audio", "id", "preview", "star", "title", "words"])


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
