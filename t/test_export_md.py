# -*- coding: utf-8 -*-
"""마크다운 파일(.md) 내보내기와, 고친 스크립트를 시각이 있는 조각(자막 파일)에 옮기는 것(follow_script) 시험.

받아쓰기도 AI도 쓰지 않고 기록 파일을 직접 만든다. 시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_export_md.py   (끝에 "RESULT: n passed, m failed")
"""
import copy
import json
import os
import random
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
TMP = Path(tempfile.mkdtemp(prefix="sorigul-md-", dir=str(ROOT / "tmp-backend")))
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

RID, DID = "20261222-110000-abcdef", "20261222-110001-abcdee"


def seg(a, b, text, spk=None):
    out = {"start": a, "end": b, "text": text}
    if spk:
        out["spk"] = spk
    return out


def record(segs, names=None, **kw):
    rec = {"id": RID, "title": "화분: 회의", "filename": "화분.m4a", "created": 1766000000.0, "date": "2026-12-22", "people": "",
           "duration": 3725.0, "segments": copy.deepcopy(segs), "docs": {}, "folder": "화단", "star": False, "memo": "비밀 메모",
           "audio": "", "terms": []}
    if names:
        rec["spk_names"] = names
    rec["script"] = s.to_text(segs, timestamps=True, names=names)
    rec.update(kw)
    return rec


def edit(rec, script):
    old, rec["script"] = rec["script"], script
    s.follow_script(rec, old)
    return rec


def texts(rec):
    return [x["text"] for x in rec["segments"]]


SEGS = [seg(5.2, 8.0, "초록 받침으로 정했어요.", 1), seg(8.5, 11.0, "값은 천 원입니다.", 1),
        seg(12.0, 15.0, "물은 월요일에 줍니다.", 2), seg(20.0, 23.0, "창고는 제가 봅니다.", 1),
        seg(3723.4, 3725.0, "다음 주에 봐요.", 2)]
NAMES = {"1": "하늘"}
SCRIPT = ("[00:05] 하늘: 초록 받침으로 정했어요. 값은 천 원입니다.\n\n[00:12] 참석자 2: 물은 월요일에 줍니다.\n\n"
          "[00:20] 하늘: 창고는 제가 봅니다.\n\n[1:02:03] 참석자 2: 다음 주에 봐요.\n")
SUMMARY = ("## 한눈에 보기\n* ★ 초록 받침 [00:05]\n• 물 주기 <b>월요일</b>\n  - 창가 화분만\n### 값\n1) 천 원\n2) 이천 원\n\n"
           "마무리 문장\n둘째 줄")
TASKS = "담당자 | 할 일 | 기한 | 근거\n미정 | 창고 치우기 | - | -\n하늘 | 받침 사기 | 금요일 | [00:20]\n하늘 | 값 묻기 | 없음 | 값이 자주 바뀌어서"
DOCS = {"summary": {"text": SUMMARY}, "minutes": {"text": "# 회의록\n## 정한 것\n- 초록 받침 [00:05]\n### 자세히\n본문"}, "tasks": {"text": TASKS}}


