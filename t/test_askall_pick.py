# -*- coding: utf-8 -*-
"""모든 기록에 묻기에서 읽힐 기록 고르기 시험: 겹치는 글자가 없어도 놓치지 않아야 하는 기록들.
질문과 다른 언어로 적힌 기록, 제목·사람·날짜·수로 찾는 기록, 그리고 좁은 범위(고른 기록, 폴더, 사람)의 기록 모두.
겹치는 글자로 고르는 것과 부탁의 모양은 t/test_askall.py 가 본다.

진짜 AI는 쓰지 않는다 (부탁을 가로채어 본다). 시험에 쓰는 글과 이름은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_askall_pick.py   (끝에 "RESULT: n passed, m failed")
"""
import datetime
import json
import os
import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-pick-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

TODAY = datetime.date.today()
EN = "\n\n".join("[%s] Speaker 1: " % s.fmt_stamp(i * 60) + t for i, t in enumerate((
    "Good morning everyone, let us start with the garden fair and the weather for the weekend.",
    "The stalls will stand in two rows again, and the flower pots go near the entrance.",
    "We agreed on a price of 2,500 per pot, and nobody wanted to go lower than that.",
    "Volunteers meet at the gate at nine and bring their own gloves and buckets.",
    "If it rains the whole event moves into the gym, so we need the key from the office.",
    "That is all for today, thank you for coming and see you on Saturday morning.")))
JA = "\n\n".join("[%s] 話者1: " % s.fmt_stamp(i * 60) + t for i, t in enumerate((
    "おはようございます。今日は春の植木市の準備について話します。", "値段は一つ二千五百円に決めました。安くはしません。", "雨のときは体育館に移します。鍵は事務所で借ります。")))
KO = "[00:05] 강아지와 공원을 걸었어요.\n\n[00:40] 벤치에서 잠깐 쉬었어요."


def rid(day, n, sec=0):
    return "%s-0900%02d-%06x" % ((TODAY - datetime.timedelta(days=day)).strftime("%Y%m%d"), sec, n)


def write(day, n, title, script, **extra):
    r = rid(day, n)
    d = (TODAY - datetime.timedelta(days=day)).isoformat()
    s.save_record(dict({"id": r, "title": title, "filename": "가.m4a", "created": time.time() - day * 86400, "date": d, "people": "",
                        "duration": 360, "script": script, "segments": [], "docs": {}}, **extra))
    return r


class Case(unittest.TestCase):
    def setUp(self):
        shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
        s.save_folders(["장터"])

    def ask(self, q, after=None, **body):
        """화면이 묻는 것과 같은 길로 묻고 (AI에게 간 부탁, 답이 읽은 기록 [{"rid", ...}]) 을 돌려준다. 부탁이 가지 않았으면 None."""
        sent, keep = [], {k: getattr(s, k) for k in ("ready_ai", "ai_chat")}
        s.ready_ai, s.ai_chat = lambda job: None, lambda job, prompt, **kw: sent.append(prompt) or "답이에요. [기록 1 00:00]"
        try:
            scope, rids = s.askall_scope(body)
            job = s.AskAllJob(q, "m", scope, rids, after, [after] if after else ())
            s.run_askall_job(job)
        finally:
            for k, v in keep.items():
                setattr(s, k, v)
        self.assertEqual(job.status, "done", job.error)
        got = s.load_askall()[0]["sources"]
        self.assertEqual(bool(sent), bool(got))
        if sent:
            part = sent[0].split("[뽑은 부분]\n", 1)[1].split("\n[뽑은 부분 끝]", 1)[0]
            self.assertLessEqual(len(part), s.ASK_BUDGET)
            self.assertLessEqual(len(sent[0]), s.AI_DIRECT_MAX)
            self.assertEqual([x["n"] for x in got], list(range(1, len(got) + 1)))
        return (sent[0] if sent else None), got

    def rids(self, q, **body):
        return [x["rid"] for x in self.ask(q, **body)[1]]


