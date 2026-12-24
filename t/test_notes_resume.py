# -*- coding: utf-8 -*-
"""긴 녹음의 글 만들기가 중간에 끊겼을 때 이어서 하는지 시험한다: 메모(make_notes), 할 일 메모(make_todo), 부분 정리(make_digest)는
조각 하나를 마칠 때마다 기록에 적어 두고, 다음에는 그다음 조각부터 한다. 끊겼던 결과는 끊기지 않은 결과와 글자 하나 다르지 않아야 한다.

진짜 AI는 쓰지 않는다 (ai_chat 을 바꿔 끼운다). 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_notes_resume.py   (끝에 "RESULT: n passed, m failed")
"""
import copy
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-resume-"))
APP = TMP / "Sorigul" / "app"
APP.mkdir(parents=True)
for name in ("sorigul.py", "index.html"):
    shutil.copy(ROOT / "pkg" / "Sorigul" / "app" / name, APP / name)
os.environ["SORIGUL_FAKE"] = "1"
sys.path.insert(0, str(APP))

import sorigul as s  # noqa: E402

PARTS = ("notes_part", "todo_part", "digest_part")
SCRIPT = "\n\n".join("[%02d:%02d] 참석자 %d: 화단 %d번 자리에 꽃씨를 심고 물을 주는 순서를 이야기했습니다. %s" % (
    i // 4, i % 4 * 15, i % 3 + 1, i, "흙과 거름 %d번 이야기를 이어 갔습니다. " % i * 6) for i in range(220)).strip()


def tag(prompt):
    return hashlib.sha1(prompt.encode("utf-8")).hexdigest()[:6]


class FakeAI:
    """부탁마다 정해진 답을 한다 (같은 부탁에는 늘 같은 답). fail_at 번째 부름에서 끊긴다."""

    def __init__(self, follow=0):
        self.follow = follow        # 메모 조각마다 넣을 챙길 일('확인 필요'와 '할 일:' 줄)의 수
        self.calls = []             # (단계, 부탁, 그때의 step, steps, eta_at)
        self.fail_at = {}           # {단계: (몇 번째 부름, 할 일)}
        self.during = None

    def stage(self, tokens):
        return {s.AI_FAST_NOTE_TOKENS: "notes", s.AI_NOTE_TOKENS: "notes", s.AI_TODO_TOKENS: "todo", s.AI_PART_TOKENS: "digest"}.get(tokens, "etc")

    def count(self, stage):
        return len([c for c in self.calls if c[0] == stage])

    def prompts(self, stage):
        return [c[1] for c in self.calls if c[0] == stage]

    def steps(self, stage):
        return [c[2] for c in self.calls if c[0] == stage]

    def __call__(self, job, prompt, max_tokens, live=True, turns=()):
        st = "lead" if "세 줄만 쓰세요" in prompt else self.stage(max_tokens)
        self.calls.append((st, prompt, job.step, job.steps, job.eta_at))
        at, act = self.fail_at.get(st, (0, None))
        if at and self.count(st) == at:
            act(job)
        if self.during:
            self.during(st, self.count(st))
        t = tag(prompt)
        if st == "notes":
            return "\n".join(["- 화단 이야기 %s-%d번 자리 [00:%02d]" % (t, i, i) for i in range(30)]
                             + [line % (t, i) for i in range(self.follow) for line in ("- %s 모종 %d개는 확인 필요 [00:20]", "- 할 일: %s 모종 %d개 사기 [00:20]")])
        if st == "todo":
            # 세 번째 조각마다 할 일이 없고, 나머지는 한도(AI_TODO_LINES)보다 많이 답한다
            at = s.STAMP_RE.findall(prompt.split("[받아쓴 글 끝]")[0])
            return "없음" if int(t, 16) % 3 == 0 else "\n".join("- %s 물뿌리개 %d개 챙기기 (참석자 %d) %s" % (t, i, i + 1, at[i % len(at)]) for i in range(5)) + "\n"
        if st == "digest":
            return "## 주제 %s\n- 첫째 자리 %s번 [00:05]\n- 결정: 금요일에 %s 심기\n## 물 주기\n- 아침마다 %s번 자리에 물 주기\n- 쓰다 만" % (t[:2], t, t, t)
        if st == "lead":
            return "- 꽃씨를 심는다.\n- 물을 준다.\n- 거름을 섞는다."
        return "참석자 1 | 모종 사기 | 금요일 | [00:20]"


def boom(job):
    raise s.UserError("여기서 끊김")


def stop(job):
    job.cancel.set()
    raise s.Cancelled()


def crash(job):
    raise RuntimeError("뜻밖의 오류")


# ---- 고치기 전의 되풀이를 그대로 옮긴 것 (결과가 같은지 견준다)
def old_notes(rec, script, ask, fast):
    chunks = s.split_chunks(script, s.AI_FAST_CHUNK if fast else s.AI_CHUNK)
    notes = ["(%d/%d)\n%s" % (i, len(chunks), ask(s.prompt_notes(rec, c, i, len(chunks), fast), s.AI_FAST_NOTE_TOKENS if fast else s.AI_NOTE_TOKENS))
             for i, c in enumerate(chunks, 1)]
    text, todo = s.split_task_notes("\n\n".join(notes))
    return (text + "\n\n" + todo).strip() if todo else text


def old_todo(rec, script, ask, fast):
    chunks = s.split_chunks(script, s.AI_FAST_CHUNK if fast else s.AI_CHUNK)
    out = []
    for i, c in enumerate(chunks, 1):
        reply = ask(s.prompt_todo(rec, c, i, len(chunks)), s.AI_TODO_TOKENS)
        lines = [] if reply == "없음" else s.drop_cut_tail(reply).splitlines()[:s.AI_TODO_LINES]
        out.extend("- 할 일: " + ("" if k else s.KEY_MARK + " ") + line[2:] for k, line in enumerate(lines))     # 조각마다 첫 줄에 꼭 챙길 일 표시
    return "\n".join(out)


def old_digest(rec, source, ask):
    body, _todo = s.split_task_notes(source)
    parts = s.split_lines(body, s.AI_PART_CHARS)
    topics = []
    for i, part in enumerate(parts, 1):
        reply = ask(s.prompt_part(rec, part, i, len(parts), "ko"), s.AI_PART_TOKENS)
        topics.extend(s.parse_part(s.drop_cut_tail(reply), part, "ko") or s.parse_part(part))
    return s.tidy_topics(topics, "ko")


class Base(unittest.TestCase):
    follow = 0

    def setUp(self):
        shutil.rmtree(s.RECORDS_DIR, ignore_errors=True)
        s.RECORDS_DIR.mkdir(parents=True)
        self.ai = FakeAI(self.follow)
        self.real = {k: getattr(s, k) for k in ("ai_chat", "start_ollama", "model_present", "refresh_ai_status", "watch_ai_proc", "log", "part_saved")}
        self.logs, self.saved = [], []
        s.ai_chat = self.ai
        s.start_ollama = lambda: True
        s.model_present = lambda *a: True
        s.refresh_ai_status = lambda *a, **k: {"models": ["m"]}
        s.watch_ai_proc = lambda job: None
        s.log = lambda *a: self.logs.append(" ".join(str(x) for x in a))
        s.part_saved = lambda: self.saved.append(1)

    def tearDown(self):
        for k, v in self.real.items():
            setattr(s, k, v)

    def record(self, rid="20261223-101010-abcdef", script=SCRIPT, **kw):
        s.save_record(dict({"id": rid, "title": "화단 모임", "title_by": "user", "filename": "화단.m4a", "created": time.time(), "date": "2026-12-23",
                            "people": "", "duration": 3600, "script": script, "segments": [], "docs": {}, "folder": "", "star": False,
                            "memo": "", "audio": ""}, **kw))
        return rid

    def job(self, rid, kinds=("summary", "minutes", "tasks"), model="m", speed="fast"):
        job = s.AiJob(rid, kinds, model)
        job.speed = speed
        job.seen = []
        real = job.set

        def spy(**kw):
            real(**kw)
            job.seen.append(dict(kw))
        job.set = spy
        return job

    def run_job(self, rid, **kw):
        job = self.job(rid, **kw)
        s.run_ai_job(job)
        return job

    def fresh(self, follow=None):
        """끊기지 않은 한 번의 결과 (다른 기록에서)."""
        keep, s.ai_chat = s.ai_chat, FakeAI(self.follow if follow is None else follow)
        try:
            rid = self.record("20261223-202020-ffffff")
            job = self.run_job(rid)
            self.assertEqual(job.status, "done", job.error)
            return s.load_record(rid), s.ai_chat
        finally:
            s.ai_chat = keep

    def assertSame(self, a, b):
        for k in ("notes", "todo_notes", "digest"):
            self.assertEqual(json.dumps(a.get(k), ensure_ascii=False), json.dumps(b.get(k), ensure_ascii=False), k)
        self.assertEqual({k: d["text"] for k, d in a["docs"].items()}, {k: d["text"] for k, d in b["docs"].items()})

    def assertNoParts(self, rec):
        self.assertEqual([k for k in PARTS if k in rec], [])


class Same(Base):
    """(가) 끊기지 않으면 예전과 똑같다."""

    def test_functions_equal_the_old_loops(self):
        rec = {"title": "화단 모임", "date": "2026-12-23"}

        def ask(prompt, tokens):
            return self.ai(s.AiJob("x", ["summary"], "m"), prompt, tokens)
        for speed in ("fast", "full"):
            for follow in (0, 2):
                self.ai.follow = follow
                job = self.job("x", speed=speed)
                self.assertEqual(s.make_notes(job, rec, SCRIPT), old_notes(rec, SCRIPT, ask, speed == "fast"))
                self.assertEqual(s.make_todo(job, rec, SCRIPT), old_todo(rec, SCRIPT, ask, speed == "fast"))
            src = s.make_notes(self.job("x", speed=speed), rec, SCRIPT)
            self.assertEqual(s.make_digest(self.job("x"), rec, src), old_digest(rec, src, ask))
        self.assertEqual(self.saved, [])        # 해시를 주지 않으면 아무것도 적지 않는다

    def test_job_results_equal_the_old_loops(self):
        rid = self.record()
        job = self.run_job(rid)
        self.assertEqual(job.status, "done", job.error)
        rec = s.load_record(rid)

        def ask(prompt, tokens):
            return FakeAI()(s.AiJob("x", ["summary"], "m"), prompt, tokens)
        short = s.condense_script(SCRIPT.strip()) or SCRIPT.strip()
        notes = old_notes(rec, short, ask, True)
        todo = old_todo(rec, short, ask, True)
        self.assertEqual(rec["notes"], {"hash": s.script_hash(SCRIPT, "m\nfast\nnotes" + s.NOTES_VER), "text": notes})
        self.assertEqual(rec["todo_notes"], {"hash": s.script_hash(SCRIPT, "m\nfast\ntodo" + s.TODO_VER), "text": todo})
        self.assertTrue(todo)
        src = s.drop_late_stamps((notes + "\n\n" + todo).strip(), 3600)
        self.assertEqual(rec["digest"], {"hash": s.script_hash(src, "m\ndigest" + s.DIGEST_VER), "topics": old_digest(rec, src, ask)})
        self.assertNoParts(rec)
        n = len(s.split_chunks(short, s.AI_FAST_CHUNK))
        self.assertGreaterEqual(n, 5)
        self.assertEqual((self.ai.steps("notes"), self.ai.steps("todo")), (list(range(1, n + 1)), list(range(n + 1, 2 * n + 1))))
        self.assertEqual(len(self.saved), 2 * n + self.ai.count("digest"))      # 조각마다 한 번 (웹판은 이때 브라우저 저장소에 옮긴다)


class Resume(Base):
    """(나)(다)(바)(사) 단계마다: 끊긴 조각 앞까지 남고, 다음에는 남은 조각만 AI를 부른다."""

    def cut(self, stage, how, k, status):
        key = {"notes": "notes_part", "todo": "todo_part", "digest": "digest_part"}[stage]
        want, whole = self.fresh()
        total = whole.count(stage)
        self.assertGreater(total, k)
        rid = self.record()
        self.ai.fail_at = {stage: (k, how)}
        job = self.run_job(rid)
        self.assertEqual(job.status, status)
        rec = s.load_record(rid)
        self.assertEqual([x for x in PARTS if x in rec], [key] if k > 1 else [])
        if k > 1:
            self.assertEqual((rec[key]["n"], len(rec[key]["parts"])), (total, k - 1))
            self.assertRegex(rec[key]["hash"], r"^[0-9a-f]{40}$")
        first = list(self.ai.calls)
        self.ai.calls, self.ai.fail_at = [], {}
        t0 = time.time()
        job = self.run_job(rid)
        self.assertEqual(job.status, "done", job.error)
        self.assertEqual(self.ai.count(stage), total - (k - 1))
        self.assertEqual(self.ai.prompts(stage), whole.prompts(stage)[k - 1:])
        self.assertEqual([c for c in self.ai.calls if c[0] == stage][0][1], [c for c in first if c[0] == stage][-1][1])     # 끊긴 바로 그 조각부터
        rec = s.load_record(rid)
        self.assertSame(rec, want)
        self.assertNoParts(rec)
        self.assertTrue(all(c[4] is None or c[4] < t0 + 3600 for c in self.ai.calls))
        return job, total, whole

    def test_notes_error(self):
        for k in (1, 2, 4):
            with self.subTest(k=k):
                self.ai.calls = []
                job, n, _w = self.cut("notes", boom, k, "error")
                self.assertEqual(self.ai.steps("notes"), list(range(k, n + 1)))                 # 첫 부름이 끊긴 조각 번호
                self.assertEqual(self.ai.steps("todo"), list(range(n + 1, 2 * n + 1)))
                shown = [x["step"] for x in job.seen if x.get("step") and "status" not in x][:n - k + 1]
                self.assertEqual(shown, list(range(k, n + 1)))
                start = [x for x in job.seen if x.get("status") == "notes"][0]
                self.assertEqual((start["step"], start["steps"]), (k - 1, 2 * n))
                self.assertEqual(start["text"].count("화단 이야기"), 30 * (k - 1))               # 이미 읽은 조각의 메모가 바로 보인다

    def test_notes_cancel_and_crash(self):
        self.cut("notes", stop, 3, "cancelled")
        self.ai.calls = []
        self.cut("notes", crash, 3, "error")

    def test_todo(self):
        for how, status in ((boom, "error"), (stop, "cancelled")):
            for k in (1, 3):
                with self.subTest(k=k, status=status):
                    self.ai.calls = []
                    _job, n, _w = self.cut("todo", how, k, status)
                    self.assertEqual(self.ai.count("notes"), 0)
                    self.assertEqual(self.ai.steps("todo"), list(range(k, n + 1)))      # 메모는 다 되어 있으니 전체가 할 일 조각 수다

    def test_digest(self):
        for how, status in ((boom, "error"), (stop, "cancelled")):
            for k in (1, 3):
                with self.subTest(k=k, status=status):
                    self.ai.calls = []
                    _job, n, _w = self.cut("digest", how, k, status)
                    self.assertEqual((self.ai.count("notes"), self.ai.count("todo")), (0, 0))
                    self.assertEqual(self.ai.steps("digest"), list(range(k, n + 1)))

    def test_cut_twice(self):
        want, whole = self.fresh()
        rid = self.record()
        for k in (3, 2):        # 두 조각을 마치고 끊기고, 이어서 한 조각을 더 마치고 또 끊긴다
            self.ai.calls, self.ai.fail_at = [], {"notes": (k, boom)}
            self.run_job(rid)
        self.assertEqual(len(s.load_record(rid)["notes_part"]["parts"]), 3)
        self.ai.calls, self.ai.fail_at = [], {}
        self.run_job(rid)
        self.assertEqual(self.ai.count("notes"), whole.count("notes") - 3)
        self.assertSame(s.load_record(rid), want)

    def test_all_pieces_done_but_not_the_stage(self):
        """마지막 조각을 적고 단계의 결과를 저장하기 전에 꺼졌다."""
        want, whole = self.fresh()
        real, rid = s.keep_stage, self.record()
        for key, part, stage in (("notes", "notes_part", "notes"), ("todo_notes", "todo_part", "todo"), ("digest", "digest_part", "digest")):
            def off(r, k, value, stop_at=key):
                if k == stop_at:
                    raise RuntimeError("꺼짐")
                real(r, k, value)
            s.keep_stage = off
            try:
                self.assertEqual(self.run_job(rid).status, "error")
            finally:
                s.keep_stage = real
            p = s.load_record(rid)[part]
            self.assertEqual((len(p["parts"]), p["n"]), (whole.count(stage),) * 2)
        self.ai.calls = []
        job = self.run_job(rid)
        self.assertEqual((job.status, self.ai.count("notes"), self.ai.count("todo"), self.ai.count("digest")), ("done", 0, 0, 0))
        self.assertSame(s.load_record(rid), want)

    def test_eta_counts_only_this_run(self):
        """남은 시간은 이번에 읽은 조각에 걸린 시간으로 잰다 (이미 읽은 조각으로 나누면 너무 짧게 나온다)."""
        rid = self.record()
        self.ai.fail_at = {"notes": (4, boom)}
        self.run_job(rid)
        self.ai.calls, self.ai.fail_at = [], {"notes": (2, boom)}
        self.ai.during = lambda st, n: time.sleep(0.2)
        job = self.job(rid)
        s.run_ai_job(job)
        got = [x["eta_at"] for x in job.seen if x.get("eta_at")][0]
        n = s.load_record(rid)["notes_part"]["n"]
        left = got - job.t_start
        self.assertGreaterEqual(left, 0.2 * ((n - 4) + 1.5 * 3))
        self.assertLess(left, 4 * 0.2 * ((n - 4) + 1.5 * 3))


class Ignored(Base):
    """(라) 해시나 조각 수가 다르거나 모양이 이상한 것은 쓰지 않는다."""

    def cut_notes(self):
        self.ai.calls = []
        rid = self.record()
        self.ai.fail_at = {"notes": (3, boom)}
        self.run_job(rid)
        self.ai.calls, self.ai.fail_at = [], {}
        return rid

    def test_other_script_model_or_speed(self):
        whole = self.fresh()[1].count("notes")
        rid = self.cut_notes()
        s.update_record(rid, lambda r: r.__setitem__("script", r["script"].replace("꽃씨", "씨앗", 1)))
        self.ai.calls, self.ai.fail_at = [], {"notes": (2, boom)}
        old = s.load_record(rid)["notes_part"]["hash"]
        self.run_job(rid)
        p = s.load_record(rid)["notes_part"]
        self.assertNotEqual(p["hash"], old)             # 옛것은 새것으로 바뀐다
        self.assertEqual(len(p["parts"]), 1)
        self.ai.calls, self.ai.fail_at = [], {}
        self.run_job(rid, model="m2")
        self.assertEqual(self.ai.count("notes"), whole)
        rid = self.cut_notes()
        self.run_job(rid, speed="full")
        self.assertEqual(self.ai.steps("notes")[0], 1)
        self.assertNoParts(s.load_record(rid))

    def test_other_n_or_odd_shape(self):
        want, whole = self.fresh()
        for bad in ({"n": 99}, {"hash": "0" * 40}, {"parts": "가나다"}, {"parts": [1, 2]}, {"parts": ["가"] * 99}, None, "글"):
            with self.subTest(bad=bad):
                rid = self.cut_notes()
                s.update_record(rid, lambda r: r.__setitem__("notes_part", dict(r["notes_part"], **bad) if isinstance(bad, dict) else bad))
                self.run_job(rid)
                self.assertEqual(self.ai.count("notes"), whole.count("notes"))
                self.assertSame(s.load_record(rid), want)
                self.assertNoParts(s.load_record(rid))
        for key, kind in (("todo_part", list), ("digest_part", list)):
            p = {"hash": "a", "n": 3, "parts": [["가"], []]}
            self.assertEqual(s.saved_parts({key: p}, key, "a", 3, kind), [["가"], []])
            self.assertEqual(s.saved_parts({key: p}, key, "b", 3, kind), [])
            self.assertEqual(s.saved_parts({key: p}, key, "a", 4, kind), [])
            self.assertEqual(s.saved_parts({key: p}, key, "", 3, kind), [])
        self.assertEqual(s.saved_parts({}, "notes_part", "a", 3, str), [])

    def test_changed_memo_starts_the_digest_again(self):
        rid = self.record()
        self.ai.fail_at = {"digest": (3, boom)}
        self.run_job(rid)
        s.update_record(rid, lambda r: r.__setitem__("memo", "금요일 모임이 가장 중요함"))
        self.ai.calls, self.ai.fail_at = [], {}
        self.run_job(rid)
        self.assertEqual((self.ai.count("notes"), self.ai.steps("digest")[0]), (0, 1))
        self.assertNoParts(s.load_record(rid))

    def test_new_notes_drop_later_leftovers(self):
        """할 일 메모를 만들다 끊긴 뒤 글을 고쳤다: 새 메모에 챙길 일이 있어도 할 일 메모를 첫 조각부터 다시 만들고, 옛것은 남지 않는다."""
        rid = self.record()
        self.ai.fail_at = {"todo": (3, boom)}
        self.run_job(rid)
        self.assertIn("todo_part", s.load_record(rid))
        s.update_record(rid, lambda r: r.__setitem__("script", r["script"].replace("꽃씨", "씨앗", 1)))
        self.ai.calls, self.ai.fail_at, self.ai.follow = [], {"todo": (1, boom)}, 2
        self.assertEqual(self.run_job(rid).status, "error")
        self.assertNotIn("todo_part", s.load_record(rid))       # 메모를 새로 마친 순간 옛 할 일 조각은 지워진다
        n = self.ai.count("notes")
        self.ai.calls, self.ai.fail_at = [], {}
        self.assertEqual(self.run_job(rid).status, "done")
        self.assertEqual((self.ai.count("notes"), self.ai.steps("todo")), (0, list(range(1, n + 1))))
        self.assertGreaterEqual(len(s.follow_lines(s.load_record(rid)["notes"]["text"])), s.AI_FOLLOW_MIN)
        self.assertNoParts(s.load_record(rid))


class Record(Base):
    """(마) 기록 밖으로 나가지 않고, 그사이 고친 다른 칸을 덮어쓰지 않는다."""

    def test_not_in_view_or_files(self):
        rid = self.record()
        mark = "밖으로-나가면-안-되는-글"
        s.update_record(rid, lambda r: r.update({k: {"hash": "a", "n": 3, "parts": [mark if k == "notes_part" else [mark]]} for k in PARTS}))
        rec = s.load_record(rid)
        self.assertTrue(all(k in s.REC_FILE_SKIP for k in PARTS))
        for out in (s.record_view(copy.deepcopy(rec)), s.record_brief(copy.deepcopy(rec)), s.record_file(rec)):
            text = json.dumps(out, ensure_ascii=False)
            self.assertNotIn(mark, text)
            self.assertNotRegex(text, r'"(?:notes|todo|digest)_part"')
        # 누가 손으로 넣은 파일을 가져와도 들어오지 않는다
        data = s.record_file(rec)
        data["record"].update({k: rec[k] for k in PARTS})
        self.assertNoParts(s.read_record_file(data))

    def test_edits_meanwhile_are_kept(self):
        rid = self.record()

        def during(st, n):
            if n == 2 and st in ("notes", "todo", "digest"):
                s.update_record(rid, lambda r: r.update(title="고친 제목 " + st, star=True, folder="화단"))
        self.ai.during = during
        self.ai.fail_at = {"digest": (4, stop)}
        self.assertEqual(self.run_job(rid).status, "cancelled")
        rec = s.load_record(rid)
        self.assertEqual((rec["title"], rec["star"], rec["folder"], len(rec["digest_part"]["parts"])), ("고친 제목 digest", True, "화단", 3))

    def test_deleted_record_ends_the_job(self):
        rid = self.record()
        self.ai.during = lambda st, n: s.rec_path(rid).unlink() if n == 2 else None
        job = self.run_job(rid)
        self.assertEqual((job.status, job.error, self.ai.count("notes")), ("error", "기록을 찾지 못했어요.", 2))
        self.assertFalse(s.rec_path(rid).exists())      # 지운 기록을 되살리지 않는다

    def test_failed_checkpoint_does_not_stop_the_work(self):
        want, _w = self.fresh()
        rid, real, bad = self.record(), s.update_record, []

        def flaky(r, change):
            code = getattr(change, "__qualname__", "")
            if code.startswith("save_parts"):
                bad.append(1)
                raise OSError("디스크가 꽉 참")
            return real(r, change)
        s.update_record = flaky
        try:
            self.assertEqual(self.run_job(rid).status, "done")
        finally:
            s.update_record = real
        self.assertTrue(bad)
        self.assertSame(s.load_record(rid), want)


class Untouched(Base):
    """조각 단계가 없는 길은 그대로다. 긴 문서 기록은 메모 단계를 쓰므로 이어서 한다."""

    def test_short_script(self):
        rid = self.record(script="[00:05] 참석자 1: 꽃씨를 심기로 했습니다. 물은 아침에 줍니다. 거름은 금요일에 섞습니다.")
        self.assertEqual(self.run_job(rid, kinds=("summary",)).status, "done")
        rec = s.load_record(rid)
        self.assertNoParts(rec)
        self.assertNotIn("notes", rec)
        self.assertEqual((len(self.ai.calls), self.saved), (1, []))

    def doc(self, pages):
        segs = [{"page": i, "text": "화단 안내 %d쪽입니다. " % i + "꽃씨를 심고 물을 주는 방법을 적었습니다. " * pages} for i in range(1, pages + 1)]
        return self.record(script=s.doc_script(segs), segments=segs, source="doc", pages=pages, duration=0)

    def test_documents(self):
        rid = self.doc(2)
        self.assertEqual(self.run_job(rid, kinds=("summary",)).status, "done")
        self.assertEqual((len(self.ai.calls), self.saved), (1, []))
        rid = self.doc(30)
        self.ai.calls, self.ai.fail_at = [], {"notes": (3, stop)}
        self.assertEqual(self.run_job(rid, kinds=("summary",)).status, "cancelled")
        self.ai.calls, self.ai.fail_at = [], {}
        self.assertEqual(self.run_job(rid, kinds=("summary",)).status, "done")
        self.assertEqual(self.ai.steps("notes")[0], 3)
        self.assertNoParts(s.load_record(rid))


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
