# -*- coding: utf-8 -*-
"""받아쓴 글에서 바로 뽑은 할 일(2026-12-25) 시험: 부탁의 글귀(prompt_todo), 답 읽기(todo_lines, todo_rows, due_in),
꼭 챙길 일 고르게 남기기(spread_key), 다듬기(make_direct_tasks), 그리고 긴 회의를 끝까지 돌렸을 때 어느 길로 가는지(run_ai_job).

진짜 AI는 쓰지 않는다 (ai_chat 을 바꿔 끼운다). 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_direct_tasks.py   (끝에 "RESULT: n passed, m failed")
"""
import os
import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-direct-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

PLAIN = {"title": "축제 준비", "segments": []}
SPK = {"title": "축제 준비", "segments": [{"start": 60, "end": 66, "text": "제가 상자를 주문할게요", "spk": 2},
                                       {"start": 90, "end": 95, "text": "포스터 색은 누가 정하죠", "spk": 1}]}


class Prompt(unittest.TestCase):
    def test_with_and_without_speakers(self):
        plain, spk = (s.prompt_todo(rec, "[01:00] 상자 이야기", 1, 3) for rec in (PLAIN, SPK))
        for p in (plain, spk):
            self.assertIn("\n\n[받아쓴 글]\n[01:00] 상자 이야기\n[받아쓴 글 끝]\n\n", p)
            self.assertLess(p.index("[받아쓴 글 끝]"), p.index("가장 중요한 것부터 최대 %d가지만" % s.AI_TODO_LINES))
            for want in ("'~하기'로 끝내세요", "(미정)이라고", "'없음'이라고만", "예: - " + s.TODO_EXAMPLE + " ("):
                self.assertIn(want, p)
        self.assertIn("줄마다 시각과 말한 사람이 붙어 있습니다", spk)
        self.assertIn("(참석자 9) [12:40]", spk)
        self.assertIn("줄마다 시각이 붙어 있습니다", plain)
        self.assertIn("맡은 사람의 이름을", plain)
        self.assertNotIn("참석자", plain)
        self.assertEqual((s.TODO_VER, s.AI_TODO_LINES, s.AI_TODO_TOKENS), ("2", 3, 240))

    def test_memo_is_not_shown_for_each_piece(self):
        """조각마다 읽히는 단계에는 [참고]를 넣지 않는다 (memo_text 위의 설명): 저장해 둔 할 일 메모는 [참고]를 고쳐도 다시 만들지 않는다."""
        for rec in (PLAIN, SPK):
            self.assertEqual(s.prompt_todo(dict(rec, memo="포스터가 가장 중요함"), "글", 1, 1), s.prompt_todo(rec, "글", 1, 1))


class Lines(unittest.TestCase):
    CHUNK = "[01:00] 참석자 2: 상자\n\n[01:30] 참석자 1: 포스터"

    def test_cap_star_and_shapes(self):
        reply = ("할 일은 다음과 같습니다.\n- 상자 서른 개를 주문하기 (참석자 2) [01:00]\n2. **포스터 색을 정하기** (미정) [01:30]\n"
                 "* 할 일: 축제 안내문 쓰기 (참석자 1).\n- 넷째 일은 넘쳐서 빼기 (참석자 1)")
        self.assertEqual(s.todo_lines(reply, self.CHUNK), [
            "- 할 일: ★ 상자 서른 개를 주문하기 (참석자 2) [01:00]", "- 할 일: 포스터 색을 정하기 (미정) [01:30]", "- 할 일: 축제 안내문 쓰기 (참석자 1)"])

    def test_example_talk_and_none_are_dropped(self):
        reply = "- %s (참석자 9) [12:40]\n- 상자 접는 방법 설명 (참석자 2) [01:00]\n- 없음\n- 포스터 붙이기 (참석자 1) [01:30]" % s.TODO_EXAMPLE
        self.assertEqual(s.todo_lines(reply, self.CHUNK), ["- 할 일: ★ 포스터 붙이기 (참석자 1) [01:30]"])     # 표시는 남긴 줄 가운데 첫 줄에
        for none in ("없음", "- 없음", "없음.", "", None):
            self.assertEqual(s.todo_lines(none, self.CHUNK), [])

    def test_stamps_not_in_the_piece_and_missing_owner(self):
        self.assertEqual(s.todo_lines("- 상자 주문하기 (참석자 2) [09:59]\n- 포스터 붙일 곳 알아보기 [01:30]", self.CHUNK),
                         ["- 할 일: ★ 상자 주문하기 (참석자 2)", "- 할 일: 포스터 붙일 곳 알아보기 [01:30]"])
        self.assertEqual(s.todo_lines("- 상자 주문하기 [09:59]"), ["- 할 일: ★ 상자 주문하기 [09:59]"])       # 견줄 글을 주지 않으면 그대로