class Languages(Case):
    def test_korean_question_finds_a_record_in_another_language(self):
        en = write(1, 1, "녹음", EN)
        for i in range(8):
            write(2 + i, 100 + i, "산책", KO)
        p, got = self.ask("화분은 얼마에 팔기로 했어요?")
        self.assertEqual([x["rid"] for x in got], [en])                     # 한국어 기록에는 정말 없는 내용이라 고르지 않는다
        self.assertIn("a price of 2,500 per pot", p)
        ja = write(0, 2, "녹음", JA)
        self.assertEqual(self.rids("비가 오면 어떻게 하나요?")[:2], [ja, en])         # 견줄 말이 없으면 새 기록부터

    def test_what_is_already_written_in_korean_points_at_the_place(self):
        """AI가 한국어로 써 둔 요약의 시각 표시, 한국어 번역본: 새로 옮기지 않고 있는 글만 쓴다."""
        long = EN + "".join("\n\n[%s] Speaker 1: " % s.fmt_stamp(600 + i * 60) + "Then we talked about the parking lot and the signs for a while. " * 4 for i in range(20))
        sums = write(9, 1, "녹음", long, docs={"summary": {"text": "## 정한 것\n- 비가 오면 체육관으로 옮긴다 [04:00]"}})
        tran = write(8, 2, "녹음", long, trans={"script": {"lang": "ko", "text": "[00:00] 화자 1: 좋은 아침이에요.\n\n[03:00] 화자 1: 봉사자는 장갑을 가져와요."}})
        for i in range(6):
            write(i, 100 + i, "녹음", EN.replace("rains", "snows").replace("gloves", "hats"))
        p, got = self.ask("비가 오면 체육관으로 옮기나요?")
        self.assertEqual(got[0]["rid"], sums)
        self.assertIn("If it rains the whole event moves into the gym", p)
        p, got = self.ask("봉사자는 장갑을 가져오나요?")
        self.assertEqual(got[0]["rid"], tran)
        self.assertIn("bring their own gloves", p)

    def test_good_matches_keep_most_of_the_room(self):
        """맞는 한국어 기록이 있으면 다른 언어의 기록은 새것 둘까지만 곁들인다."""
        ko = write(5, 1, "회의", "\n\n".join("[%s] 화분 값은 이천오백 원으로 정했어요. " % s.fmt_stamp(i * 60) + "그 까닭도 이야기했어요. " * 10 for i in range(6)))
        for i in range(5):
            write(i, 10 + i, "녹음", EN)
        p, got = self.ask("화분 값은 얼마로 정했어요?")
        self.assertEqual(got[0]["rid"], ko)
        self.assertGreaterEqual(p.count("화분 값은 이천오백"), 3)
        self.assertLessEqual(len(got), 1 + s.ASKALL_BLIND)

    def test_question_in_english_about_korean_records(self):
        ko = write(1, 1, "산책", KO + "\n\n[01:00] 집에 돌아와서 밥을 주고 물도 갈아 주었어요.")
        self.assertEqual(self.rids("Where did they go for a walk with the dog?"), [ko])
        self.assertEqual(self.rids("Zebra Quokka"), [])                      # 한두 낱말은 그 말을 찾는 것이다

    def test_same_language_and_nothing_in_common_is_still_not_found(self):
        write(1, 1, "산책", KO)
        p, got = self.ask("환율 전망은요?")
        self.assertEqual((p, got, s.load_askall()[0]["a"]), (None, [], s.ASKALL_NOT_FOUND))


