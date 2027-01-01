# -*- coding: utf-8 -*-
"""확인할 곳(받아쓰기 엔진이 스스로 자신 없어 한 줄)의 시험.
- 점수: faster-whisper 의 값들을 하나로 모으기, 받아쓴 조각에 적기, 점수를 주지 않는 엔진
- 고르는 규칙(unsure_lines): 점수 없음, 모두 같음, 한 줄, 수백 줄, NaN·무한대, 음의 0
- 점수가 따라가는 길: 줄 고치기, 줄 합치기·지우기, 시간 표시를 껐다 켜기, 낱말 바로잡기와 되돌리기, 말한 사람 나누기, 다시 받아쓰기와 되돌리기, 기록 파일로 내보내고 가져오기
- 저장(/api/record/save 의 checked): 확인과 되돌리기, 창 둘, 다시 받아쓴 글에 늦게 온 확인, 잘못된 모양
- 예전 기록에는 아무것도 없고, 내보내는 글(txt, srt, md, html, docx)은 점수가 있어도 없어도 글자까지 같다

가짜 Whisper(SORIGUL_FAKE=1)를 쓴다. 이름과 글은 모두 지어낸 것이다. 진짜 엔진의 점수로 맞춰 본 것이 아니다.
쓰는 법: venv/bin/python -I t/test_unsure.py   (끝에 "RESULT: n passed, m failed")
"""
import copy
import importlib.util
import json
import os
import random
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import types
import unittest
import urllib.error
import urllib.parse
import urllib.request
import wave
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-unsure-"))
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
NAN, INF = float("nan"), float("inf")


def seg(k, lp=None, text=None, spk=None, **more):
    d = {"start": k * 10.0, "end": k * 10.0 + 6, "text": text or "%d번째 화분에 물을 줬어요." % k}
    if lp is not None:
        d["lp"] = lp
    if spk:
        d["spk"] = spk
    return dict(d, **more)


def record(segs, **more):
    segs = copy.deepcopy(segs)
    return dict({"id": RID, "title": "화분 회의", "title_by": "user", "filename": "가.m4a", "created": 1798000000, "date": "2027-01-01", "people": "", "duration": 600, "memo": "",
                 "docs": {}, "segments": segs, "script": s.to_text(segs, timestamps=True)}, **more)


# 열두 줄(말이 4초씩 비므로 조각 하나가 한 줄). 3번과 7번 줄이 흐릿하다. 열의 하나는 올림해서 둘
LOW = {3: -1.2, 7: -0.9}
SEGS = [seg(k, LOW.get(k, -0.25 - k * 0.001)) for k in range(12)]