class Rows(unittest.TestCase):
    def test_rows(self):
        self.assertEqual(s.todo_rows(["- ★ 금요일까지 상자 주문하기 (참석자 2) [01:00]", "- 포스터 색 정하기 (미정) [01:30]", "- 안내문 쓰기 (담당자 미정)",
                                      "- 무대 자리 재기 [1:02:03]", "- 하기 (참석자 1)"]), [
            ("참석자 2", "★ 금요일까지 상자 주문하기", "금요일", "[01:00]"), ("미정", "포스터 색 정하기", "", "[01:30]"),
            ("미정", "안내문 쓰기", "", ""), ("미정", "무대 자리 재기", "", "[1:02:03]")])       # 너무 짧은 줄은 뺀다
        self.assertEqual((s.todo_rows([]), s.todo_rows(None)), ([], []))

    def test_due_in(self):
        for what, due in (("금요일까지 상자 주문하기", "금요일"), ("다음 주 화요일까지 포스터 붙이기", "다음 주 화요일"), ("12월 20일까지 안내문 쓰기", "12월 20일"),
                          ("이번 주 안에 무대 자리 재기", "이번 주"), ("금요일 축제 상자 옮기기", ""), ("상자 20개 주문하기", ""), ("", ""), (None, "")):
            self.assertEqual(s.due_in(what), due, what)


class Spread(unittest.TestCase):
    def rows(self, n, stars):
        return [("참석자 1", ("★ " if i in stars else "") + "%d번 상자 옮기기" % i, "", "") for i in range(n)]

    def test_too_many_stars_are_spread_over_the_whole_list(self):
        rows = self.rows(40, set(range(0, 40, 2)))
        got = s.spread_key(rows)
        self.assertEqual([s.is_key(r[1]) for r in got], [True] * 12 + [False] * 28)
        at = [int(s.unkey(r[1]).split("번")[0]) for r in got[:12]]
        self.assertEqual((at, at[0]), (sorted(at), 0))
        self.assertGreaterEqual(at[-1], 34)
        self.assertLessEqual(max(b - a for a, b in zip(at, at[1:])), 4)
        self.assertEqual(sorted(s.unkey(r[1]) for r in got), sorted(s.unkey(r[1]) for r in rows))       # 빠진 일은 없다

    def test_few_stars_stay_and_go_first(self):
        got = s.spread_key(self.rows(13, {4, 9}))
        self.assertEqual([r[1] for r in got[:3]], ["★ 4번 상자 옮기기", "★ 9번 상자 옮기기", "0번 상자 옮기기"])

    def test_short_list_has_no_stars(self):
        self.assertEqual(s.spread_key(self.rows(12, {0, 5})), self.rows(12, set()))
        self.assertEqual(s.spread_key([]), [])


