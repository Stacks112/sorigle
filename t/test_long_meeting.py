# -*- coding: utf-8 -*-
"""회의가 아무리 길어도 AI에게 보내는 부탁 하나하나의 길이가 정해진 만큼을 넘지 않는지 시험한다.
보통 길이(약 2만 8천 자, 55분 회의)와 그 네 배의 글로 문서와 그 밖의 AI 기능을 모두 돌려, 단계마다 가장 긴 부탁을 잰다.
보통 길이에서는 '한눈에 보기'와 회의록 말투 따라 쓰기의 부탁이 줄이지 않은 것과 글자 하나 다르지 않아야 한다.

진짜 AI는 쓰지 않는다 (ai_chat 을 바꿔 끼운다). 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_long_meeting.py          (끝에 "RESULT: n passed, m failed")
        venv/bin/python -I t/test_long_meeting.py --sizes  (시험 대신 단계마다 가장 긴 부탁의 글자 수를 표로)
"""
import hashlib
import os
import re
import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-long-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

NORMAL = 28000              # 55분 회의를 받아쓴 글의 길이
PER_TOKEN = 1.7             # 토큰 하나를 한글 몇 글자로 칠지 (가짜 답의 길이를 토큰 한도에 맞추는 데 쓴다)
BOUND = 16000               # 어떤 부탁도 이 글자 수를 넘지 않는다 (가장 긴 것: 정리한 것 + 할 일 줄 + 예전 회의록 뼈대 + [참고])
STAGE_BOUND = {             # 단계마다의 한도 (고정된 말과 제목, 참석자까지)
    "notes": 5000, "todo": 5000, "part": 5000, "pick": 4000, "lead": 10500, "follow": 4500, "owner": 2500, "key": 6000,
    "doc tasks (할 일 메모)": 11500, "doc tasks (메모)": 6000, "doc minutes": BOUND, "title": 1500,
    "ask": 6500, "next": 6500, "askall": 6500, "trans": 3000, "quiz": 2500, "quiz_short": 2500, "slide": 3500, "slides_end": 5000,
    "rewrite": 5500,
}
STYLE = "# 지난 모임 회의록\n- 날짜: 봄\n\n## 나눈 이야기\n1. 화단 자리 정하기\n- 자리를 나눔\n\n## 정한 것\n- 꽃씨 고르기\n\n## 할 일\n- 참석자 1: 물뿌리개 사기"
THINGS = ("꽃씨", "거름", "물뿌리개", "모종", "울타리", "이름표", "흙", "돌길", "빗물통", "장갑")


def make_record(rid, chars, **kw):
    """지어낸 화단 모임: 15초마다 한 문단, 셋이 번갈아 말한다."""
    segs, paras, size, i = [], [], 0, 0
    while size < chars:
        a, b = THINGS[i % 10], THINGS[(i * 7 + 3) % 10]
        text = "화단 %d번 자리에는 %s 값이 %d원이라서 %s 쪽을 먼저 옮기자는 이야기를 했습니다. " % (i, a, 1000 + i * 10, b) \
               + "지난봄에는 %d줄만 심었는데 그늘이 져서 절반이 자라지 못했다고 합니다. " % (i % 9 + 2) \
               + "그래서 해가 드는 %d번 자리로 바꾸면 어떨지 서로 물었습니다." % (i + 40)
        spk = i % 3
        segs.append({"start": i * 15, "end": i * 15 + 14, "text": text, "spk": spk})
        paras.append("[%s] %s: %s" % (s.fmt_stamp(i * 15), s.spk_name(spk), text))
        size += len(paras[-1]) + 2
        i += 1
    s.save_record(dict({"id": rid, "title": "화단 모임", "title_by": "user", "filename": "화단.m4a", "created": time.time(), "date": "2026-12-23",
                        "people": "", "duration": i * 15, "script": "\n\n".join(paras), "segments": segs, "docs": {}, "folder": "",
                        "star": False, "memo": "", "audio": ""}, **kw))
    return rid


