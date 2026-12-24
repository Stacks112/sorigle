# -*- coding: utf-8 -*-
"""요약·회의록·할 일을 쓰는 언어(doc_lang) 시험.

한국어일 때 부탁과 결과가 이 기능을 넣기 전과 글자 하나 다르지 않은지(GOLDEN: 넣기 전의 sorigul.py 로 뽑은 해시), 다른 언어일 때
부탁에 '이 언어로 쓰라'는 칸이 들어가는지, 글을 읽는 곳이 언어마다 정해 둔 소제목과 '미정' 같은 말을 알아보는지, 긴 녹음, API.

진짜 AI는 쓰지 않는다 (stub/fake_ollama.py). 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_doc_lang.py   (끝에 "RESULT: n passed, m failed")
"""
import hashlib
import importlib.util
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
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp(prefix="sorigul-lang-"))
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

_spec = importlib.util.spec_from_file_location("fake_ollama", str(ROOT / "stub" / "fake_ollama.py"))
_argv, sys.argv = sys.argv, ["fake"]
stub = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(stub)
sys.argv = _argv

SHORT = "[00:00] 화분 받침을 새로 사기로 했습니다.\n\n[00:12] 창고 정리는 금요일까지 하기로 했습니다."
LONG = "\n\n".join("[%02d:%02d] 참석자 %d: 화분 받침과 창고 이야기를 %d번째로 길게 나누었습니다. 화분은 스무 개를 삽니다."
                   % (i // 6, i % 6 * 10, i % 2 + 1, i) for i in range(120))
SEGS = [{"start": i * 10, "end": i * 10 + 9, "text": "화분 이야기 %d" % i, "spk": i % 2 + 1} for i in range(120)]
FOLLOW = "\n".join("- %s번째 화분은 확인 필요함 [%02d:10]" % (n, i) for i, n in enumerate("첫 둘 셋 넷 다섯 여섯 일곱 여덟 아홉 열 열한 열두 열세 열네".split()))
STYLE = "주간 회의 결과\n1. 안건\n가. 화분"
CASES = [   # (이름, 기록에 더할 것, 만들 것, 틀, 예전 회의록, 메모에 챙길 일이 적혀 있는가)
    ("short", {}, "summary,minutes,tasks", "meeting", "", False),
    ("short+memo", {"memo": "이서연 이름 확인", "people": "이서연, 김하늘"}, "summary,minutes,tasks", "meeting", STYLE, False),
    ("lecture", {}, "summary", "lecture", "", False), ("interview", {}, "summary", "interview", "", False),
    ("call", {}, "summary", "call", "", False), ("custom", {}, "summary", "custom", "", False),
    ("long", {"script": LONG, "segments": SEGS}, "summary,minutes,tasks", "meeting", "", False),
    ("long+style", {"script": LONG, "segments": SEGS, "memo": "화분"}, "minutes", "meeting", STYLE, False),
    ("long+follow", {"script": LONG, "segments": SEGS}, "summary,minutes,tasks", "meeting", "", True),
    ("long+call", {"script": LONG}, "summary", "call", "", False), ("long+lecture", {"script": LONG}, "summary", "lecture", "", False),
    ("long+custom", {"script": LONG}, "summary", "custom", "", False),
    ("doc", {"source": "doc", "pages": 2, "script": "[p.1] 녹음 장비는 시각에 맞춰 켭니다. 화분은 창가에 둡니다.\n\n[p.2] 둘째 쪽입니다."}, "summary", "lecture", "", False),
]
# 이 기능을 넣기 전의 프로그램으로 뽑은 것: 경우마다 (AI에게 보낸 부탁의 수, 부탁과 결과를 모두 이은 글의 해시).
# 할 일을 찾는 부탁(is_todo)은 세지 않는다. 그 부탁의 글귀와 할 일을 만드는 길을 2026-12-25에 바꾸면서, 할 일이 들어가는
# long 과 long+style 만 새로 뽑았다. 나머지는 바꾸기 전의 프로그램으로도 같은 값이 나온다.
GOLDEN = {
    "short": (3, "b714bb8f3f2cd83c10995470f7fd0a3061d45d6c"),
    "short+memo": (3, "3440c30bc72b0c44ecaf5a517f16cd824651d969"),
    "lecture": (1, "6c2c98d1243edf0be3953451ac900d06745d4633"),
    "interview": (1, "c50be177b8fb52983957fdda9dc44fe22f6eab5a"),
    "call": (1, "9265be18c4ac6d18dfa3544e472f8c53412c9e7c"),
    "custom": (1, "a216bc29f00cc529b5aadbc43b0d492c58153eb6"),
    "long": (6, "22e84eee12c549229e61eb92457adde42687fa60"),
    "long+style": (6, "4fb31fe131c44417f47f835a1db316077bb9d633"),
    "long+follow": (15, "6e668d1f2971ad15da6ab7000290f64a356cd900"),
    "long+call": (7, "bd0d0343dc859a7a25f17660d7e715f4469f8f6e"),
    "long+lecture": (8, "2946306704ea25ce41d8fdeebed058090b1995fd"),
    "long+custom": (7, "da3193372953834529f917b627539e8c731b42c8"),
    "doc": (1, "59b483dca938dcb60e5ae26972335e4a5b1d6622"),
}
GOLDEN_REWRITE = "e846048eb6c2df8eaaecb63ff1694bda345dbbe4"
_n = [0]


def is_todo(prompt):
    """받아쓴 글을 한 번 더 읽혀 할 일을 찾는 부탁인가."""
    return "누군가 실제로 해야 할 일을" in prompt


def run_case(m, case, lang=None):
    """AI 일 하나를 처음부터 끝까지 돌린다 (답은 stub 이 만든다). 돌려주는 것: ([(시스템 말, 부탁, 길이)], 끝난 뒤의 기록)."""
    name, extra, kinds, form, style, follow = case
    _n[0] += 1
    rid = "20261222-110000-%06x" % _n[0]
    rec = {"id": rid, "title": "화분 회의", "filename": "a.m4a", "created": 1.0, "date": "2026-12-22", "people": "", "duration": 1200,
           "segments": [{"start": 0, "end": 9, "text": "화분 받침"}], "script": SHORT, "docs": {}, "title_by": "user"}
    rec.update(extra)
    m.RECORDS_DIR.mkdir(parents=True, exist_ok=True)
    (m.RECORDS_DIR / (rid + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")
    m.update_settings({"minutes_style": style, "summary_heads": ["배운 것", "할 일", "빈 칸"], "ai_title": False})
    sent = []

    def chat(job, prompt, max_tokens, live=True):
        system, prompt = m.ai_prompt(job, prompt)
        sent.append((system, prompt, max_tokens))
        if follow and prompt.startswith("녹음을 받아쓴 글의 일부를 드립니다."):
            return FOLLOW
        if follow and is_todo(prompt):      # 받아쓴 글에서 바로 찾은 할 일이 없어야 메모의 챙길 일을 쓴다
            return "없음"
        if follow and "담당자 | 할 일 | 기한 | 시각" in prompt and "[쓰는 언어]" not in prompt:
            return "\n".join("미정 | %d번 화분 자리와 물 주는 날 %s | - | [%02d:10]" % (len([x for x in sent if not is_todo(x[1])]) * 100 + i, "가나다라마바사아"[i] * 6, i) for i in range(8))
        return m.clean_ai_text(stub.answer_for(prompt))
    m.ai_chat, m.start_ollama, m.model_present = chat, lambda: True, lambda tag, have: True
    m.refresh_ai_status, m.watch_ai_proc = lambda: {"models": []}, lambda job: None
    job = m.AiJob(rid, kinds.split(","), "m", form) if lang is None else m.AiJob(rid, kinds.split(","), "m", form, lang)
    m.run_ai_job(job)
    if job.status != "done":
        raise AssertionError("%s: %s" % (name, job.error))
    return sent, m.load_record(rid)


def digest(m, case):
    """할 일을 찾는 부탁은 빼고 견준다: 그 글귀는 2026-12-25에 일부러 바꿨다 (t/test_direct_tasks.py 에서 본다)."""
    sent, rec = run_case(m, case)
    sent = [x for x in sent if not is_todo(x[1])]
    blob = "\n===\n".join("%s\n%s\n%d" % x for x in sent) + "".join("\n###%s\n%s" % (k, rec["docs"][k]["text"]) for k in case[2].split(","))
    return len(sent), hashlib.sha1(blob.encode("utf-8")).hexdigest()


class Korean(unittest.TestCase):
    """한국어(기본)면 아무것도 달라지지 않는다."""
    def test_prompts_and_documents_are_the_same_as_before(self):
        for case in CASES:
            with self.subTest(case[0]):
                self.assertEqual(digest(s, case), GOLDEN[case[0]])

    def test_rewrite_prompt_is_the_same(self):
        rec = {"title": "화분", "date": "2026-12-22", "people": "가"}
        p = "".join(s.prompt_rewrite(rec, "글", of, to) for of in s.REWRITE_OF for to in s.REWRITE_TO)
        self.assertEqual(hashlib.sha1(p.encode("utf-8")).hexdigest(), GOLDEN_REWRITE)

    def test_no_language_words(self):
        self.assertEqual((s.lang_ask("ko"), s.lang_system(s.AI_SYSTEM, "ko"), s.lw("ko", "미정")), ("", s.AI_SYSTEM, "미정"))
        self.assertEqual([s.doc_lang(x) for x in ("ja", "fr", "", None, 3, [])], ["ja", "ko", "ko", "ko", "ko", "ko"])


class Table(unittest.TestCase):
    def test_every_language_has_every_word(self):
        base = set(s.DOC_LANG["en"]["words"])
        for lang in ("en", "ja", "zh"):
            d = s.DOC_LANG[lang]
            self.assertEqual(set(d["words"]), base, lang)
            for spec in s.FORM_SPECS.values():
                heads = [d["words"][h] for h, _g in spec[2]]        # 틀의 소제목은 모두 표에 있고, 한 틀 안에서 서로 다르다
                self.assertEqual(len({s._lang_key(h) for h in heads}), len(heads))
        self.assertEqual({k: s.TRANS_LANGS[k] for k in s.DOC_LANG}, {k: d["name"] for k, d in s.DOC_LANG.items()})    # 번역과 같은 언어들


class Languages(unittest.TestCase):
    def docs(self, name, lang):
        case = next(c for c in CASES if c[0] == name)
        sent, rec = run_case(s, case, lang)
        return sent, {k: d["text"] for k, d in rec["docs"].items()}, rec

    def test_every_document_prompt_asks_for_the_language(self):
        for lang, own in (("en", "English"), ("ja", "日本語"), ("zh", "中文")):
            for name in ("short", "lecture", "interview", "call", "custom", "doc"):
                for system, prompt, _n_ in self.docs(name, lang)[0]:
                    self.assertTrue(prompt.endswith(s.lang_ask(lang)) and own in s.lang_ask(lang), name)
                    self.assertIn("답은 %s(%s)로" % (s.DOC_LANG[lang]["name"], own), system)
                    self.assertNotIn("한국어로", system)

    def test_short_documents_have_the_fixed_headings(self):
        for lang in ("en", "ja", "zh"):
            w = lambda ko: s.lw(lang, ko)
            _sent, docs, rec = self.docs("short", lang)
            heads = [l[3:] for l in docs["summary"].splitlines() if l.startswith("## ")]
            self.assertEqual([heads[0], heads[2], heads[3]], [w("한눈에 보기"), w("결정된 것"), w("다음에 할 일")])     # 한국어로 남긴 소제목도 바로잡는다
            self.assertIn("\n- %s\n" % w("없음"), docs["summary"])
            self.assertEqual([l.lstrip("# ") for l in docs["minutes"].splitlines() if l.startswith("#")],
                             [w(x) for x in ("회의록", "안건", "논의 내용", "결정 사항", "할 일", "다음 일정과 기타")])
            self.assertIn("- %s: %s\n" % (w("일시"), w("확인 필요")), docs["minutes"])
            self.assertIn("- %s: " % w("참석자"), docs["minutes"])
            self.assertFalse(any(x in docs["minutes"] + docs["summary"] for x in ("확인 필요", "없음", "결정", "참석자")))
            self.assertEqual([rec["docs"][k]["lang"] for k in s.DOC_KINDS], [lang] * 3)

    def test_task_rows(self):
        for lang, want in (("en", [("Minji", "Resend the quote", "Friday", "[00:10]"), ("Minji", "Call the client", "December 15", ""),
                                   ("Jiho", "Book the room", "", ""), ("미정", "Review the slides", "", "")]),
                           ("ja", [("田中", "見積書を送り直す", "金曜日", "[00:10]"), ("田中", "取引先に電話する", "12月15日", ""),
                                   ("佐藤", "会議室を予約する", "", ""), ("미정", "資料を見直す", "", "")]),
                           ("zh", [("小王", "重新发送报价单", "周五", "[00:10]"), ("小王", "给客户打电话", "12月15日", ""),
                                   ("小李", "预订会议室", "", ""), ("미정", "检查资料", "", "")])):
            text = self.docs("short", lang)[1]["tasks"]
            self.assertTrue(text.splitlines()[-1].startswith(s.lw(lang, "미정") + " | "), text)     # 글에는 그 언어의 말로
            self.assertEqual(s.task_rows(text), want)                                              # 읽을 때는 하나로
            self.assertEqual(s.clean_tasks(text, lang), text)
            self.assertEqual([p for p, _i in s.task_people(text)][-1], s.lw(lang, "미정"))
            for none in (s.lw(lang, "없음"), "없음", "- %s." % s.lw(lang, "없음").upper()):
                self.assertEqual((s.clean_tasks(none, lang), s.md_tasks(s.clean_tasks(none, lang))), (s.lw(lang, "없음"), ""))

    def test_long_recording(self):
        for lang in ("en", "ja", "zh"):
            w = lambda ko: s.lw(lang, ko)
            for name in ("long", "long+follow"):
                sent, docs, _rec = self.docs(name, lang)
                notes = [x for x in sent if "[쓰는 언어]" not in x[1]]
                todo = [x for x in notes if is_todo(x[1])]
                memo = [x for x in notes if x[1].startswith("녹음을 받아쓴 글의 일부")]
                self.assertTrue(memo and len(todo) == len(memo) and len(memo) + len(todo) == len(notes))      # 메모와 할 일 메모는 한국어 그대로
                self.assertTrue(all(x[0] == s.AI_SYSTEM for x in notes))
                self.assertGreaterEqual(len(sent) - len(notes), 3)
                self.assertTrue(docs["summary"].startswith("## %s\n- " % w("한눈에 보기")))
                self.assertRegex(docs["summary"], r"## %s\n- .+\n\n## %s\n- " % (w("결정된 것"), w("다음에 할 일")))
                self.assertIn("(%s: %s)" % (w("기한"), w("미정")), docs["summary"])
                self.assertIn("\n- %s: " % w("미정"), docs["summary"])
                self.assertTrue(docs["minutes"].startswith("# %s\n- %s: 화분 회의\n" % (w("회의록"), w("회의명"))))
                last = docs["minutes"].split("## %s\n" % w("다음 일정과 기타"))[1]
                self.assertEqual(last.count("\n"), 0)                 # 표시(일정)나 말끝으로 일정을 알아봤다
                self.assertNotIn(w("확인 필요"), last)
                self.assertNotIn("9:59:59", docs["summary"])
                self.assertFalse(any(x in "".join(docs.values()) for x in ("결정", "일정", "미정", "기한", "없음")))

    def test_long_forms_and_old_style(self):
        for lang in ("en", "ja", "zh"):
            w = lambda ko: s.lw(lang, ko)
            for name, form in (("long+call", "call"), ("long+lecture", "lecture")):
                text = self.docs(name, lang)[1]["summary"]
                self.assertEqual([l[3:] for l in text.splitlines() if l.startswith("## ")], [w(h) for h, _g in s.FORM_SPECS[form][2]])
                self.assertTrue(text.endswith("- " + w(s.SUMMARY_NONE)), text)
            text = self.docs("long+custom", lang)[1]["summary"]
            self.assertEqual([l[3:] for l in text.splitlines() if l.startswith("## ")], ["배운 것", "할 일", "빈 칸"])     # '내 틀' 소제목은 적은 그대로
            sent, docs, _r = self.docs("long+style", lang)
            self.assertIn("말은 %s로 옮겨 쓰세요" % s.DOC_LANG[lang]["name"], sent[-1][1])
            self.assertIn("[예전 회의록 보기]\n" + STYLE, sent[-1][1])
            self.assertTrue(docs["minutes"])

    def test_form_headings_in_any_case(self):
        text = self.docs("lecture", "en")[1]["summary"]             # 가짜 AI는 소제목을 모두 대문자로 쓴다
        self.assertEqual([l[3:] for l in text.splitlines() if l.startswith("## ")], [s.lw("en", h) for h, _g in s.FORM_SPECS["lecture"][2]])
        self.assertNotIn("Not in the form", text)
        self.assertNotIn("9:59:59", text)
        text = self.docs("custom", "en")[1]["summary"]
        self.assertEqual([l[3:] for l in text.splitlines() if l.startswith("## ")], ["배운 것", "할 일", "빈 칸"])

    def test_document_records_keep_page_marks(self):
        text = self.docs("doc", "en")[1]["summary"]
        self.assertIn("[p.1]", text)
        self.assertTrue(text.endswith("- Not in the document"), text)
        self.assertEqual(s.fix_page_cites("- a [page 2]\n- b [第1页]\n- c [9]\n- d [Page 7]", 2, "en"), "- a [p.2]\n- b [p.1]\n- c [9]\n- d")

    def test_cut_tail_and_title_source(self):
        cut = "## Quote\n- One [00:01]\n- Two [00:02]\n- Three [00:03]\n- unfinis"
        self.assertEqual(s.drop_cut_tail(cut), cut.rsplit("\n", 1)[0])
        text = self.docs("short", "ja")[1]["minutes"]
        src = s.title_source({"docs": {"minutes": {"text": text}}})
        self.assertFalse(any(x in src for x in ("議事録", "会議名", "日時", "参加者")), src)

    def test_part_marks(self):
        for lang, text in (("en", "- decision: Buy pots\n- We agreed to buy pots\n- **Schedule:** Monday\n- The deadline is soon\n- Pots are red"),
                           ("ja", "- 決定：鉢を買う\n- 鉢を買うことにした\n- 予定: 月曜\n- 締切は近い\n- 鉢は赤い"),
                           ("zh", "- 决定：买花盆\n- 大家同意买花盆\n- 日程: 周一\n- 截止时间快到了\n- 花盆是红色的")):
            got = s.parse_part("## 화분\n" + text, None, lang)
            self.assertEqual([k for k, _b in got[0]["points"]], ["결정", "결정", "일정", "일정", ""], got)

    def test_due_dates(self):
        base = "2026-12-22"        # 화요일
        for lang, rows in (("en", {"Friday": "2026-12-25", "December 24": "2026-12-24", "by Dec 24th": "2026-12-24", "24 December": "2026-12-24", "January 5, 2027": "2027-01-05",
                                   "tomorrow": "2026-12-23", "Monday next week": "2026-12-28", "within 3 days": "2026-12-25", "2026-12-30": "2026-12-30",
                                   "every Friday": "", "after December 24": "", "next Friday": "", "soon": ""}),
                           ("ja", {"金曜日": "2026-12-25", "12月24日まで": "2026-12-24", "明日": "2026-12-23", "来週の月曜日": "2026-12-28", "3日以内": "2026-12-25", "毎週金曜": ""}),
                           ("zh", {"周五": "2026-12-25", "12月24日之前": "2026-12-24", "明天": "2026-12-23", "下周一": "2026-12-28", "3天内": "2026-12-25", "每周五": ""})):
            for due, want in rows.items():
                rec = {"date": base, "docs": {"tasks": {"text": "A | b | %s | -" % due, "lang": lang}}}
                self.assertEqual(s.dated_tasks(rec)[0]["date"], want, (lang, due))
        rec = {"date": base, "docs": {"tasks": {"text": "Owner | Task | Due\nA | b | None | -"}}}
        self.assertEqual([(x["due"], x["date"]) for x in s.dated_tasks(rec)], [("", "")])

    def test_due_cell_keeps_only_times(self):
        for lang, good, bad in (("en", ("Friday", "by the end of the month", "12/24", "ASAP"), ("$300", "3,000 dollars", "about the pots")),
                                ("ja", ("金曜日", "来週", "月末まで"), ("3000円", "鉢の内容")), ("zh", ("周五", "下周", "月底前"), ("300元", "花盆的内容"))):
            self.assertTrue(all(s.looks_like_due(x, lang) for x in good), lang)
            self.assertFalse(any(s.looks_like_due(x, lang) for x in bad), lang)

    def test_exports_read_the_rows(self):
        text = "TBD | Water plants | None | None\nMinji | Buy pots | Friday | [00:10]"
        self.assertEqual(s.md_tasks(text), "- [ ] Minji: Buy pots (Friday) [00:10]\n- [ ] TBD: Water plants")
        self.assertEqual(s.md_doc("# Meeting minutes\n## Agenda\n- a", own="회의록"), "### Agenda\n\n- a")
        lines, items = s.trans_units("tasks", text)
        self.assertEqual(items, ["Water plants", "Buy pots", "Friday"])      # 자리 채우는 말은 옮기지 않는다

    def test_rewrite_uses_the_document_language(self):
        for lang, subject in (("en", "Subject: Quote meeting"), ("ja", "件名: 見積もりの会議"), ("zh", "主题: 报价会议")):
            rec = {"title": "화분", "docs": {}}
            p = s.prompt_rewrite(rec, "글", "summary", "mail", lang)
            self.assertIn("'%s: '으로 시작하는" % s.lw(lang, "제목"), p)
            self.assertTrue(p.endswith(s.lang_ask(lang)))
            mail = s.clean_rewrite(stub.answer_for(p), "mail", "화분", lang)
            self.assertEqual(mail.splitlines()[0], subject)
            chat = s.clean_rewrite(stub.answer_for(s.prompt_rewrite(rec, "글", "summary", "messenger", lang)), "messenger", "", lang)
            self.assertEqual(len(chat.splitlines()), 2, chat)       # 앞의 군말은 뗀다
        long = "## Quote\n" + "- filler words\n" * 400 + "\n## Decisions\n- Buy pots"
        self.assertIn("- Buy pots", s.rewrite_source(long))


def free_port():
    with socket.socket() as k:
        k.bind(("127.0.0.1", 0))
        return k.getsockname()[1]


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = TMP / "srv"
        (cls.dir / "Sorigul" / "app").mkdir(parents=True)
        for name in ("sorigul.py", "index.html"):
            shutil.copy(APP / name, cls.dir / "Sorigul" / "app" / name)
        cls.recs = cls.dir / "Sorigul" / "기록"
        port, oport = free_port(), free_port()
        cls.base, cls.ol = "http://127.0.0.1:%d" % port, "http://127.0.0.1:%d" % oport
        cls.stub = subprocess.Popen([sys.executable, str(ROOT / "stub" / "fake_ollama.py"), str(oport), "gemma3:4b"],
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cls.out = open(cls.dir / "server.out", "w")
        cls.proc = subprocess.Popen([sys.executable, str(cls.dir / "Sorigul" / "app" / "sorigul.py"), "--no-browser", "--port", str(port)],
                                    env=dict(os.environ, SORIGUL_FAKE="1", SORIGUL_OLLAMA=cls.ol), stdout=cls.out, stderr=subprocess.STDOUT)
        for _ in range(150):
            try:
                if cls.call("GET", "/api/state?ai=1")[1]["ai"]["running"]:
                    cls.call("POST", "/api/settings", {"ai_title": False})
                    return
            except Exception:
                pass
            time.sleep(0.1)
        raise RuntimeError("server did not start")

    @classmethod
    def tearDownClass(cls):
        for p in (cls.proc, cls.stub):
            p.terminate()
            p.wait(timeout=10)
        cls.out.close()

    @classmethod
    def call(cls, method, path, body=None, base=None):
        data = None if method == "GET" else body if isinstance(body, bytes) else json.dumps(body or {}).encode("utf-8")
        req = urllib.request.Request((base or cls.base) + path, data=data, method=method, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def setUp(self):
        self.call("POST", "/api/settings", {"doc_lang": "ko"})

    def make_record(self, **kw):
        _n[0] += 1
        rid = "20261222-120000-%06x" % _n[0]
        rec = dict({"id": rid, "title": "화분 회의", "filename": "a.m4a", "created": time.time(), "date": "2026-12-22", "people": "", "duration": 1200,
                    "segments": [{"start": 0, "end": 9, "text": "화분 받침"}], "script": SHORT, "docs": {}, "title_by": "user"}, **kw)
        self.recs.mkdir(parents=True, exist_ok=True)
        (self.recs / (rid + ".json")).write_text(json.dumps(rec, ensure_ascii=False), encoding="utf-8")
        return rid

    def rec(self, rid):
        return self.call("GET", "/api/record?id=" + rid)[1]

    def wait(self, key="ai_job"):
        for _ in range(400):
            j = self.call("GET", "/api/state")[1][key]
            if j and j["status"] in ("done", "error", "cancelled"):
                return j
            time.sleep(0.05)
        self.fail("job did not end")

    def make(self, rid, query="kinds=summary"):
        n = len(self.call("GET", "/__log", base=self.ol)[1])
        code, j = self.call("POST", "/api/ai/start?id=%s&model=gemma3:4b&%s" % (rid, query))
        self.assertEqual(code, 200, j)
        job = self.wait()
        self.assertEqual(job["status"], "done", job)
        return job, self.call("GET", "/__log", base=self.ol)[1][n:]

    def test_choice_is_kept_on_the_record_and_becomes_the_default(self):
        rid = self.make_record()
        self.assertEqual((self.rec(rid)["doc_lang"], self.call("GET", "/api/settings")[1]["doc_lang"]), ("ko", "ko"))
        job, log = self.make(rid)
        self.assertEqual((job["doc_lang"], [x["lang"] for x in log], self.rec(rid)["docs"]["summary"]["lang"]), ("ko", [""], "ko"))
        self.assertEqual(self.call("POST", "/api/record/save?id=" + rid, {"doc_lang": "fr"})[0], 400)
        self.assertEqual(self.call("POST", "/api/record/save?id=" + rid, {"doc_lang": "en"})[0], 200)
        self.assertEqual((self.rec(rid)["doc_lang"], self.call("GET", "/api/settings")[1]["doc_lang"]), ("en", "en"))
        self.assertEqual(self.rec(rid)["docs"]["summary"]["lang"], "ko")          # 이미 쓴 글은 그대로
        job, log = self.make(rid, "kinds=summary,minutes,tasks")
        self.assertEqual((job["doc_lang"], [x["lang"] for x in log], [x["sys_lang"] for x in log]), ("en", ["English"] * 3, ["English"] * 3))
        docs = self.rec(rid)["docs"]
        self.assertTrue(docs["summary"]["text"].startswith("## At a glance") and docs["tasks"]["text"].endswith("TBD | Review the slides | -"))
        self.assertEqual({d["lang"] for d in docs.values()}, {"en"})
        code, j = self.call("POST", "/api/doc/start", {"name": "안내서.pdf", "auto": "none", "pages": [{"n": 1, "text": "화분은 창가에 둡니다. 물은 월요일에 줍니다."}]})
        self.assertEqual(self.rec(j["id"])["doc_lang"], "en")                     # 새 기록은 마지막에 고른 언어로 시작한다
        self.assertEqual(self.rec(self.make_record())["doc_lang"], "ko")          # 이 칸이 없는 예전 기록은 한국어
        self.assertEqual(self.call("POST", "/api/settings", {"doc_lang": "xx"})[0], 400)

    def test_start_parameters(self):
        rid = self.make_record()
        self.assertEqual(self.call("POST", "/api/ai/start?id=%s&model=gemma3:4b&kinds=summary&doc_lang=xx" % rid)[0], 400)
        self.assertEqual([x["lang"] for x in self.make(rid, "kinds=summary&doc_lang=ja")[1]], ["日本語"])
        sound = (ROOT / "t" / "short.mp3").read_bytes()
        self.assertEqual(self.call("POST", "/api/start?name=a.mp3&quality=fast&auto=none&doc_lang=xx", sound)[0], 400)
        code, j = self.call("POST", "/api/start?name=a.mp3&quality=fast&auto=summary&form=call&doc_lang=zh", sound)
        self.assertEqual(code, 200, j)
        job = self.wait("job")
        self.assertEqual((job["status"], self.wait()["doc_lang"]), ("done", "zh"))
        rec = self.rec(job["record_id"])
        self.assertEqual((rec["doc_lang"], rec["docs"]["summary"]["lang"], rec["docs"]["summary"]["form"]), ("zh", "zh", "call"))
        self.assertTrue(rec["docs"]["summary"]["text"].startswith("## 联系原因"))
        self.assertEqual(self.call("GET", "/api/settings")[1]["doc_lang"], "zh")

    def test_summary_does_not_mix_in_tasks_of_another_language(self):
        rid = self.make_record(script=LONG, docs={"tasks": {"text": "하늘 | 받침 사기 | 금요일 | [00:10]"}}, doc_lang="en")
        self.make(rid)
        r = self.rec(rid)
        self.assertNotIn("받침", r["docs"]["summary"]["text"])
        self.assertIn("- Minji: ", r["docs"]["summary"]["text"])
        self.assertEqual(r["docs"]["tasks"]["text"], "하늘 | 받침 사기 | 금요일 | [00:10]")
        first = self.make(rid, "kinds=minutes")[1]
        self.assertFalse(any("받아쓴 글의 일부" in x["head"] for x in first))       # 메모는 언어와 상관없이 다시 쓴다
        self.call("POST", "/api/record/save?id=" + rid, {"doc_lang": "ko"})
        log = self.make(rid, "kinds=minutes")[1]
        self.assertFalse(any("받아쓴 글의 일부" in x["head"] for x in log))
        self.assertTrue(any(x["head"].startswith("회의를 받아쓴 글에서") for x in log))    # 부분마다 정리한 것은 그 언어로 새로 만든다
        self.assertTrue(self.rec(rid)["docs"]["minutes"]["text"].startswith("# 회의록\n"))

    def test_translate_says_when_it_is_already_that_language(self):
        rid = self.make_record(doc_lang="en")
        self.make(rid)
        code, j = self.call("POST", "/api/ai/start?id=%s&kinds=translate&of=summary&to=en&model=gemma3:4b" % rid)
        self.assertEqual((code, j["error"]), (409, "이 글은 이미 영어로 쓰여 있어서 번역하지 않아도 돼요."))
        job, _log = self.make(rid, "kinds=translate&of=summary&to=ko")
        self.assertIn("[KO]", self.rec(rid)["trans"]["summary"]["text"])

    def test_follow_on_features(self):
        rid = self.make_record(doc_lang="en", script=LONG, segments=SEGS)
        self.make(rid, "kinds=summary,minutes,tasks")
        job, log = self.make(rid, "kinds=rewrite&of=summary&to=mail")
        self.assertEqual(([x["lang"] for x in log], [x["sys_lang"] for x in log]), (["English"], ["English"]))
        self.assertTrue(self.rec(rid)["rewrites"]["mail"]["text"].startswith("Subject: Quote meeting\n\nHello,"))
        for query in ("kinds=quiz&n=5", "kinds=slides&n=5", "kinds=title"):
            self.assertEqual({x["lang"] for x in self.make(rid, query)[1]}, {""}, query)       # 이 셋은 예전 그대로 한국어로 만든다
        self.call("POST", "/api/ask", {"id": rid, "q": "견적은?", "model": "gemma3:4b"})
        self.assertEqual(self.wait()["status"], "done")
        code, j = self.call("GET", "/api/record/tasks/dates?id=" + rid)
        self.assertEqual((code, j["dated"], j["undated"]), (200, 2, 2))
        with urllib.request.urlopen(self.base + "/api/record/export?id=" + rid) as r:
            data = r.read()
        code, j = self.call("POST", "/api/record/import", data)
        back = self.rec(j["id"])
        self.assertEqual((code, back["doc_lang"], [back["docs"][k]["lang"] for k in s.DOC_KINDS]), (200, "en", ["en"] * 3))


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