class Fake(unittest.TestCase):
    """ai_chat 과 AI 프로그램을 바꿔 끼운다. self.asked: [(부탁, 토큰 한도)]"""

    def setUp(self):
        self.real = {k: getattr(s, k) for k in ("ai_chat", "start_ollama", "model_present", "refresh_ai_status", "watch_ai_proc", "log")}
        self.asked, self.todo = [], None
        s.ai_chat = self.chat
        s.start_ollama, s.model_present = lambda: True, lambda *a: True
        s.refresh_ai_status, s.watch_ai_proc, s.log = lambda *a, **k: {"models": ["m"]}, lambda job: None, lambda *a: None

    def tearDown(self):
        for k, v in self.real.items():
            setattr(s, k, v)

    def tokens(self, *want):
        return [p for p, t in self.asked if t in want]

    def chat(self, job, prompt, max_tokens=0, live=True, turns=()):
        self.asked.append((prompt, max_tokens))
        if max_tokens == s.AI_OWNER_TOKENS:
            return "참석자 2"
        if max_tokens == s.AI_TODO_TOKENS:
            return self.todo(prompt.split("[받아쓴 글]\n")[1].split("\n[받아쓴 글 끝]")[0], len(self.tokens(s.AI_TODO_TOKENS)))
        if max_tokens in (s.AI_NOTE_TOKENS, s.AI_FAST_NOTE_TOKENS):
            n = len(self.tokens(max_tokens))
            return "- %d번 천막 값은 확인 필요 [00:15]\n- 천막은 파란색으로 하기로 함 [00:30]" % (n * 111)
        if max_tokens == s.AI_FOLLOW_TOKENS:
            return "참석자 1 | 천막 값 알아보기 | - | [00:15]"
        if max_tokens == s.AI_PART_TOKENS:
            return "## 천막\n- 파란색으로 하기로 함 [00:30]\n- 값을 두고 이야기함 [00:15]"
        if max_tokens == s.AI_TASK_TOKENS:
            return "참석자 1 | Order the boxes | - | [00:15]"
        return "- 천막을 고른다.\n- 상자를 산다.\n- 포스터를 붙인다."


class Direct(Fake):
    ROWS = [("미정", "★ 축제에 쓸 상자 서른 개를 주문하기", "", "[01:02]"), ("참석자 1", "안내문을 새로 쓰기", "금요일", "[01:30]"),
            ("참석자 1", "축제에 쓸 상자 서른 개 주문하기", "월요일", "[01:10]"), ("미정", "포스터 붙일 곳 알아보기", "", ""), ("미정", "무대 자리 재기", "", "[01:31]")]

    def run_rows(self, rec, rows):
        self.asked = []
        return s.make_direct_tasks(s.AiJob("x", ["tasks"], "m", "meeting", "ko"), rec, rows).splitlines()

    def test_merge_and_owner(self):
        got = self.run_rows(SPK, self.ROWS)
        # 거의 같은 상자 주문은 하나로 합쳐지며 맡은 사람과 기한을 옮겨 온다. 시각이 없는 일은 맡은 사람을 묻지 않는다
        self.assertEqual(got, ["참석자 1 | 축제에 쓸 상자 서른 개를 주문하기 | 월요일 | [01:02]", "참석자 1 | 안내문을 새로 쓰기 | 금요일 | [01:30]",
                               "참석자 2 | 무대 자리 재기 | - | [01:31]", "미정 | 포스터 붙일 곳 알아보기 | -"])
        self.assertEqual([t for _p, t in self.asked], [s.AI_OWNER_TOKENS])
        self.assertIn("이 부분에서 나온 할 일: 무대 자리 재기\n", self.asked[0][0])

    def test_no_question_without_speakers(self):
        self.assertIn("미정 | 무대 자리 재기 | - | [01:31]", self.run_rows(PLAIN, self.ROWS))
        self.assertEqual(self.asked, [])

    def test_key_tasks_are_not_asked_for(self):
        things = "상자 포스터 천막 풍선 무대 안내문 돗자리 조명 간식 이름표 현수막 음향 주차장 쓰레기통 우산".split()
        rows = [("미정", ("★ " if i % 3 == 0 else "") + t + " 챙기기", "", "[01:0%d]" % (i % 10)) for i, t in enumerate(things)]
        got = s.task_rows("\n".join(self.run_rows(SPK, rows)))
        self.assertEqual({t for _p, t in self.asked}, {s.AI_OWNER_TOKENS})
        self.assertFalse(any(s.KEY_MARK in p for p, _t in self.asked))
        self.assertEqual([r[1] for r in got[:5]], ["★ %s 챙기기" % t for t in things[::3]])
        self.assertEqual((len(got), len([r for r in got if s.is_key(r[1])])), (15, 5))

    def test_nothing_left(self):
        self.assertEqual(self.run_rows(SPK, []), ["없음"])