def fit(lines, tokens):
    """토큰 한도에 찰 만큼만 (마지막 줄은 잘리지 않게)."""
    out, size = [], 0
    for line in lines:
        size += len(line) + 1
        if size > tokens * PER_TOKEN:
            break
        out.append(line)
    return "\n".join(out)


class FakeAI:
    """단계마다 진짜와 비슷한 길이의 답을 한다. 같은 부탁에는 늘 같은 답."""

    def __init__(self, follow=True, todo=3):
        self.follow = follow    # 메모에 챙길 일('확인 필요')이 섞이는가
        self.todo = todo        # 받아쓴 글 조각마다 찾는 할 일의 수. 0: 늘 '없음', "few": 첫 조각에서만 두 가지
        self.names = {}         # 부탁 -> 단계
        self.calls = []         # (단계, 부탁)

    def longest(self):
        out = {}
        for name, p in self.calls:
            out[name] = max(out.get(name, 0), len(p))
        return out

    def prompts(self, name):
        return [p for n, p in self.calls if n == name]

    def __call__(self, job, prompt, max_tokens, live=True, turns=()):
        name = self.names[prompt]
        self.calls.append((name, prompt))
        h = int(hashlib.sha1(prompt.encode("utf-8")).hexdigest()[:8], 16)
        n = h % 90000 + 10000
        body = prompt.rsplit("[받아쓴 글]", 1)[-1].split("\n[받아쓴 글 끝]")[0] if name in ("notes", "todo") else prompt
        stamps = s.TIME_STAMP_RE.findall(body) and [m.group(0) for m in s.TIME_STAMP_RE.finditer(body)] or ["[00:00]"]
        at = lambda i: stamps[i * len(stamps) // 40 % len(stamps)]
        if name == "notes":
            return fit(["- %s %d번 화단의 그늘 때문에 %s 자라지 못해 해가 드는 자리로 바꾸자고 함 %s" % (THINGS[i % 10], n + i, THINGS[(i + 3) % 10], at(i * 2))
                        if not self.follow or i % 4 else "- %s %d개 값은 확인 필요 %s" % (THINGS[i % 10], n + i, at(i * 2)) for i in range(40)], max_tokens)
        if name == "todo":      # 셋째 일은 맡은 사람을 모른다고 한다
            many = self.todo if self.todo != "few" else 2 * ("[00:00]" in stamps)
            whats = ("%s %d개를 가게에서 사 오기", "%s 심을 %d번 자리에 물길 내기", "%s 값 %d원이 맞는지 알아보기")
            return "\n".join("- %s (%s) %s" % (whats[i] % (THINGS[(n + i) % 10], n + i), s.spk_name(i) if i < 2 else "미정", at(i * 9))
                             for i in range(many)) or "없음"
        if name == "part":
            out = []
            for t in range(2 + h % 2):
                out.append("## %s %d번 자리" % (THINGS[(n + t) % 10], n + t))
                out += ["- %s%s %d개는 그늘을 피해 해가 드는 곳에 두는 편이 낫다고 봄 %s" % (
                    "결정: " if i == 6 else "", THINGS[(i + t) % 10], n + t * 10 + i, at(t * 12 + i)) for i in range(7)]
            return fit(out, max_tokens)
        if name == "follow":
            return "\n".join("미정 | %s | - | %s" % (l[2:].split(" [")[0].replace(" 값은 확인 필요", " 값 알아내기"), l[l.rindex("["):])
                             for l in prompt.split("[메모]\n")[1].split("\n[메모 끝]")[0].splitlines())
        if name.startswith("doc tasks"):
            return fit(["참석자 %d | %s %d개를 가게에서 사 오기 | - | %s" % (i % 3 + 1, THINGS[i % 10], n + i, at(i)) for i in range(40)], max_tokens)
        if name.startswith("doc"):
            return "# 회의록\n\n## 나눈 이야기\n- 화단 자리를 바꾸자고 함 %s\n\n## 정한 것\n- 꽃씨를 고름 %s" % (stamps[0], stamps[-1])
        if name == "lead":
            return "- 화단 자리를 바꾼다.\n- 거름 값을 알아본다.\n- 꽃씨를 고른다."
        if name == "title":
            return "화단 자리 바꾸기"
        if name in ("pick", "key"):
            nums = re.findall(r"(?m)^(\d+)\. ", prompt)
            return ", ".join(nums[1:8:2])
        if name == "owner":
            return "참석자 2"
        if name == "trans":
            rows = prompt.split("[옮길 줄]\n")[1].split("\n[옮길 줄 끝]")[0].splitlines()
            return "\n".join(rows)
        if name == "quiz":
            return "문제: 무엇을 %d번에 옮기나요?\n1) 꽃씨\n2) 거름\n3) 모종\n4) 흙\n정답: 1\n해설: 글에 나옵니다." % n
        if name == "quiz_short":
            return "문제: 해가 어떤 곳을 고르나요?\n정답: 화단\n다른 표현: 없음\n해설: %d번 글에 나옵니다." % n
        if name in ("slide", "slides_end"):
            return "제목: %d번 화단\n" % n * (name == "slide") + "\n".join("- %s %d개를 해가 드는 자리로 옮기고 물을 주는 차례를 다시 정합니다" % (THINGS[i], n + i) for i in range(5))
        if name == "next":
            return "거름 값은 얼마인가요?"
        return ("화단 자리를 바꾸기로 했습니다. %s " % stamps[0] * 12)[:600]


class Base(unittest.TestCase):
    follow, todo = True, 0

    def setUp(self):
        shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
        s.RECORDS_DIR.mkdir(parents=True)
        s.update_settings({"minutes_style": ""})
        self.real = {k: getattr(s, k) for k in dir(s) if k.startswith("prompt_")}
        self.real.update({k: getattr(s, k) for k in ("ai_chat", "start_ollama", "model_present", "refresh_ai_status", "watch_ai_proc", "log")})
        for k in [k for k in self.real if k.startswith("prompt_")]:
            setattr(s, k, self.spy(k[7:], self.real[k]))
        s.ai_chat = self.ai = FakeAI(self.follow, self.todo)
        s.start_ollama = lambda: True
        s.model_present = lambda *a: True
        s.refresh_ai_status = lambda *a, **k: {"models": ["m"]}
        s.watch_ai_proc = lambda job: None
        s.log = lambda *a: None

    def tearDown(self):
        for k, v in self.real.items():
            setattr(s, k, v)

    def spy(self, name, fn):
        """부탁을 만드는 함수마다 만든 글에 단계 이름을 달아 둔다: 새로 생긴 부탁도 빠짐없이 잰다."""
        def make(*a, **kw):
            p = fn(*a, **kw)
            tag = name
            if name == "doc":
                tag = "doc " + a[0] + (" (%s)" % a[3] if a[0] == "tasks" else "")
            self.ai.names[p] = tag
            return p
        return make

    def make(self, rid, kinds=("summary", "minutes", "tasks"), form="meeting", heads=None, style="", lang="ko"):
        s.update_settings({"minutes_style": style})
        job = s.AiJob(rid, list(kinds), "m", form, lang)
        if heads:
            job.heads = list(heads)
        s.run_ai_job(job)
        self.assertEqual((job.status, job.error), ("done", ""))
        return s.load_record(rid)

    def do(self, run, job):
        run(job)
        self.assertEqual((job.status, job.error), ("done", ""))

    def everything(self, rid, style=STYLE):
        """기록 하나로 할 수 있는 AI 일을 모두 한다. 문서를 만든 뒤의 기록을 돌려준다."""
        rec = self.make(rid)
        for form, heads in (("lecture", None), ("interview", None), ("call", None), ("custom", ["화단 자리", "값"])):
            self.make(rid, ("summary",), form, heads)
        self.make(rid, ("minutes",), style=style)
        self.make(rid, ("summary", "minutes"))
        first = None
        for q in ("거름 값은 얼마인가요?", "화단 자리는 어디로 정했나요?"):
            items = s.record_asks(s.load_record(rid))
            self.do(s.run_ask_job, s.AskJob(rid, q, "m", first, items))
            first = s.record_asks(s.load_record(rid))[-1]
        self.do(s.run_askall_job, s.AskAllJob("화단 자리는 어디로 정했나요?", "m", {"kind": "all", "count": 1}, [rid]))
        for of in s.TRANS_KINDS:
            self.do(s.run_trans_job, s.TransJob(rid, of, "en", "m"))
        self.do(s.run_quiz_job, s.QuizJob(rid, 10, "m", "mixed"))
        for n in s.SLIDES_COUNTS:
            self.do(s.run_slides_job, s.SlidesJob(rid, n, "m"))
        for of in s.REWRITE_OF:
            for to in s.REWRITE_TO:
                self.do(s.run_rewrite_job, s.RewriteJob(rid, of, to, "m"))
        self.do(s.run_title_job, s.TitleJob(rid, "m"))
        return rec


R1, R4 = "20261223-101010-aaaaaa", "20261223-111111-bbbbbb"


class Follow(Base):
    """받아쓴 글에서 바로 찾은 할 일은 없고, 메모에 챙길 일이 적혀 있는 길."""
    tasks = "follow"
    unused = ()

    def test_no_prompt_grows_without_limit(self):
        style = "\n".join("%d. 화단 %d번 자리 이야기를 나눔" % (i, i) for i in range(200))
        self.everything(make_record(R4, NORMAL * 4, memo="꽃씨 값이 중요함. " * 200), style)     # [참고]와 회의록 보기도 가장 길게
        got = self.ai.longest()
        for name, size in got.items():
            with self.subTest(stage=name):
                self.assertLessEqual(size, STAGE_BOUND[name])
                self.assertLessEqual(size, BOUND)
        for name in ("notes", "part", "follow", "owner", "key", "lead", "pick", "doc minutes", "title", "ask", "next", "askall", "trans",
                     "quiz", "quiz_short", "slide", "slides_end", "rewrite", "todo", self.tasks):
            if name not in self.unused:
                self.assertIn(name, got)

    def test_normal_length_prompts_are_not_cut(self):
        rec = self.make(make_record(R1, NORMAL))
        topics, rows = rec["digest"]["topics"], rec["docs"]["tasks"]["text"]
        whole = s.digest_text(topics)
        self.assertGreater(len(whole), 3 * s.AI_FORM_SRC_CHARS // 2)       # 줄였다면 드러날 만큼 길다
        self.assertEqual(self.ai.prompts("lead"), [self.real["prompt_lead"](rec, whole)])
        self.assertTrue(s.task_rows(rows))
        self.make(R1, ("minutes",), style=STYLE)
        self.assertEqual(self.ai.prompts("doc minutes"), [self.real["prompt_doc"](
            "minutes", rec, whole + "\n\n## 할 일\n" + rows, "메모", s.style_skeleton(STYLE))])

    def test_long_documents_are_complete(self):
        rec = self.make(make_record(R4, NORMAL * 4))
        topics, docs = rec["digest"]["topics"], rec["docs"]
        rows = s.task_rows(docs["tasks"]["text"])
        self.assertGreater(len(s.digest_text(topics)), 2 * s.AI_WHOLE_SRC_CHARS)
        self.assertGreater(len(rows), 12)
        for t in topics:                    # 부탁은 줄여도 문서에는 모든 주제와 항목이 들어간다
            self.assertIn("## " + t["title"], docs["summary"]["text"])
            for _k, body in t["points"]:
                self.assertIn(body, docs["summary"]["text"])
                self.assertIn(body, docs["minutes"]["text"])
        for h in ("## 한눈에 보기", "## 결정된 것", "## 다음에 할 일"):
            self.assertIn(h, docs["summary"]["text"])
        for _who, what, _due, _at in rows:
            self.assertIn(s.unkey(what), docs["minutes"]["text"])
        lead = self.ai.prompts("lead")[0]
        for t in topics:                    # '한눈에 보기'는 끝 무렵의 주제까지 보고 쓴다
            self.assertIn("## " + t["title"], lead)
        self.make(R4, ("minutes",), style=STYLE)
        self.assertIn("## 정한 것", s.load_record(R4)["docs"]["minutes"]["text"])
        style = self.ai.prompts("doc minutes")[-1]
        self.assertIn("## " + topics[-1]["title"], style)
        self.assertIn("\n## 할 일\n", style)
        rec = self.make(R4, ("summary",), "lecture")
        self.assertEqual(re.findall(r"(?m)^## (.+)$", rec["docs"]["summary"]["text"]), [h for h, _g in s.FORM_SPECS["lecture"][2]])


class Direct(Follow):
    """보통의 길: 받아쓴 글에서 바로 찾은 할 일을 그대로 쓴다. 메모에 챙길 일이 적혀 있어도 그 줄은 읽히지 않는다."""
    todo = 3
    tasks = "owner"
    unused = ("follow", "key")

    def test_direct_rows_reach_the_end_of_a_long_meeting(self):
        rec = self.make(make_record(R4, NORMAL * 4))
        n = len(self.ai.prompts("todo"))
        self.assertEqual((n, self.ai.prompts("follow"), self.ai.prompts("key")), (len(self.ai.prompts("notes")), [], []))
        self.assertFalse([name for name in self.ai.longest() if name.startswith("doc tasks")])
        rows = s.task_rows(rec["docs"]["tasks"]["text"])
        found = s.todo_rows(s.task_lines(rec["todo_notes"]["text"]))
        want = s.drop_like_rows(found)
        self.assertEqual(len(found), 3 * n)
        self.assertGreater(len(want), 2 * n)
        self.assertEqual(sorted(s.unkey(r[1]) for r in rows), sorted(s.unkey(r[1]) for r in want))     # 거의 같은 일을 합친 것 말고는 빠지지 않는다
        self.assertEqual(len(self.ai.prompts("owner")), len([r for r in want if r[0] == "미정"]))         # 맡은 사람을 모르는 일만 묻는다
        self.assertNotIn("미정", [r[0] for r in rows])
        key = [s.stamp_seconds(at) for _w, what, _d, at in rows if s.is_key(what)]
        self.assertEqual(len(key), s.AI_KEY_CAP)
        self.assertLess(min(key), rec["duration"] * 0.1)                # 꼭 챙길 일은 처음부터 끝까지 고르게
        self.assertGreater(max(key), rec["duration"] * 0.8)


class LateTasks(Base):
    """두세 시간 회의: 뒤쪽 이야기의 챙길 일도 할 일이 된다."""

    def test_late_follow_lines_become_tasks(self):
        rec = self.make(make_record(R4, NORMAL * 4))
        used = [l for p in self.ai.prompts("follow") for l in p.split("[메모]\n")[1].split("\n[메모 끝]")[0].splitlines()]
        self.assertGreater(s.follow_limit(rec), s.AI_FOLLOW_MAX)
        self.assertGreater(len(used), s.AI_FOLLOW_MAX)
        self.assertLessEqual(len(used), s.follow_limit(rec))
        secs = [s.stamp_seconds(l[l.rindex("["):]) for l in used]
        self.assertGreater(max(secs), rec["duration"] * 0.8)            # 예전에는 앞의 64줄에서 끝났다
        late = [at for _w, _t, _d, at in s.task_rows(rec["docs"]["tasks"]["text"]) if at and s.stamp_seconds(at) > rec["duration"] * 0.8]
        self.assertTrue(late)

    def test_an_hour_or_less_reads_the_same_lines_as_before(self):
        rec = self.make(make_record(R1, NORMAL))
        self.assertEqual(s.follow_limit(rec), s.AI_FOLLOW_MAX)
        self.assertLessEqual(sum(len(p.split("[메모]\n")[1].split("\n[메모 끝]")[0].splitlines()) for p in self.ai.prompts("follow")), s.AI_FOLLOW_MAX)

    def test_limit_and_pick(self):
        f = s.follow_limit
        self.assertEqual([f({}), f({"duration": 3300}), f({"duration": 3600}), f({"duration": "x"})], [64, 64, 64, 64])
        self.assertEqual([f({"duration": 3700}), f({"duration": 7200}), f({"duration": 5 * 3600})], [72, 128, s.AI_FOLLOW_CAP])
        lines = list(range(300))
        self.assertEqual(s.follow_pick(lines[:50], 64), lines[:50])
        self.assertEqual(s.follow_pick(lines, 64), lines[:64])          # 한 시간까지는 예전처럼 앞에서부터
        got = s.follow_pick(lines, 128)
        self.assertEqual((len(got), got[0], got == sorted(set(got))), (128, 0, True))
        self.assertGreaterEqual(got[-1], 296)


class Todo(Follow):
    """메모에 챙길 일이 없고 받아쓴 글에서도 한두 가지만 찾은 길: 그 '할 일' 줄을 AI가 정리한다.
    다른 언어로 쓰는 문서는 할 일을 많이 찾았어도 이 길로 가므로, '할 일' 줄이 녹음 길이만큼 늘어난다."""
    follow, todo = False, "few"
    tasks = "doc tasks (할 일 메모)"
    unused = ("follow", "owner", "key")

    def test_short_todo_list_is_asked_at_once(self):
        rec = self.make(make_record(R1, NORMAL))
        src, lab = s.doc_source("tasks", rec["notes"]["text"] + "\n\n" + rec["todo_notes"]["text"], "메모")
        self.assertEqual(len(s.task_lines(src.replace("- ", "- 할 일: "))), 2)
        self.assertEqual(self.ai.prompts("doc tasks (할 일 메모)"), [self.real["prompt_doc"]("tasks", rec, src, lab)])

    def test_other_language_reads_every_line_inside_the_limit(self):
        self.ai.todo = 3
        self.make(make_record(R4, NORMAL * 4, memo="꽃씨 값이 중요함. " * 200), lang="en")
        got = self.ai.longest()
        self.assertIn("doc tasks (할 일 메모)", got)
        self.assertNotIn("owner", got)
        for name, size in got.items():
            with self.subTest(stage=name):
                self.assertLessEqual(size, STAGE_BOUND[name])

    def test_long_todo_list_is_asked_in_parts(self):
        rid = make_record(R1, NORMAL)
        rec = self.make(rid, ("summary",), lang="en")
        todo = "\n".join("- 할 일: 참석자 1이 %s %d개를 가게에서 사 오기 [%02d:00]" % (THINGS[i % 10], i, i % 50) for i in range(400))
        s.update_record(rid, lambda r: r["todo_notes"].__setitem__("text", todo))
        self.ai.calls = []
        self.make(rid, ("tasks",), lang="en")
        asked = self.ai.prompts("doc tasks (할 일 메모)")
        self.assertGreater(len(asked), 1)
        self.assertLessEqual(max(map(len, asked)), s.AI_TASK_PART_CHARS + 1500)
        for i in range(400):                # 어느 줄도 빠지지 않고 한 번씩 읽힌다
            self.assertEqual(sum(" %d개를 가게에서" % i in p for p in asked), 1)
        self.assertGreater(len(s.task_rows(s.load_record(rid)["docs"]["tasks"]["text"])), 40)
        # 부분마다 할 일이 없다고 하면 '없음'은 한 번만
        real, s.ai_chat = s.ai_chat, lambda job, prompt, max_tokens, live=True, turns=(): "없음"
        try:
            self.make(rid, ("tasks",), lang="en")
        finally:
            s.ai_chat = real
        self.assertEqual(s.load_record(rid)["docs"]["tasks"]["text"], s.lw("en", "없음"))
        self.assertTrue(rec["digest"])


class NoTodo(Follow):
    """받아쓴 글에서도 할 일을 한 줄도 찾지 못해, 정리한 것을 나눠 읽혀 찾는 길."""
    follow, todo = False, 0
    tasks = "doc tasks (메모)"
    unused = ("follow", "owner", "key")


class Limits(unittest.TestCase):
    """줄이는 함수: 한도 안이면 그대로, 넘으면 반드시 한도 안으로."""

    def topics(self, n, points=7, size=50, kind=""):
        return [{"title": "%d번 자리" % i, "points": [[kind, "%d-%d " % (i, j) + "가" * size] for j in range(points)]} for i in range(n)]

    def test_under_the_limit_is_untouched(self):
        for t in (self.topics(3), self.topics(15), self.topics(2, points=20, kind="결정"), []):     # 표시가 붙은 항목은 한 주제에 7개가 넘기도 한다
            self.assertLessEqual(len(s.digest_text(t)), s.AI_WHOLE_SRC_CHARS)
            self.assertEqual(s.digest_whole(t), s.digest_text(t))
            self.assertEqual(s.digest_whole(t, "en"), s.digest_text(t, "en"))

    def test_over_the_limit_is_always_inside(self):
        for t in (self.topics(20), self.topics(60), self.topics(1000), self.topics(1, points=1, size=30000), self.topics(400, size=300),
                  self.topics(3, points=100, kind="결정")):
            got = s.digest_whole(t)
            self.assertGreater(len(s.digest_text(t)), s.AI_WHOLE_SRC_CHARS)
            self.assertLessEqual(len(got), s.AI_WHOLE_SRC_CHARS)
            self.assertTrue(got.startswith("## 0번 자리"))

    def test_rows(self):
        rows = "\n".join("참석자 1 | %d번 자리에 물 주기 | - | [00:10]" % i for i in range(500))
        few = "\n".join(rows.splitlines()[:40])
        self.assertEqual(s.first_lines(few, s.AI_ROWS_CHARS), few)
        got = s.first_lines(rows, s.AI_ROWS_CHARS)
        self.assertLessEqual(len(got), s.AI_ROWS_CHARS)
        self.assertGreater(len(got), s.AI_ROWS_CHARS - 60)
        self.assertTrue(rows.startswith(got + "\n"))
        self.assertLessEqual(len(s.first_lines("가" * 9999, s.AI_ROWS_CHARS)), s.AI_ROWS_CHARS)


def sizes():
    """단계마다 가장 긴 부탁의 글자 수와 부른 횟수, 걸린 시간 (보통 길이 / 네 배)."""
    table = {}
    for path, follow, todo in (("direct", True, 3), ("follow", True, 0), ("todo", False, "few"), ("none", False, 0)):
        for k, times in enumerate((1, 4)):
            t = Follow("test_no_prompt_grows_without_limit")
            t.follow, t.todo = follow, todo
            t.setUp()
            t0 = time.time()
            rec = t.everything(make_record(R1, NORMAL * times))
            took = time.time() - t0
            for name, size in t.ai.longest().items():
                table.setdefault((path, name), [None, None])[k] = (size, len(t.ai.prompts(name)))
            print("%s x%d: script %d, notes %d, digest %d chars %d topics, tasks %d rows, %.1fs" % (
                path, times, len(rec["script"]), len(rec["notes"]["text"]), len(s.digest_text(rec["digest"]["topics"])),
                len(rec["digest"]["topics"]), len(s.task_rows(rec["docs"]["tasks"]["text"])), took))
            t.tearDown()
    for (path, name), (a, b) in table.items():
        print("%-6s %-24s %s -> %s" % (path, name, a, b))


if __name__ == "__main__":
    if "--sizes" in sys.argv:
        sizes()
        shutil.rmtree(TMP, ignore_errors=True)
        sys.exit(0)
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