class RoundTrip(unittest.TestCase):
    """스크립트 → 조각 → 스크립트"""
    WORDS = ("화분 받침 초록 물 월요일 창고 값은 정했어요. 봐요? 네, 다음 주에 [12:40] 하늘: 줍니다. 그리고 3개 water 참석자 2: 화단").split()

    def random_record(self, r, speakers, long=False):
        segs, t = [], r.choice([0.0, 3590.0, 35990.0]) if long else r.random() * 9
        for _ in range(r.randint(1, 60)):
            d = r.uniform(0.3, 6)
            text = " ".join(r.choice(self.WORDS) for _ in range(r.randint(1, 14)))
            segs.append(seg(round(t, 2), round(t + d, 2), r.choice(["", " "]) + text if r.random() > 0.05 else "", r.randint(1, speakers) if speakers else None))
            t += d + r.choice([0, 0, 0.2, 2.5, 200 if long else 3])
        names = {str(n): v for n, v in ((1, "하늘"), (2, "하늘 바다"), (3, "Kim")) if n <= speakers and r.random() < 0.7}
        return record(segs, names)

    def test_untouched_scripts_change_nothing(self):
        r = random.Random(7)
        for i in range(150):
            rec = self.random_record(r, i % 4, long=i % 2 == 0)
            before = copy.deepcopy(rec["segments"])
            s.follow_script(rec, rec["script"])
            self.assertEqual((rec["segments"], rec["script_edited_loose"]), (before, False))
            s.follow_script(rec)                                   # 고치기 전 글을 모를 때도
            self.assertEqual((rec["segments"], rec["script_edited_loose"]), (before, False))

    def test_edited_scripts_come_back_the_same(self):
        r = random.Random(11)
        for i in range(300):
            rec = self.random_record(r, i % 4, long=i % 3 == 0)
            times = [(x["start"], x["end"], x.get("spk")) for x in rec["segments"]]
            for _ in range(3):                                     # 여러 번 나눠 저장해도
                lines = rec["script"].strip().split("\n\n")
                for j, line in enumerate(lines):
                    if not line or r.random() < 0.6:
                        continue
                    m = re.match(r"^(\[[\d:]+\] (?:(?:하늘 바다|하늘|Kim|참석자 \d): )?)(.*)$", line)
                    words = m.group(2).split()
                    for _k in range(r.randint(1, 4)):
                        at = r.randrange(len(words) + 1)
                        words[at:at + r.randint(0, 3)] = [r.choice(["새말", "고친 말.", "받침"]) for _n in range(r.randint(0, 2))]
                    lines[j] = m.group(1) + (" ".join(words) or "남은말")
                edit(rec, "\n\n".join(lines) + "\n")
                self.assertEqual(s.to_text(rec["segments"], True, rec.get("spk_names")), rec["script"] if rec["script"].strip() else "")
                self.assertFalse(rec["script_edited_loose"])
                self.assertEqual([(x["start"], x["end"], x.get("spk")) for x in rec["segments"]], times)

    def test_document_round_trip(self):
        segs = [{"page": 1, "text": "화단 안내서\n\n받침은 초록입니다."}, {"page": 3, "text": "- 물은 월요일\n\n[ p.3] 은 글자예요."}]
        rec = record(segs, source="doc", pages=3)
        before = copy.deepcopy(segs)
        edit(rec, rec["script"])
        self.assertEqual(rec["segments"], before)
        edit(rec, rec["script"].replace("월요일", "화요일").replace("초록입니다.", "파랑입니다.\n\n새 문단"))
        self.assertEqual(s.doc_script(rec["segments"]), rec["script"])
        self.assertNotIn("script_edited_loose", rec)
        keep = copy.deepcopy(rec["segments"])
        edit(rec, rec["script"].replace("\n\n[p.3] ", " 고침 "))          # 쪽 표시를 지우면 어느 쪽인지 알 수 없다
        self.assertEqual(rec["segments"], keep)

    def test_old_long_stamps(self):
        rec = record([seg(760.4, 763, "초록 받침")], script="[00:12:40] 초록 화분\n")
        s.follow_script(rec)
        self.assertEqual((texts(rec), rec["script_edited_loose"]), (["초록 화분"], False))