def lines(rec):
    return [u["t"] // 10 for u in s.record_unsure(rec)]


class Rule(unittest.TestCase):
    def test_nothing_to_go_by(self):
        for scores in ([], [None], [None] * 50, [NAN] * 5, [INF, -INF, NAN, None], ["-3", {}, [], -0.1, -0.1], [True, False]):
            self.assertEqual(s.unsure_lines(scores), set(), scores)

    def test_all_equal(self):
        for v in (0, -0.0, -0.05, -0.3, -1.5, -99):
            for n in (1, 2, 9, 200):
                self.assertEqual(s.unsure_lines([v] * n), set(), (v, n))

    def test_one_line_is_never_marked(self):
        for v in (0.0, -0.4, -5):
            self.assertEqual(s.unsure_lines([v]), set())
            self.assertEqual(s.unsure_lines([None, v, NAN]), set())

    def test_a_short_record_gets_one_at_most(self):
        self.assertEqual(s.unsure_lines([-0.2, -1.5]), {1})
        self.assertEqual(s.unsure_lines([-1.5, -1.4, -0.2, -0.2, -0.2]), {0})
        self.assertEqual(s.unsure_lines([-3.0, -2.9, -2.8, -0.1]), {0})

    def test_the_lowest_tenth_rounded_up(self):
        for n, want in ((10, 1), (11, 2), (20, 2), (21, 3), (30, 3), (100, 10), (199, 20)):
            scores = [-0.25] * n
            for i in range(0, n, 3):          # 셋 가운데 하나가 흐릿하다: 열의 하나보다 많다
                scores[i] = -1.0 - i / 1000.0
            got = s.unsure_lines(scores)
            self.assertEqual(len(got), want, n)
            low = sorted(range(n), key=lambda i: scores[i])
            self.assertEqual(got, set(low[:want]), n)

    def test_the_numbers_can_be_changed_in_one_place(self):
        kept = s.UNSURE_SHARE, s.UNSURE_MAX, s.UNSURE_GAP, s.UNSURE_SURE
        scores = [-0.3] * 60 + [-1.0 - i / 1000.0 for i in range(40)]
        try:
            s.UNSURE_SHARE = 0.07
            self.assertEqual(len(s.unsure_lines(scores)), 7)      # 100 * 0.07 은 7.000000000000001 이다
            s.UNSURE_MAX = 5
            self.assertEqual(len(s.unsure_lines(scores)), 5)
            s.UNSURE_GAP = 1.0
            self.assertEqual(s.unsure_lines(scores), set())
            s.UNSURE_GAP, s.UNSURE_SURE = 0.1, -2.0
            self.assertEqual(s.unsure_lines(scores), set())
        finally:
            s.UNSURE_SHARE, s.UNSURE_MAX, s.UNSURE_GAP, s.UNSURE_SURE = kept

    def test_hundreds_of_lines_are_capped(self):
        rnd = random.Random(7)
        scores = [-0.25 - rnd.random() * 0.02 for _ in range(900)]
        for i in rnd.sample(range(900), 200):
            scores[i] = -1 - rnd.random()
        got = s.unsure_lines(scores)
        self.assertEqual(len(got), s.UNSURE_MAX)
        self.assertLessEqual(max(scores[i] for i in got), min(v for i, v in enumerate(scores) if i not in got))

    def test_sure_records_get_nothing(self):
        rnd = random.Random(3)
        self.assertEqual(s.unsure_lines([-rnd.random() * 0.15 for _ in range(300)]), set())       # 모두 확실하다: 그 안에서 견주면 차이가 나도
        self.assertEqual(s.unsure_lines([-0.4 - rnd.random() * 0.05 for _ in range(300)]), set())  # 모두 비슷하게 흐릿하다: 따로 볼 줄이 없다
        self.assertEqual(s.unsure_lines([-0.01] * 40 + [-0.19]), set())                            # 혼자 낮아도 충분히 확실하다
        self.assertEqual(s.unsure_lines([-0.01] * 40 + [-0.9]), {40})

    def test_equal_scores_go_to_the_first_lines(self):
        scores = [-0.25] * 30
        for i in (4, 9, 14, 19, 24):
            scores[i] = -0.8
        self.assertEqual(s.unsure_lines(scores), {4, 9, 14})

    def test_odd_numbers_are_left_out_not_ranked(self):
        scores = [-0.25] * 10 + [NAN, INF, -INF, None, -1.0, "x", True]
        self.assertEqual(s.unsure_lines(scores), {14})       # 점수가 있는 것은 11개: 둘까지지만 나머지는 흐릿하지 않다

    def test_clean_lp(self):
        self.assertEqual([s.clean_lp(v) for v in (NAN, INF, -INF, None, True, "가", "-1", [], 10 ** 400)], [None] * 9)
        self.assertEqual([s.clean_lp(v) for v in (0.5, -0.12345, -1e9, 3, -2)], [0.0, -0.123, -99.0, 0.0, -2.0])
        for v in (-0.0, -0.0001, 0.0, 0):
            self.assertEqual(json.dumps(s.clean_lp(v)), "0.0")          # "-0.0" 으로 적지 않는다


class Heard(unittest.TestCase):
    """엔진이 준 값들을 점수 하나로."""

    def lp(self, **kw):
        return s.heard_lp(types.SimpleNamespace(**kw))

    def test_whisper(self):
        self.assertEqual(self.lp(avg_logprob=-0.3, no_speech_prob=0.02, compression_ratio=1.4), -0.3)
        self.assertEqual(self.lp(avg_logprob=-0.3, no_speech_prob=0.9, compression_ratio=1.4), -1.1)       # 말이 없는 소리로 보였다
        self.assertEqual(self.lp(avg_logprob=-0.3, no_speech_prob=0.02, compression_ratio=3.4), -1.3)      # 같은 말이 되풀이된다
        self.assertEqual(self.lp(avg_logprob=-0.3), -0.3)
        self.assertEqual(self.lp(avg_logprob=-0.3, no_speech_prob=NAN, compression_ratio=INF), -0.3)
        self.assertEqual(self.lp(avg_logprob=-0.3, no_speech_prob=None, compression_ratio="?"), -0.3)

    def test_no_score(self):
        for kw in ({}, {"avg_logprob": None}, {"avg_logprob": NAN}, {"avg_logprob": -INF}, {"no_speech_prob": 0.9}):
            self.assertIsNone(self.lp(**kw), kw)
        self.assertIsNone(s.heard_lp(s._FakeSeg(0, 1, "가")))

    def test_the_real_engine_has_these_names(self):
        try:
            from faster_whisper.transcribe import Segment
        except ImportError:
            self.skipTest("faster-whisper is not installed here")
        names = set(getattr(Segment, "__dataclass_fields__", ()))
        self.assertLessEqual({"avg_logprob", "no_speech_prob", "compression_ratio"}, names)


class Follow(unittest.TestCase):
    """기록 하나 안에서 점수가 따라가는 길."""

    def setUp(self):
        self.rec = record(SEGS)

    def edit(self, script):
        old, self.rec["script"] = self.rec["script"], script
        s.keep_up(self.rec, old, True)

    def test_marks_say_where(self):
        self.assertEqual(s.record_unsure(self.rec), [{"k": "30.00-36.00", "t": 30, "line": 6, "parts": [[30.0, 36.0, 0, 12]]}, {"k": "70.00-76.00", "t": 70, "line": 14, "parts": [[70.0, 76.0, 0, 12]]}])
        self.assertEqual(s.record_view(dict(self.rec))["unsure"], s.record_unsure(self.rec))

    def test_records_without_scores(self):
        old = record([{k: v for k, v in x.items() if k != "lp"} for x in SEGS])
        self.assertEqual(s.record_view(old)["unsure"], [])
        self.assertEqual(s.record_view(record([]))["unsure"], [])
        doc = {"id": RID, "title": "안내서", "source": "doc", "pages": 1, "script": "[p.1] 가나다라.", "segments": [{"page": 1, "text": "가나다라.", "lp": -9}], "docs": {}}
        self.assertEqual(s.record_view(doc)["unsure"], [])

    def test_a_record_that_is_partly_scored(self):
        for k in (0, 1, 2):
            del self.rec["segments"][k]["lp"]
        self.assertEqual(lines(self.rec), [3])       # 점수가 있는 줄이 아홉: 하나

    def test_bad_values_on_disk_do_not_stop_a_record(self):
        for bad in (NAN, INF, None, "x", [], True):
            self.rec["segments"][3]["lp"] = bad
            self.assertEqual(lines(self.rec), [7], bad)
        real, s.unsure_lines = s.unsure_lines, lambda x: 1 / 0      # 여기서 무엇이 잘못되어도 기록은 열린다
        try:
            self.assertEqual(s.record_view(self.rec)["unsure"], [])
        finally:
            s.unsure_lines = real

    def test_a_line_is_as_unsure_as_its_worst_piece(self):
        segs = []
        for k in range(12):           # 줄마다 조각 셋: 가운데 것이 흐릿하다
            for j in range(3):
                segs.append({"start": k * 20 + j * 4.0, "end": k * 20 + j * 4.0 + 4, "text": "%d번째 화분의 %d번째 이야기." % (k, j), "lp": -1.0 if k in (2, 5) and j == 1 else -0.25})
        got = s.record_unsure(record(segs))
        self.assertEqual([(u["t"], u["parts"]) for u in got], [(40, [[44.0, 48.0, 13, 26]]), (100, [[104.0, 108.0, 13, 26]])])
        segs[2 * 3 + 2]["lp"] = -1.0         # 이어진 두 조각은 한 대목
        self.assertEqual(s.record_unsure(record(segs))[0]["parts"], [[44.0, 52.0, 13, 39]])
        segs[2 * 3 + 1]["lp"], segs[2 * 3]["lp"] = -0.25, -1.1      # 떨어진 두 조각은 두 대목. 이름은 가장 흐릿한 것의 것
        got = s.record_unsure(record(segs))[0]
        self.assertEqual((got["parts"], got["k"]), ([[40.0, 44.0, 0, 13], [48.0, 52.0, 26, 39]], "40.00-44.00"))

    def test_letters_are_counted_as_the_page_does(self):
        """빈칸과 앞에 붙는 이름은 세지 않고, 그림 글자는 화면처럼 둘로 센다."""
        segs = [dict(x) for x in SEGS]
        segs[3:4] = [{"start": 30, "end": 33, "text": " 🌱 새 화분이에요. ", "lp": -0.25}, {"start": 33, "end": 36, "text": "받침은  초록이에요.", "lp": -1.2}]
        self.assertEqual(s.record_unsure(record(segs))[0]["parts"], [[33.0, 36.0, 9, 18]])
        self.assertEqual(s.record_unsure(record([dict(x, spk=1) for x in segs]))[0]["parts"], [[33.0, 36.0, 9, 18]])
        segs[3]["text"] = "참석자 1: 🌱 새 화분이에요."          # 말한 사람을 나누지 않은 줄에 누가 적어 넣은 이름 (다른 줄에 그 사람이 있다)
        segs = segs[:3] + segs[3:5] + [dict(x, spk=1) for x in segs[5:]]
        self.assertEqual(s.record_unsure(record(segs))[0]["parts"], [[33.0, 36.0, 9, 18]])

    def test_very_short_pieces_are_not_looked_at(self):
        segs = [dict(x) for x in SEGS]
        segs[5] = seg(5, -4.0, "네, 네.")
        self.assertEqual(lines(record(segs)), [3, 7])

    def test_an_edited_line_is_done_and_no_other_takes_its_place(self):
        self.edit(self.rec["script"].replace("3번째 화분에", "셋째 꽃밭에"))
        self.assertEqual(lines(self.rec), [7])
        self.assertEqual((self.rec["segments"][3]["ok"], self.rec["segments"][3]["lp"]), (1, -1.2))
        self.edit(self.rec["script"].replace("셋째 꽃밭에", "3번째 화분에"))       # 도로 고쳐도 본 줄이다
        self.assertEqual(lines(self.rec), [7])
        self.edit(self.rec["script"].replace("7번째 화분에", "일곱째 화분에"))
        self.assertEqual(lines(self.rec), [])
        self.assertEqual([x.get("ok") for x in self.rec["segments"]].count(1), 2)

    def test_an_edit_that_leaves_little_does_not_bring_up_another(self):
        self.rec = record([dict(x, lp=-0.8) if k == 5 else x for k, x in enumerate(SEGS)])
        self.assertEqual(lines(self.rec), [3, 7])             # 5번 줄은 셋째로 흐릿하다
        self.edit(self.rec["script"].replace("3번째 화분에 물을 줬어요.", "네."))
        self.assertEqual(lines(self.rec), [7])

    def test_other_edits_leave_it(self):
        self.edit(self.rec["script"].replace("5번째 화분에", "다섯째 화분에") + "\n덧붙인 말.\n")
        self.assertEqual(lines(self.rec), [3, 7])
        self.edit("[00:00] 맨 앞에 더한 줄.\n\n" + self.rec["script"])
        self.assertEqual([(u["t"], u["line"]) for u in s.record_unsure(self.rec)], [(30, 8), (70, 16)])

    def test_joined_lines_take_the_lowest(self):
        a, b = "[00:20] 2번째 화분에 물을 줬어요.", "[00:30] 3번째 화분에 물을 줬어요."
        self.edit(self.rec["script"].replace(a + "\n\n" + b, a + b[7:]))
        got = s.record_unsure(self.rec)
        self.assertEqual([(u["t"], u["parts"]) for u in got], [(20, [[30.0, 36.0, 12, 24]]), (70, [[70.0, 76.0, 0, 12]])])

    def test_lines_that_are_gone_or_rewritten_have_no_mark(self):
        self.edit(self.rec["script"].replace("[00:30] 3번째 화분에 물을 줬어요.\n\n", ""))
        self.assertEqual(lines(self.rec), [7])
        self.edit(self.rec["script"].replace("[01:10] 7번째 화분에 물을 줬어요.", "[01:10] 전혀 다른\n\n이야기를 새로 적었어요."))
        self.assertEqual(lines(self.rec), [])

    def test_time_stamps_off_and_on(self):
        with_times = self.rec["script"]
        self.edit(s.to_text(self.rec["segments"]))
        self.assertEqual(lines(self.rec), [])                 # 어느 줄인지 화면이 알 수 없다 (책갈피와 같다)
        self.edit(self.rec["script"].replace("3번째 화분에", "셋째 화분에"))       # 그 동안에 고친 줄도 본 줄이다
        self.edit(s.to_text(self.rec["segments"], timestamps=True))
        self.assertNotEqual(self.rec["script"], with_times)
        self.assertEqual(lines(self.rec), [7])

    def test_two_lines_in_the_same_second(self):
        segs = [dict(x, spk=1) for x in SEGS]
        segs[3:4] = [dict(segs[3], start=30.1, end=30.5, text="맞아요 그래요.", spk=2, lp=-0.3), dict(segs[3], start=30.5, end=36)]
        rec = record(segs)
        got = s.record_unsure(rec)
        self.assertEqual([(u["t"], u["line"], u["parts"]) for u in got][0], (30, 8, [[30.5, 36.0, 0, 12]]))
        self.assertTrue(rec["script"].split("\n")[8].endswith("3번째 화분에 물을 줬어요."))

    def test_seen_lines(self):
        s.check_lines(self.rec, {"30.00-36.00": True, "1.00-2.00": True})
        self.assertEqual(lines(self.rec), [7])
        s.check_lines(self.rec, {"30.00-36.00": False})
        self.assertEqual(lines(self.rec), [3, 7])
        self.assertFalse(any("ok" in x for x in self.rec["segments"]))
        self.edit(self.rec["script"].replace("3번째 화분에", "셋째 화분에"))
        s.check_lines(self.rec, {"30.00-36.00": False})       # 그 뒤에 고친 줄은 본 줄이다
        self.assertEqual(lines(self.rec), [7])

    def test_key_with_negative_zero_and_no_end(self):
        k = s.sure_key({}, {"start": -0.0, "end": None})
        self.assertTrue(s.SURE_KEY_RE.match(k), k)

    def test_splitting_by_speaker_keeps_scores(self):
        segs = [{"start": 0.0, "end": 10.0, "text": "화분을 옮겨요. 물은 언제 주나요?", "lp": -0.7, "ok": 1}] + [seg(k, -0.25) for k in range(2, 6)]
        s.assign_speakers(segs, [(0, 5, 0), (5, 10, 1), (20, 60, 0)], merge_small=False)
        self.assertEqual([(x["text"], x["lp"], x.get("ok")) for x in segs[:2]], [("화분을 옮겨요.", -0.7, 1), ("물은 언제 주나요?", -0.7, 1)])
        segs = copy.deepcopy(SEGS)
        s.assign_speakers(segs, [(k * 10, k * 10 + 6, k % 2) for k in range(12)])
        self.assertEqual(lines(record(segs)), [3, 7])

    def test_file_of_a_record(self):
        s.check_lines(self.rec, {"70.00-76.00": True})
        self.rec["segments"][0]["lp"], self.rec["segments"][1]["lp"] = 5, -0.0
        out = json.loads(json.dumps(s.record_file(self.rec), ensure_ascii=False))
        back = s.read_record_file(out)
        self.assertEqual(lines(dict(back, id=RID)), [3])
        self.assertEqual(back["segments"][7]["ok"], 1)
        self.assertEqual([x["lp"] for x in back["segments"][:2]], [0.0, 0.0])
        for bad in (NAN, INF, "-1", None, True, {}):
            out["record"]["segments"][3]["lp"] = bad
            back = s.read_record_file(out)
            self.assertNotIn("lp", back["segments"][3], bad)
        out["record"]["segments"] = [{k: v for k, v in x.items() if k not in ("lp", "ok")} for x in out["record"]["segments"]]     # 예전 판이 만든 파일
        back = s.read_record_file(out)
        self.assertFalse(any("lp" in x or "ok" in x for x in back["segments"]))
        self.assertEqual(lines(dict(back, id=RID)), [])

    def test_nothing_changes_in_what_is_exported(self):
        plain = record([{k: v for k, v in x.items() if k != "lp"} for x in SEGS])
        for f in (lambda r: s.to_text(r["segments"]), lambda r: s.to_text(r["segments"], timestamps=True), lambda r: s.to_srt(r["segments"]), s.record_markdown, s.share_html):
            self.assertEqual(f(self.rec), f(plain))

        def docx(r):
            (TMP / "x.docx").write_bytes(s.record_docx(r, "script")[0])
            with zipfile.ZipFile(TMP / "x.docx") as z:
                return z.read("word/document.xml")
        self.assertEqual(docx(self.rec), docx(plain))

    def test_hundreds_of_lines_are_quick(self):
        rnd = random.Random(1)
        rec = record([seg(k, -0.2 - rnd.random()) for k in range(3000)])
        t0 = time.time()
        got = s.record_unsure(rec)
        self.assertEqual(len(got), s.UNSURE_MAX)
        self.assertEqual([u["t"] for u in got], sorted(u["t"] for u in got))
        self.assertLess(time.time() - t0, 3)


class Http(unittest.TestCase):
    """진짜 서버를 지나서."""
    @classmethod
    def setUpClass(cls):
        with socket.socket() as so:
            so.bind(("127.0.0.1", 0))
            port = so.getsockname()[1]
        cls.base = "http://127.0.0.1:%d" % port
        env = dict(os.environ, SORIGUL_FAKE_SPEAKERS="ready", SORIGUL_FAKE_LP="-0.3,-0.3,-1.4,-0.3,-0.3,-0.3,-0.3,-0.3,-0.3")
        cls.proc = subprocess.Popen([sys.executable, "-B", str(APP / "sorigul.py"), "--no-browser", "--port", str(port)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env)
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
        self.put(record(SEGS))

    def put(self, rec):
        (RECS / (RID + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")

    def disk(self, rid=RID):
        return json.loads((RECS / (rid + ".json")).read_text(encoding="utf-8"))

    def call(self, path, body=None, raw=None):
        data = raw if raw is not None else None if body is None else json.dumps(body).encode("utf-8")
        try:
            with urllib.request.urlopen(urllib.request.Request(self.base + path, data=data, method="GET" if data is None else "POST"), timeout=30) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def save(self, body, rid=RID):
        code, r = self.call("/api/record/save?id=" + rid, body)
        self.assertEqual(code, 200, r)
        return r

    def rec(self, rid=RID):
        return self.call("/api/record?id=" + rid)[1]

    def ts(self, view=None):
        return [u["t"] for u in (view or self.rec())["unsure"]]

    def test_checked(self):
        k3, k7 = [u["k"] for u in self.rec()["unsure"]]
        r = self.save({"checked": {k3: True}})
        self.assertEqual(self.ts(r), [70])
        self.assertEqual(self.ts(), [70])
        self.assertEqual(self.disk()["script"], record(SEGS)["script"])
        self.assertEqual(self.ts(self.save({"checked": {k3: False}})), [30, 70])
        self.assertEqual(self.ts(self.save({"checked": {k3: True, k7: True}})), [])
        self.assertEqual(self.ts(self.save({"checked": {k3: True}})), [])            # 또 와도 그대로
        self.assertNotIn("unsure", self.save({"memo": "딴 것"}))                      # 다른 것을 저장할 때는 말하지 않는다
        self.assertEqual(self.ts(), [])

    def test_the_answer_to_an_edit(self):
        r = self.save({"script": self.rec()["script"].replace("3번째", "셋째"), "known": {"script": [s.text_sig(self.rec()["script"])]}})
        self.assertEqual(self.ts(r), [70])
        n = record(SEGS)["script"].split("\n")
        r = self.save({"cuts": {"script": {"at": 14, "of": len(n), "was": [n[14]], "new": ["[01:10] 일곱째 화분은 옮겼어요."]}}})      # 닫히는 창이 보낸 바뀐 줄
        self.assertEqual(self.ts(r), [])

    def test_two_windows(self):
        """저마다 다른 줄을 확인하고, 낡은 글을 가진 창이 확인해도 다른 창의 글은 그대로다."""
        k3, k7 = [u["k"] for u in self.rec()["unsure"]]
        old = self.rec()["script"]
        self.save({"script": old.replace("5번째", "다섯째"), "known": {"script": [s.text_sig(old)]}})
        self.save({"checked": {k3: True}})
        self.save({"checked": {k7: True}, "script": old + "낡은 창의 글\n", "known": {"script": [s.text_sig(old)]}})      # 글은 넣지 않고 확인만 넣는다
        d = self.rec()
        self.assertIn("다섯째", d["script"])
        self.assertNotIn("낡은 창", d["script"])
        self.assertEqual(self.ts(d), [])

    def test_fixing_words_is_not_looking(self):
        code, r = self.call("/api/record/fix-apply", {"id": RID, "fixes": [{"from": "화분에", "to": "꽃밭에"}]})
        self.assertEqual((code, self.ts(r)), (200, [30, 70]))
        k3 = r["unsure"][0]["k"]
        self.assertEqual(self.ts(self.save({"checked": {k3: True}})), [70])
        code, r = self.call("/api/record/fix-undo", {"id": RID})
        self.assertEqual((code, self.ts(r)), (200, [70]))

    def test_speaker_names_and_lines(self):
        segs = [dict(x, spk=1 + k % 2) for k, x in enumerate(SEGS)]
        self.put(record(segs))
        code, r = self.call("/api/record/speaker-name?id=%s&n=2&name=%s" % (RID, urllib.parse.quote("이하늘")), {})
        self.assertEqual((code, self.ts(r)), (200, [30, 70]))
        line = r["unsure"][0]["line"]
        code, r = self.call("/api/record/line-speaker", {"id": RID, "line": line, "text": r["script"].split("\n")[line], "n": 1})
        self.assertEqual((code, self.ts(r)), (200, [30, 70]))
        code, r = self.call("/api/record/line-speaker/undo", {"id": RID})
        self.assertEqual((code, self.ts(r)), (200, [30, 70]))

    def test_wrong_shapes(self):
        before = (RECS / (RID + ".json")).read_bytes()
        for bad in ([], "x", 3, {"30.00-36.00": 1}, {"30": True}, {"../x": True}, {"30.00-36.00-ABC": True}, {"%d.00-%d.00" % (i, i): True for i in range(501)}):
            code, r = self.call("/api/record/save?id=" + RID, {"checked": bad, "memo": "함께 온 것"})
            self.assertEqual((code, r), (400, {"error": "저장할 내용이 올바르지 않아요."}), bad)
        self.assertEqual((RECS / (RID + ".json")).read_bytes(), before)

    def transcribe(self, query, raw=b""):
        code, r = self.call("/api/start?" + urllib.parse.urlencode(dict({"quality": "fast", "auto": "none"}, **query)), raw=raw)
        self.assertEqual(code, 200, r)
        for _ in range(400):
            job = self.call("/api/state")[1]["job"]
            if job and job["status"] in ("done", "error"):
                break
            time.sleep(0.1)
        self.assertEqual(job["status"], "done", job)
        self.call("/api/reset", {})
        return job

    def test_a_transcription_and_doing_it_again(self):
        p = TMP / "x.wav"
        with wave.open(str(p), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(8000)
            w.writeframes(b"\x10\x20" * (8000 * 45))
        job = self.transcribe({"name": "화분.wav"}, p.read_bytes())
        self.assertFalse(any("lp" in x for x in job["segments"]))              # 받아쓰는 동안의 화면에는 보내지 않는다
        rid = job["record_id"]
        d = self.disk(rid)
        self.assertEqual([x["lp"] for x in d["segments"][:4]], [-0.3, -0.3, -1.4, -0.3])
        first = self.rec(rid)["unsure"]
        self.assertEqual(len(first), 1)
        self.save({"checked": {first[0]["k"]: True}}, rid)
        self.transcribe({"again": rid})
        now = self.rec(rid)
        self.assertEqual([u["parts"] for u in now["unsure"]], [first[0]["parts"]])          # 새로 받아쓴 글은 아직 보지 않은 글이다
        self.assertNotEqual(now["unsure"][0]["k"], first[0]["k"])
        self.assertEqual(self.ts(self.save({"checked": {first[0]["k"]: True}}, rid)), self.ts(now))     # 앞의 글을 보던 창의 늦은 확인은 새 글에 들지 않는다
        self.assertEqual(self.ts(self.call("/api/record/again/undo?id=" + rid, {})[1]), [])             # 되돌리면 확인한 것도 돌아온다
        self.assertEqual(self.ts(self.call("/api/record/again/undo?id=" + rid, {})[1]), self.ts(now))
        self.assertEqual(self.ts(self.save({"checked": {now["unsure"][0]["k"]: True}}, rid)), [])

    def test_exports_and_file(self):
        def get(path):
            with urllib.request.urlopen(self.base + path + "id=" + RID, timeout=20) as r:
                return r.read()
        paths = ("/api/record/text?", "/api/record/text?ts=1&", "/api/record/srt?", "/api/record/export.md?", "/api/record/share.html?")
        with_scores = [get(p) for p in paths]
        file = get("/api/record/export?")
        code, r = self.call("/api/record/import", raw=file)
        self.assertEqual((code, self.ts(self.rec(r["id"]))), (200, [30, 70]))
        self.put(record([{k: v for k, v in x.items() if k != "lp"} for x in SEGS]))
        self.assertEqual([get(p) for p in paths], with_scores)
        self.assertEqual(self.rec()["unsure"], [])


class MeasuredEngine(unittest.TestCase):
    """눈금을 재 본 엔진(Cohere): UNSURE_LOW 보다 낮은 대목은 그 기록의 다른 줄과 견주지 않고도 확인할 곳이다."""

    def test_the_rule_with_a_known_scale(self):
        scores = [-0.05] * 100
        for i in range(0, 60, 2):           # 서른 줄이 흐릿하다: 열의 하나(열 줄)를 넘는다
            scores[i] = -0.5 - i * 0.001
        self.assertEqual(len(s.unsure_lines(scores)), 10)
        self.assertEqual(s.unsure_lines(scores, True), set(range(0, 60, 2)))
        above = [-0.05] * 70 + [-0.39 - i * 0.0001 for i in range(30)]                     # 눈금보다 조금 높은 줄이 서른: 견주는 규칙대로 열 줄만
        self.assertEqual(s.unsure_lines(above, True), s.unsure_lines(above))
        self.assertEqual(len(s.unsure_lines(above, True)), 10)
        self.assertEqual(s.unsure_lines([-0.05] * 99 + [s.UNSURE_LOW], True), {99})
        self.assertEqual(s.unsure_lines([], True), set())
        self.assertEqual(s.unsure_lines([None, NAN], True), set())

    def test_a_blurry_recording_is_not_marked_all_over(self):
        rnd = random.Random(3)
        scores = [-0.6 - rnd.random() for _ in range(200)]
        got = s.unsure_lines(scores, True)
        self.assertEqual(len(got), 100)                                                     # UNSURE_LOW_SHARE: 반까지만
        self.assertEqual(got, set(sorted(range(200), key=lambda i: (scores[i], i))[:100]))
        kept = s.UNSURE_LOW_SHARE
        try:
            s.UNSURE_LOW_SHARE = 0.07
            self.assertEqual(len(s.unsure_lines([-1.0] * 100, True)), 7)
        finally:
            s.UNSURE_LOW_SHARE = kept

    def test_only_for_the_measured_engine(self):
        segs = [seg(k, -0.5 if k % 2 == 0 and k < 20 else -0.05) for k in range(40)]       # 열 줄이 흐릿하다
        self.assertEqual(len(s.record_unsure(record(segs))), 4)                             # 엔진을 모르면 열의 하나까지
        self.assertEqual(len(s.record_unsure(record(segs, engine="whisper"))), 4)
        self.assertEqual(len(s.record_unsure(record(segs, engine="cloud"))), 4)
        self.assertEqual([u["t"] // 10 for u in s.record_unsure(record(segs, engine="cohere"))], list(range(0, 20, 2)))

    def test_within_a_line_only_the_blurry_sentences(self):
        # 한 줄에 문장 넷(말이 이어져 한 문단): 하나는 눈금 아래, 하나는 조금 흐릿, 둘은 또렷하다
        def line(k, lps):
            return [dict(seg(0, lp, "%d째 줄의 %d번 문장이에요." % (k, n)), start=k * 40.0 + n * 3, end=k * 40.0 + n * 3 + 2.9) for n, lp in enumerate(lps)]
        segs = line(0, [-0.05, -0.7, -0.3, -0.05]) + line(1, [-0.05, -0.06, -0.05, -0.05]) + line(2, [-0.35, -0.05, -0.05, -0.05]) + \
            sum((line(k, [-0.05] * 4) for k in range(3, 12)), [])
        got = s.record_unsure(record(segs, engine="cohere"))
        # -0.3 인 문장은 눈금 위라 밑줄이 없다. 2째 줄(-0.35)은 눈금 위지만 이 기록에서 눈에 띄게 낮아(열의 하나) 가장 흐릿한 문장만
        self.assertEqual([(u["t"], [p[:2] for p in u["parts"]]) for u in got], [(0, [[3.0, 5.9]]), (80, [[80.0, 82.9]])])
        plain = s.record_unsure(record(segs))                                                           # 엔진을 모르면: 그 기록 안에서 견준다 (열두 줄의 열의 하나는 둘)
        self.assertEqual([u["t"] for u in plain], [0, 80])
        self.assertEqual([p[:2] for p in plain[0]["parts"]], [[3.0, 5.9]])                               # 가장 덜 흐릿한 고른 줄(-0.35)보다 낮은 문장만

    def test_a_line_picked_by_comparison_shows_its_worst_sentence(self):
        def line(k, lps):
            return [dict(seg(0, lp, "%d째 줄의 %d번 문장이에요." % (k, n)), start=k * 40.0 + n * 3, end=k * 40.0 + n * 3 + 2.9) for n, lp in enumerate(lps)]
        segs = line(0, [-0.05, -0.3, -0.25, -0.05]) + sum((line(k, [-0.05] * 4) for k in range(1, 12)), [])
        got = s.record_unsure(record(segs, engine="cohere"))
        self.assertEqual([(u["t"], [p[:2] for p in u["parts"]]) for u in got], [(0, [[3.0, 5.9]])])      # 눈금 위지만 이 기록에서 혼자 낮다: 그 줄의 가장 흐릿한 문장만


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