SCRIPT = "\n\n".join("[%02d:%02d] 참석자 %d: 축제에 쓸 %d번 천막과 상자 이야기를 나누었습니다. %s" % (
    i // 4, i % 4 * 15, i % 2 + 1, i, "포스터 붙일 자리도 함께 보았습니다. " * 3) for i in range(130))
WHATS = ("상자 서른 개를 주문하기", "포스터 붙일 자리 정하기", "안내문 새로 쓰기", "무대 조명 빌리기", "간식 값 알아보기", "주차장 줄 긋기", "풍선 색 고르기", "이름표 만들기")


class Job(Fake):
    def make(self, todo, lang="ko", kinds=("summary", "minutes", "tasks")):
        self.asked, self.todo = [], todo
        shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
        s.RECORDS_DIR.mkdir(parents=True)
        rid = "20261225-101010-abcdef"
        s.save_record({"id": rid, "title": "축제 준비", "title_by": "user", "filename": "축제.m4a", "created": time.time(), "date": "2026-12-25", "people": "",
                       "duration": 2000, "script": SCRIPT, "docs": {}, "folder": "", "star": False, "memo": "", "audio": "",
                       "segments": [{"start": i * 15, "end": i * 15 + 14, "text": "축제 이야기 %d" % i, "spk": i % 2 + 1} for i in range(130)]})
        job = s.AiJob(rid, list(kinds), "m", "meeting", lang)
        s.run_ai_job(job)
        self.assertEqual((job.status, job.error), ("done", ""))
        rec = s.load_record(rid)
        self.chunks = len(self.tokens(s.AI_NOTE_TOKENS, s.AI_FAST_NOTE_TOKENS))
        self.assertGreaterEqual(self.chunks, 3)
        self.assertEqual(len(self.tokens(s.AI_TODO_TOKENS)), self.chunks)       # 메모에 챙길 일이 있어도 조각마다 한 번
        self.assertGreaterEqual(len(s.follow_lines(rec["notes"]["text"])), s.AI_FOLLOW_MIN)
        return rec, {k: d["text"] for k, d in rec["docs"].items()}

    @staticmethod
    def two(chunk, n):
        at = s.STAMP_RE.findall(chunk)
        return "- %s (참석자 1) %s\n- 금요일까지 %s (미정) %s" % (WHATS[2 * n - 2], at[0], WHATS[2 * n - 1], at[-1])

    def test_tasks_come_from_the_direct_rows(self):
        rec, docs = self.make(self.two)
        rows = s.task_rows(docs["tasks"])
        self.assertEqual(sorted(r[1] for r in rows), sorted(("금요일까지 " if i % 2 else "") + w for i, w in enumerate(WHATS[:2 * self.chunks])))
        self.assertEqual({(r[0], r[2]) for r in rows}, {("참석자 1", ""), ("참석자 2", "금요일")})
        self.assertEqual(len(self.tokens(s.AI_OWNER_TOKENS)), self.chunks)
        self.assertEqual(self.tokens(s.AI_FOLLOW_TOKENS, s.AI_KEY_TOKENS, s.AI_TASK_TOKENS), [])
        for _who, what, _due, _at in rows:
            self.assertIn(what, docs["summary"])
            self.assertIn(what, docs["minutes"])
        self.assertNotIn("천막 값 알아보기", "".join(docs.values()))

    def test_fewer_than_three_rows_use_the_follow_lines(self):
        _rec, docs = self.make(lambda chunk, n: self.two(chunk, n) if n == 1 else "없음")
        self.assertEqual(docs["tasks"], "참석자 1 | 천막 값 알아보기 | - | [00:15]")
        self.assertTrue(self.tokens(s.AI_FOLLOW_TOKENS))
        self.assertEqual(self.tokens(s.AI_TASK_TOKENS), [])

    def test_other_language_does_not_copy_the_direct_rows(self):
        rec, docs = self.make(self.two, "en")
        self.assertIn(WHATS[0], rec["todo_notes"]["text"])
        self.assertTrue(self.tokens(s.AI_FOLLOW_TOKENS))                 # 메모의 챙길 일을 AI가 그 언어로 옮겨 적게 한다
        self.assertTrue(all("[쓰는 언어]" in p for p in self.tokens(s.AI_FOLLOW_TOKENS)))
        self.assertFalse([w for w in WHATS if w in "".join(docs.values())])


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