class Follow(unittest.TestCase):
    def test_fixture_script(self):
        self.assertEqual(record(SEGS, NAMES)["script"], SCRIPT)

    def test_words_go_to_their_own_segment(self):
        rec = edit(record(SEGS, NAMES), SCRIPT.replace("초록 받침으로", "파란 화분으로").replace("천 원", "이천오백 원").replace("다음 주에", "다음 달에"))
        self.assertEqual(texts(rec), ["파란 화분으로 정했어요.", "값은 이천오백 원입니다.", "물은 월요일에 줍니다.", "창고는 제가 봅니다.", "다음 달에 봐요."])
        srt = s.to_srt(rec["segments"], NAMES)
        self.assertIn("00:00:08,500 --> 00:00:11,000\n하늘: 값은 이천오백 원입니다.", srt)
        self.assertIn("01:02:03,400 --> 01:02:05,000\n참석자 2: 다음 달에 봐요.", srt)
        edit(rec, SCRIPT)                                          # 도로 고치면 처음과 똑같다
        self.assertEqual(texts(rec), [x["text"] for x in SEGS])
        self.assertFalse(any("o" in x for x in rec["segments"]))

    def test_half_typed_saves_do_not_matter(self):
        rec = record(SEGS, NAMES)
        done = SCRIPT.replace("정했어요. 값은 천 원입니다.", "정했습니다. 값은 만 원입니다.")
        once = edit(record(SEGS, NAMES), done)
        for part in ("[00:05] 하늘: 초", "[00:05] 하늘: ", "[00:05]", "[00:05] 하늘:", "[00:05] 하늘: 초록 받침으로"):
            edit(rec, part + SCRIPT[SCRIPT.index("\n\n[00:12]"):])
            self.assertFalse(rec["script_edited_loose"], part)
        edit(rec, done)
        self.assertEqual(texts(rec), texts(once))
        self.assertEqual(texts(rec)[1], "값은 만 원입니다.")

    def test_removed_line_is_loose_and_kept(self):
        gone = SCRIPT.replace("[00:12] 참석자 2: 물은 월요일에 줍니다.\n\n", "")
        rec = edit(record(SEGS, NAMES), gone.replace("다음 주에", "다음 달에"))
        self.assertTrue(rec["script_edited_loose"])
        self.assertEqual(texts(rec)[2:], ["물은 월요일에 줍니다.", "창고는 제가 봅니다.", "다음 달에 봐요."])   # 앞뒤가 그대로인 줄은 옮긴다
        edit(rec, rec["script"].replace("창고는 제가", "창고는 누가"))    # 지운 줄 바로 뒤는 확실하지 않다
        self.assertEqual(texts(rec)[3], "창고는 제가 봅니다.")
        edit(rec, SCRIPT)
        self.assertFalse(rec["script_edited_loose"])
        self.assertEqual(texts(rec), [x["text"] for x in SEGS])

    def test_merge_and_split_without_new_words(self):
        plain = [seg(5, 8, "초록 받침."), seg(12, 15, "물은 월요일."), seg(20, 22, "창고.")]
        rec = edit(record(plain), "[00:05] 초록 받침. 물은 월요일.\n\n[00:20] 창고.\n")
        self.assertEqual((texts(rec), rec["script_edited_loose"]), ([x["text"] for x in plain], False))
        edit(rec, rec["script"].replace("초록 받침.", "파란 받침."))        # 합친 채로 저장한 다음에는 그 줄이 문단이다
        self.assertEqual((texts(rec), rec["script_edited_loose"]), (["파란 받침.", "물은 월요일.", "창고."], False))
        self.assertEqual(s.to_text(rec["segments"], True), rec["script"])
        rec = edit(record(plain), "[00:05] 초록\n\n받침.\n\n[00:12] 물은 월요일.\n\n[00:20] 창고.\n")
        self.assertEqual((texts(rec), rec["script_edited_loose"]), ([x["text"] for x in plain], False))
        rec = edit(record(plain), "[00:05] 초록 화분. 물은 화요일.\n\n[00:20] 창고.\n")   # 합치면서 말도 고쳤다
        self.assertEqual((texts(rec), rec["script_edited_loose"]), ([x["text"] for x in plain], True))

    def test_line_break_inside_a_line(self):
        rec = edit(record(SEGS, NAMES), SCRIPT.replace("정했어요. 값은 천", "정했어요.\n값은 만"))
        self.assertEqual((texts(rec)[1], rec["script_edited_loose"]), ("값은 만 원입니다.", False))

    def test_extra_note_and_moved_stamp(self):
        rec = edit(record(SEGS, NAMES), "머리말\n\n" + SCRIPT.replace("월요일", "화요일"))
        self.assertEqual((texts(rec)[2], rec["script_edited_loose"]), ("물은 화요일에 줍니다.", True))
        rec = edit(record(SEGS, NAMES), SCRIPT.replace("[00:12] 참석자 2: 물은", "[00:13] 참석자 2: 불은"))
        self.assertEqual((texts(rec), rec["script_edited_loose"]), ([x["text"] for x in SEGS], True))
        rec = edit(record(SEGS, NAMES), SCRIPT.replace("[00:12]", "[00:13]"))    # 시각만 바꾸면 말은 맞는다
        self.assertFalse(rec["script_edited_loose"])

    def test_changed_speaker_prefix(self):
        rec = edit(record(SEGS, NAMES), SCRIPT.replace("[00:12] 참석자 2: 물은", "[00:12] 하늘: 불은"))
        self.assertEqual((texts(rec), rec["script_edited_loose"]), ([x["text"] for x in SEGS], True))

    def test_same_second_lines(self):
        two = [seg(4.1, 4.4, "네.", 1), seg(4.6, 5.0, "네.", 2), seg(5.1, 6, "좋아요.", 1)]
        rec = record(two)
        edit(rec, rec["script"].replace("[00:04] 참석자 2: 네.", "[00:04] 참석자 2: 아니요."))
        self.assertEqual(texts(rec), ["네.", "아니요.", "좋아요."])

    def test_no_stamps(self):
        rec = record(SEGS, NAMES)
        rec["script"] = s.to_text(SEGS, False, NAMES)
        s.follow_script(rec, SCRIPT)
        self.assertEqual((texts(rec), rec["script_edited_loose"]), ([x["text"] for x in SEGS], False))
        edit(rec, rec["script"].replace("월요일", "화요일"))
        self.assertEqual((texts(rec)[2], rec["script_edited_loose"]), ("물은 화요일에 줍니다.", False))
        edit(rec, "하늘: 전혀 다른 줄\n\n참석자 2: 물은 월요일에 줍니다.")
        self.assertEqual((texts(rec)[2], rec["script_edited_loose"]), ("물은 화요일에 줍니다.", True))

    def test_empty_or_broken(self):
        rec = edit(record(SEGS, NAMES), "")
        self.assertEqual((texts(rec), rec["script_edited_loose"]), ([x["text"] for x in SEGS], True))
        rec = edit(record([]), "[00:05] 손으로 적은 글")
        self.assertEqual((rec["segments"], rec["script_edited_loose"]), ([], False))
        rec = record(SEGS, NAMES, segments=[{"start": 1, "text": 3}])
        s.keep_up(rec)                                             # 모양이 틀린 조각이 저장을 막지 않는다
        self.assertTrue(rec["script_edited_loose"])

    def test_big_edit_is_quick(self):
        segs = [seg(i * 3.0, i * 3.0 + 2.9, "화분 이야기 %d번 받침은 초록으로 합니다" % i) for i in range(6000)]
        rec = record(segs)
        t = time.time()
        edit(rec, rec["script"].replace("초록으로", "파란 색으로"))
        self.assertLess(time.time() - t, 8)
        self.assertEqual(texts(rec)[4321], "화분 이야기 4321번 받침은 파란 색으로 합니다")
        big = record([dict(x, start=i * 1.0, end=i + 1.0) for i, x in enumerate(segs)], script="")
        big["script"] = "[00:00] " + " ".join(texts(big)) + "\n"    # 한 줄로 모두 합친 글
        t = time.time()
        edit(big, big["script"].replace("초록으로", "파란 색으로"))
        self.assertLess(time.time() - t, 8)
        self.assertEqual(s.to_text(big["segments"], True), big["script"])

    def test_speaker_split_starts_over(self):
        rec = edit(record(SEGS, NAMES), SCRIPT.replace("월요일", "화요일"))
        self.assertTrue(any(x.get("p") for x in rec["segments"]))
        s.assign_speakers(rec["segments"], [(0.0, 11.5, 0), (11.5, 4000.0, 1)])
        self.assertFalse(any("p" in x or "o" in x for x in rec["segments"]))
        self.assertIn("물은 화요일에 줍니다.", texts(rec))

    def test_record_file(self):
        rec = edit(record(SEGS, NAMES), SCRIPT.replace("월요일", "화요일"))
        data = json.loads(json.dumps(s.record_file(rec), ensure_ascii=False))
        self.assertNotIn("월요일", json.dumps(data, ensure_ascii=False))        # 고치기 전 말은 파일로 나가지 않는다
        back = s.read_record_file(data)
        self.assertEqual(s.to_text(back["segments"], True, back["spk_names"]), rec["script"])