class RecordWords(Case):
    def setUp(self):
        Case.setUp(self)
        for i in range(9):
            write(40 + i, 100 + i, "산책 %d" % i, KO)

    def test_title(self):
        a = write(60, 1, "달빛보드 킥오프", "[00:05] 일정을 함께 보고 순서를 맞췄어요.\n\n[00:40] 다음에 또 모여요.")
        self.assertEqual(self.rids("달빛보드는 어떻게 됐어요?"), [a])
        b = write(70, 2, "달빛보드 자료", EN)                                  # 언어가 달라도 제목이 맞으면 앞선다
        self.assertEqual(set(self.rids("달빛보드는 어떻게 됐어요?")), {a, b})

    def test_a_word_in_most_titles_says_nothing(self):
        write(60, 1, "회의", "[00:05] 순서를 맞췄어요.")
        self.assertEqual(self.rids("산책로 공사비 견적은요?"), [])                # '산책'은 거의 모든 제목에 있다

    def test_people(self):
        a = write(60, 1, "기록", KO, people="한이슬, 도담")
        b = write(61, 2, "기록", KO, segments=[{"start": 0, "end": 1, "text": "가", "spk": 1}], spk_names={"1": "나래울"})
        self.assertEqual(self.rids("이슬 님은 무슨 이야기를 했어요?"), [a])
        self.assertEqual(self.rids("나래울 님은요?"), [b])

    def test_date_words(self):
        y, w, old = write(1, 1, "기록", KO), write(TODAY.weekday() + 5, 2, "기록", KO), write(200, 3, "기록", KO)
        self.assertEqual(self.rids("어제 뭐 했어요?"), [y])
        self.assertIn(w, self.rids("지난주에는요?"))
        d = TODAY - datetime.timedelta(days=200)
        self.assertEqual(self.rids("%d월 %d일에는요?" % (d.month, d.day)), [old])
        self.assertEqual(self.rids("%d년 %d월 %d일에는요?" % (d.year, d.month, d.day)), [old])
        self.assertEqual(self.rids("요즘 뭐 하고 지냈어요?")[0], y)

    def test_numbers(self):
        a = write(60, 1, "기록", EN)
        write(1, 2, "기록", EN.replace("2,500", "3,100"))
        write(2, 3, "기록", EN.replace("2,500", "900"))
        p, got = self.ask("2500원짜리는 뭐였어요?")
        self.assertEqual(got[0]["rid"], a)
        self.assertIn("2,500 per pot", p)


class Narrow(Case):
    def test_every_chosen_record_is_read(self):
        ids = [write(i, i, "기록 %d" % i, KO if i % 2 else EN) for i in range(6)]
        for q in ("환율 전망은요?", "공원에서 뭐 했어요?"):
            self.assertEqual(set(self.rids(q, ids=ids)), set(ids), q)

    def test_twelve_long_records_fit(self):
        long = "\n\n".join("[%s] 참석자 1: " % s.fmt_stamp(i * 30) + "창문을 열고 잠깐 쉬었어요. " * 12 for i in range(60))
        ids = [write(i, i, "아주 긴 제목 " * 12, long) for i in range(s.ASKALL_SEATS)]
        p, got = self.ask("환율 전망은요?", ids=ids)
        self.assertEqual({x["rid"] for x in got}, set(ids))
        self.assertIn("[기록 12 00:00] 참석자 1: 창문을", p)

    def test_the_matching_one_gets_the_most(self):
        hit = write(5, 1, "회의", "\n\n".join("[%s] 화분 값은 이천오백 원으로 정했어요. " % s.fmt_stamp(i * 60) + "그 까닭도 이야기했어요. " * 15 for i in range(6)))
        ids = [hit] + [write(i, 10 + i, "산책", KO + "\n\n[02:00] " + "천천히 걸었어요. " * 60) for i in range(4)]
        p, got = self.ask("화분 값은 얼마로 정했어요?", ids=ids)
        self.assertEqual((got[0]["rid"], {x["rid"] for x in got}), (hit, set(ids)))
        self.assertGreaterEqual(p.count("화분 값은 이천오백"), 3)

    def test_folder_and_person(self):
        a, b = write(1, 1, "가", KO, folder="장터"), write(2, 2, "나", EN, folder="장터")
        c = write(3, 3, "다", KO, people="한이슬")
        write(0, 4, "라", KO)
        self.assertEqual(set(self.rids("환율 전망은요?", folder="장터")), {a, b})
        who = s.save_person({"name": "한이슬"})
        self.assertEqual(self.rids("환율 전망은요?", person=who["id"]), [c])

    def test_one_long_record_is_read_from_end_to_end(self):
        a = write(1, 1, "기록", "\n\n".join("[%s] Speaker 1: " % s.fmt_stamp(i * 60) + "We walked along the river and talked about the garden. " * 6 for i in range(40)))
        got = self.ask("무슨 이야기를 했어요?", ids=[a])[1][0]
        self.assertGreaterEqual(len(got["spans"]), 4)
        self.assertGreater(got["spans"][-1][0], 1200)

    def test_the_place_of_the_earlier_answer_stays(self):
        """이어서 물을 때: 겹치는 말이 없어도, 고르게 벌려 뽑은 곳보다 앞의 답이 읽은 곳이 먼저다."""
        a = write(1, 1, "기록", "\n\n".join("[%s] 창문을 열고 잠깐 쉬었어요. " % s.fmt_stamp(i * 60) * 8 for i in range(40)), folder="장터")
        for i in range(8):
            write(2 + i, 10 + i, "기록", KO, folder="장터")
        prev = {"id": "p1", "thread": "p1", "q": "Quokka?", "a": "쉬었어요. [기록 1 17:00]", "sources": [{"n": 1, "rid": a, "title": "기록", "date": "", "spans": [[1020, 1080]]}]}
        got = {x["rid"]: x for x in self.ask("환율 전망은요?", prev, folder="장터")[1]}
        self.assertEqual(len(got), 9)
        self.assertIn(1020, [x[0] for x in got[a]["spans"]])

    def test_a_folder_larger_than_the_room(self):
        """다 읽힐 수 없으면 맞는 것부터, 그다음은 새것부터."""
        ids = [write(i, i, "산책", KO, folder="장터") for i in range(30)]
        hit = write(50, 99, "산책", KO + "\n\n[01:00] 환율 이야기도 했어요.", folder="장터")
        got = self.rids("환율 이야기는요?", folder="장터")
        self.assertEqual((got[0], len(got)), (hit, s.ASKALL_RECS))
        self.assertEqual(self.rids("잔디깎이는요?", folder="장터"), ids[:s.ASKALL_RECS])

    def test_empty_records_are_skipped(self):
        a, b = write(1, 1, "가", KO), write(2, 2, "나", "")
        self.assertEqual(self.rids("환율 전망은요?", ids=[a, b]), [a])
        self.assertEqual(self.ask("환율 전망은요?", ids=[b]), (None, []))


