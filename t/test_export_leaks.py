# -*- coding: utf-8 -*-
"""기록 하나를 파일로 내보낼 때 다른 기록의 것이 함께 나가지 않는지: 여러 기록으로 만든 퀴즈·슬라이드의 id·제목·글의 표시, 다시 받아쓰기 전의 글(prev),
참고 자료의 글(refs), 이 기록에 물은 질문. 기록 파일(.sorigul.json)과 공유용 파일(.html), 마크다운을 본다. 가져온 쪽에서는 몇 개와 함께 만들었는지만 보인다.

시험에 쓰는 글은 모두 지어낸 것이다.
쓰는 법: venv/bin/python -I t/test_export_leaks.py   (끝에 "RESULT: n passed, m failed")
"""
import json
import os
import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
(ROOT / "tmp-backend").mkdir(exist_ok=True)
TMP = Path(tempfile.mkdtemp(prefix="sorigul-leaks-", dir=str(ROOT / "tmp-backend")))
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

A, B, C = ("20261221-08000%d-aaaaaa" % i for i in (1, 2, 3))
OTHER = [B, C, "비밀 면담", "연봉 협의"]        # 다른 기록의 것: 어느 파일에도 나오면 안 된다
MINE = {"id": A, "title": "화분 회의", "filename": "화분.m4a", "created": 1.0, "date": "2026-12-21", "people": "김하늘", "duration": 60, "folder": "", "star": False, "memo": "",
        "script": "[00:00] 화분을 옮겨요.\n\n[00:30] 물은 월요일에 줘요.", "segments": [{"start": 0, "end": 5, "text": "화분을 옮겨요."}, {"start": 30, "end": 35, "text": "물은 월요일에 줘요."}],
        "docs": {"summary": {"text": "- 화분을 옮긴다", "made": 2.0, "refs": ["기획서.txt"]}}}


def full():
    """여러 기록으로 만든 퀴즈·슬라이드, 옛 글, 참고 자료, 질문까지 든 기록."""
    src = [{"rid": A, "title": "화분 회의", "src": "h0"}, {"rid": B, "title": "비밀 면담", "src": "hash-of-b"}, {"rid": C, "title": "연봉 협의", "src": "hash-of-c", "of": "summary"}]
    quiz = [{"q": "언제 물을 주나요?", "choices": ["월요일", "화요일", "수요일", "목요일"], "answer": 0, "why": "그렇게 정했어요.", "t": 30}] * 3
    return dict(MINE,
                quiz={"items": [dict(x, **({"from": i} if i else {})) for i, x in enumerate(quiz)], "made": 3.0, "src": "h", "sources": src},
                slides={"items": [{"title": "화분", "bullets": ["가", "나"]}] * 3, "made": 3.0, "of": "script", "src": "h", "sources": src},
                prev={"script": "[00:00] 고치기 전의 글", "segments": [], "kept": 4.0},
                refs=[{"id": "r1", "name": "기획서.txt", "size": 9, "chars": 9, "cut": False, "text": "자료 속의 글", "at": 5.0}],
                asks=[{"id": "a1", "q": "언제 물을 주나요?", "a": "월요일이에요. [00:30]", "at": 6.0, "next": [], "thread": "a1", "chat": "c1"}])


class Leaks(unittest.TestCase):
    def test_record_file(self):
        out = s.record_file(full())
        text = json.dumps(out, ensure_ascii=False)
        for x in OTHER + ["hash-of-b", "hash-of-c", "고치기 전의 글", "자료 속의 글"]:
            self.assertNotIn(x, text)
        r = out["record"]
        self.assertEqual((r["quiz"]["sources"], r["slides"]["sources"]), ([{"title": "화분 회의"}, {}, {}],) * 2)       # 몇 개였는지는 남는다
        self.assertEqual([x.get("from") for x in r["quiz"]["items"]], [None, 1, 2])
        self.assertEqual((r["asks"][0]["q"], r["docs"]["summary"]["refs"]), ("언제 물을 주나요?", ["기획서.txt"]))      # 이 기록의 질문과, 자료의 이름은 나간다
        self.assertFalse({"prev", "refs"} & set(r))

    def test_exporting_changes_nothing(self):
        rec = full()
        s.record_file(rec)
        self.assertEqual(rec, full())

    def test_made_from_one_record(self):
        rec = full()
        del rec["quiz"]["sources"], rec["slides"]
        self.assertNotIn("sources", s.record_file(rec)["record"]["quiz"])

    def test_back_on_another_device(self):
        rec = s.read_record_file(json.loads(json.dumps(s.record_file(full()))))
        for z in (s.record_quiz(rec), s.record_slides(rec)):
            self.assertEqual([(x["title"], x["exists"], x.get("unnamed", False)) for x in z["sources"]], [("화분 회의", True, False), ("기록", False, True), ("기록", False, True)])
        self.assertEqual([x.get("from") for x in s.record_quiz(rec)["items"]], [None, 1, 2])
        # 예전 판에서 내보낸 파일(제목이 들어 있음)도 그대로 읽는다
        old = s.record_file(full())
        old["record"]["quiz"]["sources"] = [{"title": "화분 회의"}, {"rid": B, "title": "옛 제목"}]
        self.assertEqual([x["title"] for x in s.record_quiz(s.read_record_file(old))["sources"]], ["화분 회의", "옛 제목"])

    def test_files_to_read(self):
        rec = full()
        for text in (s.share_html(rec), s.record_markdown(rec)):
            for x in OTHER + ["고치기 전의 글", "자료 속의 글", "월요일이에요. [00:30]"]:
                self.assertNotIn(x, text)
            self.assertIn("화분을 옮긴다", text)


if __name__ == "__main__":
    res = unittest.main(exit=False, verbosity=1).result
    bad = len(res.failures) + len(res.errors)
    shutil.rmtree(TMP, ignore_errors=True)
    print("RESULT: %d passed, %d failed" % (res.testsRun - bad, bad))
    sys.exit(1 if bad else 0)
