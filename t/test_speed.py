# -*- coding: utf-8 -*-
"""요약 빨리 만들기(1.4.1) 시험: 군말 덜어내기, 프롬프트 차례, 기본 모델 고르기, '빠르게/꼼꼼하게' 설정,
남은 시간과 CPU/그래픽 카드 표시, 자료 파일에서 글 읽기(/api/doc/text).

진짜 AI는 쓰지 않는다 (stub/fake_ollama.py). 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_speed.py   (끝에 "RESULT: n passed, m failed")
"""
import io
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-speed-"))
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

AUDIO = (ROOT / "t" / "녹음_테스트.m4a").read_bytes()


def free_port():
    k = socket.socket()
    k.bind(("127.0.0.1", 0))
    p = k.getsockname()[1]
    k.close()
    return p


def long_script(paras=100):
    """지어낸 회의 글. 문단마다 군말과 맞장구가 섞여 있다. 4000자를 넘겨서 '조각으로 나눠 읽기'로 간다."""
    out = []
    for i in range(paras):
        out.append("[%02d:%02d] 참석자 %d: 어 그러니까 이번 주 견적서는 이제 금요일까지 다시 보내기로 했습니다. 네. 맞아요. "
                   "음 그리고 회의실 예약은 약간 서둘러서 %d번 방으로 잡아 두겠습니다. 그냥 발표 자료도 같이 검토하면 좋겠습니다."
                   % (i // 2, (i % 2) * 30, i % 3 + 1, i + 1))
    return "\n\n".join(out)


class Condense(unittest.TestCase):
    def test_drops_fillers_and_nods_but_keeps_heads(self):
        src = ("[00:00] 김민지: 어 그러니까 견적서는 이제 금요일까지 보내겠습니다. 네. 맞아요.\n\n"
               "[00:30] 참석자 2: 네.\n\n"
               "[01:00] 박준호: 음, 회의실은 제가 약간 일찍 잡아 둘게요. 회의실은 제가 약간 일찍 잡아 둘게요.")
        out = s.condense_script(src)
        self.assertEqual(out, "[00:00] 김민지: 견적서는 금요일까지 보내겠습니다.\n\n[01:00] 박준호: 회의실은 제가 일찍 잡아 둘게요.")

    def test_keeps_numbers_and_words_that_only_look_like_fillers(self):
        # 숫자가 든 문장은 그대로. 낱말 안에 든 '어', '이제', '막'은 건드리지 않는다.
        src = "[00:00] 어 3월 2일까지 이제 5개 보냅니다. 어제 받은 이제품은 막대 모양이고 아이디어 회의 때 음악을 틀었습니다."
        out = s.condense_script(src)
        self.assertIn("어 3월 2일까지 이제 5개 보냅니다.", out)
        for word in ("어제", "이제품은", "막대", "아이디어", "음악을"):
            self.assertIn(word, out)

    def test_plain_text_without_marks_and_empty(self):
        self.assertEqual(s.condense_script("어 그냥 해 보겠습니다.\n\n\n네."), "해 보겠습니다.")
        self.assertEqual(s.condense_script(""), "")
        self.assertEqual(s.condense_script(None), "")

    def test_gets_shorter_on_a_long_talk(self):
        src = long_script()
        out = s.condense_script(src)
        self.assertLess(len(out), len(src) * 0.9)
        self.assertEqual(out.count("\n\n"), src.count("\n\n"))       # 문단 수는 그대로
        self.assertEqual(out.count("금요일까지"), src.count("금요일까지"))


class Prompts(unittest.TestCase):
    REC = {"title": "회의", "segments": []}

    def test_notes_prompt_keeps_the_same_start_for_every_piece(self):
        a = s.prompt_notes(self.REC, "첫 조각", 1, 12, True)
        b = s.prompt_notes(self.REC, "둘째 조각", 2, 12, True)
        same = os.path.commonprefix([a, b])
        self.assertIn("아래는 받아쓴 글의 일부(", same)                # 바뀌는 것(차례와 글)은 맨 뒤에만 있다
        self.assertTrue(a.endswith("(1/12)입니다.\n[받아쓴 글]\n첫 조각"))
        self.assertIn("10줄 안쪽", a)
        full = s.prompt_notes(self.REC, "첫 조각", 1, 12)
        self.assertNotIn("10줄 안쪽", full)
        self.assertIn("빠짐없이", full)

    def test_doc_prompts_share_the_source_part(self):
        heads = set()
        for kind in s.DOC_KINDS:
            p = s.prompt_doc(kind, self.REC, "- 메모 한 줄 [00:10]", "메모")
            head, ask = p.split("[메모 끝]")
            heads.add(head)
            self.assertIn("[메모]\n- 메모 한 줄 [00:10]\n", head)
            self.assertIn("위 [메모]", ask)
        self.assertEqual(len(heads), 1)

    def test_tasks_are_asked_for_in_a_pass_of_their_own(self):
        # 메모와 할 일을 한꺼번에 적게 하면 작은 모델이 둘 중 하나를 놓친다: 메모 글귀에는 할 일 이야기가 없고, 따로 한 번 더 읽힌다
        memo = s.prompt_notes(self.REC, "글", 1, 2, True)
        self.assertNotIn("할 일", memo)
        self.assertIn("중요한 것을 10줄 안쪽으로", memo)
        self.assertNotIn("10줄 안쪽", s.prompt_notes(self.REC, "글", 1, 2))
        plain = s.prompt_todo(self.REC, "글", 1, 2)
        self.assertIn("줄마다 '- '로 시작", plain)
        self.assertIn("가장 중요한 것부터 최대 %d가지만" % s.AI_TODO_LINES, plain)
        self.assertIn("'없음'이라고만", plain)
        self.assertIn("\n\n[받아쓴 글]\n글\n[받아쓴 글 끝]\n\n", plain)      # 글이 먼저, 부탁은 그 뒤에
        self.assertLess(plain.index("[받아쓴 글 끝]"), plain.index("최대 %d가지만" % s.AI_TODO_LINES))
        self.assertNotIn("말한 사람이 붙어", plain)                    # 말한 사람을 나누지 않은 기록
        with_spk = {"title": "회의", "segments": [{"start": 0, "end": 1, "text": "가", "spk": 1}]}
        self.assertIn("시각과 말한 사람이 붙어", s.prompt_todo(with_spk, "글", 1, 2))
        self.assertIn("참석자 2' 같은 표시", s.prompt_doc("tasks", with_spk, "글", "받아쓴 글"))

    def test_task_lines_are_picked_out_of_the_notes(self):
        notes = "(1/2)\n- 포장은 초록색 상자로 정함 [01:40]\n- 할 일: 참석자 2가 내일까지 인쇄소에 수량 확인하기 [01:02]\n" \
                "- - 할 일: 참석자 3 금요일까지 문구 고쳐 보내기 [01:25]\n\n(2/2)\n- **할 일**: 미정, 공지문 쓰기\n- 할 일은 없었음\n- 할 일: -"
        self.assertEqual(s.task_lines(notes), [
            "- 참석자 2가 내일까지 인쇄소에 수량 확인하기 [01:02]",
            "- 참석자 3 금요일까지 문구 고쳐 보내기 [01:25]",
            "- 미정, 공지문 쓰기"])
        src, label = s.doc_source("tasks", notes, "메모")
        self.assertEqual(label, "할 일 메모")
        self.assertNotIn("초록색", src)
        self.assertEqual(s.doc_source("summary", notes, "메모"), (notes, "메모"))      # 요약과 회의록은 메모를 그대로 읽는다
        self.assertEqual(s.doc_source("tasks", "- 메모만 있음", "메모"), ("- 메모만 있음", "메모"))
        self.assertEqual(s.doc_source("tasks", notes, "받아쓴 글"), (notes, "받아쓴 글"))
        p = s.prompt_doc("tasks", self.REC, src, label)
        self.assertIn("위 [할 일 메모]를 읽고", p)
        self.assertIn("같은 일은 하나로 합치고", p)
        self.assertIn("담당자 | 할 일 | 기한 | 시각", p)
        self.assertIn("위 [받아쓴 글]을 읽고", s.prompt_doc("tasks", self.REC, "글", "받아쓴 글"))

    def test_old_notes_are_not_reused_after_the_notes_change(self):
        import inspect
        self.assertIn('"\\nnotes" + NOTES_VER', inspect.getsource(s.run_ai_job))


class ShrinkKeepsTasks(unittest.TestCase):
    def test_task_lines_are_set_aside_and_talk_goes_back_to_plain_notes(self):
        body, todo = s.split_task_notes("(1/2)\n- 상자 크기를 줄이기로 함 [00:40]\n- 할 일: 참석자 3이 견본 주문하기 [02:05]\n"
                                        "- 할 일: 참석자 2가 배송 방식 설명 [03:00]")
        self.assertEqual(body, "(1/2)\n- 상자 크기를 줄이기로 함 [00:40]\n- 참석자 2가 배송 방식 설명 [03:00]")
        self.assertEqual(todo, "- 할 일: 참석자 3이 견본 주문하기 [02:05]")

    def test_long_notes_are_kept_whole_with_the_task_lines_at_the_end(self):
        class Job:
            speed, kinds, model = "fast", ["tasks"], "m"
            def set(self, **kw): pass
        asked = []
        def fake_chat(job, prompt, max_tokens=0, live=True):
            asked.append(prompt)
            return "- 긴 메모 %d " % len(asked) + "가" * 900 + "\n- 할 일: 참석자 3이 견본 %d 주문하기 [02:05]" % len(asked)
        old = s.ai_chat
        s.ai_chat = fake_chat
        try:
            notes = s.make_notes(Job(), {"title": "회의"}, ("[00:10] 참석자 1: 말 " + "나" * 400 + "\n\n") * 60)
        finally:
            s.ai_chat = old
        self.assertFalse(any("절반 길이로" in p for p in asked))          # 메모를 반으로 줄이는 단계는 없다
        self.assertEqual(len(s.task_lines(notes)), len(asked))
        self.assertEqual(notes.count("- 긴 메모"), len(asked))           # 조각마다 뽑은 메모가 그대로 남는다
        self.assertTrue(notes.rstrip().splitlines()[-1].startswith("- 할 일:"))

    def test_lines_that_only_name_a_topic_are_thinned_out(self):
        self.assertTrue(s.is_vague("포장 방식에 대해 논의함 [03:10]"))
        self.assertTrue(s.is_vague("배송 일정 관련 이야기를 나눔"))
        self.assertFalse(s.is_vague("상자 크기를 20% 줄이는 방안을 검토함 [04:00]"))
        self.assertFalse(s.is_vague("견본을 먼저 받아 본 뒤 큰 상자와 작은 상자 가운데 고르자는 의견을 공유함"))
        self.assertFalse(s.is_vague("상자 크기를 줄이기로 함 [00:40]"))
        topics = [{"title": "포장", "points": [["", "포장 방식에 대해 논의함 [03:10]"], ["", "상자가 커서 배송비가 많이 듦 [03:30]"],
                                              ["결정", "상자 크기를 줄이기로 함 [04:10]"]]},
                  {"title": "일정", "points": [["", "배송 일정에 대해 논의함 [10:00]"]]}]
        out = s.tidy_topics(topics)
        self.assertEqual([b for _k, b in out[0]["points"]], ["상자가 커서 배송비가 많이 듦 [03:30]", "상자 크기를 줄이기로 함 [04:10]"])
        self.assertEqual(len(out[1]["points"]), 1)                       # 그 줄뿐인 주제는 사라지지 않는다


class CleanTasks(unittest.TestCase):
    def test_lines_that_only_retell_an_explanation_are_dropped(self):
        notes = ("- 포장 상자 크기를 줄이기로 함 [00:40]\n"
                 "- 할 일: 참석자 2가 새 상자 치수 설명 [01:10]\n"
                 "- 할 일: 참석자 3이 금요일까지 견본 주문하기 [02:05]\n"
                 "- 할 일: 참석자 2가 배송 방식 소개함.\n"
                 "- 할 일: 참석자 4가 거래처에 바뀐 치수 설명하기 [03:00]")
        self.assertEqual(s.task_lines(notes), [
            "- 참석자 3이 금요일까지 견본 주문하기 [02:05]",
            "- 참석자 4가 거래처에 바뀐 치수 설명하기 [03:00]"])
        raw = ("참석자 2 | 새 상자 치수 설명 | - | [01:10]\n"
               "참석자 3 | 견본 주문하기 | 금요일 | [02:05]\n"
               "참석자 2 | 배송 방식 설명 진행 | - | -\n"
               "참석자 2 | 새 상자 관련하여 설명 제공 | - | [01:40]")
        self.assertEqual(s.clean_tasks(raw), "참석자 3 | 견본 주문하기 | 금요일 | [02:05]")

    def test_same_task_once_and_nobody_last(self):
        raw = ("담당자 | 할 일 | 기한 | 시각\n---|---|---|---\n"
               "미정 | 공지문 쓰기 | - | 공지문 쓰기\n"
               "1. **참석자 2** | 인쇄소에 수량 확인하기 | 내일 | [01:02]\n"
               "- 미정 | 인쇄소에 수량 확인하기. | - | -\n"
               "참석자 3 | 문구 고쳐 보내기 | 없음 | 문구 고쳐 보내기 [01:25]\n"
               "- | 회의실 잡기 | 금요일 | 금요일에 회의실이 필요하다고 함\n"
               "참석자 2 | 할 일 | - | -\n")
        self.assertEqual(s.clean_tasks(raw).split("\n"), [
            "참석자 2 | 인쇄소에 수량 확인하기 | 내일 | [01:02]",
            "참석자 3 | 문구 고쳐 보내기 | - | [01:25]",
            "미정 | 공지문 쓰기 | -",
            "미정 | 회의실 잡기 | 금요일 | 금요일에 회의실이 필요하다고 함"])

    def test_owner_found_later_wins_over_nobody(self):
        out = s.clean_tasks("미정 | 견적서 보내기 | - | -\n김민지 | 견적서 보내기 | 금요일 | [00:10]")
        self.assertEqual(out, "김민지 | 견적서 보내기 | 금요일 | [00:10]")

    def test_text_without_rows_is_kept(self):
        self.assertEqual(s.clean_tasks("없음"), "없음")
        self.assertEqual(s.clean_tasks("할 일을 찾지 못했어요."), "할 일을 찾지 못했어요.")

    def test_clean_doc_fixes_common_slips(self):
        self.assertEqual(s.clean_doc("summary", "- 일정을 미룸 [1:03:05\n- 다음 [22:57] 끝 [3:10"), "- 일정을 미룸 [1:03:05]\n- 다음 [22:57] 끝 [3:10]")
        self.assertEqual(s.clean_doc("minutes", "- 회의명: (확인 필요) [확인 필요]\n- 일시: [확인 필요]"), "- 회의명: 확인 필요\n- 일시: 확인 필요")
        self.assertEqual(s.clean_doc("tasks", "가 | 나 | - | 나"), "가 | 나 | -")


class Prompts2(unittest.TestCase):
    def test_default_model_is_the_fast_one(self):
        small, big = s.AI_MODELS[0]["tag"], s.AI_MODELS[-1]["tag"]
        self.assertNotEqual(small, big)
        self.assertEqual(s.default_ai_model(set()), small)
        self.assertEqual(s.default_ai_model({small, big}), small)
        self.assertEqual(s.default_ai_model({big}), big)             # 큰 모델만 받아 둔 PC에서는 그걸 쓴다

    def test_proc_reads_what_the_ai_program_reports(self):
        real = s.ollama_get
        try:
            for size, vram, want in ((1000, 1000, "gpu"), (1000, 0, "cpu"), (1000, 400, "mixed"), (0, 0, "")):
                s.ollama_get = lambda path, timeout=2.0, a=size, b=vram: {"models": [{"name": "gemma3:4b", "size": a, "size_vram": b}]}
                self.assertEqual(s.ai_proc("gemma3:4b"), want)
            self.assertEqual(s.ai_proc("other:1b"), "")

            def broken(path, timeout=2.0):
                raise OSError("꺼져 있음")
            s.ollama_get = broken
            self.assertEqual(s.ai_proc("gemma3:4b"), "")
        finally:
            s.ollama_get = real


class ByParts(unittest.TestCase):
    """긴 녹음의 요약과 회의록: 메모를 부분마다 정리해서 엮는다. 글은 모두 지어낸 것이다."""

    def notes(self, n=60):
        return "\n".join("- 포장 상자 이야기 %d번: %s [%02d:%02d]" % (i, "가나다라" * 8, i, 5) for i in range(n))

    def test_stamps_past_the_end_of_the_recording_are_dropped(self):
        notes = "- 상자 크기를 줄이기로 함 [59:05]\n- 견본을 보내기 [2:51:18]\n- 끝인사 [1:00:04]"
        self.assertEqual(s.drop_late_stamps(notes, 3600.0),
                         "- 상자 크기를 줄이기로 함 [59:05]\n- 견본을 보내기\n- 끝인사 [1:00:04]")
        self.assertEqual(s.drop_late_stamps(notes, 0), notes)              # 길이를 모르면 그대로
        self.assertEqual(s.drop_late_stamps(notes, None), notes)

    def test_parts_cover_every_line_in_order_and_fit(self):
        notes = self.notes() + "\n(2/3)"
        parts = s.split_lines(notes, s.AI_PART_CHARS)
        self.assertGreater(len(parts), 2)
        self.assertEqual("\n".join(parts), self.notes())                   # 빠진 줄이 없고, 나눈 표시 줄만 빠진다
        self.assertTrue(all(len(x) <= s.AI_PART_CHARS + 80 for x in parts))
        self.assertLess(max(map(len, parts)) - min(map(len, parts)), 200)  # 크기가 고르다
        self.assertEqual(s.split_lines("", 100), [])

    def test_cut_tail_is_dropped_only_when_it_looks_cut(self):
        full = "## 상자\n- 크기를 줄임 [00:10]\n- 견본 주문 [00:20]\n- 색은 그대로 [00:30]"
        self.assertEqual(s.drop_cut_tail(full + "\n- 다음 주에는 배"), full)
        self.assertEqual(s.drop_cut_tail(full), full)
        plain = "## 상자\n- 크기를 줄임\n- 견본 주문\n- 색은 그대로"
        self.assertEqual(s.drop_cut_tail(plain), plain)                    # 시각 표시를 안 쓰는 글은 건드리지 않는다

    def test_part_reply_is_read_into_topics(self):
        got = s.parse_part("**상자 크기**\n1. 크기를 두고 이야기함 [00:40]\n- **결정**: 견본을 먼저 주문 [02:05]\n"
                           "- 할 일: 참석자 3이 견본 주문하기 [02:05]\n## 일정\n* 일정: 다음 회의는 금요일 [03:00]\n- ..\n그냥 한 말")
        self.assertEqual(got, [{"title": "상자 크기", "points": [["", "크기를 두고 이야기함 [00:40]"], ["결정", "견본을 먼저 주문 [02:05]"]]},
                               {"title": "일정", "points": [["일정", "다음 회의는 금요일 [03:00]"]]}])
        self.assertEqual(s.parse_part("머리말만 있고 항목이 없는 글"), [])
        # 표시를 붙이지 않아도 말끝으로 결정과 일정을 알아보고, 메모에 없는 시각 표시(지어낸 것)는 뗀다
        got = s.parse_part("## 상자\n- 상자는 작은 것으로 하기로 함 [00:40]\n- 견본 마감은 12월 20일 [9:59:59]\n- 색을 두고 이야기함 [01:10]",
                           "- 상자 이야기 [00:40]\n- 색 이야기 [01:10]")
        self.assertEqual(got[0]["points"], [["결정", "상자는 작은 것으로 하기로 함 [00:40]"], ["일정", "견본 마감은 12월 20일"], ["", "색을 두고 이야기함 [01:10]"]])

    def test_topics_are_merged_and_thinned(self):
        many = [["", "이야기 %d번 [00:%02d]" % (i, i)] for i in range(20)] + [["결정", "상자는 작게 [00:30]"]]
        got = s.tidy_topics([{"title": "상자", "points": many}, {"title": "상자", "points": [["", "이야기 3번 [00:03]"], ["", "새 이야기 [00:40]"]]},
                             {"title": "", "points": [["", "제목 없는 줄 [00:50]"]]}])
        self.assertEqual([t["title"] for t in got], ["상자"])
        self.assertLessEqual(len(got[0]["points"]), s.AI_PART_POINTS)
        self.assertIn(["결정", "상자는 작게 [00:30]"], got[0]["points"])   # 결정은 솎아 내지 않는다
        self.assertEqual(got[0]["points"][0], ["", "이야기 0번 [00:00]"])

    def test_long_talk_is_written_to_the_end(self):
        """작은 AI 모델이 메모를 줄마다 옮겨 적어도, 요약과 회의록에 마지막 부분까지 들어가고 쓰다 만 줄로 끝나지 않는다."""
        notes = self.notes() + "\n- 할 일: 참석자 3이 금요일까지 견본 주문하기 [59:30]"
        asked = []

        def fake_chat(job, prompt, max_tokens=0, live=True):
            asked.append(max_tokens)
            if "주제별로 묶어 정리하세요" in prompt:
                body = prompt.split("[메모]\n")[1].split("\n[메모 끝]")[0]
                return "## 포장 상자 %d\n" % len(asked) + body + "\n- 쓰다 만"      # 줄마다 그대로 옮겨 적고 한도에서 끊긴 흉내
            if "세 줄만 쓰세요" in prompt:
                return "정리하면 다음과 같습니다."                                   # 형식을 지키지 않음
            return "참석자 3 | 견본 주문하기 | 금요일 | [59:30]"

        class Job:
            cancel = threading.Event()
            model = "m"
            def set(self, **kw):
                pass

        real = s.ai_chat
        s.ai_chat = fake_chat
        try:
            rec = {"title": "상자 회의", "date": "2026-12-16", "people": "김하늘, 이바다"}
            topics = s.make_digest(Job(), rec, notes)
        finally:
            s.ai_chat = real
        self.assertEqual(asked, [s.AI_PART_TOKENS] * len(s.split_lines(self.notes(), s.AI_PART_CHARS)))
        self.assertTrue(all(len(t["points"]) <= s.AI_PART_POINTS for t in topics))
        rows = s.task_rows("참석자 3 | 견본 주문하기 | 금요일 | [59:30]\n담당자 | 할 일 | 기한 | 시각\n미정 | 색 정하기 | - | -")
        self.assertEqual(rows, [("참석자 3", "견본 주문하기", "금요일", "[59:30]"), ("미정", "색 정하기", "", "")])
        summary = s.build_summary(topics, s.lead_lines("정리하면 다음과 같습니다.", topics), rows)
        minutes = s.build_minutes(rec, topics, rows)
        for doc in (summary, minutes):
            self.assertIn("[00:05]", doc)
            self.assertIn("[59:05]", doc)                                  # 메모의 마지막 줄까지 들어간다
            self.assertNotIn("쓰다 만", doc)
            self.assertLess(len(doc), 4500)
        self.assertTrue(summary.startswith("## 한눈에 보기\n- 포장 상자 이야기 0번"))
        self.assertTrue(summary.endswith("## 다음에 할 일\n- 참석자 3: 견본 주문하기 (기한: 금요일) [59:30]\n- 미정: 색 정하기 (기한: 미정)"))
        self.assertIn("## 결정된 것\n- 없음", summary)
        self.assertTrue(minutes.startswith("# 회의록\n- 회의명: 상자 회의\n- 일시: 2026-12-16\n- 참석자: 김하늘, 이바다\n\n## 안건\n1. 포장 상자 1 [00:05]"))
        self.assertTrue(minutes.endswith("## 할 일\n- 참석자 3 / 견본 주문하기 / 금요일 [59:30]\n- 미정 / 색 정하기 / 미정\n\n## 다음 일정과 기타\n- 확인 필요"))


class TasksFromFollowUps(unittest.TestCase):
    """메모에 적힌 '챙길 일' 줄로 할 일을 만든다. 글은 모두 지어낸 것이다."""

    NOTES = ("(1/2)\n- 상자는 초록색으로 하기로 함 [00:40]\n- 인쇄소에 수량을 다시 확인해야 함 [01:02]\n"
             "- 뚜껑 두께는 아직 정해지지 않음 [01:30]\n- 상자에 손잡이를 다는 방식을 설명함 [02:10]\n\n"
             "(2/2)\n- 견본은 다음 주까지 받아 보기로 함 [03:05]\n- 인쇄소에 수량을 다시 확인해야 함 [03:40]\n"
             "- 할 일: 참석자 2가 문구 고쳐 보내기 [04:00]")

    def test_follow_up_lines_are_picked_out_of_the_notes(self):
        self.assertEqual(s.follow_lines(self.NOTES), [
            "인쇄소에 수량을 다시 확인해야 함 [01:02]",
            "뚜껑 두께는 아직 정해지지 않음 [01:30]",
            "견본은 다음 주까지 받아 보기로 함 [03:05]"])
        self.assertEqual(s.follow_lines("- 상자는 초록색으로 하기로 함 [00:40]\n- 할 일: 참석자 2가 수량 확인 요청하기"), [])
        p = s.prompt_follow({"title": "상자 회의"}, ["뚜껑 두께는 아직 정해지지 않음 [01:30]"])
        self.assertIn("[메모]\n- 뚜껑 두께는 아직 정해지지 않음 [01:30]\n[메모 끝]", p)
        self.assertIn("담당자 | 할 일 | 기한 | 시각", p)

    def test_due_keeps_only_words_that_point_to_a_time(self):
        for due in ("다음 주", "금요일", "12월 20일", "23일 전", "2주 이내", "내일", "월말"):
            self.assertTrue(s.looks_like_due(due), due)
        for due in ("", "-", "3만원", "일정에 맞춰", "둘째 주보다 셋째 주가 맞다는 내용"):
            self.assertFalse(s.looks_like_due(due), due)
        out = s.clean_tasks("이바다 | 견본 값 확인 | 3만원 | [01:02]\n이바다 | 문구 고쳐 보내기 | 금요일 | [04:00]")
        self.assertEqual(out.splitlines()[0].split(" | ")[2], "-")
        self.assertEqual(out.splitlines()[1].split(" | ")[2], "금요일")

    def test_key_tasks_are_marked_and_put_first(self):
        rows = [("미정", "상자 색 확인", "", "[01:00]"), ("이바다", "견본 보내기", "금요일", "[02:00]"),
                ("이바다", "문구 고치기", "", "[03:00]"), ("미정", "뚜껑 두께 정하기", "", "[04:00]"),
                ("한솔", "인쇄소 견적 받기", "", "[05:00]")]
        self.assertEqual(s.read_key("4, 1, 9, 4번", 5, 5), [])            # 셋도 못 읽으면 고르지 않은 것
        self.assertEqual(s.read_key("답: 4, 1, 5, 9, 4", 5, 5), [4, 1, 5])
        self.assertEqual(s.read_key("1, 2, 3, 4, 5", 5, 3), [1, 2, 3])
        self.assertEqual(s.mark_key(rows, []), rows)
        out = s.mark_key(rows, [4, 1, 5])
        self.assertEqual([r[1] for r in out], ["★ 상자 색 확인", "★ 견본 보내기", "★ 뚜껑 두께 정하기", "★ 인쇄소 견적 받기", "문구 고치기"])
        text = s.clean_tasks("\n".join(" | ".join([w, t, d or "-", st]) for w, t, d, st in out))
        back = s.task_rows(text)
        self.assertEqual(len(back), 5)
        use, more = s.key_rows(back)
        self.assertEqual((len(use), more), (4, 1))
        self.assertTrue(all(not t.startswith("★") for _w, t, _d, _s in use))
        self.assertEqual(s.key_rows(rows), (rows, 0))
        p = s.prompt_key({"title": "상자 회의"}, rows)
        self.assertIn("2. 견본 보내기 (기한: 금요일)", p)
        self.assertIn("%d개 고르세요" % s.key_count(5), p)
        summary = s.build_summary([], [], back)
        self.assertIn("그 밖의 할 일 1가지", summary)
        self.assertNotIn("★", summary)
        self.assertNotIn("★", s.build_minutes({"title": "상자 회의"}, [], back))

    def test_owner_is_read_from_the_talk_around_the_stamp(self):
        rec = {"segments": [{"start": 50, "end": 58, "text": "수량은 누가 확인하죠", "spk": 1},
                            {"start": 60, "end": 66, "text": "제가 인쇄소에 물어볼게요", "spk": 2},
                            {"start": 67, "end": 70, "text": "내일 오전에요", "spk": 2},
                            {"start": 400, "end": 405, "text": "다른 이야기", "spk": 3}],
               "spk_names": {"2": "이바다"}}
        ctx, who = s.owner_context(rec, s.stamp_seconds("[01:02]"))
        self.assertEqual(ctx, "참석자 1: 수량은 누가 확인하죠\n이바다: 제가 인쇄소에 물어볼게요 내일 오전에요")
        self.assertEqual(who, ["참석자 1", "이바다"])
        self.assertEqual(s.owner_context({"segments": [{"start": 60, "end": 66, "text": "말"}]}, 62), ("", []))
        self.assertEqual(s.stamp_seconds("끝 [1:02:03]"), 3723)
        self.assertIsNone(s.stamp_seconds("시각 없음"))
        self.assertIn("이 부분에서 나온 할 일: 수량 확인", s.prompt_owner("수량 확인", ctx))
        self.assertEqual(s.read_owner("**맡을 사람:** 이바다", who), "이바다")
        self.assertEqual(s.read_owner("참석자 12", ["참석자 1"]), "미정")          # 보여 준 글에 없는 사람
        self.assertEqual(s.read_owner("참석자 1이 부탁했고 이바다가 맡음", ["이바다", "참석자 1"]), "참석자 1")
        self.assertEqual(s.read_owner("미정", who), "미정")

    def test_like_rows_are_merged_and_a_cut_row_is_dropped(self):
        rows = [("미정", "인쇄소에 수량 다시 확인", "", "[01:02]"), ("참석자 2", "인쇄소 수량 다시 확인", "금요일", "[03:40]"),
                ("미정", "뚜껑 두께 결정", "", "[01:30]")]
        self.assertEqual(s.drop_like_rows(rows), [("참석자 2", "인쇄소에 수량 다시 확인", "금요일", "[01:02]"),
                                                  ("미정", "뚜껑 두께 결정", "", "[01:30]")])
        cut = "미정 | 수량 확인 | - | [01:02]\n미정 | 뚜껑 두께 결정 | - | [01:30]\n미정 | 견본"
        self.assertEqual(s.drop_cut_row(cut), "미정 | 수량 확인 | - | [01:02]\n미정 | 뚜껑 두께 결정 | - | [01:30]")
        self.assertEqual(s.drop_cut_row("미정 | 견본"), "미정 | 견본")

    def test_follow_ups_become_tasks_with_owners(self):
        asked = []

        def fake_chat(job, prompt, max_tokens=0, live=True):
            asked.append((max_tokens, prompt))
            if "이 일을 맡은 사람을 고르세요" in prompt:
                return "**참석자 2**" if "수량" in prompt.split("이 부분에서 나온 할 일:")[1].split("\n")[0] else "미정"
            return "미정 | 인쇄소 수량 확인 | - | [01:02]\n미정 | 뚜껑 두께 결정 | - | [01:30]\n미정 | 견본 받기 | 다음 주 | [03:05]\n미정 | 견"

        class Job:
            cancel = threading.Event()
            model = "m"
            def set(self, **kw):
                pass

        rec = {"title": "상자 회의", "segments": [{"start": 60, "end": 66, "text": "제가 인쇄소에 물어볼게요", "spk": 2},
                                                {"start": 88, "end": 95, "text": "두께는 더 봐야 해요", "spk": 1}]}
        real = s.ai_chat
        s.ai_chat = fake_chat
        try:
            rows = s.make_follow_tasks(Job(), rec, s.follow_lines(self.NOTES))
            plain = s.make_follow_tasks(Job(), {"title": "상자 회의"}, s.follow_lines(self.NOTES))
        finally:
            s.ai_chat = real
        self.assertEqual(rows, "참석자 2 | 인쇄소 수량 확인 | - | [01:02]\n미정 | 뚜껑 두께 결정 | - | [01:30]\n미정 | 견본 받기 | 다음 주 | [03:05]")
        self.assertEqual([m for m, _p in asked[:3]], [s.AI_FOLLOW_TOKENS, s.AI_OWNER_TOKENS, s.AI_OWNER_TOKENS])
        self.assertEqual(len(asked), 4)                                    # 견본 [03:05]에는 보여 줄 말이 없어 묻지 않는다. 넷째는 plain
        self.assertTrue(plain.startswith("미정 | 인쇄소 수량 확인"))          # 말한 사람을 나누지 않은 기록은 맡은 사람을 묻지 않는다

    def test_job_reads_the_talk_again_even_when_the_notes_hold_follow_ups(self):
        # 메모에 챙길 일이 있어도 받아쓴 글을 한 번 더 읽힌다. 메모의 줄은 바로 찾은 할 일이 셋이 안 될 때만 쓴다 (흐름은 t/test_direct_tasks.py)
        import inspect
        src = inspect.getsource(s.run_ai_job)
        self.assertNotIn("follow_lines(notes)", src)
        self.assertLess(src.index("rows = make_direct_tasks(job, rec, direct)"), src.index("rows = make_follow_tasks(job, rec, follow)"))
        self.assertIn("not (use_follow or task_lines(source))", src)


class TasksWithoutMarks(unittest.TestCase):
    """메모에 '할 일' 줄이 하나도 없을 때: 정리한 것을 나눠 읽혀서 할 일을 찾는다. 글은 모두 지어낸 것이다."""

    def test_digest_is_read_in_bounded_parts(self):
        topics = [{"title": "포장 상자 %d" % i, "points": [["", "상자 이야기 %d-%d번: %s [%02d:%02d]" % (i, j, "가나다라" * 6, i, j)]
                                                       for j in range(8)]} for i in range(16)]
        self.assertGreater(len(s.digest_text(topics)), 2 * s.AI_TASK_PART_CHARS)
        asked = []

        def fake_chat(job, prompt, max_tokens=0, live=True):
            asked.append((len(prompt.split("[메모]\n")[1].split("\n[메모 끝]")[0]), max_tokens))
            n = len(asked)
            if n == 2:
                return "없음"
            return "참석자 3 | 견본 %d 주문하기 | 금요일 | [0%d:05]\n참석자 2 | 인쇄소에 수량 확인하기 | - | -\n미정 | 쓰다 만" % (n, n)

        class Job:
            cancel = threading.Event()
            model = "m"
            def set(self, **kw):
                pass

        real = s.ai_chat
        s.ai_chat = fake_chat
        try:
            rows = s.tasks_by_parts(Job(), {"title": "상자 회의"}, topics)
            s.ai_chat = lambda *a, **k: "할 일이 보이지 않습니다."
            none = s.tasks_by_parts(Job(), {"title": "상자 회의"}, topics[:1])
        finally:
            s.ai_chat = real
        self.assertGreaterEqual(len(asked), 3)
        self.assertTrue(all(size <= s.AI_TASK_PART_CHARS + 120 and tok == s.AI_TASK_PART_TOKENS for size, tok in asked))
        got = s.task_rows(rows)
        self.assertEqual([r[1] for r in got if r[0] == "참석자 2"], ["인쇄소에 수량 확인하기"])      # 부분마다 되풀이된 일은 한 번만
        self.assertEqual(len([r for r in got if r[0] == "참석자 3"]), len(asked) - 1)
        self.assertEqual(none, "없음")
        self.assertEqual(s.task_rows(none), [])


class Server:
    def __init__(self):
        self.dir = TMP / ("srv-%d" % int.from_bytes(os.urandom(6), "big"))
        (self.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, self.dir / "Sorigul" / "app" / name)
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
                return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError("server did not start")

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

    def ai_log(self):
        with urllib.request.urlopen("http://127.0.0.1:%d/__log" % self.oport, timeout=5) as r:
            return [x for x in json.loads(r.read().decode("utf-8")) if "chat" in x]

    def transcribe(self):
        code, j = self.post("/api/start?name=" + urllib.parse.quote("회의.m4a") + "&lang=ko&auto=none", AUDIO)
        assert code == 200, j
        end = time.time() + 60
        while time.time() < end:
            job = self.get("/api/state")["job"]
            if job and job["status"] in ("done", "error", "cancelled"):
                break
            time.sleep(0.1)
        self.post("/api/reset")
        return job["record_id"]

    def run_ai(self, rid, kinds):
        """AI 일을 끝까지 돌리고, 도는 동안 본 상태들과 그동안 AI가 받은 요청을 돌려준다."""
        before = len(self.ai_log())
        code, j = self.post("/api/ai/start?id=%s&kinds=%s&model=gemma3:4b" % (rid, kinds))
        assert code == 200, j
        seen = []
        end = time.time() + 90
        while time.time() < end:
            job = self.get("/api/state")["ai_job"]
            seen.append(job)
            if job["status"] in ("done", "error", "cancelled"):
                break
            time.sleep(0.05)
        self.post("/api/ai/reset")
        return seen, self.ai_log()[before:]


def docx_bytes(paragraphs):
    body = "".join("<w:p><w:r><w:t>%s</w:t></w:r></w:p>" % p for p in paragraphs)
    xml = ('<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
           "<w:body>%s</w:body></w:document>" % body)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("word/document.xml", xml)
    return buf.getvalue()


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = Server()
        cls.srv.post("/api/settings", {"ai_title": False})     # AI에게 부탁한 횟수를 세므로 제목 짓기는 끈다 (t/test_memo_title.py 에서 본다)

    @classmethod
    def tearDownClass(cls):
        cls.srv.stop()

    def test_1_setting(self):
        srv = self.srv
        self.assertEqual(srv.get("/api/state")["version"], "1.7.0")
        self.assertEqual(srv.get("/api/settings")["ai_speed"], "fast")
        code, j = srv.post("/api/settings", {"ai_speed": "full"})
        self.assertEqual((code, j["ai_speed"]), (200, "full"))
        self.assertEqual(srv.post("/api/settings", {"ai_speed": "turbo"})[0], 400)
        self.assertEqual(srv.post("/api/settings", {"theme": "dark"})[1]["ai_speed"], "full")   # 다른 설정을 바꿔도 남는다
        self.assertEqual(srv.post("/api/settings", {"ai_speed": "fast"})[1]["ai_speed"], "fast")

    def test_2_fast_reads_less_and_full_reads_all(self):
        srv = self.srv
        rid = srv.transcribe()
        script = long_script()
        self.assertGreater(len(script), s.AI_DIRECT_MAX * 2)
        self.assertEqual(srv.post("/api/record/save?id=" + rid, {"script": script})[0], 200)

        # 빠르게 (기본)
        seen, log = srv.run_ai(rid, "summary,minutes")
        self.assertEqual(seen[-1]["status"], "done", seen[-1])
        self.assertEqual({x["speed"] for x in seen}, {"fast"})
        self.assertEqual(seen[-1]["proc"], "cpu")                    # 가짜 AI는 그래픽 카드 없이 도는 것으로 답한다
        self.assertIsNone(seen[-1]["eta"])                           # 끝나면 남은 시간이 없다
        etas = [x["eta"] for x in seen if x["status"] in ("notes", "writing") and x["eta"] is not None]
        self.assertTrue(etas and all(isinstance(e, int) and 0 <= e < 600 for e in etas), etas[:5])
        notes = [x for x in log if x["options"]["num_predict"] == s.AI_FAST_NOTE_TOKENS]
        short = s.condense_script(script)
        self.assertEqual(len(notes), len(s.split_chunks(short, s.AI_FAST_CHUNK)))
        # 긴 녹음의 요약과 회의록은 한 번에 길게 쓰게 하지 않는다 (1.4.1 뒤, 2026-12-16):
        # 메모를 부분마다 정리(한 번만, 두 문서가 함께 씀) + '한눈에 보기' 세 줄. 할 일은 받아쓴 글에서 바로 찾은 줄을 그대로 쓴다 (2026-12-25).
        # 프로그램이 문서로 엮는다.
        self.assertFalse([x for x in log if x["options"]["num_predict"] == 1800])
        parts = [x for x in log if x["options"]["num_predict"] == s.AI_PART_TOKENS]
        self.assertGreaterEqual(len(parts), 1)
        self.assertTrue(all(x["chars"] < s.AI_PART_CHARS + 1200 for x in parts))
        self.assertFalse([x for x in log if x["options"]["num_predict"] in (s.AI_TASK_TOKENS, s.AI_FOLLOW_TOKENS, s.AI_KEY_TOKENS, s.AI_OWNER_TOKENS)])
        self.assertEqual(len([x for x in log if x["options"]["num_predict"] == s.AI_LEAD_TOKENS]), 1)
        todo = [x for x in log if x["options"]["num_predict"] == s.AI_TODO_TOKENS]
        self.assertEqual(len(todo), len(notes))                       # 할 일은 조각마다 따로 한 번 더 읽혀서 찾는다
        self.assertEqual(len(log), len(notes) + len(todo) + len(parts) + 1)
        steps = [(x["step"], x["steps"]) for x in seen if x["status"] == "notes" and x["steps"]]
        self.assertTrue(steps and all(b == 2 * len(notes) and 0 <= a <= b for a, b in steps), steps[:5])   # 두 단계를 한 줄로 센다
        docs = srv.get("/api/record?id=" + rid)["docs"]
        summary, minutes = docs["summary"]["text"], docs["minutes"]["text"]
        self.assertTrue(summary.startswith("## 한눈에 보기\n- 견적서를 다시 보내기로 했다.\n- 다음 회의는 다음 주 월요일이다.\n\n## 견적과 일정\n"), summary)
        self.assertIn("\n## 결정된 것\n- 견적서를 다시 보내기로 함 [00:12]\n- 금요일까지 견적서 발송 [00:12]\n\n## 다음에 할 일\n- 김민지: 김민지가 금요일까지 견적서 다시 보내기 (기한: 금요일) [00:10]\n- 박준호: 회의실 예약하기 (기한: 미정)", summary)
        # 가짜 AI는 메모에도 '할 일' 줄을 하나 섞는다: 먼저 나온 그 줄이 남고, 맡은 사람은 거의 같은 뒤의 줄에서 옮겨 온다
        self.assertNotIn("쓰다 만 줄", summary)                       # 글 길이 한도에 걸려 쓰다 만 마지막 줄은 버린다
        self.assertNotIn("9:59:59", summary)                          # 메모에 없는 시각 표시는 뗀다
        self.assertTrue(minutes.startswith("# 회의록\n- 회의명: "), minutes)
        for head in ("\n## 안건\n1. 견적과 일정 [00:12]\n", "\n## 논의 내용\n### 1. 견적과 일정\n- 회의실 예약은 박준호가 맡음 [00:22]\n",
                     "\n## 결정 사항\n- 견적서를 다시 보내기로 함 [00:12]\n- 금요일까지 견적서 발송 [00:12]\n", "\n## 할 일\n- 김민지 / 김민지가 금요일까지 견적서 다시 보내기 / 금요일 [00:10]\n- 박준호 / 회의실 예약하기 / 미정\n- 미정 / 발표 자료를 함께 검토하기 / 미정 [00:00]\n",
                     "\n## 다음 일정과 기타\n- 다음 회의는 다음 주 월요일"):
            self.assertIn(head, minutes)

        # 요약만 다시 만들면: 정리해 둔 것과 이미 만든 할 일을 그대로 쓰고 '한눈에 보기'만 다시 쓴다
        srv.post("/api/record/save?id=" + rid, {"docs": {"tasks": "박준호 | 회의실 예약하기 | 수요일 | [00:22]"}})
        seen, log = srv.run_ai(rid, "summary")
        self.assertEqual((seen[-1]["status"], [x["options"]["num_predict"] for x in log]), ("done", [s.AI_LEAD_TOKENS]))
        self.assertIn("## 다음에 할 일\n- 박준호: 회의실 예약하기 (기한: 수요일) [00:22]", srv.get("/api/record?id=" + rid)["docs"]["summary"]["text"])
        fast_chars = sum(x["chars"] for x in notes)
        self.assertEqual({x["keep_alive"] for x in log}, {"30m"})
        self.assertTrue(all("아래는 받아쓴 글의 일부(" not in x["head"] for x in notes))   # 바뀌는 부분은 뒤에 있다

        # 같은 글, 같은 방식이면 메모를 다시 만들지 않는다
        seen, log = srv.run_ai(rid, "tasks")
        # 할 일은 받아쓴 글에서 찾아 둔 줄로 만든다. AI에게 다시 묻지 않고(말한 사람을 나누지 않은 기록), 같은 일은 한 번만 남는다.
        self.assertEqual((seen[-1]["status"], len(log)), ("done", 0))
        tasks = srv.get("/api/record?id=" + rid)["docs"]["tasks"]["text"]
        self.assertEqual(tasks.split("\n"), ["김민지 | 김민지가 금요일까지 견적서 다시 보내기 | 금요일 | [00:10]", "박준호 | 회의실 예약하기 | -",
                                             "미정 | 발표 자료를 함께 검토하기 | - | [00:00]"])

        # 꼼꼼하게: 메모를 새로 만들고, 글을 다 읽힌다
        srv.post("/api/settings", {"ai_speed": "full"})
        seen, log = srv.run_ai(rid, "summary")
        self.assertEqual(seen[-1]["status"], "done", seen[-1])
        self.assertEqual({x["speed"] for x in seen if x["status"] != "pulling"} - {""}, {"full"})
        notes = [x for x in log if x["options"]["num_predict"] == s.AI_NOTE_TOKENS]
        self.assertEqual(len(notes), len(s.split_chunks(script, s.AI_CHUNK)))
        self.assertGreater(len(notes), 0)
        self.assertGreater(sum(x["chars"] for x in notes), fast_chars)
        srv.post("/api/settings", {"ai_speed": "fast"})

        # 다시 빠르게로 돌아오면 꼼꼼하게 만든 메모를 쓰지 않는다 (메모는 방식마다 따로)
        seen, log = srv.run_ai(rid, "summary")
        self.assertGreater(len(log), 1)

    def test_3_short_talk_goes_straight_in_both_modes(self):
        srv = self.srv
        rid = srv.transcribe()
        seen, log = srv.run_ai(rid, "summary")
        self.assertEqual((seen[-1]["status"], len(log)), ("done", 1))
        self.assertEqual(log[0]["options"]["num_predict"], 1800)

    def test_4_doc_text(self):
        srv = self.srv
        q = urllib.parse.quote
        code, j = srv.post("/api/doc/text?name=" + q("지난 회의록.txt"), "주간 회의 결과\r\n\r\n1. 안건\r\n 가. 견적".encode("utf-8"))
        self.assertEqual((code, j), (200, {"text": "주간 회의 결과\n\n1. 안건\n 가. 견적", "chars": 22, "cut": False}))
        code, j = srv.post("/api/doc/text?name=" + q("지난 회의록.docx"), docx_bytes(["주간 회의 결과", "1. 안건"]))
        self.assertEqual((code, j["text"]), (200, "주간 회의 결과\n1. 안건"))
        code, j = srv.post("/api/doc/text?name=long.txt", ("가" * 7000).encode("utf-8"))
        self.assertEqual((code, len(j["text"]), j["chars"], j["cut"]), (200, s.MINUTES_STYLE_MAX, 7000, True))
        self.assertEqual(srv.post("/api/doc/text?name=a.txt", b"")[0], 400)
        code, j = srv.post("/api/doc/text?name=a.pdf", b"%PDF-1.4 ...")
        self.assertEqual(code, 400)
        self.assertIn("PDF", j["error"])
        self.assertEqual(srv.post("/api/doc/text?name=a.docx", b"not a zip")[0], 400)
        self.assertEqual(srv.get("/api/settings")["minutes_style"], "")     # 읽기만 하고 저장하지 않는다


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