class Fixes(unittest.TestCase):
    def setUp(self):
        s.RECORDS_DIR.mkdir(parents=True, exist_ok=True)

    def fix(self, segs, names, pairs):
        s.save_record(record(segs, names))
        rec, n = s.apply_fixes(RID, pairs)
        self.assertEqual(s.to_text(rec["segments"], True, rec.get("spk_names")), rec["script"])
        self.assertFalse(rec["script_edited_loose"])
        return rec, n

    def test_word_split_between_segments_and_undo(self):
        segs = [seg(0, 2, "이 기능은 초록"), seg(2, 4, "받침 으로 해요."), seg(9, 10, "초록 받침 좋아요.")]
        rec, n = self.fix(segs, None, [("초록 받침", "초록받침")])
        self.assertEqual(n, 2)
        rec = s.undo_fixes(RID)
        self.assertEqual((texts(rec), rec["script"]), ([x["text"] for x in segs], s.to_text(segs, True)))

    def test_speaker_name_is_not_a_word(self):
        rec, n = self.fix([seg(0, 2, "하늘 색 받침", 1), seg(3, 4, "하늘 좋아요", 2)], {"1": "하늘"}, [("하늘", "바다")])
        self.assertEqual((n, rec["script"]), (2, "[00:00] 하늘: 바다 색 받침\n\n[00:03] 참석자 2: 바다 좋아요\n"))

    def test_paragraphs_stay(self):
        segs = [seg(i, i + 1, "받침 이야기를 조금 길게 이어서 합니다") for i in range(40)]
        self.fix(segs, None, [("받침", "아주 긴 이름의 초록색 화분 받침")])

    def test_fix_after_edit(self):
        s.save_record(edit(record(SEGS, NAMES), SCRIPT.replace("월요일", "하요일")))
        rec, n = s.apply_fixes(RID, [("하요일", "화요일")])
        self.assertEqual((n, texts(rec)[2]), (1, "물은 화요일에 줍니다."))
        self.assertEqual(texts(s.undo_fixes(RID))[2], "물은 하요일에 줍니다.")