class Days(unittest.TestCase):
    def test_words(self):
        d = datetime.date
        for q, want in (("어제 회의", [(d(2026, 12, 25),) * 2]), ("그저께요", [(d(2026, 12, 24),) * 2]), ("엊그제 한 말", [(d(2026, 12, 24), d(2026, 12, 25))]),
                        ("지난주 회의", [(d(2026, 12, 14), d(2026, 12, 20))]), ("이번 주에", [(d(2026, 12, 21), d(2026, 12, 27))]),
                        ("지난 주말에", [(d(2026, 12, 14), d(2026, 12, 20))]), ("지난주 수요일", [(d(2026, 12, 16),) * 2]), ("수요일 회의", [(d(2026, 12, 23),) * 2]),
                        ("지난달에", [(d(2026, 11, 1), d(2026, 11, 30))]), ("작년에", [(d(2025, 1, 1), d(2025, 12, 31))]),
                        ("12월 18일 회의", [(d(2026, 12, 18),) * 2]), ("12월 30일 회의", [(d(2025, 12, 30),) * 2]), ("3월 회의", [(d(2026, 3, 1), d(2026, 3, 31))]),
                        ("2025년 2월", [(d(2025, 2, 1), d(2025, 2, 28))]), ("2026-12-18", [(d(2026, 12, 18),) * 2]), ("12/18", [(d(2026, 12, 18),) * 2]),
                        ("3일 전", [(d(2026, 12, 23),) * 2]), ("2주 전", [(d(2026, 12, 9), d(2026, 12, 15))]), ("한 달 전, 2달 전", [(d(2026, 10, 1), d(2026, 10, 31))]),
                        ("2월 30일", []), ("3개월 안에", []), ("견적서는 언제 보내요?", []), ("내일 뭐 해요?", []), ("3주년 행사", []), ("", [])):
            self.assertEqual(s.ask_days(q, d(2026, 12, 26)), want, q)

    def test_numbers(self):
        self.assertEqual(s.ask_numbers("2,500원, 3.5%, 12개"), {"#2500", "#3.5", "#12"})


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