class Markdown(unittest.TestCase):
    def test_whole_file(self):
        self.assertEqual(s.record_markdown(record(SEGS, NAMES, docs=DOCS)), """# 화분: 회의

- 날짜: 2026.12.22
- 길이: 1시간 2분
- 참석자: 하늘
- 폴더: 화단

## 요약

### 한눈에 보기

- ★ 초록 받침 [00:05]
- 물 주기 \\<b>월요일\\</b>
    - 창가 화분만

#### 값

1. 천 원
2. 이천 원

마무리 문장

둘째 줄

## 회의록

### 정한 것

- 초록 받침 [00:05]

#### 자세히

본문

## 할 일

- [ ] 하늘: 받침 사기 (금요일) [00:20]
- [ ] 하늘: 값 묻기 — 값이 자주 바뀌어서
- [ ] 미정: 창고 치우기

## 받아쓴 글

**하늘** [00:05] 초록 받침으로 정했어요. 값은 천 원입니다.

**참석자 2** [00:12] 물은 월요일에 줍니다.

**하늘** [00:20] 창고는 제가 봅니다.

**참석자 2** [1:02:03] 다음 주에 봐요.
""")

    def test_empty_parts_left_out(self):
        md = s.record_markdown(record([seg(0, 1, "말")], docs={"tasks": {"text": "없음"}, "minutes": {"text": "# 회의록\n"}}, folder=""))
        self.assertEqual(md, "# 화분: 회의\n\n- 날짜: 2026.12.22\n- 길이: 1시간 2분\n\n## 받아쓴 글\n\n[00:00] 말\n")
        self.assertEqual(s.record_markdown(record([], title="  ", duration=0, folder="", script="")), "# 녹음\n\n- 날짜: 2026.12.22\n")

    def test_no_html_and_no_accidental_blocks(self):
        md = s.record_markdown(record([], title="<script>x</script>\n둘째", script="# 제목 아님\n\n- 목록 아님\n\n3. 셋\n\n3 < 5 <img src=x>"))
        self.assertTrue(md.startswith("# \\<script>x\\</script> 둘째\n"))
        self.assertIn("\\# 제목 아님\n\n\\- 목록 아님\n\n3\\. 셋\n\n3 < 5 \\<img src=x>", md)
        self.assertIsNone(re.search(r"(?<!\\)<[A-Za-z/!]", md))

    def test_headings_nest(self):
        for text in ("# 가\n## 나", "## 가\n### 나", "#### 가\n##### 나"):
            self.assertEqual(s.md_doc(text), "### 가\n\n#### 나")
        self.assertEqual(s.md_doc("# 가\n###### 나"), "### 가\n\n###### 나")
        self.assertEqual(s.md_doc("```markdown\n## **가**\n| a | b |\n|---|---|\n| 1 | 2 |\n```"), "### 가\n\n| a | b |\n|---|---|\n| 1 | 2 |")

    def test_plain_tasks(self):
        self.assertEqual(s.md_tasks("- 하늘이 받침을 삽니다.\n- 물 주기"), "- 하늘이 받침을 삽니다.\n- 물 주기")

    def test_document(self):
        segs = [{"page": 1, "text": "# 화단 안내서\n\n받침은 초록입니다."}, {"page": 3, "text": "- 물\n- 흙"}]
        rec = record(segs, id=DID, source="doc", pages=3, duration=0, docs={"summary": {"text": "- 초록 받침 [p.1]"}, "tasks": {"text": TASKS}})
        self.assertEqual(s.record_markdown(rec), "# 화분: 회의\n\n- 날짜: 2026.12.22\n- 쪽 수: 3쪽\n- 폴더: 화단\n\n## 요약\n\n- 초록 받침 [p.1]\n\n"
                         "## 본문\n\n### 1쪽\n\n#### 화단 안내서\n\n받침은 초록입니다.\n\n### 3쪽\n\n- 물\n- 흙\n")


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        s.RECORDS_DIR.mkdir(parents=True, exist_ok=True)
        s.save_record(record(SEGS, NAMES, docs=DOCS))
        s.save_record(record([{"page": 1, "text": "안내"}], id=DID, source="doc", pages=1, duration=0))
        with socket.socket() as k:
            k.bind(("127.0.0.1", 0))
            cls.port = k.getsockname()[1]
        cls.p = subprocess.Popen([sys.executable, str(APP / "sorigul.py"), "--no-browser", "--port", str(cls.port)],
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(80):
            try:
                if cls.get("/api/ping")[0] == 200:
                    return
            except OSError:
                time.sleep(0.2)
        raise RuntimeError("server did not start")

    @classmethod
    def tearDownClass(cls):
        cls.p.terminate()
        cls.p.wait(10)

    @classmethod
    def get(cls, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request("http://127.0.0.1:%d%s" % (cls.port, path), data=data)
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, r.headers, r.read().decode("utf-8")
        except urllib.error.HTTPError as e:
            return e.code, e.headers, e.read().decode("utf-8")

    def test_md_route(self):
        code, h, body = self.get("/api/record/export.md?id=" + RID)
        self.assertEqual((code, h["Content-Type"]), (200, "text/markdown; charset=utf-8"))
        self.assertEqual(h["Content-Disposition"], "attachment; filename=\"record.md\"; filename*=UTF-8''" + urllib.parse.quote("화분_ 회의.md"))
        self.assertTrue(body.startswith("# 화분: 회의\n") and "비밀 메모" not in body)
        body = self.get("/api/record/export.md?parts=tasks,summary&id=" + RID)[2]
        self.assertEqual(re.findall(r"(?m)^## (.*)$", body), ["요약", "할 일"])
        self.assertEqual(self.get("/api/record/export.md?parts=memo&id=" + RID)[0], 400)
        self.assertEqual(self.get("/api/record/export.md?id=20991231-000000-ffffff")[0], 404)

    def test_save_reaches_srt(self):
        url = "/api/record/save?id=" + RID
        code, _h, body = self.get(url, {"script": SCRIPT.replace("월요일", "화요일")})
        self.assertEqual((code, json.loads(body)["script_edited_loose"]), (200, False))
        self.assertIn("참석자 2: 물은 화요일에 줍니다.", self.get("/api/record/srt?id=" + RID)[2])
        self.assertEqual(self.get("/api/record/text?ts=1&id=" + RID)[2], SCRIPT.replace("월요일", "화요일"))
        body = self.get(url, {"script": SCRIPT.replace("[00:12] 참석자 2: 물은 월요일에 줍니다.\n\n", "")})[2]
        self.assertTrue(json.loads(body)["script_edited_loose"])
        self.assertTrue(json.loads(self.get("/api/record?id=" + RID)[2])["script_edited_loose"])
        self.assertNotIn("script_edited_loose", json.loads(self.get(url, {"star": True})[2]))
        self.get(url, {"script": SCRIPT})
        self.assertFalse(json.loads(self.get("/api/record?id=" + RID)[2])["script_edited_loose"])
        self.assertFalse(json.loads(self.get("/api/record?id=" + DID)[2])["script_edited_loose"])

    def test_record_edited_before_this_change(self):
        rid = "20261222-110002-abcdec"
        s.save_record(record(SEGS, NAMES, id=rid, script=SCRIPT.replace("월요일", "수요일")))
        self.assertIn("물은 수요일에 줍니다.", self.get("/api/record/srt?id=" + rid)[2])
        self.assertIn("월요일", (s.RECORDS_DIR / (rid + ".json")).read_text(encoding="utf-8"))   # 읽기만으로 저장하지 않는다


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(1 if bad else 0)
